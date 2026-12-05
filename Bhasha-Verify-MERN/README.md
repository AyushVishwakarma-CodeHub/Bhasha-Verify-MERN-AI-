# Bhasha-Verify (MERN + Free AI Microservices)

**Bhasha-Verify** is an AI-powered multilingual scam, phishing, and voice-fraud detection platform built for English, Hindi, Hinglish (code-mixed), and regional Indian communication patterns.

> **Migration Status — Phase 1 (Architecture & Configuration Foundation)**
> Legacy PHP and React source files in the parent workspace remain intact until migrated in Phases 2–6.

---

## Directory Structure

```text
Bhasha-Verify-MERN/
├── client/          # React 19 + Vite + Tailwind CSS + React Router + Axios SPA
├── server/          # Node.js + Express.js + Mongoose + JWT API Gateway
├── ai-service/      # Python FastAPI (Heuristics, ML, Sentence Transformers + FAISS RAG, faster-whisper)
├── docs/            # Architecture, AI stack evaluation, research methodology, security standards
├── .env.example     # Unified environment template (no real credentials)
├── .gitignore       # Ignore rules for Node, Python, env files, and model caches
└── README.md
```

---

## Core Architecture & Stack

| Layer | Technologies | Responsibility |
| :--- | :--- | :--- |
| **Frontend (`client/`)** | React 19, Vite, Tailwind CSS, React Router, Axios, Framer Motion, Recharts | Preserves original dark cyberpunk UI; JWT-authenticated dashboard, scanner, and safe highlight rendering |
| **Backend (`server/`)** | Node.js, Express.js, MongoDB Atlas (Mongoose), JWT, Zod, Multer | Auth/RBAC, rate limiting, MongoDB persistence, Twilio webhooks, URL threat intelligence, LLM orchestration |
| **AI Service (`ai-service/`)** | Python 3.11+, FastAPI, `faster-whisper`, `scikit-learn` / Transformers, `sentence-transformers`, `faiss-cpu` | Multilingual heuristics, local audio transcription, ML inference, semantic FAISS RAG, and research evaluation |
| **LLMs (Free Tiers)** | Google Gemini API (primary) + Groq API (secondary) | Structured JSON semantic scam & social-engineering reasoning |
| **URL Security** | Safe URL unshortener (SSRF-guarded) + URLhaus + PhishTank + Safe Browsing v5 | Multi-source phishing & malware URL reputation checks |

---

## Documentation Index

- [Approved Architecture & Migration Design](docs/ARCHITECTURE.md)
- [Free AI Stack & Model Evaluation](docs/AI_STACK_EVALUATION.md)
- [Research Evaluation Methodology](docs/RESEARCH_METHODOLOGY.md)
- [Security Requirements & Coding Conventions](docs/SECURITY_AND_CONVENTIONS.md)

---

## Phase 1 Configuration Setup (Local)

1. Copy environment templates per service (do **not** commit `.env` files):
   - `client/.env.example` → `client/.env`
   - `server/.env.example` → `server/.env`
   - `ai-service/.env.example` → `ai-service/.env`
2. Feature implementation begins in **Phase 2** (`server/` auth, MongoDB schemas, and core API) after approval.

