import crypto from 'node:crypto';
import { Router } from 'express';
import { ExperimentLog } from '../models/ExperimentLog.js';
import { AppError } from '../utils/AppError.js';
import { z } from 'zod';
import { validateRequest } from '../middleware/security.js';

const createExperimentLogSchema = z
  .object({
    experimentId: z.string().trim().min(1).max(120),
    runName: z.string().trim().max(160).optional().default(''),
    detectionMethod: z.enum(['rule_based', 'ml', 'llm', 'rag', 'hybrid']),
    modelVersion: z.union([z.string(), z.record(z.string(), z.unknown())]),
    datasetVersion: z.string().trim().min(1).max(120),
    inputLanguage: z.string().trim().max(32).optional().default('all'),
    evaluationMetrics: z.record(z.string(), z.unknown()),
    sampleCount: z.coerce.number().int().min(0).default(0),
  })
  .strict();

export function createResearchRouter({ env, requireAuth, requireAdmin }) {
  const router = Router();

  const requireAdminOrInternalSecret = async (req, res, next) => {
    const internalHeader = req.get('x-internal-secret');
    if (
      internalHeader &&
      env.AI_SERVICE_SHARED_SECRET &&
      internalHeader.length === env.AI_SERVICE_SHARED_SECRET.length &&
      crypto.timingSafeEqual(
        Buffer.from(internalHeader),
        Buffer.from(env.AI_SERVICE_SHARED_SECRET)
      )
    ) {
      return next();
    }

    return requireAuth(req, res, (err) => {
      if (err) return next(err);
      return requireAdmin(req, res, next);
    });
  };

  router.post(
    '/experiments',
    requireAdminOrInternalSecret,
    validateRequest({ body: createExperimentLogSchema }),
    async (req, res, next) => {
      try {
        const doc = await ExperimentLog.create({
          ...req.body,
          recordedAt: new Date(),
        });
        res.status(201).json({ success: true, experiment: doc.toJSON() });
      } catch (error) {
        next(error);
      }
    }
  );

  router.get(
    '/experiments',
    requireAuth,
    requireAdmin,
    async (req, res, next) => {
      try {
        const filter = req.query.experimentId
          ? { experimentId: String(req.query.experimentId) }
          : {};
        const logs = await ExperimentLog.find(filter)
          .sort({ recordedAt: -1 })
          .limit(100)
          .lean();
        res.status(200).json({ success: true, experiments: logs });
      } catch (error) {
        next(error);
      }
    }
  );

  router.use((_req, _res, next) => {
    next(new AppError('Research endpoint not found', 404, 'NOT_FOUND'));
  });

  return router;
}

