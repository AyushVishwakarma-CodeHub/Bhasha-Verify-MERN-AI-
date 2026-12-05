# Free AI Infrastructure & Model Selection Evaluation

This document records the verified free-tier APIs, open-source models, trade-offs, and fallback rules finalized in Phase 1. **No fake responses or mock transcripts are permitted in production.**

---

## 1. LLM APIs (Contextual & Social-Engineering Analysis)

### Primary: Google Gemini API (`gemini-3.8-flash` / `gemini-3.5-flash-lite`)
- **Role**: Primary contextual scam detector, Hinglish/Indic semantic interpreter, and structured JSON explainer.
- **Why**: Strong multilingual and code-mixed Hindi-English comprehension with native structured JSON output support (`response_mime_type: "application/json"`).
- **Lifecycle Note**: Both `gemini-2.0-flash` and `gemini-2.5-flash` are deprecated (effective December 1, 2026, `gemini-2.5-flash` auto-routes to `gemini-3.5-flash-lite`). Configuration exposes `GEMINI_MODEL=gemini-3.8-flash` and `GEMINI_LITE_MODEL=gemini-3.5-flash-lite` via environment variables so upgrades require zero code changes.
- **Verified Free-Tier Limitations**:
  - Enforced **per Google Cloud / AI Studio project** across RPM, TPM, and RPD (resets midnight Pacific Time); exact numeric limits fluctuate dynamically per model inside the Google AI Studio Rate Limit dashboard.
  - Exceeding quotas raises `429 Resource Exhausted`.
  - **Privacy Trade-off**: Prompts and responses sent on the Google AI Studio Free Tier may be reviewed by human annotators and used for Google product improvement (unlike paid Tier 1+). Do not submit unredacted regulated PII; state this clearly in Privacy Policy.

### Secondary / Failover: Groq API (`openai/gpt-oss-120b`, `openai/gpt-oss-20b`)
- **Role**: High-speed secondary LLM when Gemini returns `429`/timeout, and independent open-weights LLM benchmark target for the research paper.
- **Lifecycle Note**: Legacy `llama-3.1-8b-instant` and `llama-3.3-70b-versatile` were deprecated on June 17, 2026 and shut down for free/developer-tier users on August 16, 2026. Configuration uses `GROQ_LLM_MODEL=openai/gpt-oss-120b` and `GROQ_LLM_FALLBACK_MODEL=openai/gpt-oss-20b`.
- **Verified Free-Tier Limitations** (organization-level, no credit card required):
  - **`openai/gpt-oss-20b`**: High-throughput lightweight tier (~1,000 tok/s, 131K context window; `$0.075/$0.30` per 1M input/output tokens if moving beyond free sandbox quotas).
  - **`openai/gpt-oss-120b`**: Flagship open-weights reasoning tier (~500 tok/s, 131K context window; `$0.15/$0.60` per 1M input/output tokens if scaling past free sandbox quotas).
  - Subject to model rotation, organization RPM/TPM/RPD caps, and `429 Too Many Requests` on burst traffic (requires exponential backoff and explicit degradation telemetry rather than silent mocking).

---

## 2. Machine Learning Models (`ai-service/`)

> **Rule**: No ML model will be trained until a curated, labeled, de-duplicated multilingual dataset and train/validation/test split protocol are finalized.

| Candidate | Role in Bhasha-Verify | Strengths | Limitations / Cost | Recommendation |
| :--- | :--- | :--- | :--- | :--- |
| **TF-IDF (char + word n-grams) + Logistic Regression** | Mandatory interpretable baseline | Ultra-fast (<2 ms CPU), zero GPU cost, handles Hinglish spelling noise well via char n-grams (`3–5`), strong academic baseline | Weak on deep semantic paraphrasing and unseen metaphors | **Adopt as Baseline Model** |
| **FastText** | Subword linear baseline | Subword embeddings capture Romanized spelling variations; tiny memory footprint | Static embeddings lack sentence-level context | **Optional Ablation Baseline** |
| **IndicBERT / IndicBERTv2** | Primary South-Asian transformer | Pre-trained specifically on Indian languages; smaller & faster than XLM-R; strong on Indic financial/tele-fraud phrasing | Requires entity masking (`[URL]`, `[PHONE]`) for obfuscated spam; weaker on non-Indic global languages | **Primary Fine-Tune Target (Hinglish/Indic)** |
| **XLM-RoBERTa (`xlm-roberta-base`)** | Cross-lingual transformer comparator | 100-language SentencePiece vocabulary handles mixed Devanagari + Latin scripts robustly | ~270M params (~550M for `-large`), higher CPU latency and RAM | **Benchmark Comparator / Heavy Tier** |

