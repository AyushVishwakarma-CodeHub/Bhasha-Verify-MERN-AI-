import crypto from 'node:crypto';
import rateLimit from 'express-rate-limit';
import { AppError } from '../utils/AppError.js';

/**
 * Recursively checks incoming objects for MongoDB operator injection ($ or dot keys).
 */
function containsUnsafeKeys(value) {
  if (value === null || value === undefined) return false;
  if (Array.isArray(value)) return value.some(containsUnsafeKeys);
  if (typeof value !== 'object') return false;

  for (const [key, nested] of Object.entries(value)) {
    if (key.startsWith('$') || key.includes('.')) {
      return true;
    }
    if (containsUnsafeKeys(nested)) {
      return true;
    }
  }
  return false;
}

/**
 * Rejects payloads or query/route params containing NoSQL operator keys.
 */
export function noSqlSanitize(req, _res, next) {
  if (
    containsUnsafeKeys(req.body) ||
    containsUnsafeKeys(req.query) ||
    containsUnsafeKeys(req.params)
  ) {
    return next(
      new AppError('Invalid request parameters detected', 400, 'UNSAFE_INPUT')
    );
  }
  return next();
}

/**
 * Validates request body, query, and params against Zod schemas.
 */
export function validateRequest({ body, query, params } = {}) {
  return (req, _res, next) => {
    try {
      if (body) {
        const result = body.safeParse(req.body);
        if (!result.success) {
          return next(
            new AppError(
              'Validation failed',
              400,
              'VALIDATION_ERROR',
              result.error.issues.map((i) => ({
                field: i.path.join('.'),
                message: i.message,
              }))
            )
          );
        }
        req.body = result.data;
      }

      if (query) {
        const result = query.safeParse(req.query);
        if (!result.success) {
          return next(
            new AppError(
              'Invalid query parameters',
              400,
              'VALIDATION_ERROR',
              result.error.issues.map((i) => ({
                field: i.path.join('.'),
                message: i.message,
              }))
            )
          );
        }
        req.validatedQuery = result.data;
      }

      if (params) {
        const result = params.safeParse(req.params);
        if (!result.success) {
          return next(
            new AppError(
              'Invalid route parameters',
              400,
              'VALIDATION_ERROR',
              result.error.issues.map((i) => ({
                field: i.path.join('.'),
                message: i.message,
              }))
            )
          );
        }
        req.params = result.data;
      }

      return next();
    } catch (error) {
      return next(error);
    }
  };
}

/**
 * Enforces double-submit CSRF cookie verification and Origin checks
 * for cookie-authenticated state-changing endpoints (/refresh, /logout).
 */
export function createCsrfProtection(env) {
  return (req, _res, next) => {
    const origin = req.get('origin');
    if (origin && !env.allowedOrigins.includes(origin)) {
      return next(new AppError('Invalid request origin', 403, 'CSRF_ORIGIN_MISMATCH'));
    }

    const cookieToken = req.cookies?.csrf_token;
    const headerToken = req.get('x-csrf-token');

    if (!cookieToken || !headerToken) {
      return next(new AppError('Missing CSRF token', 403, 'CSRF_TOKEN_MISSING'));
    }

    const cookieBuf = Buffer.from(String(cookieToken));
    const headerBuf = Buffer.from(String(headerToken));

    if (
      cookieBuf.length !== headerBuf.length ||
      !crypto.timingSafeEqual(cookieBuf, headerBuf)
    ) {
      return next(new AppError('Invalid CSRF token', 403, 'CSRF_TOKEN_INVALID'));
    }

    return next();
  };
}

/**
 * Builds tiered Express rate limiters for auth and general API routes.
 */
export function createRateLimiters(env) {
  const authLimiter = rateLimit({
    windowMs: env.AUTH_RATE_LIMIT_WINDOW_MS,
    max: env.AUTH_RATE_LIMIT_MAX,
    standardHeaders: true,
    legacyHeaders: false,
    message: {
      success: false,
      error: {
        code: 'RATE_LIMIT_EXCEEDED',
        message: 'Too many authentication attempts. Please try again later.',
      },
    },
  });

  const apiLimiter = rateLimit({
    windowMs: env.API_RATE_LIMIT_WINDOW_MS,
    max: env.API_RATE_LIMIT_MAX,
    standardHeaders: true,
    legacyHeaders: false,
    message: {
      success: false,
      error: {
        code: 'RATE_LIMIT_EXCEEDED',
        message: 'Too many requests. Please slow down.',
      },
    },
  });

  return { authLimiter, apiLimiter };
}

