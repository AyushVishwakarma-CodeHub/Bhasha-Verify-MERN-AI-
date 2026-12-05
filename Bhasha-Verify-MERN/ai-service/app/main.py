import asyncio
import os
import tempfile
import time
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Annotated, Any

from fastapi import Depends, FastAPI, File, HTTPException, Request, UploadFile, status
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field

from app.core.config import Settings, get_settings
from app.core.logging import get_logger
from app.engines.heuristics import evaluate_heuristics
from app.engines.ml_classifier import MlClassifierEngine
from app.engines.rag import RagVerifier
from app.engines.research_models import get_research_candidates_status
from app.engines.transcription import TranscriptionEngine, validate_audio_bytes

logger = get_logger("ai_service.api")


class AnalyzeTextRequest(BaseModel):
    text: str = Field(..., min_length=1, max_length=6000)
    top_k: int | None = Field(default=None, ge=1, le=10)


def create_app(
    custom_settings: Settings | None = None,
    *,
    transcription_engine: TranscriptionEngine | None = None,
    rag_verifier: RagVerifier | None = None,
    ml_engine: MlClassifierEngine | None = None,
) -> FastAPI:
    settings = custom_settings or get_settings()

    asr = transcription_engine or TranscriptionEngine(settings)
    rag = rag_verifier or RagVerifier(settings)
    ml = ml_engine or MlClassifierEngine(settings)

    @asynccontextmanager
    async def lifespan(_app: FastAPI) -> AsyncIterator[None]:
        warmup_task: asyncio.Task[Any] | None = None
        if rag_verifier is None and rag.is_index_ready():
            warmup_task = asyncio.create_task(asyncio.to_thread(rag.preload_if_ready))
        try:
            yield
        finally:
            if warmup_task is not None and not warmup_task.done():
                warmup_task.cancel()

    app = FastAPI(
        title="Bhasha-Verify AI Microservice",
        version="1.0.0",
        docs_url="/docs" if settings.environment != "production" else None,
        redoc_url=None,
        lifespan=lifespan,
    )

    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origins,
        allow_credentials=False,
        allow_methods=["GET", "POST"],
        allow_headers=["Content-Type", "X-Internal-Secret"],
    )

    def auth_dependency(
        request: Request,
    ) -> None:
        from app.core.security import verify_internal_secret as _verify

        _verify(
            x_internal_secret=request.headers.get("X-Internal-Secret"),
            settings=settings,
        )

    @app.middleware("http")
    async def request_timing_middleware(request: Request, call_next: Any) -> Any:
        start = time.perf_counter()
        response = await call_next(request)
        duration_ms = round((time.perf_counter() - start) * 1000, 2)
        response.headers["X-Process-Time-Ms"] = str(duration_ms)
        return response

    @app.exception_handler(HTTPException)
    async def http_exception_handler(_req: Request, exc: HTTPException) -> JSONResponse:
        detail = exc.detail if isinstance(exc.detail, dict) else {"message": str(exc.detail)}
        return JSONResponse(
            status_code=exc.status_code,
            content={"success": False, "error": detail},
        )

    @app.exception_handler(RequestValidationError)
    async def validation_exception_handler(
        _req: Request, exc: RequestValidationError
    ) -> JSONResponse:
        return JSONResponse(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            content={
                "success": False,
                "error": {
                    "code": "VALIDATION_ERROR",
                    "message": "Invalid request payload",
                    "details": exc.errors(),
                },
            },
        )

    @app.exception_handler(Exception)
    async def unhandled_exception_handler(_req: Request, exc: Exception) -> JSONResponse:
        logger.error("Unhandled AI service error", meta={"error": str(exc)})
        return JSONResponse(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            content={
                "success": False,
                "error": {
                    "code": "INTERNAL_AI_ERROR",
                    "message": "Internal AI service error",
                },
            },
        )

    @app.get("/health")
    async def health() -> dict[str, Any]:
        return {
            "success": True,
            "status": "ok",
            "service": "bhasha-verify-ai-service",
            "engines": {
                "heuristics": {"operational": True},
                "transcription": {
                    "engine": "faster-whisper",
                    "model_size": settings.whisper_model_size,
                    "compute_type": settings.whisper_compute_type,
                    "loaded": asr._model is not None,
                },
                "rag": {
                    "embedding_model": settings.embedding_model_name,
                    "index_loaded": rag._index is not None,
                    "embedder_loaded": rag._embedder is not None,
                    "index_ready": rag.is_index_ready(),
                    "allow_runtime_download": settings.rag_allow_runtime_download,
                },
                "ml": {
                    "active_version": settings.ml_active_model_version,
                    "operational": ml.is_operational(),
                },
                "research_candidates": get_research_candidates_status(),
            },
        }

    @app.post("/transcribe", dependencies=[Depends(auth_dependency)])
    async def transcribe_audio(
        audio: Annotated[UploadFile, File(...)],
    ) -> dict[str, Any]:
        raw_bytes = await audio.read()
        try:
            validate_audio_bytes(raw_bytes, settings.max_audio_bytes)
        except OverflowError as exc:
            raise HTTPException(
                status_code=status.HTTP_413_CONTENT_TOO_LARGE,
                detail={"code": "AUDIO_TOO_LARGE", "message": str(exc)},
            ) from exc
        except ValueError as exc:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail={"code": "INVALID_AUDIO", "message": str(exc)},
            ) from exc

        fd, tmp_name = tempfile.mkstemp(prefix="bv_asr_", suffix=".bin")
        tmp_path = Path(tmp_name)
        try:
            with os.fdopen(fd, "wb") as f:
                f.write(raw_bytes)
            result = await asr.transcribe_file(tmp_path)
            return {"success": True, **result}
        except TimeoutError as exc:
            raise HTTPException(
                status_code=status.HTTP_504_GATEWAY_TIMEOUT,
                detail={
                    "code": "TRANSCRIPTION_TIMEOUT",
                    "message": "Audio transcription timed out.",
                },
            ) from exc
        except Exception as exc:
            logger.error("Transcription failed", meta={"error": str(exc)})
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail={
                    "code": "TRANSCRIPTION_FAILED",
                    "message": "Audio transcription could not be completed.",
                },
            ) from exc
        finally:
            tmp_path.unlink(missing_ok=True)

    @app.post("/analyze/heuristics", dependencies=[Depends(auth_dependency)])
    async def analyze_heuristics(payload: AnalyzeTextRequest) -> dict[str, Any]:
        return evaluate_heuristics(payload.text)

    @app.post("/analyze/ml", dependencies=[Depends(auth_dependency)])
    async def analyze_ml(payload: AnalyzeTextRequest) -> dict[str, Any]:
        return ml.predict(payload.text)

    @app.post("/analyze/rag", dependencies=[Depends(auth_dependency)])
    async def analyze_rag(payload: AnalyzeTextRequest) -> dict[str, Any]:
        return await asyncio.to_thread(rag.verify, payload.text, top_k=payload.top_k)

    return app


app = create_app()

