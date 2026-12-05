import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { OAuth2Client } from 'google-auth-library';
import { User } from '../models/User.js';
import { AppError } from '../utils/AppError.js';

const MAX_ACTIVE_REFRESH_TOKENS = 10;
const REFRESH_TTL_MS = 7 * 24 * 60 * 60 * 1000;

function hashToken(token) {
  return crypto.createHash('sha256').update(token).digest('hex');
}

function generateCsrfToken() {
  return crypto.randomBytes(32).toString('hex');
}

function signAccessToken(user, env) {
  return jwt.sign(
    {
      sub: user._id.toString(),
      email: user.email,
      role: user.role,
      type: 'access',
    },
    env.JWT_ACCESS_SECRET,
    {
      algorithm: 'HS256',
      expiresIn: env.JWT_ACCESS_EXPIRES_IN,
      issuer: env.JWT_ISSUER,
      audience: env.JWT_AUDIENCE,
      jwtid: crypto.randomUUID(),
    }
  );
}

function signRefreshToken(user, env) {
  const jti = crypto.randomUUID();
  const refreshToken = jwt.sign(
    {
      sub: user._id.toString(),
      type: 'refresh',
      jti,
    },
    env.JWT_REFRESH_SECRET,
    {
      algorithm: 'HS256',
      expiresIn: env.JWT_REFRESH_EXPIRES_IN,
      issuer: env.JWT_ISSUER,
      audience: env.JWT_AUDIENCE,
    }
  );
  return { jti, refreshToken };
}

function pruneRefreshTokens(tokens) {
  const now = new Date();
  return tokens
    .filter((t) => !t.revokedAt && t.expiresAt > now)
    .slice(-MAX_ACTIVE_REFRESH_TOKENS + 1);
}

async function issueSessionTokens(user, env) {
  const accessToken = signAccessToken(user, env);
  const { jti, refreshToken } = signRefreshToken(user, env);
  const csrfToken = generateCsrfToken();

  const existing = Array.isArray(user.refreshTokens) ? user.refreshTokens : [];
  const active = pruneRefreshTokens(existing);
  active.push({
    jti,
    tokenHash: hashToken(refreshToken),
    expiresAt: new Date(Date.now() + REFRESH_TTL_MS),
    createdAt: new Date(),
    revokedAt: null,
  });

  user.refreshTokens = active;
  await user.save();

  return {
    accessToken,
    refreshToken,
    csrfToken,
    user: user.toJSON(),
  };
}

/**
 * Registers a standard non-admin local user. Never trusts client-supplied role.
 */
export async function registerLocalUser({ fullName, email, password }, env) {
  const normalizedEmail = email.toLowerCase().trim();
  const existing = await User.findOne({ email: normalizedEmail });
  if (existing) {
    throw new AppError('Email is already registered', 409, 'EMAIL_EXISTS');
  }

  const passwordHash = await bcrypt.hash(password, env.BCRYPT_COST);

  const user = new User({
    fullName: fullName.trim(),
    email: normalizedEmail,
    passwordHash,
    role: 'user',
    authProvider: 'local',
    accountStatus: 'active',
  });

  return issueSessionTokens(user, env);
}

/**
 * Authenticates a local user using email and bcrypt password verification.
 */
export async function loginLocalUser({ email, password }, env) {
  const normalizedEmail = email.toLowerCase().trim();
  const user = await User.findOne({ email: normalizedEmail }).select(
    '+passwordHash +refreshTokens'
  );

  if (!user || !user.passwordHash) {
    throw new AppError('Invalid email or password', 401, 'INVALID_CREDENTIALS');
  }

  if (user.accountStatus === 'suspended') {
    throw new AppError('Account is suspended', 403, 'ACCOUNT_SUSPENDED');
  }

  const isMatch = await bcrypt.compare(password, user.passwordHash);
  if (!isMatch) {
    throw new AppError('Invalid email or password', 401, 'INVALID_CREDENTIALS');
  }

  return issueSessionTokens(user, env);
}

/**
 * Rotates a valid HTTP-only refresh token and revokes all user sessions on reuse.
 */
