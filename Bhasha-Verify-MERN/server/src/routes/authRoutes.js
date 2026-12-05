import { Router } from 'express';
import { createAuthController } from '../controllers/authController.js';
import { validateRequest } from '../middleware/security.js';
import {
  registerSchema,
  loginSchema,
  googleAuthSchema,
} from '../validators/schemas.js';

export function createAuthRouter({
  env,
  requireAuth,
  authLimiter,
  csrfProtection,
  googleClient = null,
}) {
  const router = Router();
  const controller = createAuthController(env, { googleClient });

  router.post(
    '/register',
    authLimiter,
    validateRequest({ body: registerSchema }),
    controller.register
  );

  router.post(
    '/login',
    authLimiter,
    validateRequest({ body: loginSchema }),
    controller.login
  );

  router.post(
    '/google',
    authLimiter,
    validateRequest({ body: googleAuthSchema }),
    controller.googleLogin
  );

  router.post('/refresh', authLimiter, csrfProtection, controller.refresh);
  router.post('/logout', csrfProtection, controller.logout);
  router.get('/me', requireAuth, controller.me);

  return router;
}

