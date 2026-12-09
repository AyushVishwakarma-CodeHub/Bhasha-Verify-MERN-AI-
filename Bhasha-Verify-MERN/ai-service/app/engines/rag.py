import hashlib
import json
import os
import re
import time
from typing import Any
from urllib.parse import urlparse

import faiss
import numpy as np

from app.core.config import Settings
from app.core.logging import get_logger

logger = get_logger("ai_service.rag")

ENTITY_ALIASES = {
    "RBI": ["rbi", "reserve bank"],
    "NPCI": ["npci", "upi"],
    "SBI": ["sbi", "state bank"],
    "HDFC Bank": ["hdfc"],
    "ICICI Bank": ["icici"],
    "Axis Bank": ["axis bank", "axis"],
    "PNB": ["pnb", "punjab national"],
    "CERT-In": ["cert-in", "certin"],
    "DoT Sanchar Saathi": ["sanchar saathi", "chakshu", "dot"],
    "National Cyber Crime Reporting Portal": ["cybercrime", "1930"],
}

# Verified RBI .bank.in and official subsidiary aliases (preserves existing FAISS kb_hash)
EXTRA_OFFICIAL_DOMAINS = {
    "RBI": ["rbi.bank.in", "rbiretaildirect.org.in"],
    "NPCI": ["npci.bank.in"],
    "SBI": [
        "sbi.bank.in",
        "onlinesbi.sbi.bank.in",
        "remit.sbi",
        "yonobusiness.sbi",
        "bank.sbi",
        "sbipayments.com",
        "sbigeneral.in",
        "sbisecurities.in",
        "sbimf.com",
        "sbilife.co.in",
        "sbicard.com",
    ],
    "HDFC Bank": ["hdfc.bank.in", "hdfcbank.bank.in"],
    "ICICI Bank": ["icici.bank.in"],
    "Axis Bank": ["axis.bank.in"],
    "PNB": ["pnb.bank.in"],
}

URL_EXTRACT_RE = re.compile(r"https?://[^\s<>\"')]+", re.IGNORECASE)
DEFENSIVE_DISCLAIMER_RE = re.compile(
    r"(?:\b(?:never|do\s+not|don't|avoid|refrain\s+from|beware\s+of)\b[^.!?\n]{0,80}"
    r"\b(?:asks?|asking|share|sharing|send|sending|enter|provide|give|disclose|click|install)\b[^.!?\n]{0,80}"
    r"|(?:कभी\s+(?:भी)?|किसी\s+के\s+साथ)[^.!?\n।]{0,60}(?:नहीं\s+मांगता|साझा\s+न\s+करें|शेयर\s+न\s+करें))",
    re.IGNORECASE,
)
UNSAFE_REQUEST_RE = re.compile(
    r"\b(otp|pin|cvv|mpin|password|anydesk|teamviewer|apk|update\s+kyc|verify\s+kyc|"
    r"collect\s+request|approve\s+payment|blocked|suspended)\b",
    re.IGNORECASE,
)


def _has_unsafe_prompt(text: str) -> bool:
    cleaned = DEFENSIVE_DISCLAIMER_RE.sub(" ", text or "")
    return bool(UNSAFE_REQUEST_RE.search(cleaned))


def _extract_domains(text: str) -> list[str]:
    domains = []
    for raw in URL_EXTRACT_RE.findall(text or ""):
        cleaned = raw.rstrip(".,;!?")
        try:
            host = (urlparse(cleaned).hostname or "").lower().rstrip(".")
            if host:
                domains.append(host)
        except ValueError:
            continue
    return domains


def _detect_mentioned_entities(text: str) -> list[str]:
    lower = (text or "").lower()
    found = []
    for org, aliases in ENTITY_ALIASES.items():
        if any(re.search(rf"\b{re.escape(alias)}\b", lower) for alias in aliases):
            found.append(org)
    return found


