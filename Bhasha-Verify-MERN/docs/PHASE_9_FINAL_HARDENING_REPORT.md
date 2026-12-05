# Bhasha-Verify MERN — Phase 9 Final Hardening Report

**Date:** December 2, 2026  
**Scope:** `Bhasha-Verify-MERN/` only (legacy PHP/MySQL workspace untouched; `git status --short` shows `?? Bhasha-Verify-MERN/`)  
**Database State:** MongoDB Atlas (`bhasha_verify`) verified clean at `0` documents across all 6 collections (`users`, `webhookevents`, `deletionrequests`, `officialtemplates`, `scans`, `experimentlogs`); no administrator provisioned.

---

## Status Summary by Deliverable

| Phase 9 Task | Status | Notes |
| :--- | :--- | :--- |
| Task 1 — Environment & Security Audit | **PASS** | `.gitignore` verified via `git check-ignore`; env templates & defaults hardened; production key rotation noted as pre-deploy blocker |
| Task 2 — Windows Resource & RAG Stability | **PASS** | Diagnosed native `torch`/`safetensors` meta-mmap crash + 4.05 GB commit pressure; stabilized via `low_cpu_mem_usage=False`, explicit `cpu` device, and single-threaded BLAS/OpenMP |
| Task 3 — Full-Stack RAG Verification | **PASS** | Verified live end-to-end (`React Vite :5173` → `Express :5000` → `FastAPI :8001` → `FAISS/MiniLM` → `MongoDB Atlas`) with synthetic SBI/UPI phishing & benign probes |
| Task 4 — Production Backend Review | **PASS** | Fixed Twilio lookalike domain SSRF & redirect credential risk, `MediaRecorder` codec MIME upload filtering, and updated `GEMINI_MODEL` default with regression tests |
| Task 5 — Frontend Production Review | **PASS** | Verified XSS protection, auth/CSRF flow, public `VITE_*` isolation, responsive views, added catch-all route redirect and `vercel.json` security headers |
| Task 6 — Deployment Preparation Only | **PASS** | Hardened `ai-service/Dockerfile` for `$PORT`, added `render.yaml` Blueprint and `docs/DEPLOYMENT_GUIDE.md`; nothing deployed |
| Task 7 — Final Sequential Regression Tests | **PASS** | All 7 checks passed cleanly in sequential execution (`ruff`, `pytest`, `server eslint`, `server jest --runInBand`, `client eslint`, `vitest`, `vite build`) |
| Google OAuth / Twilio / Threat Feeds Live Checks | **NOT IMPLEMENTED / UNVERIFIED LIVE** | Google OAuth, Twilio WhatsApp, Google Safe Browsing, URLhaus, and PhishTank are code/mock-tested in Jest; external production credentials were not configured for live runs |
| Trained ML Classifier | **NOT IMPLEMENTED** | Intentionally kept `ML_ACTIVE_MODEL_VERSION=uninitialized` pending curated & evaluated dataset |

---

## 1. Changes Made & Files Modified

