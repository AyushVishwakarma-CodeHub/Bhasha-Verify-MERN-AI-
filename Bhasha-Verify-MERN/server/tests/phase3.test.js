import { jest } from '@jest/globals';
import request from 'supertest';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { loadEnv } from '../src/config/env.js';
import { createApp } from '../src/app.js';
import { createLlmService } from '../src/services/llmService.js';
import {
  createUrlSecurityService,
  validateAndPinDestination,
} from '../src/services/urlSecurityService.js';
import { User } from '../src/models/User.js';
import { Scan } from '../src/models/Scan.js';
import { WebhookEvent } from '../src/models/WebhookEvent.js';

let mongoServer;
let baseEnv;

// Minimal valid WAV header (44 bytes RIFF/WAVE) for magic-byte audio upload tests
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

beforeAll(async () => {
  mongoServer = await MongoMemoryServer.create();
  const uri = mongoServer.getUri();

  baseEnv = loadEnv({
    NODE_ENV: 'test',
    PORT: '5056',
    CLIENT_ORIGIN: 'https://bhasha-verify.vercel.app,http://localhost:5173',
    MONGODB_URI: uri,
    MONGODB_TLS: 'false',
    JWT_ACCESS_SECRET: 'test-access-secret-minimum-32-characters-long-1234',
    JWT_REFRESH_SECRET: 'test-refresh-secret-minimum-32-characters-long-5678',
    GEMINI_API_KEY: 'test-gemini-placeholder',
    GROQ_API_KEY: 'test-groq-placeholder',
    GOOGLE_SAFE_BROWSING_API_KEY: 'test-gsb-placeholder',
    URLHAUS_AUTH_KEY: 'test-urlhaus-placeholder',
    PHISHTANK_APP_KEY: 'test-phishtank-placeholder',
    TWILIO_ACCOUNT_SID: 'AC00000000000000000000000000000000',
    TWILIO_AUTH_TOKEN: 'test-twilio-auth-token',
    TWILIO_WHATSAPP_FROM: 'whatsapp:+14155238886',
    TWILIO_WEBHOOK_URL: 'https://api.example.com/api/webhooks/whatsapp',
    TWILIO_VALIDATE_SIGNATURE: 'true',
    AI_SERVICE_URL: 'http://127.0.0.1:8001',
    AI_SERVICE_SHARED_SECRET: 'test-internal-secret',
    AUTH_RATE_LIMIT_MAX: '100',
    API_RATE_LIMIT_MAX: '500',
    LLM_TIMEOUT_MS: '1000',
    URL_CHECK_TIMEOUT_MS: '1000',
    MAX_AUDIO_SIZE_MB: '1',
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
    WebhookEvent.deleteMany({}),
  ]);
});

describe('Phase 2 Deployment Refinement: Cross-Origin Cookies', () => {
  test('Production env configures SameSite=None and Secure on refresh and CSRF cookies', async () => {
    const prodEnv = loadEnv({
      ...baseEnv,
      NODE_ENV: 'production',
      MONGODB_TLS: 'false',
    });
    const prodApp = createApp(prodEnv);

    const res = await request(prodApp).post('/api/auth/register').send({
      fullName: 'Cross Origin User',
      email: 'crossorigin@example.com',
      password: 'StrongPassword123!',
    });

    expect(res.status).toBe(201);
    const setCookies = res.headers['set-cookie'] || [];
    const refreshCookie = setCookies.find((c) => c.startsWith('refresh_token='));
    const csrfCookie = setCookies.find((c) => c.startsWith('csrf_token='));

    expect(refreshCookie).toMatch(/SameSite=None/i);
    expect(refreshCookie).toMatch(/Secure/i);
    expect(refreshCookie).toMatch(/HttpOnly/i);
    expect(csrfCookie).toMatch(/SameSite=None/i);
    expect(csrfCookie).toMatch(/Secure/i);
  });
});

