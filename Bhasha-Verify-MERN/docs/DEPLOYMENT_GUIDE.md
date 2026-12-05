# Bhasha-Verify MERN Deployment Preparation Guide

> **Note:** This document describes deployment preparation only. Do not deploy or provision administrator accounts until you have rotated all development secrets and verified each environment manually.

---

## 1. Target Topology

| Tier | Service / Hosting | Root Directory | Responsibilities |
| :--- | :--- | :--- | :--- |
| **Frontend** | Vercel (Static Vite SPA) | `client/` | React 19 SPA, `vercel.json` security headers & SPA rewrites |
| **Backend API** | Render (Node.js Web Service) | `server/` | Express API gateway, JWT/CSRF auth, RBAC, LLM & URL threat orchestration, MongoDB Atlas persistence |
| **AI Microservice** | Render (Docker Web Service) or Railway/Fly (>= 2 GB RAM) | `ai-service/` | FastAPI heuristics, `faster-whisper`, FAISS + MiniLM RAG (ML remains `uninitialized` until trained) |
| **Database** | MongoDB Atlas (M0+ Cluster) | N/A | TLS-enforced persistence for `users`, `scans`, `deletionrequests`, `webhookevents`, `experimentlogs`, `officialtemplates` |

See also: [AI Service Resource & CPU Deployment Guide](DEPLOYMENT_AI_CONSTRAINTS.md).

---

## 2. Build and Start Commands

