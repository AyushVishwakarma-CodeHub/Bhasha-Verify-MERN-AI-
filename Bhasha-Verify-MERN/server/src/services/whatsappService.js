import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import axios from 'axios';
import twilio from 'twilio';
import { WebhookEvent } from '../models/WebhookEvent.js';
import { cleanupTempFile, verifyAudioMagicBytes } from '../middleware/upload.js';
import { validateAndPinDestination } from './urlFetchCore.js';
import { AppError } from '../utils/AppError.js';
import { logger } from '../utils/logger.js';

const ALLOWED_TWILIO_MEDIA_TYPES = new Set([
  'audio/ogg',
  'application/ogg',
  'audio/mpeg',
  'audio/mp3',
  'audio/mp4',
  'audio/x-m4a',
  'audio/m4a',
  'audio/wav',
  'audio/x-wav',
  'audio/vnd.wave',
  'audio/webm',
  'video/webm',
  'audio/flac',
  'audio/aac',
]);

const ALLOWED_CDN_SUFFIXES = [
  'twilio.com',
  'twiliocdn.com',
  'amazonaws.com',
];

function isAllowedHostSuffix(hostname, suffixes) {
  const host = String(hostname || '').toLowerCase();
  return suffixes.some((suffix) => host === suffix || host.endsWith(`.${suffix}`));
}

/**
 * Validates Twilio X-Twilio-Signature using TWILIO_AUTH_TOKEN.
 */
export function createTwilioSignatureMiddleware(env, { validateSignatureFn = twilio.validateRequest } = {}) {
  return (req, _res, next) => {
    if (!env.twilioValidateSignature) {
      return next();
    }
    if (!env.TWILIO_AUTH_TOKEN) {
      return next(
        new AppError(
          'Twilio webhook validation enabled without TWILIO_AUTH_TOKEN',
          503,
          'TWILIO_UNCONFIGURED'
        )
      );
    }

    const signature = req.get('x-twilio-signature');
    if (!signature) {
      return next(new AppError('Missing X-Twilio-Signature', 403, 'INVALID_TWILIO_SIGNATURE'));
    }

    const requestUrl =
      env.TWILIO_WEBHOOK_URL || `${req.protocol}://${req.get('host')}${req.originalUrl}`;

    const isValid = validateSignatureFn(
      env.TWILIO_AUTH_TOKEN,
      signature,
      requestUrl,
      req.body || {}
    );

    if (!isValid) {
      return next(new AppError('Invalid Twilio signature', 403, 'INVALID_TWILIO_SIGNATURE'));
    }

    return next();
  };
}

export function formatWhatsAppReply(scanResult) {
  const emoji =
    scanResult.detectionResult === 'Scam'
      ? '🚨'
      : scanResult.detectionResult === 'Suspicious'
        ? '⚠️'
        : '✅';

  let reply = `*Bhasha-Verify Result*\n${emoji} *Risk:* ${scanResult.detectionResult} (${Math.round(scanResult.riskScore ?? 0)}%)\n`;

  if (scanResult.detectedLanguage && scanResult.detectedLanguage !== 'unknown') {
    reply += `*Language:* ${scanResult.detectedLanguage}\n`;
  }

  if (scanResult.explanations?.length) {
    reply += `\n*Analysis:*\n`;
    for (const exp of scanResult.explanations.slice(0, 4)) {
      reply += `- ${exp}\n`;
    }
  }

  if (Array.isArray(scanResult.urlAnalysis) && scanResult.urlAnalysis.length > 0) {
    const primaryUrl = scanResult.urlAnalysis[0];
    const domain = primaryUrl.domain || primaryUrl.url || 'Link';
    const rep = String(primaryUrl.reputationStatus || 'unverified').toUpperCase();
    reply += `\n*Link Check:* ${domain} (${rep})`;
    if (primaryUrl.webpage?.title) {
      reply += ` — ${String(primaryUrl.webpage.title).slice(0, 80)}`;
    }
    reply += '\n';
  }

  const ragStatus = scanResult.engineBreakdown?.rag?.evidenceStatus;
  const ragTop = scanResult.engineBreakdown?.rag?.retrievedEvidence?.[0];
  if (ragStatus === 'contradicts_official_advisory' && ragTop?.source_organization) {
    reply += `\n*Official Advisory:* Contradicts ${ragTop.source_organization} guidelines.\n`;
  }

  if (scanResult.piiRedacted) {
    reply += `\n_Privacy: Sensitive OTP/PIN digits were redacted automatically._`;
  }

  const trimmed = reply.trim();
  return trimmed.length > 1500 ? `${trimmed.slice(0, 1497)}...` : trimmed;
}

