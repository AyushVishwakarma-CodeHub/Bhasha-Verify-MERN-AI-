import json
import time
from pathlib import Path
from typing import Any

import joblib

from app.core.config import Settings
from app.core.logging import get_logger

logger = get_logger("ai_service.ml")


class MlClassifierEngine:
    """
    Serves a trained, versioned ML classifier artifact from ML_MODEL_DIR.
    Explicitly reports 'not_operational' when no trained artifact is configured/present.
    """

    def __init__(self, settings: Settings) -> None:
        self.settings = settings
        self._bundle: Any = None
        self._metadata: dict[str, Any] | None = None
        self._loaded_version: str | None = None

    def _resolve_artifact_paths(self) -> tuple[Path, Path] | None:
        version = self.settings.ml_active_model_version
        if not version or version == "uninitialized":
            return None

        model_dir = self.settings.resolve_path(self.settings.ml_model_dir)
        model_path = model_dir / version / "model.joblib"
        meta_path = model_dir / version / "metadata.json"
        if not model_path.exists() or not meta_path.exists():
            return None
        return model_path, meta_path

    def _load_if_available(self) -> bool:
        version = self.settings.ml_active_model_version
        if self._bundle is not None and self._loaded_version == version:
            return True

        paths = self._resolve_artifact_paths()
        if paths is None:
            return False

        model_path, meta_path = paths
        logger.info("Loading ML classifier artifact lazily", meta={"version": version})
        self._bundle = joblib.load(model_path)
        self._metadata = json.loads(meta_path.read_text(encoding="utf-8"))
        self._loaded_version = version
        return True

    def is_operational(self) -> bool:
        return self._resolve_artifact_paths() is not None

    def predict(self, text: str) -> dict[str, Any]:
        if not self._load_if_available():
            return {
                "status": "not_operational",
                "available": False,
                "score": None,
                "label": None,
                "probabilities": None,
                "model_version": None,
                "reason": (
                    "No trained ML model artifact is active. "
                    "Curate dataset and run baseline training first."
                ),
            }

        start = time.perf_counter()
        pipeline = self._bundle
        probs = pipeline.predict_proba([text])[0]
        classes = list(pipeline.classes_)
        prob_map = {cls: round(float(p), 4) for cls, p in zip(classes, probs, strict=True)}

        predicted_idx = int(probs.argmax())
        predicted_label = classes[predicted_idx]

        # Risk score derived from calibrated probabilities: Scam=100, Suspicious=55, Safe=0
        scam_p = prob_map.get("Scam", 0.0)
        susp_p = prob_map.get("Suspicious", 0.0)
        risk_score = round(min(100.0, max(0.0, scam_p * 100.0 + susp_p * 55.0)), 2)

        return {
            "status": "completed",
            "available": True,
            "score": risk_score,
            "label": predicted_label,
            "probabilities": prob_map,
            "model_version": self._loaded_version,
            "dataset_version": (self._metadata or {}).get("dataset_version"),
            "latency_ms": round((time.perf_counter() - start) * 1000, 2),
        }

