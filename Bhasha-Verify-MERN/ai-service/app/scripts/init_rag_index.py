import json
import time
from pathlib import Path

from app.core.config import Settings
from app.engines.rag import RagVerifier


def build_offline_rag_index(force_rebuild: bool = True) -> dict[str, object]:
    """
    Downloads (only in this explicit offline warmup step) and caches the configured
    SentenceTransformer model, embeds official curated advisories, persists the
    FAISS IndexFlatIP index on disk, and prints initialization latency + smoke results.
    """
    base_settings = Settings()
    warmup_settings = base_settings.model_copy(
        update={"rag_allow_runtime_download": True}
    )

    t0 = time.perf_counter()
    verifier = RagVerifier(warmup_settings)
    verifier.build_or_load_index(force_rebuild=force_rebuild)
    init_ms = round((time.perf_counter() - t0) * 1000, 2)

    relevant = verifier.verify(
        "Urgent SBI KYC blocked! Share your OTP 123456 at http://sbi-kyc-fake.example"
    )
    irrelevant = verifier.verify("Let us meet at the library at 5pm today.")

    index_dir: Path = warmup_settings.resolve_path(warmup_settings.faiss_index_dir)
    return {
        "status": "initialized",
        "embedding_model": warmup_settings.embedding_model_name,
        "index_dir": str(index_dir),
        "index_exists": (index_dir / "advisories.index").exists(),
        "advisory_count": len(verifier._records),
        "init_ms": init_ms,
        "relevant_smoke": {
            "evidence_status": relevant["evidence_status"],
            "risk_score": relevant["risk_score"],
            "similarity_score": relevant["similarity_score"],
            "latency_ms": relevant["latency_ms"],
            "top_source": (
                relevant["retrieved_evidence"][0]["source_organization"]
                if relevant["retrieved_evidence"]
                else None
            ),
            "top_url": (
                relevant["retrieved_evidence"][0]["source_url"]
                if relevant["retrieved_evidence"]
                else None
            ),
        },
        "irrelevant_smoke": {
            "evidence_status": irrelevant["evidence_status"],
            "risk_score": irrelevant["risk_score"],
            "similarity_score": irrelevant["similarity_score"],
            "latency_ms": irrelevant["latency_ms"],
        },
    }


if __name__ == "__main__":
    summary = build_offline_rag_index(force_rebuild=True)
    print(json.dumps(summary, indent=2))
