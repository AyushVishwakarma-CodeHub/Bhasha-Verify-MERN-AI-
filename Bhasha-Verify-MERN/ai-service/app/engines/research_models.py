from dataclasses import dataclass
from typing import Any


@dataclass(frozen=True)
class ResearchCandidateSpec:
    model_key: str
    huggingface_id: str
    target_languages: list[str]
    approximate_ram_mb: int
    status: str = "untrained_research_candidate"
    operational: bool = False
    notes: str = ""


RESEARCH_CANDIDATES: dict[str, ResearchCandidateSpec] = {
    "indicbert_v2": ResearchCandidateSpec(
        model_key="indicbert_v2",
        huggingface_id="ai4bharat/IndicBERTv2-MLM-only",
        target_languages=["hi", "hinglish", "hi-en-mixed", "en"],
        approximate_ram_mb=1200,
        notes=(
            "South-Asian transformer candidate for Hinglish and Devanagari scam text; "
            "requires curated dataset fine-tuning with entity masking ([URL], [PHONE]) "
            "before operational use."
        ),
    ),
    "xlm_roberta_base": ResearchCandidateSpec(
        model_key="xlm_roberta_base",
        huggingface_id="xlm-roberta-base",
        target_languages=["en", "hi", "hinglish", "hi-en-mixed"],
        approximate_ram_mb=1800,
        notes=(
            "Cross-lingual 100-language transformer comparator (~270M parameters); "
            "higher CPU latency than TF-IDF/IndicBERT; requires fine-tuning before operational use."
        ),
    ),
}


def get_research_candidates_status() -> list[dict[str, Any]]:
    return [
        {
            "model_key": spec.model_key,
            "huggingface_id": spec.huggingface_id,
            "target_languages": spec.target_languages,
            "approximate_ram_mb": spec.approximate_ram_mb,
            "status": spec.status,
            "operational": spec.operational,
            "notes": spec.notes,
        }
        for spec in RESEARCH_CANDIDATES.values()
    ]