### Modified Files
- [`server/src/config/env.js`](../server/src/config/env.js): Updated default `GEMINI_MODEL` from `gemini-3.8-flash` (which timed out / returned `503` in Phase 8) to verified operational `gemini-3.5-flash-lite`.
- [`server/.env.example`](../server/.env.example): Documented `MONGODB_TLS=true` and updated `GEMINI_MODEL` default to `gemini-3.5-flash-lite`.
- [`.env.example`](../.env.example): Updated `GEMINI_MODEL` default to `gemini-3.5-flash-lite` and fixed `FAISS_INDEX_PATH` mismatch to `FAISS_INDEX_DIR=./app/data/faiss_index`.
- [`server/src/services/whatsappService.js`](../server/src/services/whatsappService.js): Hardened `downloadAuthenticatedTwilioMedia()` host validation to exact boundary check (`host === 'twilio.com' || host.endsWith('.twilio.com')`) and disabled automatic redirects (`maxRedirects: 0`) so `Basic` Twilio credentials cannot follow redirects off Twilio origins.
- [`server/src/middleware/upload.js`](../server/src/middleware/upload.js): Normalized Multer `file.mimetype` with `.split(';')[0].trim().toLowerCase()` so parameterized browser `MediaRecorder` uploads (e.g. `audio/wav; codecs=pcm`, `audio/webm; codecs=opus`) pass filter validation prior to binary magic-byte inspection.
- [`ai-service/app/engines/rag.py`](../ai-service/app/engines/rag.py):
  - Set `OMP_NUM_THREADS=1`, `MKL_NUM_THREADS=1`, `OPENBLAS_NUM_THREADS=1`, `TOKENIZERS_PARALLELISM=false`, and `torch.set_num_threads(1)` in `_get_embedder()`.
  - Forced `device="cpu"` and `model_kwargs={"low_cpu_mem_usage": False}` to bypass `transformers` meta-tensor `safetensors` memory-map slicing.
  - Updated `_extract_domains()` to strip trailing sentence punctuation (`.,;!?`) so genuine official domains at sentence ends (e.g., `https://www.sbi.co.in.`) are not flagged as unofficial.
- [`client/src/App.jsx`](../client/src/App.jsx): Added `<Route path="*" element={<Navigate to="/" replace />} />` fallback for unrecognized frontend routes.
- [`client/vercel.json`](../client/vercel.json): Added HTTP security response headers (`X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy: microphone=(self), camera=(), geolocation=()`).
- [`ai-service/Dockerfile`](../ai-service/Dockerfile): Added single-threaded BLAS/OpenMP/tokenizer env defaults and updated container `CMD` to bind `${PORT:-8001}` for Render/container platform compatibility.
- [`server/tests/phase3.test.js`](../server/tests/phase3.test.js): Updated expected default Gemini model to `gemini-3.5-flash-lite` and added regression test covering lookalike `eviltwilio.com` media SSRF blocking and parameterized `audio/wav; codecs=pcm` upload handling.
- [`ai-service/tests/test_ai_service.py`](../ai-service/tests/test_ai_service.py): Added regression assertion ensuring official domains with trailing sentence punctuation produce zero false mismatch flags.

### Created Files
- [`render.yaml`](../render.yaml): Render multi-service Blueprint template (`bhasha-verify-api` Node web service + `bhasha-verify-ai` Docker web service; no hardcoded credentials).
- [`docs/DEPLOYMENT_GUIDE.md`](DEPLOYMENT_GUIDE.md): Complete Vercel + Render + MongoDB Atlas deployment & rollback guide.
- [`docs/PHASE_9_FINAL_HARDENING_REPORT.md`](PHASE_9_FINAL_HARDENING_REPORT.md): This hardening report.

---

## 2. Environment & Security Audit Findings (`Task 1`, `Task 4`, `Task 5`)

### Gitignore & Secret Handling
- Verified via `git check-ignore -v` that `.env`, `server/.env`, `client/.env`, and `ai-service/.env` are excluded by [`.gitignore`](../.gitignore).
- Verified `VITE_*` client build variables contain only public configuration (`VITE_API_URL`, optional `VITE_GOOGLE_CLIENT_ID`, optional `VITE_WHATSAPP_BOT_URL`) — zero private API keys, JWT secrets, or MongoDB URIs exist in `client/src/`.
- Verified [`server/src/utils/logger.js`](../server/src/utils/logger.js) redacts secret object keys (`password`, `token`, `authorization`, `cookie`, etc.) and regex patterns (`AIza...`, `AQ....`, `gsk_...`, `Bearer ...`, `mongodb(+srv)://userinfo@`).

