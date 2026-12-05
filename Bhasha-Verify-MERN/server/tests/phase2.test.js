import { jest } from '@jest/globals';
import request from 'supertest';
import mongoose from 'mongoose';
import bcrypt from 'bcryptjs';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { loadEnv } from '../src/config/env.js';
import { createApp } from '../src/app.js';
import { User } from '../src/models/User.js';
import { Scan } from '../src/models/Scan.js';
import { DeletionRequest } from '../src/models/DeletionRequest.js';

let mongoServer;
let env;
let app;
let mockGoogleVerify;

function extractCookies(res) {
  const raw = res.headers['set-cookie'] || [];
  const jar = {};
  for (const cookieStr of raw) {
    const [pair] = cookieStr.split(';');
    const eqIndex = pair.indexOf('=');
    if (eqIndex > 0) {
      const key = pair.slice(0, eqIndex).trim();
      const value = pair.slice(eqIndex + 1).trim();
      jar[key] = value;
    }
  }
  return jar;
}

function buildCookieHeader(jar) {
  return Object.entries(jar)
    .filter(([, val]) => Boolean(val))
    .map(([k, v]) => `${k}=${v}`)
    .join('; ');
}

beforeAll(async () => {
  mongoServer = await MongoMemoryServer.create();
  const uri = mongoServer.getUri();

  env = loadEnv({
    NODE_ENV: 'test',
    PORT: '5055',
    CLIENT_ORIGIN: 'http://localhost:5173',
    MONGODB_URI: uri,
    MONGODB_TLS: 'false',
    JWT_ACCESS_SECRET: 'test-access-secret-minimum-32-characters-long-1234',
    JWT_REFRESH_SECRET: 'test-refresh-secret-minimum-32-characters-long-5678',
    GOOGLE_CLIENT_ID: 'test-google-client-id.apps.googleusercontent.com',
    BCRYPT_COST: '12',
    AUTH_RATE_LIMIT_MAX: '100',
    API_RATE_LIMIT_MAX: '500',
  });

  await mongoose.connect(uri);
  mockGoogleVerify = jest.fn();
  app = createApp(env, {
    googleClient: { verifyIdToken: mockGoogleVerify },
  });
}, 60000);

afterAll(async () => {
  await mongoose.disconnect();
  if (mongoServer) {
    await mongoServer.stop();
  }
});

beforeEach(async () => {
  await Promise.all([
    User.deleteMany({}),
    Scan.deleteMany({}),
    DeletionRequest.deleteMany({}),
  ]);
  mockGoogleVerify.mockReset();
});

describe('Environment Validation & Security Guards', () => {
  test('fails fast when required env variables are missing or weak', () => {
    expect(() =>
      loadEnv({
        NODE_ENV: 'production',
        MONGODB_URI: '',
        JWT_ACCESS_SECRET: 'short',
        JWT_REFRESH_SECRET: 'short',
      })
    ).toThrow(/Invalid environment configuration/);

    const withBlankOptionals = loadEnv({
      NODE_ENV: 'production',
      CLIENT_ORIGIN: 'https://bhasha-verify.vercel.app',
      MONGODB_URI: 'mongodb+srv://user:pass@cluster.example.net/bhasha_verify',
      JWT_ACCESS_SECRET: 'test-access-secret-minimum-32-characters-long-1234',
      JWT_REFRESH_SECRET: 'test-refresh-secret-minimum-32-characters-long-5678',
      AI_SERVICE_URL: '',
      GOOGLE_CLIENT_ID: '',
      TWILIO_WEBHOOK_URL: '',
    });
    expect(withBlankOptionals.AI_SERVICE_URL).toBeUndefined();
    expect(withBlankOptionals.GOOGLE_CLIENT_ID).toBeUndefined();
    expect(withBlankOptionals.TWILIO_WEBHOOK_URL).toBeUndefined();
  });

  test('rejects NoSQL operator injection attempts ($ne / $gt)', async () => {
    const res = await request(app)
      .post('/api/auth/login')
      .send({
        email: { $ne: '' },
        password: 'Password123!',
      });

    expect(res.status).toBe(400);
    expect(res.body.success).toBe(false);
    expect(res.body.error.code).toBe('UNSAFE_INPUT');
  });
});

