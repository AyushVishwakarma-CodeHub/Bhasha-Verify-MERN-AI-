import http from 'node:http';
import path from 'node:path';
import fs from 'node:fs';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { jest } from '@jest/globals';
import axios from 'axios';
import request from 'supertest';
import mongoose from 'mongoose';
import { MongoMemoryServer, MongoMemoryReplSet } from 'mongodb-memory-server';
import { loadEnv } from '../src/config/env.js';
import { createApp } from '../src/app.js';
import { createLlmService } from '../src/services/llmService.js';
import { createTranscriptionService } from '../src/services/transcriptionService.js';
import { createMlEngine } from '../src/services/engines/mlEngine.js';
import { createRagEngine } from '../src/services/engines/ragEngine.js';
import { deleteUserAndAssociatedData } from '../src/services/userAdminService.js';
import { User } from '../src/models/User.js';
import { Scan } from '../src/models/Scan.js';
import { DeletionRequest } from '../src/models/DeletionRequest.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function createMinimalWavBuffer(extraBytes = 64) {
  const buf = Buffer.alloc(44 + extraBytes);
  buf.write('RIFF', 0);
  buf.writeUInt32LE(36 + extraBytes, 4);
  buf.write('WAVE', 8);
  buf.write('fmt ', 12);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(16000, 24);
  buf.writeUInt32LE(32000, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36);
  buf.writeUInt32LE(extraBytes, 40);
  return buf;
}

function extractCookieValue(setCookies, name) {
  const match = (setCookies || []).find((c) => c.startsWith(`${name}=`));
  if (!match) return null;
  return match.split(';')[0].split('=').slice(1).join('=');
}

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = http.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

async function waitForHttpOk(url, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await axios.get(url, { timeout: 1000 });
      if (res.status === 200) return res.data;
    } catch {
      // Wait for uvicorn startup
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`Timed out waiting for ${url}`);
}

