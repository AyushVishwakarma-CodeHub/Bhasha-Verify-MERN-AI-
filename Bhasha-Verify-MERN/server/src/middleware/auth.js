import jwt from 'jsonwebtoken';
import { User } from '../models/User.js';
import { AppError } from '../utils/AppError.js';

/**
 * Factory creating JWT verification and RBAC authorization middlewares.
 */
export function createAuthMiddleware(env) {
  const requireAuth = async (req, _res, next) => {
    try {
      const authHeader = req.get('authorization');
      if (!authHeader || !authHeader.startsWith('Bearer ')) {
        return next(new AppError('Authentication required', 401, 'UNAUTHORIZED'));
      }

      const token = authHeader.slice(7).trim();
      if (!token) {
        return next(new AppError('Authentication required', 401, 'UNAUTHORIZED'));
      }

      let decoded;
      try {
        decoded = jwt.verify(token, env.JWT_ACCESS_SECRET, {
          algorithms: ['HS256'],
          issuer: env.JWT_ISSUER,
          audience: env.JWT_AUDIENCE,
        });
      } catch {
        return next(new AppError('Invalid or expired access token', 401, 'INVALID_TOKEN'));
      }

      if (decoded.type !== 'access' || !decoded.sub) {
        return next(new AppError('Invalid token type', 401, 'INVALID_TOKEN'));
      }

      const user = await User.findById(decoded.sub);
      if (!user) {
        return next(new AppError('User account not found', 401, 'UNAUTHORIZED'));
      }

      if (user.accountStatus === 'suspended') {
        return next(new AppError('Account is suspended', 403, 'ACCOUNT_SUSPENDED'));
      }

      req.user = user;
      return next();
    } catch (error) {
      return next(error);
    }
  };

  const requireAdmin = (req, _res, next) => {
    if (!req.user) {
      return next(new AppError('Authentication required', 401, 'UNAUTHORIZED'));
    }
    if (req.user.role !== 'admin') {
      return next(new AppError('Administrator access required', 403, 'FORBIDDEN'));
    }
    return next();
  };

  return { requireAuth, requireAdmin };
}