describe('Authentication, Password Security & Token Rotation', () => {
  test('1. Successful registration creates standard user and rejects role escalation', async () => {
    const escalationRes = await request(app).post('/api/auth/register').send({
      fullName: 'Attacker User',
      email: 'attacker@example.com',
      password: 'Password123!',
      role: 'admin',
    });
    expect(escalationRes.status).toBe(400);

    const res = await request(app).post('/api/auth/register').send({
      fullName: 'Aarav Sharma',
      email: 'aarav@example.com',
      password: 'StrongPassword123!',
    });

    expect(res.status).toBe(201);
    expect(res.body.success).toBe(true);
    expect(res.body.accessToken).toBeTruthy();
    expect(res.body.user.role).toBe('user');
    expect(res.body.user.passwordHash).toBeUndefined();

    const cookies = extractCookies(res);
    expect(cookies.refresh_token).toBeTruthy();
    expect(cookies.csrf_token).toBeTruthy();
    expect(res.headers['set-cookie'].some((c) => c.includes('HttpOnly'))).toBe(true);
  });

  test('2. Duplicate email registration is rejected with 409', async () => {
    await request(app).post('/api/auth/register').send({
      fullName: 'Aarav Sharma',
      email: 'dup@example.com',
      password: 'StrongPassword123!',
    });

    const dupRes = await request(app).post('/api/auth/register').send({
      fullName: 'Another Name',
      email: 'DUP@example.com',
      password: 'StrongPassword123!',
    });

    expect(dupRes.status).toBe(409);
    expect(dupRes.body.error.code).toBe('EMAIL_EXISTS');
  });

  test('3. Successful login issues JWT access token and HTTP-only refresh cookie', async () => {
    await request(app).post('/api/auth/register').send({
      fullName: 'Priya Verma',
      email: 'priya@example.com',
      password: 'StrongPassword123!',
    });

    const loginRes = await request(app).post('/api/auth/login').send({
      email: 'priya@example.com',
      password: 'StrongPassword123!',
    });

    expect(loginRes.status).toBe(200);
    expect(loginRes.body.success).toBe(true);
    expect(loginRes.body.accessToken).toBeTruthy();
    expect(loginRes.body.user.email).toBe('priya@example.com');
    const cookies = extractCookies(loginRes);
    expect(cookies.refresh_token).toBeTruthy();
    expect(cookies.csrf_token).toBeTruthy();
  });

  test('4. Incorrect password login is rejected with 401', async () => {
    await request(app).post('/api/auth/register').send({
      fullName: 'Priya Verma',
      email: 'priya@example.com',
      password: 'StrongPassword123!',
    });

    const badRes = await request(app).post('/api/auth/login').send({
      email: 'priya@example.com',
      password: 'WrongPassword!',
    });

    expect(badRes.status).toBe(401);
    expect(badRes.body.error.code).toBe('INVALID_CREDENTIALS');
  });

  test('5. Password is stored as bcrypt hash (cost >= 12) and never in plaintext', async () => {
    const rawPassword = 'UltraSecurePassword99!';
    await request(app).post('/api/auth/register').send({
      fullName: 'Hash Check',
      email: 'hash@example.com',
      password: rawPassword,
    });

    const dbUser = await User.findOne({ email: 'hash@example.com' }).select('+passwordHash');
    expect(dbUser).toBeTruthy();
    expect(dbUser.passwordHash).not.toBe(rawPassword);
    expect(dbUser.passwordHash).toMatch(/^\$2[aby]\$1[2-9]\$/);
    expect(await bcrypt.compare(rawPassword, dbUser.passwordHash)).toBe(true);
  });

  test('6. Refresh-token rotation issues new tokens, enforces CSRF, and revokes on reuse', async () => {
    const regRes = await request(app).post('/api/auth/register').send({
      fullName: 'Rotate User',
      email: 'rotate@example.com',
      password: 'StrongPassword123!',
    });

    const initialCookies = extractCookies(regRes);

    // Missing CSRF header must fail with 403
    const noCsrfRes = await request(app)
      .post('/api/auth/refresh')
      .set('Cookie', buildCookieHeader(initialCookies));
    expect(noCsrfRes.status).toBe(403);

    // Valid refresh with CSRF header rotates token
    const refreshRes = await request(app)
      .post('/api/auth/refresh')
      .set('Cookie', buildCookieHeader(initialCookies))
      .set('X-CSRF-Token', initialCookies.csrf_token);

    expect(refreshRes.status).toBe(200);
    expect(refreshRes.body.accessToken).toBeTruthy();
    const rotatedCookies = extractCookies(refreshRes);
    expect(rotatedCookies.refresh_token).toBeTruthy();
    expect(rotatedCookies.refresh_token).not.toBe(initialCookies.refresh_token);

    // Reusing the already-rotated old refresh token triggers reuse detection & revokes session
    const reuseRes = await request(app)
      .post('/api/auth/refresh')
      .set('Cookie', buildCookieHeader(initialCookies))
      .set('X-CSRF-Token', initialCookies.csrf_token);
    expect(reuseRes.status).toBe(401);
    expect(reuseRes.body.error.code).toBe('REFRESH_TOKEN_REVOKED');

    // Even the newer rotated token from that compromised family is now revoked
    const postCompromiseRes = await request(app)
      .post('/api/auth/refresh')
      .set('Cookie', buildCookieHeader(rotatedCookies))
      .set('X-CSRF-Token', rotatedCookies.csrf_token);
    expect(postCompromiseRes.status).toBe(401);
  });

  test('7. Secure logout revokes refresh token and clears cookies', async () => {
    const loginRes = await request(app).post('/api/auth/register').send({
      fullName: 'Logout User',
      email: 'logout@example.com',
      password: 'StrongPassword123!',
    });

    const cookies = extractCookies(loginRes);

    const logoutRes = await request(app)
      .post('/api/auth/logout')
      .set('Cookie', buildCookieHeader(cookies))
      .set('X-CSRF-Token', cookies.csrf_token);

    expect(logoutRes.status).toBe(200);
    expect(logoutRes.body.success).toBe(true);

    const afterLogoutRefresh = await request(app)
      .post('/api/auth/refresh')
      .set('Cookie', buildCookieHeader(cookies))
      .set('X-CSRF-Token', cookies.csrf_token);

    expect(afterLogoutRefresh.status).toBe(401);
  });
});