describe('Phase 6A: End-to-End Integration, Failure Isolation & Security Audit', () => {
  let mongoServer;
  let baseEnv;

  beforeAll(async () => {
    mongoServer = await MongoMemoryServer.create();
    const uri = mongoServer.getUri();

    baseEnv = loadEnv({
      NODE_ENV: 'test',
      PORT: '5061',
      CLIENT_ORIGIN: 'http://localhost:5173,https://bhasha-verify.vercel.app',
      MONGODB_URI: uri,
      MONGODB_TLS: 'false',
      JWT_ACCESS_SECRET: 'phase6a-access-secret-minimum-32-characters-1234',
      JWT_REFRESH_SECRET: 'phase6a-refresh-secret-minimum-32-characters-5678',
      GEMINI_API_KEY: 'test-gemini-key',
      GROQ_API_KEY: 'test-groq-key',
      AI_SERVICE_SHARED_SECRET: 'phase6a-internal-secret-value-1234',
      AUTH_RATE_LIMIT_MAX: '50',
      API_RATE_LIMIT_MAX: '200',
      LLM_TIMEOUT_MS: '1500',
      URL_CHECK_TIMEOUT_MS: '1500',
      MAX_AUDIO_SIZE_MB: '2',
      RETAIN_RAW_MESSAGES: 'false',
    });

    await mongoose.connect(uri);
  }, 60000);

  afterAll(async () => {
    await mongoose.disconnect();
    if (mongoServer) await mongoServer.stop();
  });

  beforeEach(async () => {
    await Promise.all([
      User.deleteMany({}),
      Scan.deleteMany({}),
      DeletionRequest.deleteMany({}),
    ]);
  });

  test('1. Complete Auth Journey: register -> /me -> login -> refresh rotation -> reuse revocation -> logout', async () => {
    const app = createApp(baseEnv);

    // Register
    const regRes = await request(app).post('/api/auth/register').send({
      fullName: 'Audit User',
      email: 'audit-user@example.com',
      password: 'StrongPassword123!',
    });

    expect(regRes.status).toBe(201);
    expect(regRes.body.accessToken).toBeTruthy();
    expect(regRes.body.csrfToken).toBeTruthy();
    expect(regRes.body.user.email).toBe('audit-user@example.com');
    expect(regRes.body.user.passwordHash).toBeUndefined();

    // /me works and never leaks passwordHash
    const meRes = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${regRes.body.accessToken}`);
    expect(meRes.status).toBe(200);
    expect(meRes.body.user.email).toBe('audit-user@example.com');
    expect(meRes.body.user.passwordHash).toBeUndefined();

    // Login issues new cookies
    const loginRes = await request(app).post('/api/auth/login').send({
      email: 'audit-user@example.com',
      password: 'StrongPassword123!',
    });
    expect(loginRes.status).toBe(200);
    const loginRefresh1 = extractCookieValue(loginRes.headers['set-cookie'], 'refresh_token');
    const loginCsrf1 = extractCookieValue(loginRes.headers['set-cookie'], 'csrf_token');
    expect(loginRefresh1).toBeTruthy();
    expect(loginCsrf1).toBeTruthy();

    // Refresh fails without CSRF header
    const noCsrfRes = await request(app)
      .post('/api/auth/refresh')
      .set('Origin', 'http://localhost:5173')
      .set('Cookie', [`refresh_token=${loginRefresh1}`, `csrf_token=${loginCsrf1}`]);
    expect(noCsrfRes.status).toBe(403);

    // Refresh succeeds with Origin + X-CSRF-Token + cookies and rotates token
    const refreshRes = await request(app)
      .post('/api/auth/refresh')
      .set('Origin', 'http://localhost:5173')
      .set('X-CSRF-Token', loginCsrf1)
      .set('Cookie', [`refresh_token=${loginRefresh1}`, `csrf_token=${loginCsrf1}`]);
    expect(refreshRes.status).toBe(200);
    expect(refreshRes.body.accessToken).toBeTruthy();

    const rotatedRefresh = extractCookieValue(refreshRes.headers['set-cookie'], 'refresh_token');
    const rotatedCsrf = extractCookieValue(refreshRes.headers['set-cookie'], 'csrf_token');
    expect(rotatedRefresh).not.toBe(loginRefresh1);

    // Reuse detection: replaying loginRefresh1 revokes active chain
    const replayRes = await request(app)
      .post('/api/auth/refresh')
      .set('Origin', 'http://localhost:5173')
      .set('X-CSRF-Token', loginCsrf1)
      .set('Cookie', [`refresh_token=${loginRefresh1}`, `csrf_token=${loginCsrf1}`]);
    expect(replayRes.status).toBe(401);

    // Even rotatedRefresh is now revoked after reuse incident
    const postRevokeRes = await request(app)
      .post('/api/auth/refresh')
      .set('Origin', 'http://localhost:5173')
      .set('X-CSRF-Token', rotatedCsrf)
      .set('Cookie', [`refresh_token=${rotatedRefresh}`, `csrf_token=${rotatedCsrf}`]);
    expect(postRevokeRes.status).toBe(401);

    // Fresh login + logout clears session cookies
    const login2 = await request(app).post('/api/auth/login').send({
      email: 'audit-user@example.com',
      password: 'StrongPassword123!',
    });
    const r2 = extractCookieValue(login2.headers['set-cookie'], 'refresh_token');
    const c2 = extractCookieValue(login2.headers['set-cookie'], 'csrf_token');

    const logoutRes = await request(app)
      .post('/api/auth/logout')
      .set('Origin', 'http://localhost:5173')
      .set('X-CSRF-Token', c2)
      .set('Cookie', [`refresh_token=${r2}`, `csrf_token=${c2}`]);
    expect(logoutRes.status).toBe(200);
    const clearedCookie = (logoutRes.headers['set-cookie'] || []).find((c) =>
      c.startsWith('refresh_token=')
    );
    expect(clearedCookie).toMatch(/Expires=Thu, 01 Jan 1970/i);
  });

  test('2. Text/audio scanning, history pagination, /scans/:id, analytics, RBAC & cross-user isolation', async () => {
    const groqMock = {
      chat: {
        completions: {
          create: jest.fn().mockResolvedValue({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    intent: 'scam',
                    scamCategory: 'kyc_fraud',
                    urgency: 'high',
                    sensitiveRequest: true,
                    detectedLanguage: 'hinglish',
                    confidence: 0.92,
                    explanation: 'Urgent KYC block threat asking for OTP.',
                  }),
                },
              },
            ],
            usage: { prompt_tokens: 20, completion_tokens: 20, total_tokens: 40 },
          }),
        },
      },
      audio: {
        transcriptions: {
          create: jest.fn().mockResolvedValue({
            text: 'Aapka SBI KYC block ho gaya hai OTP bhejo +919876543210 par',
            language: 'hi',
          }),
        },
      },
    };
    const geminiFailingMock = {
      models: {
        generateContent: jest.fn().mockRejectedValue(new Error('Gemini quota exceeded')),
      },
    };

    const app = createApp(baseEnv, {
      geminiClient: geminiFailingMock,
      groqClient: groqMock,
    });

    const userA = await request(app).post('/api/auth/register').send({
      fullName: 'Alice Isolation',
      email: 'alice@example.com',
      password: 'StrongPassword123!',
    });
    const userB = await request(app).post('/api/auth/register').send({
      fullName: 'Bob Isolation',
      email: 'bob@example.com',
      password: 'StrongPassword123!',
    });
    await request(app).post('/api/auth/register').send({
      fullName: 'Admin Operator',
      email: 'admin@example.com',
      password: 'StrongPassword123!',
    });
    await User.updateOne({ email: 'admin@example.com' }, { $set: { role: 'admin' } });
    const adminLogin = await request(app).post('/api/auth/login').send({
      email: 'admin@example.com',
      password: 'StrongPassword123!',
    });

    const tokenA = userA.body.accessToken;
    const tokenB = userB.body.accessToken;
    const tokenAdmin = adminLogin.body.accessToken;

    // Text scan by User A with PII redaction check
    const textScanRes = await request(app)
      .post('/api/scans/text')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        message: 'Urgent SBI KYC blocked! Send OTP 445566 or call 9876543210 immediately.',
      });
    expect(textScanRes.status).toBe(201);
    expect(textScanRes.body.scan.source).toBe('text');
    expect(textScanRes.body.scan.originalMessage).toContain('[REDACTED_PHONE]');
    expect(textScanRes.body.scan.engineBreakdown.llm.failoverUsed).toBe(true);
    expect(textScanRes.body.scan.engineBreakdown.ml.status).toBe('not_operational');
    expect(textScanRes.body.scan.engineBreakdown.rag.status).toBe('not_operational');
    expect(textScanRes.body.scan.engineBreakdown.fusionWeights.ml).toBeUndefined();
    expect(textScanRes.body.scan.engineBreakdown.fusionWeights.rag).toBeUndefined();

    // Audio scan by User A (falls back cleanly to Groq Whisper when AI_SERVICE_URL is empty)
    const wavPath = path.join(__dirname, 'tmp_phase6a_audio.wav');
    fs.writeFileSync(wavPath, createMinimalWavBuffer(64));
    let audioScanRes;
    try {
      audioScanRes = await request(app)
        .post('/api/scans/audio')
        .set('Authorization', `Bearer ${tokenA}`)
        .attach('audio', wavPath, { contentType: 'audio/wav' });
    } finally {
      if (fs.existsSync(wavPath)) fs.unlinkSync(wavPath);
    }
    expect(audioScanRes.status).toBe(201);
    expect(audioScanRes.body.scan.source).toBe('audio');
    expect(audioScanRes.body.scan.telemetry.modelVersions.transcriptionEngine).toBe(
      'groq-whisper'
    );

    // Paginated history & filtering
    const page1 = await request(app)
      .get('/api/scans?page=1&limit=1')
      .set('Authorization', `Bearer ${tokenA}`);
    expect(page1.status).toBe(200);
    expect(page1.body.scans).toHaveLength(1);
    expect(page1.body.pagination.total).toBe(2);
    expect(page1.body.pagination.totalPages).toBe(2);

    const audioOnly = await request(app)
      .get('/api/scans?source=audio')
      .set('Authorization', `Bearer ${tokenA}`);
    expect(audioOnly.status).toBe(200);
    expect(audioOnly.body.scans).toHaveLength(1);
    expect(audioOnly.body.scans[0].source).toBe('audio');

    // Individual scan access + cross-user isolation
    const scanAId = textScanRes.body.scan._id;
    const ownerRead = await request(app)
      .get(`/api/scans/${scanAId}`)
      .set('Authorization', `Bearer ${tokenA}`);
    expect(ownerRead.status).toBe(200);

    const crossRead = await request(app)
      .get(`/api/scans/${scanAId}`)
      .set('Authorization', `Bearer ${tokenB}`);
    expect(crossRead.status).toBe(403);

    // Personal vs global analytics + Admin RBAC
    const personalAnalytics = await request(app)
      .get('/api/analytics?scope=personal')
      .set('Authorization', `Bearer ${tokenA}`);
    expect(personalAnalytics.status).toBe(200);
    expect(personalAnalytics.body.analytics.totalScans).toBe(2);

    const userBPersonal = await request(app)
      .get('/api/analytics?scope=personal')
      .set('Authorization', `Bearer ${tokenB}`);
    expect(userBPersonal.status).toBe(200);
    expect(userBPersonal.body.analytics.totalScans).toBe(0);

    const globalForbidden = await request(app)
      .get('/api/analytics?scope=global')
      .set('Authorization', `Bearer ${tokenA}`);
    expect(globalForbidden.status).toBe(403);

    const adminForbiddenForUser = await request(app)
      .get('/api/admin/users')
      .set('Authorization', `Bearer ${tokenA}`);
    expect(adminForbiddenForUser.status).toBe(403);

    const globalAdmin = await request(app)
      .get('/api/analytics?scope=global')
      .set('Authorization', `Bearer ${tokenAdmin}`);
    expect(globalAdmin.status).toBe(200);
    expect(globalAdmin.body.analytics.totalScans).toBe(2);

    // DPDP account deletion request + admin listing
    const delReqRes = await request(app)
      .post('/api/user/request-delete')
      .set('Authorization', `Bearer ${tokenB}`)
      .send({ reason: 'Privacy request under DPDP' });
    expect(delReqRes.status).toBe(201);

    const adminDelList = await request(app)
      .get('/api/admin/deletion-requests?status=pending')
      .set('Authorization', `Bearer ${tokenAdmin}`);
    expect(adminDelList.status).toBe(200);
    expect(adminDelList.body.requests).toHaveLength(1);
    expect(adminDelList.body.requests[0].email).toBe('bob@example.com');
  });

  test('3. Unavailable AI engines fail cleanly without fabricating LLM, ML, RAG, or Whisper outputs', async () => {
    const unreachableEnv = {
      ...baseEnv,
      GEMINI_API_KEY: 'bad-key',
      GROQ_API_KEY: 'bad-key',
      AI_SERVICE_URL: 'http://127.0.0.1:59999',
      AI_SERVICE_TIMEOUT_MS: 800,
    };

    const failingGemini = {
      models: { generateContent: jest.fn().mockRejectedValue(new Error('Gemini down')) },
    };
    const failingGroq = {
      chat: { completions: { create: jest.fn().mockRejectedValue(new Error('Groq down')) } },
      audio: {
        transcriptions: { create: jest.fn().mockRejectedValue(new Error('Groq Whisper down')) },
      },
    };

    // Direct service verification
    const llmSvc = createLlmService(unreachableEnv, {
      geminiClient: failingGemini,
      groqClient: failingGroq,
    });
    const llmOut = await llmSvc.analyze('Verify my bank KYC urgently');
    expect(llmOut.status).toBe('unavailable');
    expect(llmOut.score).toBeNull();
    expect(llmOut.result).toBeNull();

    const mlOut = await createMlEngine(unreachableEnv).analyze('Test');
    expect(mlOut.status).toBe('not_operational');
    expect(mlOut.score).toBeNull();

    const ragOut = await createRagEngine(unreachableEnv).analyze('Test');
    expect(ragOut.status).toBe('not_operational');
    expect(ragOut.score).toBeNull();

    const app = createApp(unreachableEnv, {
      geminiClient: failingGemini,
      groqClient: failingGroq,
    });
    const reg = await request(app).post('/api/auth/register').send({
      fullName: 'Outage Tester',
      email: 'outage@example.com',
      password: 'StrongPassword123!',
    });
    const token = reg.body.accessToken;

    // Text scan still functions using deterministic rules & marks llm/ml/rag unavailable
    const scanRes = await request(app)
      .post('/api/scans/text')
      .set('Authorization', `Bearer ${token}`)
      .send({ message: 'Urgent bank KYC blocked share OTP now' });
    expect(scanRes.status).toBe(201);
    expect(scanRes.body.scan.engineBreakdown.llm.status).toBe('unavailable');
    expect(scanRes.body.scan.engineBreakdown.ml.status).toBe('not_operational');
    expect(scanRes.body.scan.engineBreakdown.rag.status).toBe('not_operational');
    expect(scanRes.body.scan.engineBreakdown.unavailableEngines).toEqual(
      expect.arrayContaining(['llm', 'ml', 'rag'])
    );

    // Audio scan returns 503 TRANSCRIPTION_UNAVAILABLE rather than fabricating transcript
    const wavPath = path.join(__dirname, 'tmp_phase6a_fail.wav');
    fs.writeFileSync(wavPath, createMinimalWavBuffer(64));
    let audioFailRes;
    try {
      audioFailRes = await request(app)
        .post('/api/scans/audio')
        .set('Authorization', `Bearer ${token}`)
        .attach('audio', wavPath, { contentType: 'audio/wav' });
    } finally {
      if (fs.existsSync(wavPath)) fs.unlinkSync(wavPath);
    }
    expect(audioFailRes.status).toBe(503);
    expect(audioFailRes.body.error.code).toBe('TRANSCRIPTION_UNAVAILABLE');
  });

  test('4. Security headers (Helmet), CORS origin enforcement, and rate limiting (429)', async () => {
    const strictLimitEnv = loadEnv({
      ...baseEnv,
      AUTH_RATE_LIMIT_MAX: '2',
      API_RATE_LIMIT_MAX: '200',
    });
    const app = createApp(strictLimitEnv);

    // Allowed CORS origin + Helmet security headers
    const healthRes = await request(app)
      .get('/api/health')
      .set('Origin', 'https://bhasha-verify.vercel.app');
    expect(healthRes.status).toBe(200);
    expect(healthRes.headers['access-control-allow-origin']).toBe(
      'https://bhasha-verify.vercel.app'
    );
    expect(healthRes.headers['access-control-allow-credentials']).toBe('true');
    expect(healthRes.headers['x-content-type-options']).toBe('nosniff');
    expect(healthRes.headers['content-security-policy']).toContain("default-src 'self'");
    expect(healthRes.headers['x-powered-by']).toBeUndefined();

    // Disallowed CORS origin rejected
    const badOriginRes = await request(app)
      .get('/api/health')
      .set('Origin', 'https://malicious-attacker.example.com');
    expect(badOriginRes.status).toBe(403);
    expect(badOriginRes.headers['access-control-allow-origin']).toBeUndefined();

    // Auth rate limiter enforces 429 on 3rd request when max=2
    await request(app).post('/api/auth/login').send({
      email: 'missing@example.com',
      password: 'WrongPassword123!',
    });
    await request(app).post('/api/auth/login').send({
      email: 'missing@example.com',
      password: 'WrongPassword123!',
    });
    const thirdTry = await request(app).post('/api/auth/login').send({
      email: 'missing@example.com',
      password: 'WrongPassword123!',
    });
    expect(thirdTry.status).toBe(429);
    expect(thirdTry.body.error.code).toBe('RATE_LIMIT_EXCEEDED');
  });

  test('5. Live Node.js <-> Python FastAPI HTTP communication + X-Internal-Secret authentication', async () => {
    const aiDir = path.resolve(__dirname, '..', '..', 'ai-service');
    const pythonExe = path.join(aiDir, '.venv', 'Scripts', 'python.exe');
    expect(fs.existsSync(pythonExe)).toBe(true);

    const port = await getFreePort();
    const internalSecret = 'live-bridge-internal-secret-9876';
    const child = spawn(
      pythonExe,
      ['-m', 'uvicorn', 'app.main:app', '--host', '127.0.0.1', '--port', String(port)],
      {
        cwd: aiDir,
        env: {
          ...process.env,
          ENVIRONMENT: 'development',
          INTERNAL_SERVICE_SECRET: internalSecret,
          ML_ACTIVE_MODEL_VERSION: 'uninitialized',
        },
        stdio: ['ignore', 'pipe', 'pipe'],
      }
    );

    try {
      const fastApiUrl = `http://127.0.0.1:${port}`;
      const health = await waitForHttpOk(`${fastApiUrl}/health`, 20000);
      expect(health.success).toBe(true);
      expect(health.engines.heuristics.operational).toBe(true);
      expect(health.engines.ml.operational).toBe(false);

      // Unauthenticated & wrong secret calls rejected with 401
      const unauthErr = await axios
        .post(`${fastApiUrl}/analyze/heuristics`, { text: 'test' })
        .catch((e) => e.response);
      expect(unauthErr.status).toBe(401);

      const wrongSecretErr = await axios
        .post(
          `${fastApiUrl}/analyze/ml`,
          { text: 'test' },
          { headers: { 'X-Internal-Secret': 'wrong-secret' } }
        )
        .catch((e) => e.response);
      expect(wrongSecretErr.status).toBe(401);

      // Authenticated Node.js bridge -> FastAPI /analyze/heuristics & /analyze/ml
      const heurRes = await axios.post(
        `${fastApiUrl}/analyze/heuristics`,
        { text: 'Urgent SBI KYC blocked share OTP now' },
        { headers: { 'X-Internal-Secret': internalSecret } }
      );
      expect(heurRes.status).toBe(200);
      expect(heurRes.data.score).toBeGreaterThan(0);

      const liveEnv = loadEnv({
        ...baseEnv,
        AI_SERVICE_URL: fastApiUrl,
        AI_SERVICE_SHARED_SECRET: internalSecret,
      });

      // Real Node mlEngine hitting real FastAPI /analyze/ml
      const mlRes = await createMlEngine(liveEnv).analyze('Urgent SBI KYC blocked');
      expect(mlRes.status).toBe('not_operational');
      expect(mlRes.reason).toMatch(/No trained ML model artifact/i);

      // Real Node transcriptionService hitting real FastAPI /transcribe with invalid magic bytes
      const badAudioPath = path.join(__dirname, 'tmp_invalid_audio.bin');
      fs.writeFileSync(badAudioPath, Buffer.from('NOT_AUDIO_BYTES'));
      try {
        const tsSvc = createTranscriptionService(liveEnv, { groqClient: null });
        await expect(tsSvc.transcribe(badAudioPath, 'audio/wav')).rejects.toMatchObject({
          statusCode: 503,
          code: 'TRANSCRIPTION_UNAVAILABLE',
        });
      } finally {
        if (fs.existsSync(badAudioPath)) fs.unlinkSync(badAudioPath);
      }

      // End-to-end Node POST /api/scans/text communicating with live FastAPI ML service
      const stubRag = {
        analyze: async () => ({ status: 'not_operational', available: false, score: null }),
      };
      const liveApp = createApp(liveEnv, { ragEngine: stubRag });
      const reg = await request(liveApp).post('/api/auth/register').send({
        fullName: 'Live Bridge User',
        email: 'livebridge@example.com',
        password: 'StrongPassword123!',
      });
      const scanRes = await request(liveApp)
        .post('/api/scans/text')
        .set('Authorization', `Bearer ${reg.body.accessToken}`)
        .send({ message: 'Urgent SBI KYC blocked share OTP' });
      expect(scanRes.status).toBe(201);
      expect(scanRes.body.scan.engineBreakdown.ml.status).toBe('not_operational');
      expect(scanRes.body.scan.engineBreakdown.ml.reason).toMatch(
        /No trained ML model artifact/i
      );
    } finally {
      child.kill('SIGTERM');
    }
  }, 30000);
});

