import { Router } from 'express';
import { adminController } from '../controllers/adminController.js';
import { validateRequest } from '../middleware/security.js';
import {
  deleteUserSchema,
  deletionRequestsQuerySchema,
} from '../validators/schemas.js';

export function createAdminRouter({ requireAuth, requireAdmin }) {
  const router = Router();

  router.use(requireAuth, requireAdmin);

  router.get('/users', adminController.getUsers);

  router.get(
    '/deletion-requests',
    validateRequest({ query: deletionRequestsQuerySchema }),
    adminController.getDeletionRequests
  );

  router.post(
    '/delete-user',
    validateRequest({ body: deleteUserSchema }),
    adminController.deleteUser
  );

  return router;
}

