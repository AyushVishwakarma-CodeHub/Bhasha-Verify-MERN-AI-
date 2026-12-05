import { Router } from 'express';
import { validateRequest } from '../middleware/security.js';
import { scanTextSchema, twilioWebhookSchema } from '../validators/schemas.js';

export function createWebhookRouter({
  verifyTwilioSignature,
  requireAuth,
  webhookController,
}) {
  const router = Router();

  router.get('/whatsapp/status', webhookController.getWhatsAppStatus);

  router.post(
    '/whatsapp/simulate',
    requireAuth,
    validateRequest({ body: scanTextSchema }),
    webhookController.simulateWhatsAppMessage
  );

  router.post(
    '/whatsapp',
    verifyTwilioSignature,
    validateRequest({ body: twilioWebhookSchema }),
    webhookController.handleTwilioWhatsApp
  );

  return router;
}
