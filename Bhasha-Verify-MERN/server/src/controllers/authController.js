import {
  registerLocalUser,
  loginLocalUser,
  rotateRefreshSession,
  logoutSession,
  authenticateGoogleUser,
} from '../services/authService.js';

const REFRESH_COOKIE_NAME = 'refresh_token';
const CSRF_COOKIE_NAME = 'csrf_token';
const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

function setSessionCookies(res, refreshToken, csrfToken, env) {
  const baseOptions = {
    secure: env.cookieSecure,
    sameSite: env.cookieSameSite,
    path: '/api/auth',
    maxAge: SEVEN_DAYS_MS,
  };

  res.cookie(REFRESH_COOKIE_NAME, refreshToken, {
    ...baseOptions,
    httpOnly: true,
  });

  res.cookie(CSRF_COOKIE_NAME, csrfToken, {
    ...baseOptions,
    httpOnly: false,
  });
}

function clearSessionCookies(res, env) {
  const clearOptions = {
    secure: env.cookieSecure,
    sameSite: env.cookieSameSite,
    path: '/api/auth',
  };

  res.clearCookie(REFRESH_COOKIE_NAME, { ...clearOptions, httpOnly: true });
  res.clearCookie(CSRF_COOKIE_NAME, { ...clearOptions, httpOnly: false });
}

export function createAuthController(env, { googleClient = null } = {}) {
  return {
    register: async (req, res, next) => {
      try {
        const session = await registerLocalUser(req.body, env);
        setSessionCookies(res, session.refreshToken, session.csrfToken, env);
        res.status(201).json({
          success: true,
          accessToken: session.accessToken,
          csrfToken: session.csrfToken,
          user: session.user,
        });
      } catch (error) {
        next(error);
      }
    },

    login: async (req, res, next) => {
      try {
        const session = await loginLocalUser(req.body, env);
        setSessionCookies(res, session.refreshToken, session.csrfToken, env);
        res.status(200).json({
          success: true,
          accessToken: session.accessToken,
          csrfToken: session.csrfToken,
          user: session.user,
        });
      } catch (error) {
        next(error);
      }
    },

    refresh: async (req, res, next) => {
      try {
        const rawRefreshToken = req.cookies?.[REFRESH_COOKIE_NAME];
        const session = await rotateRefreshSession(rawRefreshToken, env);
        setSessionCookies(res, session.refreshToken, session.csrfToken, env);
        res.status(200).json({
          success: true,
          accessToken: session.accessToken,
          csrfToken: session.csrfToken,
          user: session.user,
        });
      } catch (error) {
        clearSessionCookies(res, env);
        next(error);
      }
    },

    logout: async (req, res, next) => {
      try {
        const rawRefreshToken = req.cookies?.[REFRESH_COOKIE_NAME];
        await logoutSession(rawRefreshToken, env);
        clearSessionCookies(res, env);
        res.status(200).json({
          success: true,
          message: 'Logged out successfully',
        });
      } catch (error) {
        next(error);
      }
    },

    googleLogin: async (req, res, next) => {
      try {
        const session = await authenticateGoogleUser(
          req.body.idToken,
          env,
          googleClient
        );
        setSessionCookies(res, session.refreshToken, session.csrfToken, env);
        res.status(200).json({
          success: true,
          accessToken: session.accessToken,
          csrfToken: session.csrfToken,
          user: session.user,
        });
      } catch (error) {
        next(error);
      }
    },

    me: async (req, res) => {
      res.status(200).json({
        success: true,
        user: req.user.toJSON(),
      });
    },
  };
}