export function createWhatsAppService(
  env,
  {
    scanService,
    transcriptionService,
    httpClient = axios,
    twilioClient = null,
    dnsLookup = undefined,
  }
) {
  const getTwilioClient = () => {
    if (twilioClient) return twilioClient;
    if (!env.TWILIO_ACCOUNT_SID || !env.TWILIO_AUTH_TOKEN) {
      throw new AppError('Twilio REST credentials not configured', 503, 'TWILIO_UNCONFIGURED');
    }
    return twilio(env.TWILIO_ACCOUNT_SID, env.TWILIO_AUTH_TOKEN);
  };

  async function downloadAuthenticatedTwilioMedia(mediaUrl) {
    let parsed;
    try {
      parsed = new URL(mediaUrl);
    } catch {
      throw new AppError('Invalid Twilio media URL', 400, 'INVALID_MEDIA_URL');
    }

    // Strict SSRF check: only allow HTTPS Twilio API media origins (exact domain boundary)
    if (
      parsed.protocol !== 'https:' ||
      !isAllowedHostSuffix(parsed.hostname, ['twilio.com'])
    ) {
      throw new AppError('Untrusted Twilio media origin', 403, 'UNTRUSTED_MEDIA_ORIGIN');
    }

    if (!env.TWILIO_ACCOUNT_SID || !env.TWILIO_AUTH_TOKEN) {
      throw new AppError('Twilio credentials missing for media download', 503, 'TWILIO_UNCONFIGURED');
    }

    const authHeader = Buffer.from(
      `${env.TWILIO_ACCOUNT_SID}:${env.TWILIO_AUTH_TOKEN}`
    ).toString('base64');

    const maxBytes = env.MAX_AUDIO_SIZE_MB * 1024 * 1024;
    const timeoutMs = env.URL_CHECK_TIMEOUT_MS * 3;

    let response = await httpClient.get(parsed.toString(), {
      responseType: 'arraybuffer',
      maxRedirects: 0,
      timeout: timeoutMs,
      maxContentLength: maxBytes,
      headers: { Authorization: `Basic ${authHeader}` },
      validateStatus: (status) => status >= 200 && status < 400,
    });

    const statusCode = response?.status ?? 200;
    const redirectLocation = response?.headers?.location;
    if (statusCode >= 300 && statusCode < 400 && redirectLocation) {
      const redirectedUrl = new URL(redirectLocation, parsed.toString());
      if (
        redirectedUrl.protocol !== 'https:' ||
        !isAllowedHostSuffix(redirectedUrl.hostname, ALLOWED_CDN_SUFFIXES)
      ) {
        throw new AppError('Untrusted Twilio media redirect target', 403, 'UNTRUSTED_MEDIA_ORIGIN');
      }
      await validateAndPinDestination(redirectedUrl.toString(), dnsLookup);

      // Never forward Twilio Basic auth credentials to CDN/S3 redirect targets
      response = await httpClient.get(redirectedUrl.toString(), {
        responseType: 'arraybuffer',
        maxRedirects: 0,
        timeout: timeoutMs,
        maxContentLength: maxBytes,
        validateStatus: (status) => status >= 200 && status < 300,
      });
    }

    const uploadDir = path.join(os.tmpdir(), 'bhasha-verify-uploads');
    await fs.mkdir(uploadDir, { recursive: true });
    const tempPath = path.join(uploadDir, `tw_${crypto.randomUUID()}.tmp`);
    await fs.writeFile(tempPath, Buffer.from(response.data));
    return tempPath;
  }

  async function sendWhatsAppReply(to, bodyText) {
    if (!twilioClient && !env.TWILIO_WHATSAPP_FROM) {
      throw new AppError('TWILIO_WHATSAPP_FROM not configured', 503, 'TWILIO_UNCONFIGURED');
    }
    const client = getTwilioClient();
    await client.messages.create({
      from: env.TWILIO_WHATSAPP_FROM,
      to,
      body: bodyText,
    });
  }

  /**
   * Registers MessageSid atomically to prevent duplicate webhook processing.
   * Returns false if MessageSid was already seen.
   */
  async function claimWebhookEvent(messageSid) {
    try {
      await WebhookEvent.create({
        messageSid,
        provider: 'twilio_whatsapp',
        status: 'accepted',
      });
      return true;
    } catch (error) {
      if (error?.code === 11000) {
        return false;
      }
      throw error;
    }
  }

  async function processIncomingMessageAsync(payload) {
    const { MessageSid, From, Body = '', NumMedia = '0', MediaUrl0, MediaContentType0 } = payload;
    let tempAudioPath = null;

    try {
      await WebhookEvent.updateOne(
        { messageSid: MessageSid },
        { $set: { status: 'processing' } }
      );

      const mediaCount = Number(NumMedia) || 0;
      let textToAnalyze = String(Body || '').trim();
      let source = 'whatsapp_text';
      let transcriptionText = null;
      let transcriptionMeta = null;
      let skippedMediaNote = '';

      if (mediaCount > 0 && MediaUrl0) {
        const mediaMime = String(MediaContentType0 || '')
          .toLowerCase()
          .split(';')[0]
          .trim();
        if (!ALLOWED_TWILIO_MEDIA_TYPES.has(mediaMime)) {
          if (!textToAnalyze) {
            await sendWhatsAppReply(
              From,
              'Unsupported media type. Please send a text message or voice note (OGG/MP3/WAV/M4A).'
            );
            await WebhookEvent.updateOne(
              { messageSid: MessageSid },
              { $set: { status: 'completed' } }
            );
            return;
          }
          skippedMediaNote =
            '\n\n_Note: Attachment type is unsupported; analyzed the message text only._';
        } else {
          tempAudioPath = await downloadAuthenticatedTwilioMedia(MediaUrl0);
          const detected = await verifyAudioMagicBytes(tempAudioPath);
          const transResult = await transcriptionService.transcribe(tempAudioPath, detected.mime);

          transcriptionText = transResult.text;
          transcriptionMeta = transResult;
          textToAnalyze = transResult.text;
          source = 'whatsapp_audio';
        }
      }

      if (!textToAnalyze) {
        await sendWhatsAppReply(
          From,
          'Welcome to Bhasha-Verify! Forward any suspicious message, link, or voice note to scan it.'
        );
        await WebhookEvent.updateOne({ messageSid: MessageSid }, { $set: { status: 'completed' } });
        return;
      }

      const scanResult = await scanService.executeScanPipeline({
        message: textToAnalyze,
        source,
        userId: null,
        transcription: transcriptionText,
        transcriptionMeta,
      });

      const replyBody = `${formatWhatsAppReply(scanResult)}${skippedMediaNote}`.slice(0, 1500);
      await sendWhatsAppReply(From, replyBody);
      await WebhookEvent.updateOne(
        { messageSid: MessageSid },
        { $set: { status: 'completed' } }
      );
    } catch (error) {
      logger.error('Async WhatsApp processing failed', {
        messageSid: MessageSid,
        error: error.message,
      });
      await WebhookEvent.updateOne(
        { messageSid: MessageSid },
        { $set: { status: 'failed' } }
      );
      try {
        if (From && (twilioClient || (env.TWILIO_ACCOUNT_SID && env.TWILIO_AUTH_TOKEN && env.TWILIO_WHATSAPP_FROM))) {
          await sendWhatsAppReply(
            From,
            'Bhasha-Verify could not complete the scan right now. Please try again later.'
          );
        }
      } catch {
        // Ignore secondary reply failure
      }
    } finally {
      await cleanupTempFile(tempAudioPath);
    }
  }

  function getWhatsAppStatus() {
    const twilioConfigured = Boolean(env.TWILIO_ACCOUNT_SID && env.TWILIO_AUTH_TOKEN);
    const whatsappFromConfigured = Boolean(env.TWILIO_WHATSAPP_FROM);
    const webhookUrlConfigured = Boolean(env.TWILIO_WEBHOOK_URL);

    return {
      twilioConfigured,
      whatsappFromConfigured,
      webhookUrlConfigured,
      signatureValidationEnabled: Boolean(env.twilioValidateSignature),
      readyForLiveTwilio:
        twilioConfigured && whatsappFromConfigured && webhookUrlConfigured,
      webhookPath: '/api/webhooks/whatsapp',
      legacyWebhookPath: '/api/webhook/whatsapp',
    };
  }

  async function simulateWhatsAppScan({ message, userId }) {
    const scanResult = await scanService.executeScanPipeline({
      message,
      source: 'whatsapp_text',
      userId,
    });
    return {
      reply: formatWhatsAppReply(scanResult),
      scan: scanResult,
    };
  }

  return {
    claimWebhookEvent,
    processIncomingMessageAsync,
    getWhatsAppStatus,
    simulateWhatsAppScan,
  };
}
