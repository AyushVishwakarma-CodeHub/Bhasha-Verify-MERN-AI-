FROM python:3.11-slim

WORKDIR /app

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    OMP_NUM_THREADS=1 \
    MKL_NUM_THREADS=1 \
    OPENBLAS_NUM_THREADS=1 \
    TOKENIZERS_PARALLELISM=false \
    HF_HOME=/app/app/data/models_cache \
    SENTENCE_TRANSFORMERS_HOME=/app/app/data/models_cache

# ffmpeg is required for decoding MP3/WAV/M4A/OGG audio in faster-whisper
RUN apt-get update && apt-get install -y --no-install-recommends \
    ffmpeg \
    libsndfile1 \
    && rm -rf /var/lib/apt/lists/*

COPY requirements.txt .
# Install CPU-only PyTorch wheels to avoid multi-GB CUDA dependencies
RUN pip install --no-cache-dir \
    --extra-index-url https://download.pytorch.org/whl/cpu \
    -r requirements.txt

COPY app/ ./app/

# Prebuild the official advisory FAISS index and cache the MiniLM embedder offline
RUN mkdir -p /app/app/data/models_cache /app/app/data/faiss_index \
    && python -m app.scripts.init_rag_index

RUN useradd -m -u 1000 appuser && chown -R appuser:appuser /app
USER appuser

EXPOSE 7860 8001
CMD ["sh", "-c", "PORT_VAL=${PORT:-8001}; if [ -z \"${PORT:-}\" ] && [ -n \"${SPACE_ID:-}\" ]; then PORT_VAL=7860; fi; exec uvicorn app.main:app --host 0.0.0.0 --port ${PORT_VAL}"]