### Security Issues Found & Fixed
1. **Twilio Media SSRF Lookalike Bypass (Fixed):** `whatsappService.js` checked `!parsed.hostname.endsWith('twilio.com')`, which would accept lookalike hostnames such as `eviltwilio.com`, and `httpClient.get` did not disable redirects alongside `Basic` auth headers. Fixed with exact boundary matching and `maxRedirects: 0`; regression-tested in `phase3.test.js`.
2. **Stale Primary Gemini Model Default (Fixed):** `env.js`, `server/.env.example`, and `.env.example` still defaulted `GEMINI_MODEL` to `gemini-3.8-flash`, which timed out / returned HTTP `503` in Phase 8. Updated default to verified operational `gemini-3.5-flash-lite`.
3. **Browser `MediaRecorder` Codec Parameter Rejection (Fixed):** `upload.js` rejected MIME strings with codec parameters (`audio/wav; codecs=pcm`, `audio/webm; codecs=opus`). Stripped MIME parameters cleanly while preserving magic-byte verification via `file-type`.
4. **Static SPA Security Headers & Unknown Route Handling (Fixed):** Added security headers to `client/vercel.json` and catch-all route redirect in `client/src/App.jsx`.
5. **RAG Domain Extraction Punctuation Bug (Fixed):** `_extract_domains()` in `rag.py` kept trailing `.` punctuation on URLs, producing spurious mismatch messages (`upi-reward.xyz..`) and risking false flags on sentence-ending official domains. Fixed and regression-tested.

### Verified Security Controls Remaining Intact
- **Auth & Sessions:** `bcryptjs` (cost >= 12), distinct HS256 `JWT_ACCESS_SECRET` (`15m`) & `JWT_REFRESH_SECRET` (`7d`) with issuer/audience validation, `httpOnly` refresh cookie + `csrf_token` double-submit verification + token reuse family revocation, role always forced to `'user'` on public signup.
- **SSRF & Input Validation:** Zod `.strict()` schemas on API routes, `noSqlSanitize`, `mongoose.set('sanitizeFilter', true)`, DNS-resolving IP blocklist + pinned IP lookups (`validateAndPinDestination`), Multer 25 MB limit + magic-byte checks + `finally` temp cleanup.
- **XSS Protection:** Tokenized `<span>` highlighting in `RiskHighlights.jsx` without `dangerouslySetInnerHTML`; URL scheme checks (`http:`/`https:` only) in `UrlPreview.jsx` and `RAGVerificationCard.jsx`.
- **Database Safety:** `MONGODB_TLS=true` enforced in production (`db.js` refuses startup if remote production URI sets `MONGODB_TLS=false`), `autoIndex: false` / `autoCreate: false` in production, explicit compound & TTL indexes.

---

## 3. Windows Memory, Resource & RAG Stability Findings (`Task 2`)

### Host Resource Telemetry Observed
- **Physical RAM:** `15.68 GB` (`16,833,290,240` bytes); ~`1.88 GB` free during concurrent inspection.
- **Pagefile:** Windows-managed (`AutomaticManagedPagefile = True`), `C:\pagefile.sys` at `12,409 MB` allocated (`1,722 MB` current / `2,579 MB` peak usage during query).
- **Disk Space:** Drive `C:` had `0.99 GB` free (after clearing `~734 MB` of orphaned `%TEMP%\mongo-mem-*` directories from prior crashed runs); Drive `D:` had `61.59 GB` free.

### Root Cause of Previous RAG Failure (`os error 1455` / Access Violation)
1. **Default `transformers` Meta-Tensor Memory Mapping Crash:** Capturing Python `-X faulthandler` during `SentenceTransformer('sentence-transformers/paraphrase-multilingual-MiniLM-L12-v2')` revealed `Windows fatal exception: access violation` inside `torch\storage.py:__getitem__` (`_load_state_dict_into_meta_model`) when `transformers 4.57.6` + `torch 2.15.0+cpu` + `safetensors 0.8.0` used `low_cpu_mem_usage=True` (the default).
2. **Large Windows Virtual Commit Reservation:** Importing `faiss` + `SentenceTransformer` + OpenMP/MKL thread pools reserves **`3.86–4.05 GB` of Windows virtual commit** (`PeakPagefileUsage: 4046.89 MB`), even though active physical RSS is only **`650–736 MB`**. On a host with `< 1 GB` free on `C:`, Windows cannot expand `C:\pagefile.sys` dynamically during concurrent service startups, triggering `os error 1455`.

