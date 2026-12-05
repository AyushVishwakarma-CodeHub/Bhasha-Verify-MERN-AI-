# Bhasha-Verify Server API Reference (Phase 2 + Phase 3)

Base URL: `/api`

---

## 1. Health
- **`GET /api/health`** *(Public)* — Returns `{ success: true, status: "ok", service: "bhasha-verify-server" }`.

---

## 2. Authentication (`/api/auth`)
- **`POST /api/auth/register`** *(Rate-limited, Zod strict)*
  - Body: `{ fullName, email, password }` (`password >= 8` chars; `role` strictly rejected/ignored).
  - Response (`201`): `{ success, accessToken, csrfToken, user }` + `httpOnly` `refresh_token` & `csrf_token` cookies (`SameSite=None; Secure` in production cross-origin deployments).
- **`POST /api/auth/login`** *(Rate-limited)*
  - Body: `{ email, password }`.
  - Response (`200`): `{ success, accessToken, csrfToken, user }` + session cookies.
- **`POST /api/auth/google`** *(Rate-limited)*
  - Body: `{ idToken }`. Verifies Google signature, `aud === GOOGLE_CLIENT_ID`, `exp`, and `email_verified === true`.
- **`POST /api/auth/refresh`** *(Rate-limited, CSRF protected via `X-CSRF-Token` + `csrf_token` cookie)*
  - Rotates `refresh_token`; revokes all user sessions if token reuse is detected (`401`).
- **`POST /api/auth/logout`** *(CSRF protected)*
  - Revokes active refresh token in MongoDB and clears cookies.
- **`GET /api/auth/me`** *(Bearer JWT required)*
  - Returns authenticated user profile.

---

## 3. Detection Scans & Analytics
- **`POST /api/scans/text`** *(Bearer JWT required)*
  - Body: `{ message, useLite?: boolean }` (`1–4000` chars).
  - Runs Rule engine, Gemini/Groq LLM failover, SSRF-safe URL Threat Intel, and Phase 4 ML/RAG interfaces; fuses operational signals into `detectionResult` (`Scam | Suspicious | Safe`) and `riskScore` (`0–100`).
  - Redacts sensitive OTP/Aadhaar/card/phone patterns before persisting unless `RETAIN_RAW_MESSAGES=true`.
- **`POST /api/scans/audio`** *(Bearer JWT required, `multipart/form-data`, field: `audio`)*
  - Enforces Multer 2.x size limits (`MAX_AUDIO_SIZE_MB`) + `file-type` magic-byte verification + automatic temp file cleanup.
  - Transcribes via Python FastAPI `faster-whisper` (primary) or Groq Whisper (fallback), then runs the text detection pipeline.
- **`GET /api/scans`** *(Bearer JWT required)*
  - Query: `?page=1&limit=20&riskLevel=Scam|Suspicious|Safe&source=text|audio|whatsapp_text|whatsapp_audio`.
  - Returns strictly the authenticated user's own paginated scan history.
- **`GET /api/scans/:id`** *(Bearer JWT required)*
  - Enforces ownership (`scan.userId === req.user._id` or `role === 'admin'`); returns `403` otherwise.
- **`GET /api/analytics`** *(Bearer JWT required)*
  - Query: `?scope=personal|global`. `scope=global` requires `role === 'admin'` (`403` for standard users).

---

## 4. User DPDP & Admin Governance
- **`POST /api/user/request-delete`** *(Bearer JWT required)*
  - Creates isolated `DeletionRequest` without writing to `scans`.
- **`GET /api/admin/users`** *(Admin JWT required)* — Lists users + aggregated scan stats.
- **`GET /api/admin/deletion-requests`** *(Admin JWT required)* — Lists DPDP deletion queue.
- **`POST /api/admin/delete-user`** *(Admin JWT required)* — Transactional deletion of user + scans + resolution of pending deletion requests; protects the last active admin (`409`).

---

## 5. Twilio WhatsApp Webhook (`/api/webhooks/whatsapp`)
- **`POST /api/webhooks/whatsapp`** *(`X-Twilio-Signature` validated)*
  - Form-urlencoded Twilio payload (`MessageSid`, `From`, `Body`, `NumMedia`, `MediaUrl0`, `MediaContentType0`).
  - Deduplicates via `WebhookEvent.messageSid` unique index.
  - Acknowledges Twilio immediately (`200` TwiML), downloads media with Twilio Basic Auth (strictly `*.twilio.com` HTTPS), verifies magic bytes, runs pipeline asynchronously, and sends results via Twilio REST API.

---

## 6. Isolated Research Experiments (`/api/research`)
- **`POST /api/research/experiments`** *(Admin JWT or `X-Internal-Secret` required)*
  - Persists controlled evaluation runs into `ExperimentLog` (never mixed with user `Scan` records).
- **`GET /api/research/experiments`** *(Admin JWT required)*
  - Lists logged research benchmark runs (optional `?experimentId=...` filter).

---

## 7. Internal Python AI Service (`ai-service` on port `8001`)
All endpoints except `/health` require `X-Internal-Secret`.
- **`GET /health`** — Returns engine readiness (`ml.operational`, `rag.index_loaded`, `transcription.loaded`, and `research_candidates`).
- **`POST /transcribe`** — `multipart/form-data` (`audio`) → `faster-whisper` multilingual ASR (`text`, `language`, `latency_ms`).
- **`POST /analyze/heuristics`** — Multilingual rule-based scoring (`score`, `label`, `language`, `matched_signals`).
- **`POST /analyze/ml`** — Trained TF-IDF + Logistic Regression inference or explicit `not_operational` status.
- **`POST /analyze/rag`** — Sentence Transformers + FAISS retrieval against curated official advisories (`evidence_status`, `retrieved_evidence`, `mismatch_flags`, `risk_score`).

