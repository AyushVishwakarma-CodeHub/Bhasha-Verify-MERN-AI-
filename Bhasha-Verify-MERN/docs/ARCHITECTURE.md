# Bhasha-Verify Approved MERN + AI Architecture

## 1. High-Level Topology

```text
                       ┌──────────────────────────────────────┐
                       │      client/ (React 19 + Vite)       │
                       │  Dark Cyberpunk UI • JWT AuthContext │
                       └──────────────────┬───────────────────┘
                                          │ HTTPS + Bearer JWT
                                          ▼
┌─────────────────┐    Twilio    ┌──────────────────────────────────────┐
│ Twilio WhatsApp ├─────────────▶│    server/ (Node.js + Express.js)    │
└─────────────────┘  (Sig Check) │  RBAC • Rate Limits • Mongoose ODM   │
                                 │  URL Reputation • Gemini/Groq LLM    │
                                 └─────────┬──────────────────┬─────────┘
                                           │                  │ Internal Auth
                                           ▼                  ▼
                              ┌──────────────────┐  ┌─────────────────────────────┐
                              │  MongoDB Atlas   │  │ ai-service/ (Python FastAPI)│
                              │ users, scans,    │  │ • Multilingual Heuristics   │
                              │ deletionRequests,│  │ • ML Classifiers            │
                              │ officialTemplates│  │ • SentenceTrans + FAISS RAG │
                              │ experimentLogs   │  │ • faster-whisper Local ASR  │
                              └──────────────────┘  └─────────────────────────────┘
```

## 2. Module Responsibilities

### `client/` (React 19 + Vite + Tailwind CSS)
- Preserves Bhasha-Verify branding, `#0D0D0D` dark glassmorphic aesthetic, neon accents (`#00FF9F`, `#FF4D4D`, `#FFC857`), and existing user flows.
- Centralizes HTTP calls via Axios (`VITE_API_URL`) with automatic JWT attachment and 401 refresh handling.
- Renders safe tokenized risk highlights without `dangerouslySetInnerHTML`.
- Supports persistent scan permalink lookup (`/result/:id`) and backend-backed URL threat reputation badges.

### `server/` (Node.js + Express.js + Mongoose)
- **Authentication & RBAC**: Local bcrypt + JWT access/refresh tokens; Google OAuth2 ID token verification via `google-auth-library` with strict `aud` validation; `role: 'user' | 'admin'` enforcement.
- **Scan Orchestration**: Accepts text and validated audio uploads, coordinates `ai-service/` (heuristics, ML, FAISS RAG, local `faster-whisper` ASR) and external LLMs (Gemini primary, Groq secondary), enriches URLs with threat intelligence, fuses final scores, and persists scans in MongoDB Atlas.
- **Compliance & Admin**: Dedicated `deletionRequests` collection so DPDP Act deletion requests never pollute scam analytics.
- **WhatsApp Gateway**: Verifies `X-Twilio-Signature`, authenticates media downloads with `TWILIO_ACCOUNT_SID`/`TWILIO_AUTH_TOKEN`, processes asynchronously, and replies via Twilio REST API to avoid 15s webhook timeouts.

### `ai-service/` (Python FastAPI)
- Isolated behind `INTERNAL_SERVICE_SECRET` on private networking (never directly exposed to browsers).
- Exposes independent, composable analysis endpoints for research ablation and hybrid inference:
  - `/analyze/heuristics` — Language detection + word-boundary/script-aware regexes (English, Hinglish, Devanagari/Indic).
  - `/analyze/ml` — Calibrated ML classifier inference.
  - `/analyze/rag` — Semantic retrieval via Sentence Transformers + FAISS over curated official banking/UPI/government advisories.
  - `/transcribe` — Local `faster-whisper` multilingual ASR.
  - `/analyze/hybrid` — Configurable fusion across engines.

## 3. MongoDB Atlas Collections

1. **`users`**: `_id`, `fullName`, `email` (unique), `passwordHash`, `authProvider`, `googleId`, `role`, `deletionStatus`, `createdAt`, `updatedAt`.
2. **`scans`**: `_id`, `userId` (nullable ref), `source`, `originalMessage`, `transcription`, `detectedLanguage`, `riskLevel`, `probability`, `explanations`, `urlAnalysis`, `engineBreakdown` (`heuristic`, `ml`, `llm`, `rag`, `fusionWeights`), `telemetry` (`latencyMs`, `modelVersions`), `scannedAt`.
3. **`deletionRequests`**: `_id`, `userId`, `email`, `status`, `requestedAt`, `processedAt`, `processedBy`.
4. **`officialTemplates`**: `_id`, `entity`, `category`, `language`, `templateText`, `officialDomains`, `sourceUrl`, `embeddingRef`, `updatedAt`.
5. **`experimentLogs`**: Isolated research telemetry collection (never mixed with `scans` analytics).

## 4. Legacy Component Disposition

| Legacy File / Feature | Action | Target |
| :--- | :--- | :--- |
| `Landing`, `DeveloperInfo`, `Privacy`, `Terms`, `TrustScoreGauge`, `AIExplanation`, `LoadingAnalyzer`, `WhatsAppFAB` | **Reuse** | `client/src/` (env-config cleanup only) |
| `Auth`, `Home`, `Result`, `AdminDashboard`, `ProtectedRoute`, `UrlPreview` | **Refactor** | `client/src/` (JWT context, API URLs, `/result/:id`, URL verdicts) |
| `RiskHighlights` | **Rewrite** | `client/src/components/RiskHighlights.jsx` (XSS-safe React spans) |
| `index.php`, `ScanController.php`, `UserModel.php`, `MessageModel.php` | **Rewrite** | `server/src/` |
| `HeuristicService.php`, `RAGService.php`, `TranscriptionService.php` | **Rewrite** | `ai-service/app/` |
| `AIService.php` | **Rewrite** | `server/src/services/llmService.js` (Gemini primary + Groq secondary) |