### Standalone Measured RAG Preload & Memory Footprint (After Hardening)
Measured using `low_cpu_mem_usage=False`, explicit `device="cpu"`, and single-threaded OpenMP/BLAS/tokenizer settings:
- **Baseline (pre-preload, `faiss` imported):** `57.25 MB` RSS, `2443.7 MB` Windows commit.
- **After `rag.preload_if_ready()` (`14,478.43 ms`):** `650.48 MB` RSS (`699.51 MB` peak RSS), `3859.89 MB` commit (`4046.89 MB` peak commit).
- **After two live `rag.verify()` queries:** `736.28 MB` RSS; first query `667.14 ms` (warmup), second query `54.39 ms`.
- **Clean Degradation Verified:** In Pytest (`test_rag_fast_degradation_when_uninitialized`) and when index/embedder is uninitialized, `RagVerifier.verify()` returns `status: "not_operational"`, `evidence_status: "index_not_initialized"`, `risk_score: null` without blocking scans or implying safety.

---

## 4. Full-Stack Live RAG Verification Results (`Task 3`)

Executed live across **React Vite proxy (`http://127.0.0.1:5173`) → Express (`127.0.0.1:5000`) → FastAPI (`127.0.0.1:8001`) → FAISS/MiniLM → Express → MongoDB Atlas**, followed by Atlas cleanup (`users: 0, scans: 0`):
- **FastAPI `/health`:** `rag.index_loaded: true`, `rag.embedder_loaded: true`, `rag.index_ready: true`, `rag.allow_runtime_download: false`, `ml.operational: false`.
- **Warmup Window (`uvicorn` boot + background `lifespan` preload):** `97,997 ms` total script wait until `/health` reported `embedder_loaded: true`.
- **Live Scan Results:**
  1. **SBI KYC Phishing (`sbi_kyc_scam`):** HTTP `201`, fused `riskScore: 82.5` (`Scam`), `operationalEngines: ["rule", "llm", "url", "rag"]`, `unavailableEngines: ["ml"]`, `rag.status: "completed"`, `evidenceStatus: "contradicts_official_advisory"`, `similarityScore: 52.79`, `rag.score: 85`, round-trip `latencyMs: 1099`, traceable top advisory: `SBI` (`kyc_advisory`, `https://www.sbi.co.in`, verified `2026-12-01`).
  2. **UPI PIN Phishing (`upi_pin_scam`):** HTTP `201`, fused `riskScore: 70.8` (`Scam`), `operationalEngines: ["rule", "llm", "url", "rag"]`, `rag.evidenceStatus: "contradicts_official_advisory"`, `similarityScore: 70.13`, `rag.score: 85`, round-trip `latencyMs: 145`, traceable top advisory: `NPCI` (`upi_advisory`, `https://www.npci.org.in`, verified `2026-12-01`).
  3. **Benign Workplace Message (`benign_unrelated`):** HTTP `201`, fused `riskScore: 0` (`Safe`), `operationalEngines: ["rule", "llm"]`, `rag.status: "completed"`, `evidenceStatus: "insufficient_evidence"`, `similarityScore: 10.6`, `rag.score: null` (abstained cleanly without distorting risk score), round-trip `latencyMs: 148`.
- **Persistence Verification:** All 3 scans re-fetched via `GET /api/scans/:id` (`200`), confirming persisted `rag.status === "completed"` and `retrievedEvidence` length `3`, then deleted cleanly from Atlas.

---

## 5. Final Sequential Regression Test Results (`Task 7`)

All 7 checks were executed sequentially after the final code edit:

