import axios from 'axios';

/**
 * Integration interface for Phase 4 Python FastAPI ML classifier.
 * Explicitly reports 'not_operational' until Phase 4 training & deployment are complete.
 */
export function createMlEngine(env) {
  return {
    async analyze(_message) {
      if (!env.AI_SERVICE_URL) {
        return {
          status: 'not_operational',
          available: false,
          score: null,
          modelVersion: null,
          reason: 'ML classifier deferred to Phase 4 (AI_SERVICE_URL not configured)',
        };
      }

      try {
        const start = Date.now();
        const res = await axios.post(
          `${env.AI_SERVICE_URL.replace(/\/$/, '')}/analyze/ml`,
          { text: _message },
          {
            timeout: Math.min(env.AI_SERVICE_TIMEOUT_MS, 5000),
            headers: env.AI_SERVICE_SHARED_SECRET
              ? { 'X-Internal-Secret': env.AI_SERVICE_SHARED_SECRET }
              : {},
          }
        );

        if (res.data?.status === 'completed') {
          return {
            status: 'completed',
            available: true,
            score: res.data.score,
            label: res.data.label,
            modelVersion: res.data.model_version || 'unknown',
            latencyMs: Date.now() - start,
          };
        }

        return {
          status: 'not_operational',
          available: false,
          score: null,
          modelVersion: null,
          reason: res.data?.reason || 'ML model not active in ai-service',
        };
      } catch {
        return {
          status: 'not_operational',
          available: false,
          score: null,
          modelVersion: null,
          reason: 'AI service ML endpoint unreachable',
        };
      }
    },
  };
}

