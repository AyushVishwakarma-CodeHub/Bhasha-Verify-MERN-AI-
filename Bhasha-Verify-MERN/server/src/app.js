import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import {
  noSqlSanitize,
  createCsrfProtection,
  createRateLimiters,
  validateRequest,
} from './middleware/security.js';
import { createAuthMiddleware } from './middleware/auth.js';
import { createAudioUploadMiddleware } from './middleware/upload.js';
import { notFoundHandler, createErrorHandler } from './middleware/errorHandler.js';
import { createAuthRouter } from './routes/authRoutes.js';
import { createUserRouter } from './routes/userRoutes.js';
import { createAdminRouter } from './routes/adminRoutes.js';
import { createScanRouter } from './routes/scanRoutes.js';
import { createWebhookRouter } from './routes/webhookRoutes.js';
import { createResearchRouter } from './routes/researchRoutes.js';
import { createLlmService } from './services/llmService.js';
import { createUrlSecurityService } from './services/urlSecurityService.js';
import { createTranscriptionService } from './services/transcriptionService.js';
import { createScanService } from './services/scanService.js';
import { createRagEngine } from './services/engines/ragEngine.js';
import {
  createTwilioSignatureMiddleware,
  createWhatsAppService,
} from './services/whatsappService.js';
import { createScanController } from './controllers/scanController.js';
import { createWebhookController } from './controllers/webhookController.js';
import { analyticsQuerySchema } from './validators/schemas.js';

/**
 * Creates a configured Express application instance.
 * Dependency injection supports isolated testing without live network calls.
 */
export function createApp(
  env,
  {
    googleClient = null,
    geminiClient = null,
    groqClient = null,
    httpClient = undefined,
    httpRequest = undefined,
    urlFetchService = null,
    dnsLookup = undefined,
    twilioClient = null,
    validateTwilioSignatureFn = undefined,
    mlEngine = null,
    ragEngine = null,
    scheduleAsync = undefined,
  } = {}
) {
  const app = express();

  app.set('trust proxy', 1);
  app.disable('x-powered-by');

  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: ["'self'"],
          objectSrc: ["'none'"],
          upgradeInsecureRequests: env.isProduction ? [] : null,
        },
      },
      crossOriginResourcePolicy: { policy: 'cross-origin' },
    })
  );

  app.use(
    cors({
      origin: (origin, callback) => {
        if (!origin) return callback(null, true);
        if (env.allowedOrigins.includes(origin)) {
          return callback(null, true);
        }
        return callback(new Error('Origin not allowed by CORS'));
      },
      credentials: true,
      methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
      allowedHeaders: ['Content-Type', 'Authorization', 'X-CSRF-Token'],
    })
  );

  app.use(express.json({ limit: '100kb' }));
  app.use(express.urlencoded({ extended: false, limit: '100kb' }));
  app.use(cookieParser());
  app.use(noSqlSanitize);

  const { authLimiter, apiLimiter } = createRateLimiters(env);
  const csrfProtection = createCsrfProtection(env);
  const { requireAuth, requireAdmin } = createAuthMiddleware(env);
  const uploadAudio = createAudioUploadMiddleware(env);

  const llmService = createLlmService(env, { geminiClient, groqClient });
  const urlSecurityService = createUrlSecurityService(env, {
    httpClient,
    httpRequest,
    urlFetchService,
    dnsLookup,
  });
  const transcriptionService = createTranscriptionService(env, {
    httpClient,
    groqClient,
  });
  const scanService = createScanService(env, {
    llmService,
    urlSecurityService,
    mlEngine,
    ragEngine: ragEngine || createRagEngine(env, { geminiClient }),
  });
  const scanController = createScanController({
    scanService,
    transcriptionService,
  });

  const verifyTwilioSignature = createTwilioSignatureMiddleware(env, {
    validateSignatureFn: validateTwilioSignatureFn,
  });
  const whatsappService = createWhatsAppService(env, {
    scanService,
    transcriptionService,
    httpClient,
    twilioClient,
    dnsLookup,
  });
  const webhookController = createWebhookController({
    whatsappService,
    scheduleAsync,
  });

  app.get('/api/health', (_req, res) => {
    res.status(200).json({
      success: true,
      status: 'ok',
      service: 'bhasha-verify-server',
    });
  });

  app.use('/api', apiLimiter);
  app.use(
    '/api/auth',
    createAuthRouter({
      env,
      requireAuth,
      authLimiter,
      csrfProtection,
      googleClient,
    })
  );
  app.use('/api/user', createUserRouter({ requireAuth }));
  app.use('/api/admin', createAdminRouter({ requireAuth, requireAdmin }));
  app.use(
    '/api/scans',
    createScanRouter({ requireAuth, uploadAudio, scanController })
  );
  app.get(
    '/api/analytics',
    requireAuth,
    validateRequest({ query: analyticsQuerySchema }),
    scanController.getAnalytics
  );
  const webhookRouter = createWebhookRouter({
    verifyTwilioSignature,
    requireAuth,
    webhookController,
  });
  app.use('/api/webhooks', webhookRouter);
  // Legacy PHP path compatibility for existing Twilio sandbox webhook configs
  app.use('/api/webhook', webhookRouter);
  app.use(
    '/api/research',
    createResearchRouter({ env, requireAuth, requireAdmin })
  );

  app.use(notFoundHandler);
  app.use(createErrorHandler(env));

  return app;
}
