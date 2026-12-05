import { Router } from 'express';
import { userController } from '../controllers/userController.js';
import { validateRequest } from '../middleware/security.js';
import { requestDeleteSchema } from '../validators/schemas.js';

export function createUserRouter({ requireAuth }) {
  const router = Router();

  router.post(
    '/request-delete',
    requireAuth,
    validateRequest({ body: requestDeleteSchema }),
    userController.requestDelete
  );

  return router;
}