describe('Google OAuth Verification', () => {
  test('8. Invalid Google ID token is rejected with 401', async () => {
    mockGoogleVerify.mockRejectedValueOnce(new Error('Invalid token signature'));

    const res = await request(app)
      .post('/api/auth/google')
      .send({ idToken: 'invalid-google-jwt-token-value' });

    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('INVALID_GOOGLE_TOKEN');
  });

  test('9. Invalid Google token audience is rejected with 401', async () => {
    mockGoogleVerify.mockResolvedValueOnce({
      getPayload: () => ({
        sub: 'google-sub-123',
        email: 'oauthuser@example.com',
        name: 'OAuth User',
        aud: 'different-malicious-client-id.apps.googleusercontent.com',
        exp: Math.floor(Date.now() / 1000) + 3600,
        email_verified: true,
      }),
    });

    const res = await request(app)
      .post('/api/auth/google')
      .send({ idToken: 'valid-signature-wrong-aud-token' });

    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('INVALID_GOOGLE_AUDIENCE');
  });

  test('Valid Google ID token signs in or provisions standard user', async () => {
    mockGoogleVerify.mockResolvedValueOnce({
      getPayload: () => ({
        sub: 'google-sub-456',
        email: 'verified@example.com',
        name: 'Verified Google User',
        aud: env.GOOGLE_CLIENT_ID,
        exp: Math.floor(Date.now() / 1000) + 3600,
        email_verified: true,
      }),
    });

    const res = await request(app)
      .post('/api/auth/google')
      .send({ idToken: 'valid-google-id-token-payload' });

    expect(res.status).toBe(200);
    expect(res.body.user.role).toBe('user');
    expect(res.body.user.authProvider).toBe('google');
    expect(res.body.accessToken).toBeTruthy();
  });
});