describe('LLM Integration & Controlled Failover', () => {
  test('Gemini successful response returns validated JSON, token usage, and latency', async () => {
    const geminiMock = {
      models: {
        generateContent: jest.fn().mockResolvedValue({
          text: JSON.stringify({
            intent: 'scam',
            scamCategory: 'kyc_fraud',
            urgency: 'high',
            sensitiveRequest: true,
            detectedLanguage: 'hinglish',
            confidence: 0.94,
            explanation: 'Asks for urgent KYC update via unofficial link.',
          }),
          usageMetadata: {
            promptTokenCount: 45,
            candidatesTokenCount: 32,
            totalTokenCount: 77,
          },
        }),
      },
    };

    const groqMock = { chat: { completions: { create: jest.fn() } } };
    const llm = createLlmService(baseEnv, {
      geminiClient: geminiMock,
      groqClient: groqMock,
    });

    const out = await llm.analyze('Aapka SBI KYC urgent update karo OTP bhejo');
    expect(out.status).toBe('completed');
    expect(out.provider).toBe('gemini');
    expect(out.model).toBe('gemini-3.5-flash-lite');
    expect(out.failoverUsed).toBe(false);
    expect(out.tokenUsage.totalTokens).toBe(77);
    expect(out.result.intent).toBe('scam');
    expect(groqMock.chat.completions.create).not.toHaveBeenCalled();
  });

  test('Groq successful response works independently', async () => {
    const groqMock = {
      chat: {
        completions: {
          create: jest.fn().mockResolvedValue({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    intent: 'safe',
                    scamCategory: 'benign',
                    urgency: 'low',
                    sensitiveRequest: false,
                    detectedLanguage: 'en',
                    confidence: 0.91,
                    explanation: 'Standard non-malicious reminder.',
                  }),
                },
              },
            ],
            usage: { prompt_tokens: 40, completion_tokens: 25, total_tokens: 65 },
          }),
        },
      },
    };

    const llm = createLlmService(baseEnv, { groqClient: groqMock });
    const out = await llm.analyze('Meeting rescheduled to 3pm tomorrow.', {
      preferredProvider: 'groq',
    });

    expect(out.status).toBe('completed');
    expect(out.provider).toBe('groq');
    expect(out.model).toBe('openai/gpt-oss-120b');
    expect(out.tokenUsage.totalTokens).toBe(65);
  });

  test('Gemini-to-Groq failover triggers on Gemini 429 rate limit', async () => {
    const rateLimitErr = Object.assign(new Error('429 Too Many Requests'), {
      status: 429,
    });
    const geminiMock = {
      models: {
        generateContent: jest.fn().mockRejectedValue(rateLimitErr),
      },
    };
    const groqMock = {
      chat: {
        completions: {
          create: jest.fn().mockResolvedValue({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    intent: 'scam',
                    scamCategory: 'otp_credential_theft',
                    urgency: 'high',
                    sensitiveRequest: true,
                    detectedLanguage: 'en',
                    confidence: 0.89,
                    explanation: 'Solicits OTP under account suspension threat.',
                  }),
                },
              },
            ],
            usage: { prompt_tokens: 30, completion_tokens: 20, total_tokens: 50 },
          }),
        },
      },
    };

    const llm = createLlmService(baseEnv, {
      geminiClient: geminiMock,
      groqClient: groqMock,
    });
    const out = await llm.analyze('Share OTP immediately or account blocked.');

    expect(out.status).toBe('completed');
    expect(out.provider).toBe('groq');
    expect(out.failoverUsed).toBe(true);
    expect(out.attempts[0].errorCode).toBe('RATE_LIMIT');
  });

  test('Invalid AI JSON and schema errors never fabricate results', async () => {
    const geminiMock = {
      models: {
        generateContent: jest.fn().mockResolvedValue({ text: 'not-valid-json{{{' }),
      },
    };
    const groqMock = {
      chat: {
        completions: {
          create: jest.fn().mockResolvedValue({
            choices: [{ message: { content: JSON.stringify({ intent: 'unknown_bad' }) } }],
          }),
        },
      },
    };

    const llm = createLlmService(baseEnv, {
      geminiClient: geminiMock,
      groqClient: groqMock,
    });
    const out = await llm.analyze('Test message');

    expect(out.status).toBe('unavailable');
    expect(out.provider).toBeNull();
    expect(out.score).toBeNull();
    expect(out.attempts.map((a) => a.errorCode)).toEqual([
      'INVALID_AI_JSON',
      'INVALID_AI_SCHEMA',
    ]);
  });

  test('Provider timeout is handled gracefully without fabricating output', async () => {
    const slowEnv = loadEnv({ ...baseEnv, LLM_TIMEOUT_MS: '500' });
    const neverResolve = new Promise(() => {});
    const geminiMock = { models: { generateContent: jest.fn(() => neverResolve) } };
    const groqMock = {
      chat: { completions: { create: jest.fn(() => neverResolve) } },
    };

    const llm = createLlmService(slowEnv, {
      geminiClient: geminiMock,
      groqClient: groqMock,
    });
    const out = await llm.analyze('Timeout probe');

    expect(out.status).toBe('unavailable');
    expect(out.attempts[0].errorCode).toBe('TIMEOUT');
    expect(out.attempts[1].errorCode).toBe('TIMEOUT');
  });
});

