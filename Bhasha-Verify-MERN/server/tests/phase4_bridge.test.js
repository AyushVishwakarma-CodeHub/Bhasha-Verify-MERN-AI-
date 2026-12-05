import http from 'node:http';
import request from 'supertest';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { loadEnv } from '../src/config/env.js';
import { createApp } from '../src/app.js';
import { User } from '../src/models/User.js';
import { Scan } from '../src/models/Scan.js';
import { ExperimentLog } from '../src/models/ExperimentLog.js';

let mongoServer;
let mockFastApiServer;
let mockFastApiUrl;
let env;
let app;

beforeAll(async () => {
  // Spin up lightweight local HTTP server simulating FastAPI /analyze/ml, /analyze/rag, /transcribe
  mockFastApiServer = http.createServer((req, res) => {
    const secret = req.headers['x-internal-secret'];
    if (secret !== 'test-bridge-secret') {
      res.writeHead(401, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ success: false }));
      return;
    }

    req.on('data', () => {});
    req.on('end', () => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      if (req.url === '/analyze/ml') {
        res.end(
          JSON.stringify({
            status: 'completed',
            available: true,
            score: 88.5,
            label: 'Scam',
            model_version: 'tfidf-lr-v1',
          })
        );
      } else if (req.url === '/analyze/rag') {
        res.end(
          JSON.stringify({
            status: 'completed',
            evidence_status: 'contradicts_official_advisory',
            similarity_score: 79.4,
            risk_score: 85.0,
            matched_entity: 'SBI',
            mismatch_flags: [
              'Requests OTP while referencing SBI, contradicting official advisories.',
            ],
            retrieved_evidence: [
              {
                source_organization: 'SBI',
                source_url: 'https://www.sbi.co.in',
              },
            ],
          })
        );
      } else {
        res.end(JSON.stringify({ status: 'ok' }));
      }
    });
  });

  await new Promise((resolve) => mockFastApiServer.listen(0, '127.0.0.1', resolve));
  const { port } = mockFastApiServer.address();
  mockFastApiUrl = `http://127.0.0.1:${port}`;

  mongoServer = await MongoMemoryServer.create();
  const uri = mongoServer.getUri();

  env = loadEnv({
    NODE_ENV: 'test',
    PORT: '5058',
    CLIENT_ORIGIN: 'http://localhost:5173',
    MONGODB_URI: uri,
    MONGODB_TLS: 'false',
    JWT_ACCESS_SECRET: 'test-access-secret-minimum-32-characters-long-1234',
    JWT_REFRESH_SECRET: 'test-refresh-secret-minimum-32-characters-long-5678',
    AI_SERVICE_URL: mockFastApiUrl,
    AI_SERVICE_SHARED_SECRET: 'test-bridge-secret',
    AUTH_RATE_LIMIT_MAX: '100',
    API_RATE_LIMIT_MAX: '500',
  });

  await mongoose.connect(uri);
  app = createApp(env);
}, 60000);

afterAll(async () => {
  await mongoose.disconnect();
  if (mongoServer) await mongoServer.stop();
  if (mockFastApiServer) {
    await new Promise((resolve) => mockFastApiServer.close(resolve));
  }
});

beforeEach(async () => {
  await Promise.all([
    User.deleteMany({}),
    Scan.deleteMany({}),
    ExperimentLog.deleteMany({}),
  ]);
});

describe('Phase 4 Node-to-FastAPI Bridge & ExperimentLog Isolation', () => {
  test('Node hybrid scan integrates operational FastAPI ML + RAG signals transparently', async () => {
    const reg = await request(app).post('/api/auth/register').send({
      fullName: 'Bridge Tester',
      email: 'bridge@example.com',
      password: 'StrongPassword123!',
    });
    const token = reg.body.accessToken;

    const scanRes = await request(app)
      .post('/api/scans/text')
      .set('Authorization', `Bearer ${token}`)
      .send({ message: 'Urgent SBI KYC blocked share OTP now' });

    expect(scanRes.status).toBe(201);
    const { scan } = scanRes.body;
    expect(scan.engineBreakdown.ml.status).toBe('completed');
    expect(scan.engineBreakdown.ml.score).toBe(88.5);
    expect(scan.engineBreakdown.rag.status).toBe('completed');
    expect(scan.engineBreakdown.rag.score).toBe(85);
    expect(scan.engineBreakdown.operationalEngines).toEqual(
      expect.arrayContaining(['rule', 'ml', 'rag'])
    );
    expect(scan.engineBreakdown.unavailableEngines).toContain('llm');
    expect(scan.detectionResult).toBe('Scam');
  });

  test('Research ExperimentLog endpoint authenticates via X-Internal-Secret and never pollutes Scan analytics', async () => {
    const unauth = await request(app).post('/api/research/experiments').send({});
    expect(unauth.status).toBe(401);

    const expRes = await request(app)
      .post('/api/research/experiments')
      .set('X-Internal-Secret', 'test-bridge-secret')
      .send({
        experimentId: 'exp_phase4_smoke',
        runName: 'baseline-smoke',
        detectionMethod: 'rule_based',
        modelVersion: 'rule-v2.0.0',
        datasetVersion: 'test-fixture-v1',
        inputLanguage: 'all',
        evaluationMetrics: { macroF1: 0.85 },
        sampleCount: 20,
      });

    expect(expRes.status).toBe(201);
    expect(await ExperimentLog.countDocuments({})).toBe(1);
    expect(await Scan.countDocuments({})).toBe(0);
  });
});
