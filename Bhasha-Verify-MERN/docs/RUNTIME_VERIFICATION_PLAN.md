# Phase 6D — Full Runtime Verification Plan (Pre-Deployment Staging Check)

> [!NOTE]
> Execute this verification suite **only after** `provisionAdmin.js` creates the initial admin account and `client/.env`, `ai-service/.env`, and optional third-party API keys (`GEMINI_API_KEY`, `GROQ_API_KEY`, `GOOGLE_CLIENT_ID`) are configured locally.

---

## 1. Local Service Startup Matrix

| Service | Directory | Command | Port | Health Endpoint |
| --- | --- | --- | --- | --- |
| **Python AI Service** | `Bhasha-Verify-MERN/ai-service/` | `.\.venv\Scripts\uvicorn.exe app.main:app --host 127.0.0.1 --port 8001` | `8001` | `GET /health` |
| **Node.js Backend API** | `Bhasha-Verify-MERN/server/` | `npm start` (or `npm run dev`) | `5000` | `GET /api/health` |
| **React Frontend** | `Bhasha-Verify-MERN/client/` | `npm run dev` | `5173` | `http://localhost:5173` |

Required env alignment:
- `server/.env`: `AI_SERVICE_URL=http://127.0.0.1:8001` and `AI_SERVICE_SHARED_SECRET` matching `ai-service/.env` `INTERNAL_SERVICE_SECRET`; `CLIENT_ORIGIN=http://localhost:5173`.
- `client/.env`: `VITE_API_URL=http://localhost:5000` and `VITE_GOOGLE_CLIENT_ID` matching `server/.env` `GOOGLE_CLIENT_ID`.

---

## 2. Verification Test Matrix Across All 10 Domains

### A. Backend Runtime & MongoDB Integration
1. Confirm `GET http://127.0.0.1:5000/api/health` returns `200 { success: true, status: 'ok' }`.
2. Verify Atlas TLS log confirms `tlsEnforced: true` and `node src/scripts/initAtlasDatabase.js` confirms all 6 collections + required indexes remain intact.

### B. Python FastAPI Communication
1. Confirm `GET http://127.0.0.1:8001/health` returns `heuristics.operational: true`.
2. Confirm unauthenticated `POST /analyze/heuristics` without `X-Internal-Secret` returns `401`.
3. Trigger a Node text scan and verify live bridge invocation of `/analyze/ml` and `/analyze/rag` without `500` errors (untrained `ml` reports `not_operational`).

### C. Authentication, Authorization, JWT Refresh & CSRF
1. Register a standard user on `/auth` (`POST /api/auth/register`) $\rightarrow$ confirm `user.role === 'user'` and `409` on duplicate email.
2. Login as provisioned admin (`POST /api/auth/login`) $\rightarrow$ confirm `user.role === 'admin'`, `HttpOnly` `refresh_token` cookie, and `csrf_token` cookie.
3. Call `POST /api/auth/refresh` without `X-CSRF-Token` $\rightarrow$ confirm `403`; call with `X-CSRF-Token` $\rightarrow$ confirm `200` rotation and `401` session-family revocation if old refresh cookie is replayed.
4. Call `/api/admin/users` and `/api/analytics?scope=global` as standard user $\rightarrow$ confirm `403 Forbidden`.

### D. Google OAuth
1. Sign in via Google Sign-In button (`POST /api/auth/google`) when `GOOGLE_CLIENT_ID` is configured $\rightarrow$ confirm standard `'user'` creation/login (`authProvider: 'google'`, `googleId` bound).

### E. Text & Audio Scanning + Scan History
1. Submit a Hinglish/English phishing message on `/home` (`POST /api/scans/text`) $\rightarrow$ inspect `/result/:id` for risk score, explanations, URL analysis, engine breakdown, and PII redaction in MongoDB (`piiRedacted: true`).
2. Upload a WAV/MP3 sample (`POST /api/scans/audio`) $\rightarrow$ verify magic-byte validation (`400` for spoofed `.mp3` text files), transcription via `faster-whisper` or Groq Whisper, and cleanup of temp files.
3. Verify `/home` paginated history (`GET /api/scans?page=1&limit=20`) and cross-user isolation (`User B` requesting `User A`'s `/api/scans/:id` receives `403`).

### F. Admin Dashboard, Analytics & Account Deletion
1. Open `/admin` as provisioned admin $\rightarrow$ verify `GET /api/analytics?scope=global` renders real MongoDB aggregations and `GET /api/admin/users` lists registered users.
2. Have a test user submit a DPDP deletion request (`POST /api/user/request-delete`) $\rightarrow$ verify `409` duplicate pending request guard, admin visibility under `GET /api/admin/deletion-requests`, and ACID transactional deletion of test user + scans + resolution via `POST /api/admin/delete-user`.

### G. Security & Error Handling
1. Verify Helmet headers (`x-content-type-options: nosniff`, CSP, absent `x-powered-by`), CORS origin blocking (`403`), auth rate limiting (`429`), and graceful failure when AI keys are omitted/unreachable (`llm.status === 'unavailable'`, `503 TRANSCRIPTION_UNAVAILABLE` on audio outage—never fabricated scores).

### H. Cleanup After Local Staging Verification
- Remove synthetic test user/scan records before public launch so Atlas retains only genuine production/admin state.

