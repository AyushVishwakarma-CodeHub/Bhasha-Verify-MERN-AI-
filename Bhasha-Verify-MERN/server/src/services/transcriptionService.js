import fs from 'node:fs';
import fsp from 'node:fs/promises';
import axios from 'axios';
import Groq, { toFile } from 'groq-sdk';

const MIME_TO_EXT = {
  'audio/mpeg': 'mp3',
  'audio/mp3': 'mp3',
  'audio/wav': 'wav',
  'audio/x-wav': 'wav',
  'audio/vnd.wave': 'wav',
  'audio/ogg': 'ogg',
  'application/ogg': 'ogg',
  'audio/mp4': 'm4a',
  'audio/x-m4a': 'm4a',
  'audio/m4a': 'm4a',
  'audio/webm': 'webm',
  'video/webm': 'webm',
  'audio/flac': 'flac',
  'audio/x-flac': 'flac',
  'audio/aac': 'aac',
};

function filenameForMime(mimeType) {
  const normalized = String(mimeType || '').split(';')[0].trim().toLowerCase();
  const ext = MIME_TO_EXT[normalized] || 'mp3';
  return `audio.${ext}`;
}
import { AppError } from '../utils/AppError.js';
import { logger } from '../utils/logger.js';

/**
 * Multilingual audio transcription orchestrator:
 * 1. Local Python FastAPI (faster-whisper) primary
 * 2. Groq Whisper fallback (configurable)
 * Never fabricates mock transcripts when engines fail.
 */
export function createTranscriptionService(
  env,
  { httpClient = axios, groqClient = null } = {}
) {
  async function transcribeViaFastApi(filePath, mimeType) {
    if (!env.AI_SERVICE_URL) {
      return { ok: false, reason: 'AI_SERVICE_URL not configured' };
    }

    const start = Date.now();
    const buffer = await fsp.readFile(filePath);
    const form = new FormData();
    form.append('audio', new Blob([buffer], { type: mimeType }), 'audio.bin');

    const res = await httpClient.post(
      `${env.AI_SERVICE_URL.replace(/\/$/, '')}/transcribe`,
      form,
      {
        timeout: env.AI_SERVICE_TIMEOUT_MS,
        headers: env.AI_SERVICE_SHARED_SECRET
          ? { 'X-Internal-Secret': env.AI_SERVICE_SHARED_SECRET }
          : {},
      }
    );

    const text = String(res.data?.text || '').trim();
    if (!text) {
      return { ok: false, reason: 'Empty transcript from local faster-whisper' };
    }

    return {
      ok: true,
      engine: 'faster-whisper',
      model: res.data?.model || 'faster-whisper',
      language: res.data?.language || 'unknown',
      text,
      latencyMs: Date.now() - start,
    };
  }

  async function transcribeViaGroq(filePath, mimeType = 'audio/mpeg') {
    if (!groqClient && !env.GROQ_API_KEY) {
      return { ok: false, reason: 'GROQ_API_KEY not configured' };
    }

    const start = Date.now();
    const client = groqClient || new Groq({ apiKey: env.GROQ_API_KEY });
    const stream = fs.createReadStream(filePath);
    // Prevent unhandled stream 'error' events if API fails before reading and temp file is unlinked
    stream.on('error', () => {});
    let response;
    try {
      const uploadFile = await toFile(stream, filenameForMime(mimeType), {
        type: mimeType || 'audio/mpeg',
      });
      response = await client.audio.transcriptions.create({
        file: uploadFile,
        model: env.GROQ_WHISPER_MODEL,
        response_format: 'verbose_json',
      });
    } finally {
      stream.destroy();
    }

    const text = String(response?.text || '').trim();
    if (!text) {
      return { ok: false, reason: 'Empty transcript from Groq Whisper' };
    }

    return {
      ok: true,
      engine: 'groq-whisper',
      model: env.GROQ_WHISPER_MODEL,
      language: response?.language || 'unknown',
      text,
      latencyMs: Date.now() - start,
    };
  }

  return {
    transcribe: async (filePath, mimeType = 'audio/mpeg') => {
      const errors = [];

      if (env.AI_SERVICE_URL) {
        try {
          const localRes = await transcribeViaFastApi(filePath, mimeType);
          if (localRes.ok) return localRes;
          errors.push(`faster-whisper: ${localRes.reason}`);
        } catch (error) {
          logger.warn('Local faster-whisper transcription failed', {
            error: error.message,
          });
          errors.push(`faster-whisper: ${error.message}`);
        }
      } else {
        errors.push('faster-whisper: AI_SERVICE_URL not configured');
      }

      try {
        const groqRes = await transcribeViaGroq(filePath, mimeType);
        if (groqRes.ok) return groqRes;
        errors.push(`groq-whisper: ${groqRes.reason}`);
      } catch (error) {
        logger.warn('Groq Whisper transcription failed', {
          error: error.message,
        });
        errors.push(`groq-whisper: ${error.message}`);
      }

      throw new AppError(
        'Audio transcription failed across all configured engines',
        503,
        'TRANSCRIPTION_UNAVAILABLE',
        errors
      );
    },
  };
}

