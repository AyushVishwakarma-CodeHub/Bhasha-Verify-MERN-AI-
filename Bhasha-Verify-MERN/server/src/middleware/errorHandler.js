import { AppError } from '../utils/AppError.js';
import { logger } from '../utils/logger.js';

export function notFoundHandler(req, _res, next) {
  next(new AppError(`Route not found: ${req.method} ${req.originalUrl}`, 404, 'NOT_FOUND'));
}

export function createErrorHandler(env) {
  return (err, req, res, _next) => {
    let statusCode = err.statusCode || 500;
    let code = err.code || 'INTERNAL_ERROR';
    let message = err.message || 'An unexpected error occurred';
    let details = err.details || null;

    if (err.name === 'ValidationError') {
      statusCode = 400;
      code = 'VALIDATION_ERROR';
      message = 'Database validation failed';
    } else if (err.name === 'CastError') {
      statusCode = 400;
      code = 'INVALID_ID';
      message = 'Invalid identifier format';
    } else if (err.code === 11000) {
      statusCode = 409;
      code = 'DUPLICATE_RESOURCE';
      message = 'A record with these unique fields already exists';
    } else if (err.message === 'Origin not allowed by CORS') {
      statusCode = 403;
      code = 'CORS_FORBIDDEN';
    }

    if (statusCode >= 500) {
      logger.error('Unhandled server error', {
        path: req.originalUrl,
        method: req.method,
        error: err.message,
      });
      if (env.isProduction) {
        message = 'Internal server error';
      }
    }

    const payload = {
      success: false,
      error: {
        code,
        message,
        ...(details ? { details } : {}),
      },
    };

    res.status(statusCode).json(payload);
  };
}

