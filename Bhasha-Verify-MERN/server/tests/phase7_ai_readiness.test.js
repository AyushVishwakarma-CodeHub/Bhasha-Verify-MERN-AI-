import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { jest } from '@jest/globals';
import { ruleEngine, detectBasicLanguage } from '../src/services/engines/ruleEngine.js';
import { fuseEngineSignals } from '../src/services/engines/hybridEngine.js';
import { createLlmService } from '../src/services/llmService.js';
import { createRagEngine } from '../src/services/engines/ragEngine.js';
import { createMlEngine } from '../src/services/engines/mlEngine.js';
import { redactSensitivePii } from '../src/services/scanService.js';
import { createTranscriptionService } from '../src/services/transcriptionService.js';
import { loadEnv } from '../src/config/env.js';
import { redactSensitive, redactSecretStrings } from '../src/utils/logger.js';

function makeTestEnv(overrides = {}) {
  return loadEnv({
    NODE_ENV: 'test',
    PORT: '5070',
    CLIENT_ORIGIN: 'http://localhost:5173',
    MONGODB_URI: 'mongodb://127.0.0.1:27017/bhasha_verify_test',
    MONGODB_TLS: 'false',
    JWT_ACCESS_SECRET: 'phase7-access-secret-minimum-32-characters-1234',
    JWT_REFRESH_SECRET: 'phase7-refresh-secret-minimum-32-characters-5678',
    LLM_TIMEOUT_MS: '800',
    AI_SERVICE_TIMEOUT_MS: '1500',
    ...overrides,
  });
}