---

## 3. Retrieval-Augmented Generation (RAG)

The PHP prototype's 3-template Bag-of-Words stub (`RAGService.php`) is replaced with genuine semantic retrieval:
- **Vector Index**: **FAISS (`faiss-cpu`)** local flat/HNSW index (zero external DB cost; easily portable to MongoDB Atlas Vector Search later).
- **Embedding Model Selection**:
  - **Default (Low-RAM Free Hosting / CPU)**: `sentence-transformers/paraphrase-multilingual-MiniLM-L12-v2` (~118M params, ~0.5 GB RAM, 50+ languages, fast CPU inference).
  - **High-Accuracy Research Tier (when >=2–4 GB RAM available)**: `BAAI/bge-m3` (100+ languages, up to 8,192 tokens, dense + sparse hybrid retrieval ideal for Hinglish + Devanagari).
- **Corpus**: Curated official advisories and communication formats from Indian banks (SBI, HDFC, ICICI, Axis, PNB, RBI), NPCI/UPI, CERT-In, and Income Tax / UIDAI portals stored in `officialTemplates`.

---

## 4. URL Security & Threat Intelligence

| Service | Pricing & Licensing Rule | Rate / Operational Limits | Integration Role |
| :--- | :--- | :--- | :--- |
| **Google Safe Browsing API v5** | **Free strictly for non-commercial use** (v4 is deprecated, sunset **March 31, 2027**). Commercial deployment requires **Google Web Risk API** (100k free `uris.search` calls/month, then pay-as-you-go). | Standard project lookup quotas (thousands RPM) | Primary malicious/phishing URL check for academic/non-commercial builds |
| **URLhaus (abuse.ch)** | **Free for community, research & non-commercial use** under fair use; commercial bulk queries require paid subscription. | Requires abuse.ch Auth Key; bulk feeds update every 5 min (do not over-poll) | Malware/payload distribution URL reputation |
| **PhishTank** | **Free** for developers and researchers | Requires app key + descriptive `User-Agent`; strict hourly limits (HTTP `509` on excess) | Community-verified phishing URL lookup |
| **In-House Lexical + Redirect Analyzer** | **100% Free & Self-Hosted** | Bounded by SSRF-safe timeout & max-redirect hops (<=5) | Extracts schemeless URLs, unshortens `bit.ly`/shorteners safely, detects punycode, raw IPs, and bank typosquatting |

---

## 5. Audio Processing (Speech-to-Text)

| Option | Cost & Hosting | Multilingual / Hindi Quality | Decision |
| :--- | :--- | :--- | :--- |
| **`faster-whisper`** (`small` / `medium` INT8 via CTranslate2) | **Free** (local CPU/GPU inside `ai-service/`) | Same WER as OpenAI Whisper at **up to 4x faster speed** and lower RAM; supports Hindi, Hinglish, and regional languages | **Primary ASR Engine** (zero per-minute API cost) |
| **OpenAI `whisper` (PyTorch)** | Free (local) | Identical accuracy to `faster-whisper`, much slower & higher memory | **Rejected** in favor of `faster-whisper` |
| **Groq Whisper (`whisper-large-v3-turbo` / `whisper-large-v3`)** | Free-tier quota (org RPM/TPD limits) | Very high accuracy & LPU speed | **Secondary Fallback** when local CPU container is overloaded or `small` model confidence is low |