class RagVerifier:
    """
    Genuine Sentence-Transformers + FAISS semantic retrieval over curated
    official RBI, NPCI, bank, and Indian government cybersecurity advisories.

    Distinguishes verified evidence from missing evidence and never declares
    a message 'safe' merely because no advisory or threat pattern matched.
    """

    def __init__(self, settings: Settings, embedder: Any = None) -> None:
        self.settings = settings
        self._custom_embedder = embedder
        self._embedder: Any = None
        self._index: faiss.IndexFlatIP | None = None
        self._records: list[dict[str, Any]] = []
        self._kb_hash: str | None = None

    def _get_embedder(self) -> Any:
        if self._embedder is not None:
            return self._embedder
        if self._custom_embedder is not None:
            self._embedder = self._custom_embedder
            return self._embedder

        # Bound OpenMP/BLAS/tokenizer thread pools before importing torch to minimize
        # Windows pagefile virtual commit pressure on constrained hosts.
        os.environ.setdefault("OMP_NUM_THREADS", "1")
        os.environ.setdefault("MKL_NUM_THREADS", "1")
        os.environ.setdefault("OPENBLAS_NUM_THREADS", "1")
        os.environ.setdefault("TOKENIZERS_PARALLELISM", "false")

        from sentence_transformers import SentenceTransformer

        try:
            import torch

            torch.set_num_threads(1)
        except Exception:
            pass

        local_only = not self.settings.rag_allow_runtime_download
        logger.info(
            "Loading SentenceTransformer model",
            meta={
                "model": self.settings.embedding_model_name,
                "local_files_only": local_only,
            },
        )
        self._embedder = SentenceTransformer(
            self.settings.embedding_model_name,
            device="cpu",
            local_files_only=local_only,
            # Avoid transformers meta-tensor safetensors mmap slicing, which triggers
            # access violations / commit exhaustion (os error 1455) on constrained Windows hosts.
            model_kwargs={"low_cpu_mem_usage": False},
        )
        return self._embedder

    def is_index_ready(self) -> bool:
        try:
            _, kb_hash = self._load_knowledge_base()
        except Exception:
            return False

        if self._index is not None and self._kb_hash == kb_hash:
            return True

        index_dir = self.settings.resolve_path(self.settings.faiss_index_dir)
        index_file = index_dir / "advisories.index"
        meta_file = index_dir / "advisories_meta.json"
        if not index_file.exists() or not meta_file.exists():
            return False

        try:
            meta = json.loads(meta_file.read_text(encoding="utf-8"))
            return (
                meta.get("kb_hash") == kb_hash
                and meta.get("embedding_model") == self.settings.embedding_model_name
            )
        except Exception:
            return False

    def preload_if_ready(self) -> bool:
        """Loads an existing persisted FAISS index and local embedder cleanly at startup."""
        if not self.is_index_ready():
            logger.info("FAISS RAG index not prebuilt on disk; fast-degrading until warmed")
            return False
        try:
            self.build_or_load_index(force_rebuild=False)
            if self._index is not None:
                self._get_embedder()
            return self._index is not None and self._embedder is not None
        except Exception as exc:
            logger.warning("FAISS RAG preload skipped", meta={"error": str(exc)})
            return False

    def _load_knowledge_base(self) -> tuple[list[dict[str, Any]], str]:
        kb_path = self.settings.resolve_path(self.settings.rag_knowledge_base_path)
        if not kb_path.exists():
            raise FileNotFoundError(f"RAG knowledge base not found at {kb_path}")

        raw_bytes = kb_path.read_bytes()
        kb_hash = hashlib.sha256(raw_bytes).hexdigest()
        records = json.loads(raw_bytes.decode("utf-8"))
        if not isinstance(records, list) or len(records) == 0:
            raise ValueError("RAG knowledge base must be a non-empty JSON list.")
        return records, kb_hash

    def build_or_load_index(self, force_rebuild: bool = False) -> None:
        records, kb_hash = self._load_knowledge_base()
        if (
            not force_rebuild
            and self._index is not None
            and self._kb_hash == kb_hash
        ):
            return

        index_dir = self.settings.resolve_path(self.settings.faiss_index_dir)
        index_file = index_dir / "advisories.index"
        meta_file = index_dir / "advisories_meta.json"

        if not force_rebuild and index_file.exists() and meta_file.exists():
            try:
                meta = json.loads(meta_file.read_text(encoding="utf-8"))
                if (
                    meta.get("kb_hash") == kb_hash
                    and meta.get("embedding_model") == self.settings.embedding_model_name
                ):
                    self._index = faiss.read_index(str(index_file))
                    self._records = meta["records"]
                    self._kb_hash = kb_hash
                    return
            except Exception:
                pass

        embedder = self._get_embedder()
        texts = [
            f"{rec['source_organization']} ({rec['category']}): {rec['content']}"
            for rec in records
        ]
        vectors = embedder.encode(texts, normalize_embeddings=True)
        vectors_f32 = np.asarray(vectors, dtype=np.float32)

        dim = vectors_f32.shape[1]
        index = faiss.IndexFlatIP(dim)
        index.add(vectors_f32)

        index_dir.mkdir(parents=True, exist_ok=True)
        faiss.write_index(index, str(index_file))
        meta_file.write_text(
            json.dumps(
                {
                    "kb_hash": kb_hash,
                    "embedding_model": self.settings.embedding_model_name,
                    "records": records,
                },
                indent=2,
            ),
            encoding="utf-8",
        )

        self._index = index
        self._records = records
        self._kb_hash = kb_hash

    def verify(self, text: str, top_k: int | None = None) -> dict[str, Any]:
        start = time.perf_counter()
        mentioned_orgs = _detect_mentioned_entities(text)

        if (
            self._custom_embedder is None
            and not self.settings.rag_allow_runtime_download
            and not self.is_index_ready()
        ):
            return {
                "status": "not_operational",
                "evidence_status": "index_not_initialized",
                "similarity_score": None,
                "risk_score": None,
                "mentioned_entities": mentioned_orgs,
                "mismatch_flags": [],
                "retrieved_evidence": [],
                "embedding_model": self.settings.embedding_model_name,
                "reason": (
                    "FAISS RAG index is not initialized on disk; skipping model download "
                    "during live scan."
                ),
                "latency_ms": round((time.perf_counter() - start) * 1000, 2),
            }

        try:
            self.build_or_load_index()
            assert self._index is not None
            embedder = self._get_embedder()
        except Exception as exc:
            logger.warning(
                "RAG unavailable; skipping semantic retrieval without blocking scan",
                meta={"reason": str(exc)},
            )
            return {
                "status": "not_operational",
                "evidence_status": "index_not_initialized",
                "similarity_score": None,
                "risk_score": None,
                "mentioned_entities": mentioned_orgs,
                "mismatch_flags": [],
                "retrieved_evidence": [],
                "embedding_model": self.settings.embedding_model_name,
                "reason": "FAISS RAG index or local embedding model cache is not initialized.",
                "latency_ms": round((time.perf_counter() - start) * 1000, 2),
            }
        query_vec = embedder.encode([text], normalize_embeddings=True)
        query_f32 = np.asarray(query_vec, dtype=np.float32)

        k = min(top_k or self.settings.rag_top_k, len(self._records))
        scores, indices = self._index.search(query_f32, k)

        retrieved_evidence = []
        for score, idx in zip(scores[0], indices[0], strict=False):
            if idx < 0 or idx >= len(self._records):
                continue
            rec = self._records[idx]
            retrieved_evidence.append(
                {
                    "id": rec["id"],
                    "source_organization": rec["source_organization"],
                    "category": rec["category"],
                    "source_url": rec["source_url"],
                    "verified_date": rec["verified_date"],
                    "provenance": rec["provenance"],
                    "content": rec["content"],
                    "official_domains": rec.get("official_domains", []),
                    "similarity_score": round(float(score), 4),
                }
            )

        best_sim = retrieved_evidence[0]["similarity_score"] if retrieved_evidence else 0.0
        message_domains = _extract_domains(text)
        has_unsafe_prompt = _has_unsafe_prompt(text)

        mismatch_flags: list[str] = []
        evidence_status = "insufficient_evidence"
        risk_score: float | None = None

        if best_sim >= 0.35:
            evidence_status = "verified_advisory_match"
        elif mentioned_orgs:
            evidence_status = "entity_mentioned_low_semantic_match"

        # Check official domain consistency & advisory contradictions
        if mentioned_orgs:
            allowed_domains = set()
            for org in mentioned_orgs:
                allowed_domains.update(EXTRA_OFFICIAL_DOMAINS.get(org, []))
                for rec in self._records:
                    if rec["source_organization"] == org:
                        allowed_domains.update(rec.get("official_domains", []))

            unofficial_domains = [
                d
                for d in message_domains
                if not any(d == off or d.endswith(f".{off}") for off in allowed_domains)
            ]

            if unofficial_domains:
                mismatch_flags.append(
                    f"Mentions {', '.join(mentioned_orgs)} with unofficial domain(s): "
                    f"{', '.join(unofficial_domains)}."
                )
            if has_unsafe_prompt:
                orgs = ", ".join(mentioned_orgs)
                mismatch_flags.append(
                    f"Requests OTP/PIN/KYC/remote-access while referencing {orgs}, "
                    "contradicting retrieved official advisories."
                )

            if mismatch_flags:
                evidence_status = "contradicts_official_advisory"
                risk_score = 85.0 if (unofficial_domains and has_unsafe_prompt) else 72.0
            else:
                # Never mark safe solely because no contradiction was found
                risk_score = None

        return {
            "status": "completed",
            "evidence_status": evidence_status,
            "similarity_score": round(best_sim * 100, 2),
            "risk_score": risk_score,
            "mentioned_entities": mentioned_orgs,
            "mismatch_flags": mismatch_flags,
            "retrieved_evidence": retrieved_evidence,
            "embedding_model": self.settings.embedding_model_name,
            "latency_ms": round((time.perf_counter() - start) * 1000, 2),
        }

