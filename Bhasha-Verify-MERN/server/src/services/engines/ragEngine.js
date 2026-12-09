import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import axios from 'axios';
import { GoogleGenAI } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ADVISORIES_PATH = path.resolve(__dirname, '../../data/official_advisories.json');
const GEMINI_EMBEDDING_MODEL = 'gemini-embedding-001';
const GEMINI_MATCH_THRESHOLD = 0.62;
const GEMINI_ITEM_MIN_SIMILARITY = 0.60;

const ENTITY_ALIASES = {
  RBI: ['rbi', 'reserve bank'],
  NPCI: ['npci', 'upi'],
  SBI: ['sbi', 'state bank'],
  'HDFC Bank': ['hdfc'],
  'ICICI Bank': ['icici'],
  'Axis Bank': ['axis bank', 'axis'],
  PNB: ['pnb', 'punjab national'],
  'CERT-In': ['cert-in', 'certin'],
  'DoT Sanchar Saathi': ['sanchar saathi', 'chakshu', 'dot'],
  'National Cyber Crime Reporting Portal': ['cybercrime', '1930'],
};

const EXTRA_OFFICIAL_DOMAINS = {
  RBI: ['rbi.bank.in', 'rbiretaildirect.org.in'],
  NPCI: ['npci.bank.in'],
  SBI: [
    'sbi.bank.in',
    'onlinesbi.sbi.bank.in',
    'remit.sbi',
    'yonobusiness.sbi',
    'bank.sbi',
    'sbipayments.com',
    'sbigeneral.in',
    'sbisecurities.in',
    'sbimf.com',
    'sbilife.co.in',
    'sbicard.com',
  ],
  'HDFC Bank': ['hdfc.bank.in', 'hdfcbank.bank.in'],
  'ICICI Bank': ['icici.bank.in'],
  'Axis Bank': ['axis.bank.in'],
  PNB: ['pnb.bank.in'],
};