export async function rotateRefreshSession(rawRefreshToken, env) {
  if (!rawRefreshToken) {
    throw new AppError('Refresh token missing', 401, 'UNAUTHORIZED');
  }

  let decoded;
  try {
    decoded = jwt.verify(rawRefreshToken, env.JWT_REFRESH_SECRET, {
      algorithms: ['HS256'],
      issuer: env.JWT_ISSUER,
      audience: env.JWT_AUDIENCE,
    });
  } catch {
    throw new AppError('Invalid or expired refresh token', 401, 'INVALID_REFRESH_TOKEN');
  }

  if (decoded.type !== 'refresh' || !decoded.sub || !decoded.jti) {
    throw new AppError('Invalid refresh token payload', 401, 'INVALID_REFRESH_TOKEN');
  }

  const user = await User.findById(decoded.sub).select('+refreshTokens');
  if (!user) {
    throw new AppError('User account not found', 401, 'UNAUTHORIZED');
  }

  if (user.accountStatus === 'suspended') {
    throw new AppError('Account is suspended', 403, 'ACCOUNT_SUSPENDED');
  }

  const presentedHash = hashToken(rawRefreshToken);
  const storedToken = user.refreshTokens.find(
    (entry) => entry.jti === decoded.jti && entry.tokenHash === presentedHash
  );

  // Reuse detection: valid JWT not found or already revoked compromises session family
  if (!storedToken || storedToken.revokedAt !== null || storedToken.expiresAt <= new Date()) {
    const now = new Date();
    user.refreshTokens = user.refreshTokens.map((entry) => ({
      ...(entry.toObject ? entry.toObject() : entry),
      revokedAt: entry.revokedAt || now,
    }));
    await user.save();
    throw new AppError('Refresh token revoked or reused', 401, 'REFRESH_TOKEN_REVOKED');
  }

  // Revoke used token and issue rotated replacement
  storedToken.revokedAt = new Date();
  const accessToken = signAccessToken(user, env);
  const { jti: nextJti, refreshToken: nextRefreshToken } = signRefreshToken(user, env);
  const csrfToken = generateCsrfToken();

  const now = new Date();
  const retained = user.refreshTokens.filter(
    (t) => t.expiresAt > now && (t.revokedAt === null || t.jti === decoded.jti)
  );
  retained.push({
    jti: nextJti,
    tokenHash: hashToken(nextRefreshToken),
    expiresAt: new Date(Date.now() + REFRESH_TTL_MS),
    createdAt: now,
    revokedAt: null,
  });

  user.refreshTokens = retained.slice(-MAX_ACTIVE_REFRESH_TOKENS * 2);
  await user.save();

  return {
    accessToken,
    refreshToken: nextRefreshToken,
    csrfToken,
    user: user.toJSON(),
  };
}

/**
 * Revokes the presented refresh token in storage on logout.
 */
export async function logoutSession(rawRefreshToken, env) {
  if (!rawRefreshToken) return;

  try {
    const decoded = jwt.verify(rawRefreshToken, env.JWT_REFRESH_SECRET, {
      algorithms: ['HS256'],
      issuer: env.JWT_ISSUER,
      audience: env.JWT_AUDIENCE,
    });
    if (!decoded?.sub || !decoded?.jti) return;

    const user = await User.findById(decoded.sub).select('+refreshTokens');
    if (!user) return;

    const presentedHash = hashToken(rawRefreshToken);
    let updated = false;
    for (const entry of user.refreshTokens) {
      if (entry.jti === decoded.jti && entry.tokenHash === presentedHash && !entry.revokedAt) {
        entry.revokedAt = new Date();
        updated = true;
      }
    }
    if (updated) {
      await user.save();
    }
  } catch {
    // Expired or malformed tokens still clear client cookies cleanly
  }
}

/**
 * Verifies a Google OAuth2 ID token (signature, audience, expiry, email_verified)
 * and logs in or provisions a standard user account.
 */
export async function authenticateGoogleUser(idToken, env, injectedGoogleClient = null) {
  if (!env.GOOGLE_CLIENT_ID) {
    throw new AppError('Google OAuth is not configured on the server', 503, 'OAUTH_UNCONFIGURED');
  }

  const client = injectedGoogleClient || new OAuth2Client(env.GOOGLE_CLIENT_ID);

  let ticket;
  try {
    ticket = await client.verifyIdToken({
      idToken,
      audience: env.GOOGLE_CLIENT_ID,
    });
  } catch {
    throw new AppError('Invalid or expired Google ID token', 401, 'INVALID_GOOGLE_TOKEN');
  }

  const payload = ticket?.getPayload?.();
  if (!payload || !payload.sub || !payload.email) {
    throw new AppError('Invalid Google token payload', 401, 'INVALID_GOOGLE_TOKEN');
  }

  // Explicit audience verification
  if (payload.aud !== env.GOOGLE_CLIENT_ID) {
    throw new AppError('Google token audience mismatch', 401, 'INVALID_GOOGLE_AUDIENCE');
  }

  // Explicit expiration verification
  if (!payload.exp || payload.exp * 1000 <= Date.now()) {
    throw new AppError('Google ID token has expired', 401, 'EXPIRED_GOOGLE_TOKEN');
  }

  // Explicit email verification check
  if (payload.email_verified !== true) {
    throw new AppError('Google account email is not verified', 403, 'UNVERIFIED_GOOGLE_EMAIL');
  }

  const normalizedEmail = payload.email.toLowerCase().trim();
  let user = await User.findOne({ email: normalizedEmail }).select('+refreshTokens');

  if (user) {
    if (user.accountStatus === 'suspended') {
      throw new AppError('Account is suspended', 403, 'ACCOUNT_SUSPENDED');
    }
    if (!user.googleId) {
      user.googleId = payload.sub;
    }
  } else {
    user = new User({
      fullName: (payload.name || normalizedEmail.split('@')[0]).trim(),
      email: normalizedEmail,
      passwordHash: null,
      role: 'user',
      authProvider: 'google',
      googleId: payload.sub,
      accountStatus: 'active',
    });
  }

  return issueSessionTokens(user, env);
}