describe('URL Threat Intelligence, SSRF & Redirect Validation', () => {
  test('SSRF blocks localhost, cloud metadata IP, private IPs, file://, and private DNS', async () => {
    await expect(validateAndPinDestination('http://127.0.0.1/admin')).rejects.toMatchObject({
      code: 'SSRF_BLOCKED_HOST',
    });
    await expect(
      validateAndPinDestination('http://169.254.169.254/latest/meta-data/')
    ).rejects.toMatchObject({ code: 'SSRF_BLOCKED_HOST' });
    await expect(validateAndPinDestination('http://10.0.0.5/internal')).rejects.toMatchObject({
      code: 'SSRF_BLOCKED_HOST',
    });
    await expect(validateAndPinDestination('file:///etc/passwd')).rejects.toMatchObject({
      code: 'SSRF_BLOCKED_PROTOCOL',
    });

    const privateDnsLookup = jest
      .fn()
      .mockResolvedValue([{ address: '192.168.1.50', family: 4 }]);
    await expect(
      validateAndPinDestination('https://evil-rebind.example', privateDnsLookup)
    ).rejects.toMatchObject({ code: 'SSRF_BLOCKED_DNS_IP' });
  });

  test('Redirect validation blocks redirect targeting internal metadata IP', async () => {
    const publicDns = jest.fn().mockResolvedValue([{ address: '93.184.216.34', family: 4 }]);
    const httpMock = {
      request: jest.fn().mockResolvedValue({
        status: 302,
        headers: { location: 'http://169.254.169.254/latest/meta-data/' },
      }),
      post: jest.fn().mockResolvedValue({ data: {} }),
    };

    const urlSvc = createUrlSecurityService(baseEnv, {
      httpClient: httpMock,
      dnsLookup: publicDns,
    });

    const result = await urlSvc.analyzeUrl('https://short.example/abc');
    expect(result.providers.ssrfBlocked).toBe(true);
    expect(result.reputationStatus).toBe('suspicious');
    expect(result.riskSignals.some((s) => s.includes('SSRF_BLOCKED'))).toBe(true);
  });

  test('URL reputation detects feed hits as malicious and leaves clean feeds as unverified (never safe)', async () => {
    const publicDns = jest.fn().mockResolvedValue([{ address: '93.184.216.34', family: 4 }]);
    const maliciousHttpMock = {
      request: jest.fn().mockResolvedValue({ status: 200, headers: {} }),
      post: jest.fn((url) => {
        if (url.includes('safebrowsing.googleapis.com')) {
          return Promise.resolve({
            data: { threats: [{ threatTypes: ['SOCIAL_ENGINEERING'] }] },
          });
        }
        return Promise.resolve({ data: { query_status: 'no_results', results: {} } });
      }),
    };

    const urlSvcMal = createUrlSecurityService(baseEnv, {
      httpClient: maliciousHttpMock,
      dnsLookup: publicDns,
    });
    const malRes = await urlSvcMal.analyzeUrl('https://sbi-kyc-login.xyz/verify');
    expect(malRes.reputationStatus).toBe('malicious');
    expect(malRes.riskScore).toBe(95);

    const cleanFeedHttpMock = {
      request: jest.fn().mockResolvedValue({ status: 200, headers: {} }),
      post: jest.fn().mockResolvedValue({ data: { threats: [], query_status: 'no_results', results: {} } }),
    };
    const urlSvcClean = createUrlSecurityService(baseEnv, {
      httpClient: cleanFeedHttpMock,
      dnsLookup: publicDns,
    });
    const cleanRes = await urlSvcClean.analyzeUrl('https://example.org/notice');
    expect(cleanRes.reputationStatus).toBe('unverified');
  });
});