const URL_EXTRACT_RE = /https?:\/\/[^\s<>'")]+/gi;
const DEFENSIVE_DISCLAIMER_RE =
  /(?:\b(?:never|do\s+not|don't|avoid|refrain\s+from|beware\s+of)\b[^.!?\n]{0,80}\b(?:asks?|asking|share|sharing|send|sending|enter|provide|give|disclose|click|install)\b[^.!?\n]{0,80}|(?:कभी\s+(?:भी)?|किसी\s+के\s+साथ)[^.!?\n।]{0,60}(?:नहीं\s+मांगता|साझा\s+न\s+करें|शेयर\s+न\s+करें))/gi;
const UNSAFE_REQUEST_RE =
  /\b(otp|pin|cvv|mpin|password|anydesk|teamviewer|apk|update\s+kyc|verify\s+kyc|collect\s+request|approve\s+payment|blocked|suspended)\b/i;

function hasUnsafePromptText(text) {
  const withoutDisclaimers = String(text || '').replace(DEFENSIVE_DISCLAIMER_RE, ' ');
  return UNSAFE_REQUEST_RE.test(withoutDisclaimers);
}

function escapeRegex(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function extractDomains(text) {
  const domains = [];
  const matches = String(text || '').match(URL_EXTRACT_RE) || [];
  for (const raw of matches) {
    const cleaned = raw.replace(/[.,;!?]+$/, '');
    try {
      const host = new URL(cleaned).hostname.toLowerCase().replace(/\.$/, '');
      if (host) domains.push(host);
    } catch {
      // Ignore malformed URL tokens
    }
  }
  return domains;
}

function detectMentionedEntities(text) {
  const lower = String(text || '').toLowerCase();
  const found = [];
  for (const [org, aliases] of Object.entries(ENTITY_ALIASES)) {
    if (aliases.some((alias) => new RegExp(`\\b${escapeRegex(alias)}\\b`).test(lower))) {
      found.push(org);
    }
  }
  return found;
}

function normalizeVector(values) {
  const arr = Float32Array.from(values || []);
  let normSq = 0;
  for (let i = 0; i < arr.length; i++) {
    normSq += arr[i] * arr[i];
  }
  const norm = Math.sqrt(normSq);
  if (norm > 0) {
    for (let i = 0; i < arr.length; i++) {
      arr[i] /= norm;
    }
  }
  return arr;
}

function dotProduct(a, b) {
  const len = Math.min(a.length, b.length);
  let sum = 0;
  for (let i = 0; i < len; i++) {
    sum += a[i] * b[i];
  }
  return sum;
}

/**
 * Institutional RAG verifier:
 * 1. Remote Python FastAPI /analyze/rag (Sentence Transformers + FAISS) when AI_SERVICE_URL is configured.
 * 2. In-process Gemini Embedding RAG (`gemini-embedding-001` over official_advisories.json) when
 *    AI_SERVICE_URL is unconfigured/unreachable and Gemini embeddings are available.
 * Never fabricates matches or marks unverified messages safe when unavailable.
 */
export function createRagEngine(env, { geminiClient = null } = {}) {
  let cachedAdvisories = null;
  let cachedVectors = null;
  let vectorInitPromise = null;

  function canUseGeminiEmbeddings() {
    if (geminiClient && typeof geminiClient?.models?.embedContent === 'function') {
      return true;
    }
    if (geminiClient) {
      // Test supplied a Gemini mock without embedContent
      return false;
    }
    if (env.isTest) {
      // Never hit external Gemini network automatically in NODE_ENV=test
      return false;
    }
    return Boolean(env.GEMINI_API_KEY);
  }

  function getEmbedClient() {
    if (geminiClient) return geminiClient;
    return new GoogleGenAI({ apiKey: env.GEMINI_API_KEY });
  }

  async function ensureAdvisoryVectors(client) {
    if (cachedAdvisories && cachedVectors) {
      return { advisories: cachedAdvisories, vectors: cachedVectors };
    }
    if (!vectorInitPromise) {
      vectorInitPromise = (async () => {
        const raw = await fs.readFile(ADVISORIES_PATH, 'utf8');
        const advisories = JSON.parse(raw);
        if (!Array.isArray(advisories) || advisories.length === 0) {
          throw new Error('Official advisories knowledge base is empty');
        }

        const texts = advisories.map(
          (rec) => `${rec.source_organization} (${rec.category}): ${rec.content}`
        );
        const timeoutMs = Math.min(env.LLM_TIMEOUT_MS || 12000, 10000);
        const res = await Promise.race([
          client.models.embedContent({
            model: GEMINI_EMBEDDING_MODEL,
            contents: texts,
          }),
          new Promise((_, reject) =>
            setTimeout(() => reject(new Error('Advisory embedding timed out')), timeoutMs)
          ),
        ]);

        const embeddings = res?.embeddings;
        if (!Array.isArray(embeddings) || embeddings.length !== advisories.length) {
          throw new Error('Unexpected embedding batch count for official advisories');
        }

        cachedAdvisories = advisories;
        cachedVectors = embeddings.map((e) => normalizeVector(e.values));
        return { advisories: cachedAdvisories, vectors: cachedVectors };
      })().finally(() => {
        vectorInitPromise = null;
      });
    }
    return vectorInitPromise;
  }

  async function analyzeViaGeminiEmbeddings(message) {
    const start = Date.now();
    const client = getEmbedClient();
    const { advisories, vectors } = await ensureAdvisoryVectors(client);

    const timeoutMs = Math.min(env.LLM_TIMEOUT_MS || 12000, 8000);
    const queryRes = await Promise.race([
      client.models.embedContent({
        model: GEMINI_EMBEDDING_MODEL,
        contents: String(message || '').slice(0, 4000),
      }),
      new Promise((_, reject) =>
        setTimeout(() => reject(new Error('Query embedding timed out')), timeoutMs)
      ),
    ]);

    const queryValues = queryRes?.embeddings?.[0]?.values;
    if (!Array.isArray(queryValues) || queryValues.length === 0) {
      throw new Error('Empty query embedding returned by Gemini');
    }
    const queryVec = normalizeVector(queryValues);

    const mentionedOrgs = detectMentionedEntities(message);
    const ranked = advisories
      .map((rec, idx) => ({
        rec,
        similarity: dotProduct(vectors[idx], queryVec),
      }))
      .sort((a, b) => b.similarity - a.similarity);

    const bestSim = ranked[0] ? Number(ranked[0].similarity.toFixed(4)) : 0;
    const messageDomains = extractDomains(message);
    const hasUnsafePrompt = hasUnsafePromptText(message);

    const mismatchFlags = [];
    let evidenceStatus = 'insufficient_evidence';
    let riskScore = null;

    if (bestSim >= GEMINI_MATCH_THRESHOLD) {
      evidenceStatus = 'verified_advisory_match';
    } else if (mentionedOrgs.length > 0) {
      evidenceStatus = 'entity_mentioned_low_semantic_match';
    }

    const relevantRanked =
      evidenceStatus === 'insufficient_evidence'
        ? []
        : ranked
            .filter(
              ({ rec, similarity }) =>
                similarity >= GEMINI_ITEM_MIN_SIMILARITY ||
                mentionedOrgs.includes(rec.source_organization)
            )
            .slice(0, 3);

    const retrievedEvidence = relevantRanked.map(({ rec, similarity }) => ({
      id: rec.id,
      source_organization: rec.source_organization,
      category: rec.category,
      source_url: rec.source_url,
      verified_date: rec.verified_date,
      provenance: rec.provenance,
      content: rec.content,
      official_domains: rec.official_domains || [],
      similarity_score: Number(similarity.toFixed(4)),
    }));

    if (mentionedOrgs.length > 0) {
      const allowedDomains = new Set();
      for (const org of mentionedOrgs) {
        for (const d of EXTRA_OFFICIAL_DOMAINS[org] || []) {
          allowedDomains.add(d);
        }
        for (const rec of advisories) {
          if (rec.source_organization === org) {
            for (const d of rec.official_domains || []) {
              allowedDomains.add(d);
            }
          }
        }
      }

      const unofficialDomains = messageDomains.filter(
        (d) => ![...allowedDomains].some((off) => d === off || d.endsWith(`.${off}`))
      );

      if (unofficialDomains.length > 0) {
        mismatchFlags.push(
          `Mentions ${mentionedOrgs.join(', ')} with unofficial domain(s): ${unofficialDomains.join(', ')}.`
        );
      }
      if (hasUnsafePrompt) {
        mismatchFlags.push(
          `Requests OTP/PIN/KYC/remote-access while referencing ${mentionedOrgs.join(', ')}, contradicting retrieved official advisories.`
        );
      }

      if (mismatchFlags.length > 0) {
        evidenceStatus = 'contradicts_official_advisory';
        riskScore = unofficialDomains.length > 0 && hasUnsafePrompt ? 85.0 : 72.0;
      }
    }

    return {
      status: 'completed',
      available: true,
      score: riskScore,
      similarityScore: Number((bestSim * 100).toFixed(2)),
      evidenceStatus,
      mentionedEntities: mentionedOrgs,
      mismatchFlags,
      retrievedEvidence,
      embeddingModel: GEMINI_EMBEDDING_MODEL,
      latencyMs: Date.now() - start,
    };
  }

  return {
    async analyze(message) {
      let fastApiFailureReason = null;

      if (env.AI_SERVICE_URL) {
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

          fastApiFailureReason = res.data?.reason || 'RAG engine not active in ai-service';
        } catch (err) {
          fastApiFailureReason = err?.message || 'FAISS RAG service unreachable';
        }
      }

      if (canUseGeminiEmbeddings()) {
        try {
          return await analyzeViaGeminiEmbeddings(message);
        } catch (err) {
          return {
            status: 'not_operational',
            available: false,
            score: null,
            similarityScore: null,
            evidenceStatus: 'unavailable',
            retrievedEvidence: [],
            mismatchFlags: [],
            reason: fastApiFailureReason
              ? `${fastApiFailureReason}; Gemini RAG fallback failed (${err.message})`
              : `Gemini embedding RAG unavailable (${err.message})`,
          };
        }
      }

      return {
        status: 'not_operational',
        available: false,
        score: null,
        similarityScore: null,
        evidenceStatus: env.AI_SERVICE_URL ? 'unavailable' : 'service_unconfigured',
        retrievedEvidence: [],
        mismatchFlags: [],
        reason:
          fastApiFailureReason ||
          'RAG verification unavailable (neither AI_SERVICE_URL nor Gemini embeddings configured)',
      };
    },
  };
}