describe('Authorization, RBAC, Rate Limiting & Admin/DPDP Workflows', () => {
  async function createVerifiedUser({ fullName, email, role = 'user' }) {
    const regRes = await request(app).post('/api/auth/register').send({
      fullName,
      email,
      password: 'StrongPassword123!',
    });
    if (role === 'admin') {
      await User.updateOne({ email: email.toLowerCase() }, { $set: { role: 'admin' } });
      const loginRes = await request(app).post('/api/auth/login').send({
        email,
        password: 'StrongPassword123!',
      });
      return { user: loginRes.body.user, accessToken: loginRes.body.accessToken };
    }
    return { user: regRes.body.user, accessToken: regRes.body.accessToken };
  }

  test('10. Unauthorized requests without valid JWT return 401', async () => {
    const res1 = await request(app).get('/api/auth/me');
    const res2 = await request(app).post('/api/user/request-delete').send({});
    const res3 = await request(app)
      .get('/api/admin/users')
      .set('Authorization', 'Bearer tampered.token.here');

    expect(res1.status).toBe(401);
    expect(res2.status).toBe(401);
    expect(res3.status).toBe(401);
  });

  test('11. Non-admin users receive 403 on all admin routes (even if spoofing admin_email)', async () => {
    const normalUser = await createVerifiedUser({
      fullName: 'Normal User',
      email: 'normal@example.com',
    });

    const usersRes = await request(app)
      .get('/api/admin/users?admin_email=admin@example.com')
      .set('Authorization', `Bearer ${normalUser.accessToken}`);

    const delReqRes = await request(app)
      .get('/api/admin/deletion-requests')
      .set('Authorization', `Bearer ${normalUser.accessToken}`);

    const deleteRes = await request(app)
      .post('/api/admin/delete-user')
      .set('Authorization', `Bearer ${normalUser.accessToken}`)
      .send({ userId: normalUser.user._id });

    expect(usersRes.status).toBe(403);
    expect(delReqRes.status).toBe(403);
    expect(deleteRes.status).toBe(403);
  });

  test('12. Admin route protection grants verified admin access to users, deletion requests, and user deletion', async () => {
    const admin = await createVerifiedUser({
      fullName: 'Root Admin',
      email: 'rootadmin@example.com',
      role: 'admin',
    });
    const target = await createVerifiedUser({
      fullName: 'Target User',
      email: 'target@example.com',
    });

    await Scan.create({
      userId: target.user._id,
      source: 'text',
      originalMessage: 'Sample message',
      detectionResult: 'Safe',
      riskScore: 10,
    });

    const listRes = await request(app)
      .get('/api/admin/users')
      .set('Authorization', `Bearer ${admin.accessToken}`);
    expect(listRes.status).toBe(200);
    expect(listRes.body.users.length).toBe(2);

    const deleteRes = await request(app)
      .post('/api/admin/delete-user')
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .send({ userId: target.user._id });
    expect(deleteRes.status).toBe(200);
    expect(deleteRes.body.deletedScanCount).toBe(1);
    expect(await User.findById(target.user._id)).toBeNull();
  });

  test('13. Rate limiting enforces 429 after exceeding auth request threshold', async () => {
    const strictEnv = loadEnv({
      ...env,
      AUTH_RATE_LIMIT_MAX: '2',
      AUTH_RATE_LIMIT_WINDOW_MS: '60000',
    });
    const limitedApp = createApp(strictEnv);

    await request(limitedApp).post('/api/auth/login').send({
      email: 'nobody@example.com',
      password: 'Password123!',
    });
    await request(limitedApp).post('/api/auth/login').send({
      email: 'nobody@example.com',
      password: 'Password123!',
    });
    const blockedRes = await request(limitedApp).post('/api/auth/login').send({
      email: 'nobody@example.com',
      password: 'Password123!',
    });

    expect(blockedRes.status).toBe(429);
    expect(blockedRes.body.error.code).toBe('RATE_LIMIT_EXCEEDED');
  });

  test('14. Deletion requests are stored in DeletionRequest without polluting Scan records', async () => {
    const normalUser = await createVerifiedUser({
      fullName: 'DPDP User',
      email: 'dpdp@example.com',
    });
    const admin = await createVerifiedUser({
      fullName: 'Admin One',
      email: 'admin1@example.com',
      role: 'admin',
    });

    const reqDelRes = await request(app)
      .post('/api/user/request-delete')
      .set('Authorization', `Bearer ${normalUser.accessToken}`)
      .send({ reason: 'Removing my data under DPDP Act' });

    expect(reqDelRes.status).toBe(201);
    expect(await Scan.countDocuments({})).toBe(0);
    expect(await DeletionRequest.countDocuments({ status: 'pending' })).toBe(1);

    const updatedUser = await User.findById(normalUser.user._id);
    expect(updatedUser.accountStatus).toBe('deletion_requested');

    const adminQueueRes = await request(app)
      .get('/api/admin/deletion-requests')
      .set('Authorization', `Bearer ${admin.accessToken}`);
    expect(adminQueueRes.status).toBe(200);
    expect(adminQueueRes.body.requests).toHaveLength(1);
    expect(adminQueueRes.body.requests[0].email).toBe('dpdp@example.com');
  });

  test('15. Last active administrator cannot be deleted', async () => {
    const soleAdmin = await createVerifiedUser({
      fullName: 'Sole Admin',
      email: 'soleadmin@example.com',
      role: 'admin',
    });

    const attemptRes = await request(app)
      .post('/api/admin/delete-user')
      .set('Authorization', `Bearer ${soleAdmin.accessToken}`)
      .send({ userId: soleAdmin.user._id });

    expect(attemptRes.status).toBe(409);
    expect(attemptRes.body.error.code).toBe('LAST_ADMIN_PROTECTED');
    expect(await User.findById(soleAdmin.user._id)).not.toBeNull();
  });
});