describe('Phase 6A: MongoDB Replica Set ACID Transactional Deletion & Rollback', () => {
  let replSet;

  beforeAll(async () => {
    replSet = await MongoMemoryReplSet.create({
      replSet: { count: 1, storageEngine: 'wiredTiger' },
    });
    await mongoose.disconnect();
    await mongoose.connect(replSet.getUri());
  }, 60000);

  afterAll(async () => {
    await mongoose.disconnect();
    if (replSet) await replSet.stop();
  });

  beforeEach(async () => {
    await Promise.all([
      User.deleteMany({}),
      Scan.deleteMany({}),
      DeletionRequest.deleteMany({}),
    ]);
  });

  test('Commits full user, scans, and deletion request cleanup inside ACID transaction', async () => {
    const admin = await User.create({
      fullName: 'Admin One',
      email: 'admin-tx@example.com',
      passwordHash: 'hashed',
      role: 'admin',
      authProvider: 'local',
    });
    const victim = await User.create({
      fullName: 'Victim User',
      email: 'victim-tx@example.com',
      passwordHash: 'hashed',
      role: 'user',
      authProvider: 'local',
    });
    await Scan.create({
      userId: victim._id,
      originalMessage: 'Test scan',
      messageHash: 'a'.repeat(64),
      source: 'text',
      riskScore: 10,
      detectionResult: 'Safe',
      detectedLanguage: 'english',
      scannedAt: new Date(),
    });
    await DeletionRequest.create({
      userId: victim._id,
      userEmail: victim.email,
      status: 'pending',
    });

    const out = await deleteUserAndAssociatedData({
      targetUserId: victim._id.toString(),
      actingAdminId: admin._id.toString(),
    });

    expect(out.deletedUserId).toBe(victim._id.toString());
    expect(out.deletedScanCount).toBe(1);
    expect(await User.findById(victim._id)).toBeNull();
    expect(await Scan.countDocuments({ userId: victim._id })).toBe(0);
    const resolvedReq = await DeletionRequest.findOne({ userId: victim._id });
    expect(resolvedReq.status).toBe('completed');
    expect(resolvedReq.resolvedBy.toString()).toBe(admin._id.toString());
  });

  test('Rolls back Scan and DeletionRequest mutations if mid-transaction User deletion fails', async () => {
    const admin = await User.create({
      fullName: 'Admin Two',
      email: 'admin-rb@example.com',
      passwordHash: 'hashed',
      role: 'admin',
      authProvider: 'local',
    });
    const target = await User.create({
      fullName: 'Rollback User',
      email: 'rollback@example.com',
      passwordHash: 'hashed',
      role: 'user',
      authProvider: 'local',
    });
    await Scan.create({
      userId: target._id,
      originalMessage: 'Should survive rollback',
      messageHash: 'b'.repeat(64),
      source: 'text',
      riskScore: 20,
      detectionResult: 'Safe',
      detectedLanguage: 'english',
      scannedAt: new Date(),
    });
    await DeletionRequest.create({
      userId: target._id,
      userEmail: target.email,
      status: 'pending',
    });

    const userDeleteSpy = jest
      .spyOn(User, 'deleteOne')
      .mockRejectedValueOnce(new Error('Simulated disk error during tx'));

    try {
      await expect(
        deleteUserAndAssociatedData({
          targetUserId: target._id.toString(),
          actingAdminId: admin._id.toString(),
        })
      ).rejects.toThrow('Simulated disk error during tx');
    } finally {
      userDeleteSpy.mockRestore();
    }

    // Scan.deleteMany and DeletionRequest.updateMany ran before User.deleteOne inside the
    // transaction; ACID rollback MUST restore both the Scan document and pending status.
    expect(await User.findById(target._id)).not.toBeNull();
    expect(await Scan.countDocuments({ userId: target._id })).toBe(1);
    const stillPending = await DeletionRequest.findOne({ userId: target._id });
    expect(stillPending.status).toBe('pending');
  });
});