| # | Check | Execution Mode | Result |
| :--- | :--- | :--- | :--- |
| 1 | Python Ruff (`ruff check app tests`) | Sandboxed | **PASS** — `All checks passed!` |
| 2 | Python Pytest (`pytest -v`) | Outside sandbox (sandboxed `_swigfaiss` DLL init failed with `0xc0000008`) | **PASS** — `8 passed in 8.01s` |
| 3 | Server ESLint (`npm run lint`) | Sandboxed | **PASS** — exited `0` (`eslint src tests`) |
| 4 | Server Jest (`npm test -- --runInBand`) | Outside sandbox (sandboxed `mongod` loopback blocked with `EACCES 127.0.0.1`) | **PASS** — `6 passed, 6 total` suites; `50 passed, 50 total` tests in `57.594s` |
| 5 | Client ESLint (`npm run lint`) | Sandboxed | **PASS** — exited `0` (`eslint .`) |
| 6 | Client Vitest (`npm test`) | Sandboxed | **PASS** — `1 passed (1)` file, `10 passed (10)` tests in `30.51s` |
| 7 | Client Vite Build (`npm run build`) | Sandboxed | **PASS** — `3287 modules transformed`, built `dist/` cleanly in `3.03s` |

---

## 6. Remaining Limitations & Production Deployment Blockers

### Production Deployment Blockers (Must Complete Before Go-Live)
1. **Rotate Exposed Development API Keys:** Rotate the Gemini and Groq keys previously shared in chat before configuring Render environment variables.
2. **Render Secrets & Allowed Origins:** Generate fresh 256-bit `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, and 64-char `AI_SERVICE_SHARED_SECRET` / `INTERNAL_SERVICE_SECRET`; set exact Vercel production origin(s) in `CLIENT_ORIGIN` with `COOKIE_SAME_SITE=none` and `COOKIE_SECURE=true`.
3. **AI Service Container RAM Sizing & FAISS Prebuild:** Hosting `MiniLM` RAG + `faster-whisper` (`small`) concurrently requires **>= 2 GB RAM** (as measured: ~736 MB RSS for RAG alone plus Whisper RAM). On Render, prebuild `advisories.index` cleanly or run a split topology relying on Groq Whisper fallback for audio if deploying on a smaller Python tier.
4. **MongoDB Atlas Network Access:** Add Render `bhasha-verify-api` outbound static IP addresses to Atlas Network Access (remove local-only/broad temporary rules).
5. **Provision Initial Administrator:** Not executed in Phase 9 (`users: 0` in Atlas). Run `provisionAdmin.js --execute` once credentials are configured privately for production.

### Remaining Non-Blocking Limitations
- **Local Drive `C:` Space on This Development Workstation:** Drive `C:` has ~`0.99 GB` free (`D:` has `61.59 GB`), limiting Windows pagefile expansion when running heavy local PyTorch workloads alongside IDEs/browsers.
- **Unconfigured Optional External Feeds/OAuth:** `GOOGLE_CLIENT_ID`, `GOOGLE_SAFE_BROWSING_API_KEY`, `URLHAUS_AUTH_KEY`, `PHISHTANK_APP_KEY`, and `TWILIO_*` remain unconfigured locally; live external responses from those third-party services were not tested in Phase 9.
- **Untrained ML Classifier:** Deliberately kept `ML_ACTIVE_MODEL_VERSION=uninitialized` (`not_operational`) until a genuine labeled multilingual scam dataset is curated and evaluated.

---

## 7. Exact Next Steps (For Owner Authorization / Cutover)

1. Free at least `10–15 GB` on local drive `C:` (or keep concurrent local AI processes closed during tests).
2. Rotate Gemini and Groq API keys in provider dashboards and update local gitignored `.env` files if continuing local tests.
3. Follow [`docs/DEPLOYMENT_GUIDE.md`](DEPLOYMENT_GUIDE.md) and [`render.yaml`](../render.yaml) to deploy `bhasha-verify-ai`, `bhasha-verify-api`, and `client/` (Vercel), update MongoDB Atlas IP Access List, and execute one-time `node src/scripts/provisionAdmin.js --execute`.

