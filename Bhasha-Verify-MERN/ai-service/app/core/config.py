from functools import lru_cache
from pathlib import Path

from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    environment: str = Field(default="development", alias="ENVIRONMENT")
    ai_service_host: str = Field(default="0.0.0.0", alias="AI_SERVICE_HOST")
    ai_service_port: int = Field(default=8001, alias="AI_SERVICE_PORT")
    internal_service_secret: str = Field(
        default="",
        alias="INTERNAL_SERVICE_SECRET",
    )
    cors_origins_raw: str = Field(
        default="http://localhost:5000",
        alias="CORS_ORIGINS",
    )
    node_backend_url: str = Field(
        default="http://localhost:5000",
        alias="NODE_BACKEND_URL",
    )

    # Transcription (faster-whisper)
    whisper_model_size: str = Field(default="small", alias="WHISPER_MODEL_SIZE")
    whisper_device: str = Field(default="cpu", alias="WHISPER_DEVICE")
    whisper_compute_type: str = Field(default="int8", alias="WHISPER_COMPUTE_TYPE")
    whisper_model_cache_dir: str = Field(
        default="./app/data/models_cache",
        alias="WHISPER_MODEL_CACHE_DIR",
    )
    max_audio_size_mb: int = Field(default=25, ge=1, le=50, alias="MAX_AUDIO_SIZE_MB")
    transcription_timeout_seconds: int = Field(
        default=45,
        ge=5,
        le=300,
        alias="TRANSCRIPTION_TIMEOUT_SECONDS",
    )

    # RAG (Sentence Transformers + FAISS)
    embedding_model_name: str = Field(
        default="sentence-transformers/paraphrase-multilingual-MiniLM-L12-v2",
        alias="EMBEDDING_MODEL_NAME",
    )
    research_embedding_model_name: str = Field(
        default="BAAI/bge-m3",
        alias="RESEARCH_EMBEDDING_MODEL_NAME",
    )
    faiss_index_dir: str = Field(
        default="./app/data/faiss_index",
        alias="FAISS_INDEX_DIR",
    )
    rag_knowledge_base_path: str = Field(
        default="./app/data/official_advisories.json",
        alias="RAG_KNOWLEDGE_BASE_PATH",
    )
    rag_top_k: int = Field(default=3, ge=1, le=10, alias="RAG_TOP_K")
    rag_allow_runtime_download: bool = Field(
        default=False,
        alias="RAG_ALLOW_RUNTIME_DOWNLOAD",
    )

    # ML Classifier Artifacts
    ml_model_dir: str = Field(default="./app/data/models", alias="ML_MODEL_DIR")
    ml_active_model_version: str = Field(
        default="uninitialized",
        alias="ML_ACTIVE_MODEL_VERSION",
    )

    @property
    def cors_origins(self) -> list[str]:
        return [o.strip() for o in self.cors_origins_raw.split(",") if o.strip()]

    @property
    def max_audio_bytes(self) -> int:
        return self.max_audio_size_mb * 1024 * 1024

    def resolve_path(self, raw_path: str) -> Path:
        p = Path(raw_path)
        if p.is_absolute():
            return p
        base_dir = Path(__file__).resolve().parents[2]
        return (base_dir / p).resolve()


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    return Settings()