### Frontend (`client/` on Vercel)
- **Root Directory:** `Bhasha-Verify-MERN/client`
- **Build Command:** `npm run build`
- **Output Directory:** `dist`
- **Config File:** [`client/vercel.json`](../client/vercel.json) (SPA fallback rewrite + `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, `Permissions-Policy` headers)

### Backend (`server/` on Render)
- **Root Directory:** `Bhasha-Verify-MERN/server`
- **Build Command:** `npm ci`
- **Start Command:** `npm start` (`node src/server.js`)
- **Health Check Path:** `/api/health`

### AI Microservice (`ai-service/` on Render via Docker)
- **Root Directory:** `Bhasha-Verify-MERN/ai-service`
- **Dockerfile:** [`ai-service/Dockerfile`](../ai-service/Dockerfile)
- **Start Command (container default):** `sh -c "uvicorn app.main:app --host 0.0.0.0 --port ${PORT:-8001}"`
- **Health Check Path:** `/health`
- **RAG Index Initialization:** Before serving live traffic, prebuild the FAISS index (`python -m app.scripts.init_rag_index`) into a persistent volume/image layer so `RAG_ALLOW_RUNTIME_DOWNLOAD=false` works offline cleanly. Note: hosting both MiniLM RAG and `faster-whisper` (`small`) concurrently requires **>= 2 GB RAM** (see `DEPLOYMENT_AI_CONSTRAINTS.md`); on lower-memory instances, disable/skip local Whisper and rely on Groq Whisper fallback.

---

## 3. Environment Variable Catalog (Names & Descriptions Only)

### A. Frontend (`client/` — Public Build Variables Only)
| Variable | Secret? | Description |
| :--- | :--- | :--- |
| `VITE_API_URL` | No | Public HTTPS origin of the deployed Express API (e.g. `https://bhasha-verify-api.onrender.com`) |
| `VITE_GOOGLE_CLIENT_ID` | No | Google OAuth 2.0 Web Client ID (must match `GOOGLE_CLIENT_ID` on backend) |
| `VITE_WHATSAPP_BOT_URL` | No | Optional `https://wa.me/...` link for the floating WhatsApp CTA |

> Never place private API keys, JWT secrets, or MongoDB URIs in `VITE_*` variables.

### B. Backend (`server/` on Render)
| Variable | Secret? | Description |
| :--- | :--- | :--- |
| `NODE_ENV` | No | Must be `production` |
| `PORT` | No | Provided by Render or `5000` |
| `CLIENT_ORIGIN` | No | Exact allowed frontend origins (comma-separated HTTPS URLs, e.g. Vercel production domain) |
| `MONGODB_URI` | **Yes** | MongoDB Atlas SRV connection string targeting `bhasha_verify` |
| `MONGODB_TLS` | No | Must remain `true` in production (`db.js` blocks disabling TLS on remote URIs) |
| `JWT_ACCESS_SECRET` | **Yes** | Unique random secret (>= 32 chars) for signing short-lived access JWTs |
| `JWT_REFRESH_SECRET` | **Yes** | Distinct random secret (>= 32 chars) for HTTP-only refresh JWTs |
| `COOKIE_SAME_SITE` | No | Must be `none` when frontend (Vercel) and backend (Render) are on different origins |
| `COOKIE_SECURE` | No | Must be `true` in production HTTPS |
| `RETAIN_RAW_MESSAGES` | No | Keep `false` to enforce PII redaction prior to MongoDB persistence |
| `GEMINI_API_KEY` | **Yes** | Rotated Google Gemini API key |
| `GEMINI_MODEL` | No | Verified primary Gemini model (`gemini-3.5-flash-lite`) |
| `GEMINI_LITE_MODEL` | No | Lightweight Gemini identifier (`gemini-3.5-flash-lite`) |
| `GROQ_API_KEY` | **Yes** | Rotated Groq API key (LLM failover + Whisper audio fallback) |
| `GROQ_LLM_MODEL` | No | Primary Groq LLM (`openai/gpt-oss-120b`) |
| `GROQ_LLM_FALLBACK_MODEL` | No | Secondary Groq LLM (`openai/gpt-oss-20b`) |
| `GROQ_WHISPER_MODEL` | No | Cloud Whisper fallback (`whisper-large-v3-turbo`) |
| `AI_SERVICE_URL` | No | Internal or HTTPS URL of the Python AI microservice |
| `AI_SERVICE_SHARED_SECRET` | **Yes** | 64-char shared secret sent via `X-Internal-Secret`; must match `INTERNAL_SERVICE_SECRET` on AI service |
| `GOOGLE_CLIENT_ID` | No | Google OAuth Web Client ID (`optional` if Google Sign-In disabled) |
| `GOOGLE_SAFE_BROWSING_API_KEY` | **Yes** | Optional Safe Browsing v5 key |
| `URLHAUS_AUTH_KEY` | **Yes** | Optional abuse.ch URLhaus key |
| `PHISHTANK_APP_KEY` | **Yes** | Optional PhishTank key |
| `TWILIO_ACCOUNT_SID` | **Yes** | Optional Twilio Account SID for WhatsApp webhook replies/media |
| `TWILIO_AUTH_TOKEN` | **Yes** | Required if `TWILIO_VALIDATE_SIGNATURE=true` |
| `TWILIO_WHATSAPP_FROM` | No | Twilio WhatsApp sender (`whatsapp:+...`) |
| `TWILIO_WEBHOOK_URL` | No | Exact external HTTPS webhook URL used by Twilio signature validation |
| `TWILIO_VALIDATE_SIGNATURE` | No | Keep `true` in production |

### C. Python AI Service (`ai-service/` on Render)
| Variable | Secret? | Description |
| :--- | :--- | :--- |
| `ENVIRONMENT` | No | Set `production` (disables `/docs` Swagger exposure) |
| `INTERNAL_SERVICE_SECRET` | **Yes** | Must match server `AI_SERVICE_SHARED_SECRET` |
| `CORS_ORIGINS` | No | Express backend origin (or internal host) |
| `NODE_BACKEND_URL` | No | Express backend base URL |
| `WHISPER_MODEL_SIZE` | No | `small` (CPU) or `base` on lower RAM tiers |
| `WHISPER_DEVICE` | No | `cpu` |
| `WHISPER_COMPUTE_TYPE` | No | `int8` |
| `EMBEDDING_MODEL_NAME` | No | `sentence-transformers/paraphrase-multilingual-MiniLM-L12-v2` |
| `FAISS_INDEX_DIR` | No | Path to prebuilt `advisories.index` and `advisories_meta.json` |
| `RAG_KNOWLEDGE_BASE_PATH` | No | `./app/data/official_advisories.json` |
| `RAG_ALLOW_RUNTIME_DOWNLOAD` | No | `false` when prebuilt; `true` only if intentional first-boot download to persistent disk is configured |
| `ML_ACTIVE_MODEL_VERSION` | No | Keep `uninitialized` until an evaluated model exists |

---

## 4. Service Communication, CORS & Cookies

- **Browser → Express API:** Cross-origin HTTPS with `withCredentials: true`. Set Express `CLIENT_ORIGIN` to the exact Vercel domain(s), `COOKIE_SAME_SITE=none`, and `COOKIE_SECURE=true` so the `httpOnly` `refresh_token` cookie and `csrf_token` cookie attach on `/api/auth/refresh` and `/api/auth/logout`.
- **Express API → Python AI:** Authenticated via `X-Internal-Secret`. Never expose `INTERNAL_SERVICE_SECRET` to clients. Use Render Private Service URL (if on private network) or Render HTTPS service URL.

---

## 5. MongoDB Atlas Network Access

1. Keep `MONGODB_TLS=true` (strict certificate & hostname validation enabled).
2. In Atlas **Network Access → IP Access List**:
   - **Never** leave `0.0.0.0/0` enabled unnecessarily if your backend provides static outbound Egress IPs.
   - Add Render's static outbound IP addresses for `bhasha-verify-api` to Atlas Network Access (or use VPC Peering / Private Endpoint on paid tiers).
3. Verify schema initialization before cutover:
   ```bash
   node src/scripts/initAtlasDatabase.js
   ```

---

## 6. Ordered Deployment & Verification Sequence

1. **Rotate Secrets:** Generate fresh `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `AI_SERVICE_SHARED_SECRET`, `GEMINI_API_KEY`, and `GROQ_API_KEY`.
2. **Atlas Check:** Confirm outbound IPs are allowlisted and run `node src/scripts/initAtlasDatabase.js` (verify all 6 collections & indexes exist).
3. **Deploy `bhasha-verify-ai` (Render Docker):** Set env vars, deploy, and confirm `GET /health` returns HTTP `200` with `rag.index_ready: true` and `rag.embedder_loaded: true`.
4. **Deploy `bhasha-verify-api` (Render Node):** Set `AI_SERVICE_URL`, `CLIENT_ORIGIN`, Atlas URI, and rotated secrets. Deploy and confirm `GET /api/health` returns `200`.
5. **Deploy Frontend (Vercel):** Set `VITE_API_URL` (and `VITE_GOOGLE_CLIENT_ID` if enabled), deploy, and confirm `/` loads with security headers.
6. **Provision First Admin (One-Time):** Run `provisionAdmin.js` dry-run first, then `--execute` from a secure shell with `ADMIN_*` env vars when authorized.
7. **Post-Deploy Smoke Check:** Test registration, login, refresh rotation, one synthetic text scan, one audio scan, scan history, and `/admin` analytics, then clean up test data.

---

## 7. Rollback Procedure

1. **Frontend Rollback (Vercel):** Promote the previous stable Deployment in Vercel Dashboard (instant CDN pointer switch).
2. **Backend / AI Service Rollback (Render):** Trigger "Rollback to this deploy" on the prior healthy commit in Render for `bhasha-verify-api` and/or `bhasha-verify-ai`.
3. **Database Schema Policy:** Application updates remain backward-compatible with the 6 existing collections (`users`, `scans`, `deletionrequests`, `webhookevents`, `experimentlogs`, `officialtemplates`); do **not** drop collections during rollback. If an incident involves credential compromise, revoke user refresh tokens and rotate `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, and `AI_SERVICE_SHARED_SECRET` immediately.

