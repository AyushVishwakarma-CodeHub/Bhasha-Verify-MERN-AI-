import { Router } from 'express';
import { validateRequest } from '../middleware/security.js';
import {
  scanTextSchema,
  scanHistoryQuerySchema,
} from '../validators/schemas.js';

export function createScanRouter({
  requireAuth,
  uploadAudio,
  scanController,
}) {
  const router = Router();

  router.use(requireAuth);

  router.post(
    '/text',
    validateRequest({ body: scanTextSchema }),
    scanController.scanText
  );

  router.post('/audio', uploadAudio, scanController.scanAudio);

  router.get(
    '/',
    validateRequest({ query: scanHistoryQuerySchema }),
    scanController.getHistory
  );

  router.get('/:id', scanController.getById);

  return router;
}

