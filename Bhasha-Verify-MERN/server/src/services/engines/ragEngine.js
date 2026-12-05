import axios from 'axios';

/**
 * Integration bridge to Python FastAPI /analyze/rag (Sentence Transformers + FAISS).
 * Reports 'not_operational' if AI_SERVICE_URL is unconfigured or unreachable.
 */
export function createRagEngine(env) {
  return {
    async analyze(message) {
      if (!env.AI_SERVICE_URL) {
        return {
          status: 'not_operational',
          available: false,
          score: null,
          similarityScore: null,
          evidenceStatus: 'service_unconfigured',
          retrievedEvidence: [],
          mismatchFlags: [],
          reason: 'FAISS RAG service unreachable (AI_SERVICE_URL not configured)',
        };
      }

      try {
        const start = Date.now();
        const res = await axios.post(
          `${env.AI_SERVICE_URL.replace(/\/$/, '')}/analyze/rag`,
          { text: message },
          {
            timeout: Math.min(env.AI_SERVICE_TIMEOUT_MS, 10000),
            headers: env.AI_SERVICE_SHARED_SECRET
              ? { 'X-Internal-Secret': env.AI_SERVICE_SHARED_SECRET }
              : {},
          }
        );

        if (res.data?.status === 'completed') {
          return {
            status: 'completed',
            available: true,
            score: res.data.risk_score ?? null,
            similarityScore: res.data.similarity_score ?? null,
            evidenceStatus: res.data.evidence_status || 'insufficient_evidence',
            mentionedEntities: res.data.mentioned_entities || [],
            mismatchFlags: res.data.mismatch_flags || [],
            retrievedEvidence: res.data.retrieved_evidence || [],
            embeddingModel: res.data.embedding_model || null,
            latencyMs: Date.now() - start,
          };
        }

        return {
          status: 'not_operational',
          available: false,
          score: null,
          similarityScore: null,
          evidenceStatus: res.data?.evidence_status || 'unavailable',
          retrievedEvidence: [],
          mismatchFlags: [],
          reason: res.data?.reason || 'RAG engine not active in ai-service',
        };
      } catch {
        return {
          status: 'not_operational',
          available: false,
          score: null,
          similarityScore: null,
          evidenceStatus: 'unreachable',
          retrievedEvidence: [],
          mismatchFlags: [],
          reason: 'AI service RAG endpoint unreachable',
        };
      }
    },
  };
}