describe('Phase 7: Heuristics, Language Edge Cases, LLM Readiness & Research Integrity', () => {
  test('1. Rule engine short-message language detection & PIN false-positive guards', () => {
    expect(detectBasicLanguage('Urgent SBI KYC OTP')).toBe('en');
    expect(detectBasicLanguage('आपका खाता बंद हो जाएगा')).toBe('hi');
    expect(detectBasicLanguage('Kal subah 10 baje meeting hai')).toBe('hinglish');
    expect(detectBasicLanguage('Urgent आपका SBI account block हो गया')).toBe('hi-en-mixed');
    expect(detectBasicLanguage('123456')).toBe('unknown');
    expect(detectBasicLanguage('?!')).toBe('unknown');

    // Postal PIN code / harmless UI phrasing does not false-trigger +35 OTP/PIN penalty
    const postal = ruleEngine.analyze('My office postal PIN code is 110001');
    expect(postal.score).toBe(0);
    expect(postal.matches.otpRequests).toBeUndefined();

    const uiPin = ruleEngine.analyze('Please pin this message for the team');
    expect(uiPin.score).toBe(0);

    // Genuine UPI/ATM PIN scams still match cleanly
    const realPinScam = ruleEngine.analyze('Urgent share your UPI PIN and CVV now');
    expect(realPinScam.matches.otpRequests).toContain('upi pin');
    expect(realPinScam.score).toBeGreaterThanOrEqual(45);
  });

  test('2. LLM service handles placeholders, invalid API keys (401/403), 429 rate limits, timeouts & secret redaction', async () => {
    // Unconfigured / placeholder API keys never invoke providers and mark NOT_CONFIGURED
    const placeholderEnv = makeTestEnv({
      GEMINI_API_KEY: 'your-gemini-api-key',
      GROQ_API_KEY: '   ',
    });
    const unconfigured = await createLlmService(placeholderEnv).analyze('Verify KYC');
    expect(unconfigured.status).toBe('unavailable');
    expect(unconfigured.attempts.map((a) => a.errorCode)).toEqual([
      'NOT_CONFIGURED',
      'NOT_CONFIGURED',
    ]);

    // Invalid Gemini key (401) + embedded secret in error message is redacted & fails over to Groq
    const badKeyErr = Object.assign(
      new Error(
        'Request to https://generativelanguage.googleapis.com?key=AIzaSyDummySecretValue1234567890 failed with Bearer gsk_SecretGroqToken1234567890'
      ),
      { status: 401 }
    );
    const geminiAuthFail = {
      models: { generateContent: jest.fn().mockRejectedValue(badKeyErr) },
    };
    const groqRateLimitErr = Object.assign(new Error('Rate limit exceeded'), {
      status: 429,
    });
    const groqRateLimited = {
      chat: { completions: { create: jest.fn().mockRejectedValue(groqRateLimitErr) } },
    };

    const outage = await createLlmService(makeTestEnv(), {
      geminiClient: geminiAuthFail,
      groqClient: groqRateLimited,
    }).analyze('Urgent bank KYC blocked');

    expect(outage.status).toBe('unavailable');
    expect(outage.score).toBeNull();
    expect(outage.attempts[0].errorCode).toBe('INVALID_API_KEY');
    expect(outage.attempts[0].message).not.toContain('AIzaSyDummySecretValue1234567890');
    expect(outage.attempts[0].message).not.toContain('gsk_SecretGroqToken1234567890');
    expect(outage.attempts[0].message).toContain('[REDACTED]');
    expect(outage.attempts[1].errorCode).toBe('RATE_LIMIT');

    // Logger string redaction removes URL query keys, bearer tokens, and Mongo URIs
    const sanitized = redactSensitive({
      error: redactSecretStrings(
        'Failed mongodb+srv://user:pass@cluster.mongodb.net/?key=AIzaSyTest1234567890123456'
      ),
    });
    expect(sanitized.error).not.toContain('user:pass');
    expect(sanitized.error).not.toContain('AIzaSyTest1234567890123456');

    // Timeout classification & clean failover to Groq
    const hangingGemini = {
      models: { generateContent: () => new Promise(() => {}) },
    };
    const workingGroq = {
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
                    detectedLanguage: 'en',
                    confidence: 0.91,
                    explanation: 'Fraudulent KYC block threat.',
                  }),
                },
              },
            ],
            usage: { prompt_tokens: 10, completion_tokens: 10, total_tokens: 20 },
          }),
        },
      },
    };

    const failover = await createLlmService(makeTestEnv({ LLM_TIMEOUT_MS: '500' }), {
      geminiClient: hangingGemini,
      groqClient: workingGroq,
    }).analyze('Urgent SBI KYC blocked');

    expect(failover.status).toBe('completed');
    expect(failover.provider).toBe('groq');
    expect(failover.failoverUsed).toBe(true);
    expect(failover.attempts[0].errorCode).toBe('TIMEOUT');
  });

  test('3. Research integrity: unavailable ML and RAG never fabricate scores or imply safety', async () => {
    const mlRes = await createMlEngine(makeTestEnv()).analyze('Benign hello message');
    const ragRes = await createRagEngine(makeTestEnv()).analyze('Benign hello message');

    expect(mlRes.status).toBe('not_operational');
    expect(mlRes.score).toBeNull();
    expect(ragRes.status).toBe('not_operational');
    expect(ragRes.score).toBeNull();

    const fused = fuseEngineSignals({
      rule: ruleEngine.analyze('Urgent SBI KYC blocked'),
      llm: { status: 'unavailable', score: null },
      urlResults: [],
      ml: mlRes,
      rag: ragRes,
    });

    expect(fused.operationalEngines).toEqual(['rule']);
    expect(fused.unavailableEngines).toEqual(
      expect.arrayContaining(['llm', 'ml', 'rag'])
    );
    expect(fused.fusionWeights).toEqual({ rule: 1 });
    expect(fused.fusionWeights.ml).toBeUndefined();
    expect(fused.fusionWeights.rag).toBeUndefined();
  });

  test('4. PII redaction covers comma-formatted Whisper OTPs and Hindi Devanagari secrets', () => {
    const englishRedacted = redactSensitivePii(
      'Urgent SBI Notification Share your OTP 445,566 immediately'
    );
    expect(englishRedacted).toContain('OTP [REDACTED_SECRET]');
    expect(englishRedacted).not.toContain('445,566');

    const hindiRedacted = redactSensitivePii(
      'तुरंत अपना ओटीपी 554433 और पिन 1234 साझा करें'
    );
    expect(hindiRedacted).toContain('ओटीपी [REDACTED_SECRET]');
    expect(hindiRedacted).toContain('पिन [REDACTED_SECRET]');
    expect(hindiRedacted).not.toContain('554433');
  });

  test('5. Groq Whisper fallback maps Multer .tmp file to MIME extension via toFile', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'bv-whisper-'));
    const tmpPath = path.join(tmpDir, 'bv_upload_test.tmp');
    await fs.writeFile(tmpPath, Buffer.from('RIFF\x00\x00\x00\x00WAVEfmt ', 'ascii'));

    let capturedRequest = null;
    const mockGroq = {
      audio: {
        transcriptions: {
          create: jest.fn(async (req) => {
            capturedRequest = req;
            return {
              text: 'Urgent bank notification share your OTP',
              language: 'en',
              duration: 2.1,
            };
          }),
        },
      },
    };

    try {
      const svc = createTranscriptionService(
        makeTestEnv({
          AI_SERVICE_URL: undefined,
          GROQ_API_KEY: 'test-groq-placeholder',
        }),
        { groqClient: mockGroq }
      );
      const res = await svc.transcribe(tmpPath, 'audio/wav');

      expect(res.ok).toBe(true);
      expect(res.engine).toBe('groq-whisper');
      expect(mockGroq.audio.transcriptions.create).toHaveBeenCalledTimes(1);
      expect(capturedRequest?.file?.name).toBe('audio.wav');
      expect(capturedRequest?.file?.type).toBe('audio/wav');
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });
});

