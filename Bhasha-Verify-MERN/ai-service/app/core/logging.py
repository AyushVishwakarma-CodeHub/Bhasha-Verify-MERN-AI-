import json
import logging
from datetime import UTC, datetime
from typing import Any

REDACTED_KEYS = {
    "authorization",
    "x-internal-secret",
    "secret",
    "api_key",
    "token",
    "password",
}


class JsonFormatter(logging.Formatter):
    def format(self, record: logging.LogRecord) -> str:
        payload: dict[str, Any] = {
            "timestamp": datetime.now(UTC).isoformat(),
            "level": record.levelname,
            "logger": record.name,
            "message": record.getMessage(),
        }
        extra_meta = getattr(record, "meta", None)
        if isinstance(extra_meta, dict):
            for key, val in extra_meta.items():
                payload[key] = "[REDACTED]" if key.lower() in REDACTED_KEYS else val
        return json.dumps(payload, default=str)


class StructuredLogger:
    def __init__(self, base: logging.Logger) -> None:
        self._base = base

    def info(self, msg: str, meta: dict[str, Any] | None = None) -> None:
        self._base.info(msg, extra={"meta": meta} if meta else None)

    def warning(self, msg: str, meta: dict[str, Any] | None = None) -> None:
        self._base.warning(msg, extra={"meta": meta} if meta else None)

    def error(self, msg: str, meta: dict[str, Any] | None = None) -> None:
        self._base.error(msg, extra={"meta": meta} if meta else None)


def get_logger(name: str = "bhasha_verify_ai") -> StructuredLogger:
    base = logging.getLogger(name)
    if not base.handlers:
        handler = logging.StreamHandler()
        handler.setFormatter(JsonFormatter())
        base.addHandler(handler)
        base.setLevel(logging.INFO)
        base.propagate = False
    return StructuredLogger(base)