describe('Audio Security, Scan Ownership, Pagination & Twilio Webhooks', () => {
  function buildTestApp(overrides = {}) {
    const defaultGemini = {
      models: {
        generateContent: jest.fn().mockResolvedValue({
          text: JSON.stringify({
            intent: 'scam',
            scamCategory: 'otp_credential_theft',
            urgency: 'high',
            sensitiveRequest: true,
            detectedLanguage: 'hinglish',
            confidence: 0.92,
            explanation: 'Urgent OTP theft detected.',
          }),
          usageMetadata: { totalTokenCount: 55 },
        }),
      },
    };
    const defaultDns = jest.fn().mockResolvedValue([{ address: '93.184.216.34', family: 4 }]);
    const defaultHttp = {
      request: jest.fn().mockResolvedValue({ status: 200, headers: {} }),
      post: jest.fn().mockResolvedValue({ data: { threats: [], query_status: 'no_results', results: {} } }),
      get: jest.fn().mockResolvedValue({ data: createMinimalWavBuffer() }),
    };

    return createApp(baseEnv, {
      geminiClient: defaultGemini,
      dnsLookup: defaultDns,
      httpClient: defaultHttp,
      ...overrides,
    });
  }

  async function registerAndToken(app, email) {
    const res = await request(app).post('/api/auth/register').send({
      fullName: 'Scan Tester',
      email,
      password: 'StrongPassword123!',
    });
    return { token: res.body.accessToken, user: res.body.user };
  }

  test('Audio upload rejects spoofed magic-bytes even with audio/mpeg header', async () => {
    const app = buildTestApp();
    const { token } = await registerAndToken(app, 'audiomagic@example.com');

    const fakeMp3 = Buffer.from('MZ_NOT_REAL_AUDIO_EXECUTABLE_PAYLOAD');
    const res = await request(app)
      .post('/api/scans/audio')
      .set('Authorization', `Bearer ${token}`)
      .attach('audio', fakeMp3, { filename: 'spoof.mp3', contentType: 'audio/mpeg' });

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('INVALID_AUDIO_FILE');
  });

  test('Audio upload rejects files exceeding MAX_AUDIO_SIZE_MB (1MB in test)', async () => {
    const app = buildTestApp();
    const { token } = await registerAndToken(app, 'audiobig@example.com');

    const oversizedWav = createMinimalWavBuffer(1024 * 1024 + 512);
    const res = await request(app)
      .post('/api/scans/audio')
      .set('Authorization', `Bearer ${token}`)
      .attach('audio', oversizedWav, { filename: 'big.wav', contentType: 'audio/wav' });

    expect(res.status).toBe(413);
    expect(res.body.error.code).toBe('FILE_TOO_LARGE');
  });

  test('Valid audio upload transcribes via faster-whisper interface and stores scan', async () => {
    const httpMock = {
      request: jest.fn().mockResolvedValue({ status: 200, headers: {} }),
      post: jest.fn((url) => {
        if (url.endsWith('/transcribe')) {
          return Promise.resolve({
            data: {
              text: 'Turant apna OTP share karo warna account band ho jayega',
              language: 'hinglish',
              model: 'faster-whisper-small',
            },
          });
        }
        return Promise.resolve({ data: { threats: [], query_status: 'no_results', results: {} } });
      }),
    };
    const app = buildTestApp({ httpClient: httpMock });
    const { token } = await registerAndToken(app, 'audiook@example.com');

    const res = await request(app)
      .post('/api/scans/audio')
      .set('Authorization', `Bearer ${token}`)
      .attach('audio', createMinimalWavBuffer(), {
        filename: 'call.wav',
        contentType: 'audio/wav',
      });

    expect(res.status).toBe(201);
    expect(res.body.scan.source).toBe('audio');
    expect(res.body.scan.detectionResult).toBe('Scam');
    expect(res.body.scan.engineBreakdown.ml.status).toBe('not_operational');
    expect(res.body.scan.engineBreakdown.rag.status).toBe('not_operational');
  });

  test('User scan ownership, PII redaction, pagination, and admin-only global analytics', async () => {
    const app = buildTestApp();
    const userA = await registerAndToken(app, 'usera@example.com');
    const userB = await registerAndToken(app, 'userb@example.com');

    // Create 3 scans for User A (with sensitive OTP & phone number)
    let firstScanId;
    for (let i = 1; i <= 3; i++) {
      const scanRes = await request(app)
        .post('/api/scans/text')
        .set('Authorization', `Bearer ${userA.token}`)
        .send({
          message: `Message ${i}: Share OTP 482910 or call 9876543210 immediately`,
        });
      expect(scanRes.status).toBe(201);
      if (i === 1) firstScanId = scanRes.body.scan._id;
      expect(scanRes.body.scan.originalMessage).toContain('[REDACTED_SECRET]');
      expect(scanRes.body.scan.originalMessage).toContain('[REDACTED_PHONE]');
    }

    // Pagination for User A
    const page2 = await request(app)
      .get('/api/scans?page=2&limit=2')
      .set('Authorization', `Bearer ${userA.token}`);
    expect(page2.status).toBe(200);
    expect(page2.body.scans).toHaveLength(1);
    expect(page2.body.pagination.total).toBe(3);
    expect(page2.body.pagination.totalPages).toBe(2);

    // User B cannot access User A's scan ID
    const forbiddenScan = await request(app)
      .get(`/api/scans/${firstScanId}`)
      .set('Authorization', `Bearer ${userB.token}`);
    expect(forbiddenScan.status).toBe(403);

    // User B cannot request global analytics
    const forbiddenGlobal = await request(app)
      .get('/api/analytics?scope=global')
      .set('Authorization', `Bearer ${userB.token}`);
    expect(forbiddenGlobal.status).toBe(403);
  });

  test('Twilio webhook validates X-Twilio-Signature, prevents duplicate MessageSid, and replies via REST API', async () => {
    const validateSigMock = jest
      .fn()
      .mockImplementation((_token, sig) => sig === 'valid-twilio-sig');

    const twilioCreateMock = jest.fn().mockResolvedValue({ sid: 'SMreply123' });
    const pendingJobs = [];
    const app = buildTestApp({
      validateTwilioSignatureFn: validateSigMock,
      twilioClient: { messages: { create: twilioCreateMock } },
      scheduleAsync: (fn) => pendingJobs.push(fn()),
    });

    // Missing/Invalid signature -> 403
    const badSigRes = await request(app)
      .post('/api/webhooks/whatsapp')
      .set('X-Twilio-Signature', 'invalid-sig')
      .type('form')
      .send({
        MessageSid: 'SM1111111111',
        From: 'whatsapp:+919999999999',
        Body: 'Urgent KYC blocked click bit.ly/scam',
      });
    expect(badSigRes.status).toBe(403);

    // Valid signature -> 200 TwiML + async processing + REST reply
    const okRes = await request(app)
      .post('/api/webhooks/whatsapp')
      .set('X-Twilio-Signature', 'valid-twilio-sig')
      .type('form')
      .send({
        MessageSid: 'SM2222222222',
        From: 'whatsapp:+919999999999',
        Body: 'Urgent KYC blocked click bit.ly/scam',
      });
    expect(okRes.status).toBe(200);
    expect(okRes.headers['content-type']).toMatch(/text\/xml/);

    await Promise.all(pendingJobs);
    expect(twilioCreateMock).toHaveBeenCalledTimes(1);
    expect(twilioCreateMock.mock.calls[0][0].to).toBe('whatsapp:+919999999999');

    // Duplicate MessageSid -> 200 acknowledged without reprocessing
    const dupRes = await request(app)
      .post('/api/webhooks/whatsapp')
      .set('X-Twilio-Signature', 'valid-twilio-sig')
      .type('form')
      .send({
        MessageSid: 'SM2222222222',
        From: 'whatsapp:+919999999999',
        Body: 'Urgent KYC blocked click bit.ly/scam',
      });
    expect(dupRes.status).toBe(200);
    expect(twilioCreateMock).toHaveBeenCalledTimes(1);
  });

  test('WhatsApp media downloader blocks lookalike twilio.com domains (SSRF) and audio upload accepts MIME codec params', async () => {
    const httpGetMock = jest.fn().mockResolvedValue({ data: createMinimalWavBuffer() });
    const twilioCreateMock = jest.fn().mockResolvedValue({ sid: 'SMreply_ssrf' });
    const validateSigMock = jest.fn().mockReturnValue(true);
    const pendingJobs = [];

    const groqMock = {
      audio: {
        transcriptions: {
          create: jest.fn().mockResolvedValue({
            text: 'Urgent bank notification share your OTP immediately',
            language: 'en',
            duration: 1.5,
          }),
        },
      },
    };

    const app = buildTestApp({
      validateTwilioSignatureFn: validateSigMock,
      twilioClient: { messages: { create: twilioCreateMock } },
      groqClient: groqMock,
      httpClient: {
        request: jest.fn().mockResolvedValue({ status: 200, headers: {} }),
        post: jest.fn().mockResolvedValue({
          data: { threats: [], query_status: 'no_results', results: {} },
        }),
        get: httpGetMock,
      },
      scheduleAsync: (fn) => pendingJobs.push(fn()),
    });

    const ssrfRes = await request(app)
      .post('/api/webhooks/whatsapp')
      .set('X-Twilio-Signature', 'valid-twilio-sig')
      .type('form')
      .send({
        MessageSid: 'SM_SSRF_LOOKALIKE',
        From: 'whatsapp:+919999999999',
        NumMedia: '1',
        MediaUrl0: 'https://eviltwilio.com/2010-04-01/Media/fake.wav',
        MediaContentType0: 'audio/wav',
      });
    expect(ssrfRes.status).toBe(200);
    await Promise.all(pendingJobs);
    expect(httpGetMock).not.toHaveBeenCalled();

    const { token } = await registerAndToken(app, 'codecparam@example.com');
    const wavUploadRes = await request(app)
      .post('/api/scans/audio')
      .set('Authorization', `Bearer ${token}`)
      .attach('audio', createMinimalWavBuffer(), {
        filename: 'mic.wav',
        contentType: 'audio/wav; codecs=pcm',
      });
    expect(wavUploadRes.status).toBe(201);
    expect(wavUploadRes.body.scan.source).toBe('audio');
  });

  test('WhatsApp status, authenticated simulate endpoint, legacy webhook path, empty MediaUrl0, and CDN redirect security', async () => {
    const validateSigMock = jest.fn().mockReturnValue(true);
    const twilioCreateMock = jest.fn().mockResolvedValue({ sid: 'SM_CDN_OK' });
    const wavBuf = createMinimalWavBuffer();
    const httpGetMock = jest.fn().mockImplementation((url) => {
      if (url.startsWith('https://api.twilio.com/')) {
        return Promise.resolve({
          status: 307,
          headers: { location: 'https://media.twiliocdn.com/audio/clip1.wav' },
          data: Buffer.alloc(0),
        });
      }
      return Promise.resolve({
        status: 200,
        headers: {},
        data: wavBuf,
      });
    });

    const groqMock = {
      audio: {
        transcriptions: {
          create: jest.fn().mockResolvedValue({
            text: 'Aapka KYC pending hai OTP bhejo',
            language: 'hi',
            duration: 1.2,
          }),
        },
      },
    };

    const pendingJobs = [];
    const app = buildTestApp({
      validateTwilioSignatureFn: validateSigMock,
      twilioClient: { messages: { create: twilioCreateMock } },
      groqClient: groqMock,
      dnsLookup: async () => [{ address: '93.184.216.34', family: 4 }],
      httpClient: {
        request: jest.fn().mockResolvedValue({ status: 200, headers: {} }),
        post: jest.fn().mockResolvedValue({
          data: { threats: [], query_status: 'no_results', results: {} },
        }),
        get: httpGetMock,
      },
      scheduleAsync: (fn) => pendingJobs.push(fn()),
    });

    // 1. Public status endpoint exposes booleans without leaking secrets
    const statusRes = await request(app).get('/api/webhooks/whatsapp/status');
    expect(statusRes.status).toBe(200);
    expect(statusRes.body.status).toEqual({
      twilioConfigured: true,
      whatsappFromConfigured: true,
      webhookUrlConfigured: true,
      signatureValidationEnabled: true,
      readyForLiveTwilio: true,
      webhookPath: '/api/webhooks/whatsapp',
      legacyWebhookPath: '/api/webhook/whatsapp',
    });

    // 2. Simulate endpoint requires auth, then runs whatsapp_text scan when authenticated
    const unauthSim = await request(app)
      .post('/api/webhooks/whatsapp/simulate')
      .send({ message: 'Urgent KYC blocked send OTP 123456' });
    expect(unauthSim.status).toBe(401);

    const { token } = await registerAndToken(app, 'whatsapp_sim@example.com');
    const simRes = await request(app)
      .post('/api/webhooks/whatsapp/simulate')
      .set('Authorization', `Bearer ${token}`)
      .send({ message: 'Urgent KYC blocked send OTP 123456' });
    expect(simRes.status).toBe(201);
    expect(simRes.body.reply).toContain('*Bhasha-Verify Result*');
    expect(simRes.body.scan.source).toBe('whatsapp_text');
    expect(simRes.body.scan.originalMessage).not.toContain('123456');

    // 3. Legacy /api/webhook/whatsapp path + empty MediaUrl0='' works cleanly
    const legacyRes = await request(app)
      .post('/api/webhook/whatsapp')
      .set('X-Twilio-Signature', 'valid-twilio-sig')
      .type('form')
      .send({
        MessageSid: 'SM_LEGACY_PATH_1',
        From: 'whatsapp:+919999999999',
        Body: 'Urgent SBI KYC blocked',
        NumMedia: '0',
        MediaUrl0: '',
      });
    expect(legacyRes.status).toBe(200);

    // 4. Twilio 307 redirect to media.twiliocdn.com downloads audio WITHOUT forwarding Basic auth header
    const cdnAudioRes = await request(app)
      .post('/api/webhooks/whatsapp')
      .set('X-Twilio-Signature', 'valid-twilio-sig')
      .type('form')
      .send({
        MessageSid: 'SM_CDN_REDIRECT_1',
        From: 'whatsapp:+919999999999',
        NumMedia: '1',
        MediaUrl0: 'https://api.twilio.com/2010-04-01/Accounts/AC1/Media/ME1',
        MediaContentType0: 'audio/wav; codecs=pcm',
      });
    expect(cdnAudioRes.status).toBe(200);

    await Promise.all(pendingJobs);
    expect(httpGetMock).toHaveBeenCalledTimes(2);
    expect(httpGetMock.mock.calls[0][1].headers.Authorization).toMatch(/^Basic /);
    expect(httpGetMock.mock.calls[1][0]).toBe('https://media.twiliocdn.com/audio/clip1.wav');
    expect(httpGetMock.mock.calls[1][1].headers).toBeUndefined();
    expect(twilioCreateMock).toHaveBeenCalledTimes(2);
  });
});

