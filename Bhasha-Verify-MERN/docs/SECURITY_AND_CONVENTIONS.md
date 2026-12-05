# Security Requirements & Development Conventions

## 1. Security Controls (Addressing Legacy Audit Findings)

| Security Control | Implementation Standard | Legacy Vulnerability Remediated |
| :--- | :--- | :--- |
| **JWT Authentication** | Short-lived Access JWT (`15m`) + `httpOnly`, `Secure`, `SameSite=Lax` Refresh Cookie (`7d`); `userId` and `role` read solely from verified token. | Unauthenticated endpoints trusting client-supplied `user_id`. |
| **Role-Based Authorization (RBAC)** | Express middleware checks `req.user.role === 'admin'` against DB-backed roles; admin routes reject non-admins with `403`. | Spoofable `?admin_email=...` query/body check. |
| **Password Handling** | `bcryptjs` (cost >= 12); password hashes stripped from all API responses and Mongoose default queries (`select: false`). | Registration storing raw password inside `localStorage`. |
| **Google OAuth Verification** | `google-auth-library` `verifyIdToken()` enforcing exact `audience: GOOGLE_CLIENT_ID`, `email_verified: true`, and full TLS verification. | Unchecked `aud` claim and `verify_peer => false`. |
| **XSS Prevention** | Tokenized React `<span>` interval rendering in `RiskHighlights.jsx`; strict elimination of `dangerouslySetInnerHTML`. | Stored/reflected XSS and tag corruption in regex highlighting. |
| **SSRF Protection** | URL parser + DNS resolution check blocking loopback (`127.0.0.0/8`, `::1`), private (`10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`), link-local/metadata (`169.254.0.0/16`) before any redirect follow; Twilio media fetches restricted to `api.twilio.com`. | Arbitrary `MediaUrl0` fetching without host validation. |
| **Secure Audio Uploads** | Multer memory/temp limits (`<=25MB`), randomized UUID filenames, magic-byte MIME verification (`file-type`), immediate cleanup in `finally` blocks. | Unused `$allowedMimes` array trusting client MIME header. |
| **Twilio Signature Verification** | `twilio.validateRequest()` middleware verifying `X-Twilio-Signature` against raw request URL & form body before processing. | Unauthenticated webhook spoofing. |
| **Rate Limiting** | Tiered `express-rate-limit` policies (strict on `/api/auth/*`, moderate on `/api/scans/*`, burst limits on webhooks). | Unlimited brute-force and LLM quota exhaustion. |
| **Input Validation** | Schema validation at every boundary (`zod` in `server/`, `pydantic` in `ai-service/`), prompt-injection delimiters around user text sent to LLMs. | Unchecked JSON payloads and raw prompt string interpolation. |
| **Secrets & TLS** | Secrets isolated in `.env` (gitignored); strict TLS verification enforced on MongoDB Atlas, Google OAuth, Gemini, Groq, and Twilio calls; `helmet` security headers & explicit CORS allowlist. | `CURLOPT_SSL_VERIFYPEER => false` and `Access-Control-Allow-Origin: *`. |

---

## 2. Development & Testing Conventions

### Repository & Branching
- **Workspaces**: Keep `client/`, `server/`, `ai-service/`, and `docs/` decoupled; never mix frontend dependencies into `server/` or Python ML artifacts into Git.
- **Environment Templates**: Every new environment variable must be added to the service's `.env.example` and root `.env.example` with dummy placeholder values only.

### Code Style & Linting
- **Frontend (`client/`)**: ESLint (`npm run lint`) with React Hooks & Refresh rules; keep Tailwind dark-neon tokens (`#0D0D0D`, `#00FF9F`, `#FF4D4D`, `#FFC857`) consistent across all pages.
- **Backend (`server/`)**: ESM (`"type": "module"`), ESLint (`npm run lint`), layered `routes -> controllers -> services -> models`, centralized error handler.
- **AI Service (`ai-service/`)**: Python 3.11+, Ruff lint/formatting (`ruff check .`), strict Pydantic request/response schemas, explicit `model_version` tags on every response.

### Testing Standards
- **`client/`**: Vitest + React Testing Library (`npm test`) — mandatory XSS sanitization test for `RiskHighlights` and auth state tests.
- **`server/`**: Jest + Supertest + `mongodb-memory-server` (`npm test`) — mandatory RBAC `401`/`403` tests, Zod validation tests, SSRF IP blocklist tests, and DPDP deletion isolation tests.
- **`ai-service/`**: Pytest (`pytest`) — mandatory unit tests for multilingual regex boundaries, FAISS retrieval determinism, and schema contracts.

