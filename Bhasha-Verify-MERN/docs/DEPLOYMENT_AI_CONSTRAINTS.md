# AI Service Resource & CPU Deployment Guide

## 1. Memory & Compute Reality Check

A **512 MB free container cannot host all AI models simultaneously**. Loading PyTorch + Sentence Transformers + `faster-whisper` together exceeds 512 MB RSS and triggers OOM kills.

| Component | Approx. RAM Footprint (CPU) | Loading Strategy |
| :--- | :--- | :--- |
| FastAPI + Pydantic + Heuristics | ~90–120 MB | Always active |
| TF-IDF + Logistic Regression Baseline | ~20–50 MB | Lazy-loaded on first `/analyze/ml` call |
| `paraphrase-multilingual-MiniLM-L12-v2` + FAISS | ~450–650 MB | Lazy-loaded & cached on first `/analyze/rag` call |
| `faster-whisper` (`small`, INT8 CPU) | ~700–1,000 MB | Lazy-loaded & cached on first `/transcribe` call |
| `faster-whisper` (`tiny` / `base`, INT8 CPU) | ~250–450 MB | Recommended fallback on 1 GB RAM hosts |
| `BAAI/bge-m3` / `IndicBERTv2` / `XLM-RoBERTa` | ~1,200–2,500 MB | Research/GPU or >= 2–4 GB RAM workers only |

---

## 2. Recommended Deployment Topologies

1. **Single Budget Worker (>= 2 GB RAM, CPU-only)**:
   - Uses `Dockerfile` with `--extra-index-url https://download.pytorch.org/whl/cpu` (no multi-GB CUDA wheels).
   - Runs `paraphrase-multilingual-MiniLM-L12-v2` + `faster-whisper` (`small` INT8) + TF-IDF baseline lazily.
2. **Split-Workload Deployment (for 512 MB–1 GB Free Tiers)**:
   - Run RAG + ML on one 1 GB instance (`EMBEDDING_MODEL_NAME=paraphrase-multilingual-MiniLM-L12-v2`).
   - Run transcription either on a separate worker or fall back to **Groq Whisper (`whisper-large-v3-turbo`)** from the Node.js `server/` when local `AI_SERVICE_URL` transcription is disabled or overloaded.

