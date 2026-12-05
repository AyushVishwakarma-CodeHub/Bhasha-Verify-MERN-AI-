import mongoose from 'mongoose';
import { logger } from '../utils/logger.js';

/**
 * Redacts userinfo credentials from MongoDB URIs before emitting any log output.
 */
export function redactMongoUriCredentials(text) {
  return String(text || '').replace(
    /(mongodb(?:\+srv)?:\/\/)([^/@\s]+@)/gi,
    '$1[REDACTED]@'
  );
}

/**
 * Determines whether TLS must be enforced based on environment and URI.
 * Enforces TLS verification on all non-test remote MongoDB URIs.
 */
function resolveMongooseOptions(env) {
  const isLocalUri =
    env.MONGODB_URI.startsWith('mongodb://127.0.0.1') ||
    env.MONGODB_URI.startsWith('mongodb://localhost');

  if (env.isProduction && !isLocalUri && env.MONGODB_TLS === 'false') {
    throw new Error(
      'MONGODB_TLS cannot be disabled on remote MongoDB URIs in production'
    );
  }

  const enforceTls =
    env.MONGODB_TLS !== undefined
      ? env.MONGODB_TLS === 'true'
      : !(env.isTest && isLocalUri);

  const options = {
    serverSelectionTimeoutMS: env.MONGODB_SERVER_SELECTION_TIMEOUT_MS,
    autoIndex: !env.isProduction,
    autoCreate: !env.isProduction,
  };

  if (enforceTls) {
    options.tls = true;
    options.tlsAllowInvalidCertificates = false;
    options.tlsAllowInvalidHostnames = false;
  }

  return options;
}

/**
 * Connects to MongoDB via Mongoose with TLS verification and fail-fast handling.
 */
export async function connectDatabase(env) {
  const options = resolveMongooseOptions(env);

  mongoose.set('strictQuery', true);
  mongoose.set('sanitizeFilter', true);

  try {
    await mongoose.connect(env.MONGODB_URI, options);
    logger.info('MongoDB connected successfully', {
      tlsEnforced: Boolean(options.tls),
      host: mongoose.connection.host,
    });
    return mongoose.connection;
  } catch (error) {
    logger.error('MongoDB connection failed', {
      error: redactMongoUriCredentials(error.message),
    });
    throw error;
  }
}

/**
 * Closes the active Mongoose connection gracefully.
 */
export async function disconnectDatabase() {
  if (mongoose.connection.readyState !== 0) {
    await mongoose.connection.close(false);
    logger.info('MongoDB connection closed gracefully');
  }
}

/**
 * Registers OS signal handlers for clean server + database shutdown.
 */
export function registerGracefulShutdown(server) {
  let shuttingDown = false;

  const shutdown = async (signal) => {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info('Received shutdown signal, closing resources', { signal });

    try {
      if (server) {
        await new Promise((resolve, reject) => {
          server.close((err) => (err ? reject(err) : resolve()));
        });
      }
      await disconnectDatabase();
      process.exit(0);
    } catch (error) {
      logger.error('Error during graceful shutdown', { error: error.message });
      process.exit(1);
    }
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

