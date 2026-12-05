import asyncio
import time
from pathlib import Path
from typing import Any

from app.core.config import Settings
from app.core.logging import get_logger

logger = get_logger("ai_service.transcription")

AUDIO_MAGIC_PREFIXES = (
    b"ID3",        # MP3 ID3 tag
    b"\xff\xfb",   # MP3 frame sync
    b"\xff\xf3",   # MP3 frame sync
    b"\xff\xf2",   # MP3 frame sync
    b"RIFF",       # WAV
    b"OggS",       # OGG/Opus
    b"fLaC",       # FLAC
    b"\x1aE\xdf\xa3",  # WebM / Matroska
)


def validate_audio_bytes(data: bytes, max_bytes: int) -> None:
    if not data or len(data) < 16:
        raise ValueError("Audio payload is empty or too small to be valid audio.")
    if len(data) > max_bytes:
        raise OverflowError(f"Audio payload exceeds maximum allowed size ({max_bytes} bytes).")

    # Check MP4/M4A ftyp box at offset 4 or standard audio magic prefixes
    is_mp4 = len(data) >= 12 and data[4:8] == b"ftyp"
    has_magic = any(data.startswith(sig) for sig in AUDIO_MAGIC_PREFIXES)
    if not (is_mp4 or has_magic):
        raise ValueError("Audio payload failed binary signature validation.")


class TranscriptionEngine:
    """
    Lazy-loaded faster-whisper multilingual speech-to-text engine.
    Defaults to CPU INT8 inference and avoids pre-loading unless /transcribe is invoked.
    """

    def __init__(self, settings: Settings, model_factory: Any = None) -> None:
        self.settings = settings
        self._model_factory = model_factory
        self._model: Any = None

    def _get_model(self) -> Any:
        if self._model is not None:
            return self._model

        if self._model_factory is not None:
            self._model = self._model_factory(self.settings)
            return self._model

        from faster_whisper import WhisperModel

        cache_dir = self.settings.resolve_path(self.settings.whisper_model_cache_dir)
        cache_dir.mkdir(parents=True, exist_ok=True)

        logger.info(
            "Loading faster-whisper model lazily",
            meta={
                "model_size": self.settings.whisper_model_size,
                "device": self.settings.whisper_device,
                "compute_type": self.settings.whisper_compute_type,
            },
        )
        self._model = WhisperModel(
            self.settings.whisper_model_size,
            device=self.settings.whisper_device,
            compute_type=self.settings.whisper_compute_type,
            download_root=str(cache_dir),
        )
        return self._model

    def _decode_audio_16k_mono(self, audio_path: Path) -> Any:
        import av
        import numpy as np

        resampler = av.AudioResampler(format="fltp", layout="mono", rate=16000)
        chunks: list[Any] = []
        with av.open(str(audio_path), mode="r") as container:
            audio_streams = [s for s in container.streams if s.type == "audio"]
            if not audio_streams:
                raise ValueError("No audio stream found in uploaded file.")
            for frame in container.decode(audio_streams[0]):
                for resampled in resampler.resample(frame):
                    chunks.append(resampled.to_ndarray().reshape(-1))
            for flushed in resampler.resample(None):
                chunks.append(flushed.to_ndarray().reshape(-1))

        if not chunks:
            raise ValueError("Decoded audio stream is empty.")
        return np.concatenate(chunks).astype(np.float32, copy=False)

    def _transcribe_sync(self, audio_path: Path) -> dict[str, Any]:
        model = self._get_model()
        audio_input: Any = (
            str(audio_path)
            if self._model_factory is not None
            else self._decode_audio_16k_mono(audio_path)
        )
        segments, info = model.transcribe(
            audio_input,
            beam_size=1,
            vad_filter=True,
            language=None,  # Automatic multilingual detection (Hindi, English, etc.)
        )
        transcript = " ".join(seg.text.strip() for seg in segments if seg.text).strip()
        if not transcript:
            raise RuntimeError("No speech could be transcribed from the audio file.")

        return {
            "text": transcript,
            "language": getattr(info, "language", "unknown") or "unknown",
            "language_probability": round(
                float(getattr(info, "language_probability", 0.0) or 0.0), 4
            ),
            "duration_seconds": round(
                float(getattr(info, "duration", 0.0) or 0.0), 2
            ),
            "model": f"faster-whisper-{self.settings.whisper_model_size}",
        }

    async def transcribe_file(self, audio_path: Path) -> dict[str, Any]:
        start = time.perf_counter()
        result = await asyncio.wait_for(
            asyncio.to_thread(self._transcribe_sync, audio_path),
            timeout=self.settings.transcription_timeout_seconds,
        )
        result["latency_ms"] = round((time.perf_counter() - start) * 1000, 2)
        return result

