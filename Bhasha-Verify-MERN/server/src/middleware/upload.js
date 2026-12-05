import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import multer from 'multer';
import { fileTypeFromFile } from 'file-type';
import { AppError } from '../utils/AppError.js';

const UPLOAD_ROOT = path.join(os.tmpdir(), 'bhasha-verify-uploads');

const ALLOWED_AUDIO_MIMES = new Set([
  'audio/mpeg',
  'audio/mp3',
  'audio/wav',
  'audio/x-wav',
  'audio/vnd.wave',
  'audio/mp4',
  'audio/x-m4a',
  'audio/m4a',
  'audio/ogg',
  'application/ogg',
  'audio/webm',
  'video/webm', // browsers sometimes wrap Opus audio inside WebM container
  'audio/flac',
  'audio/aac',
]);

/**
 * Deletes temporary upload artifacts safely without throwing on missing files.
 */
export async function cleanupTempFile(filePath) {
  if (!filePath) return;
  try {
    await fs.unlink(filePath);
  } catch {
    // File already removed or nonexistent
  }
}

/**
 * Validates actual binary file signature using magic bytes (not client MIME headers).
 */
export async function verifyAudioMagicBytes(filePath) {
  const detected = await fileTypeFromFile(filePath);
  if (!detected || !ALLOWED_AUDIO_MIMES.has(detected.mime)) {
    throw new AppError(
      'Uploaded file failed audio magic-byte verification',
      400,
      'INVALID_AUDIO_FILE'
    );
  }
  return detected;
}

/**
 * Creates Multer 2.x audio upload middleware with randomized temp paths and strict size limits.
 */
export function createAudioUploadMiddleware(env) {
  const maxBytes = env.MAX_AUDIO_SIZE_MB * 1024 * 1024;

  const storage = multer.diskStorage({
    destination: async (_req, _file, cb) => {
      try {
        await fs.mkdir(UPLOAD_ROOT, { recursive: true });
        cb(null, UPLOAD_ROOT);
      } catch (err) {
        cb(err);
      }
    },
    filename: (_req, _file, cb) => {
      cb(null, `bv_${crypto.randomUUID()}.tmp`);
    },
  });

  const upload = multer({
    storage,
    limits: {
      fileSize: maxBytes,
      files: 1,
    },
    fileFilter: (_req, file, cb) => {
      const mime = String(file.mimetype || '')
        .split(';')[0]
        .trim()
        .toLowerCase();
      if (!ALLOWED_AUDIO_MIMES.has(mime)) {
        return cb(
          new AppError(
            'Unsupported audio MIME type',
            400,
            'UNSUPPORTED_AUDIO_MIME'
          )
        );
      }
      return cb(null, true);
    },
  });

  return (req, res, next) => {
    upload.single('audio')(req, res, (err) => {
      if (!err) return next();
      if (err instanceof multer.MulterError && err.code === 'LIMIT_FILE_SIZE') {
        return next(
          new AppError(
            `Audio file exceeds maximum size of ${env.MAX_AUDIO_SIZE_MB}MB`,
            413,
            'FILE_TOO_LARGE'
          )
        );
      }
      if (err instanceof AppError) return next(err);
      return next(new AppError(err.message || 'File upload failed', 400, 'UPLOAD_ERROR'));
    });
  };
}

