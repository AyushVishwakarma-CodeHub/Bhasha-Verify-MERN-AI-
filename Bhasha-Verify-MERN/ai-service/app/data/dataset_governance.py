import hashlib
import re
from collections import Counter
from typing import Any

from sklearn.model_selection import StratifiedGroupKFold, StratifiedKFold

ALLOWED_CATEGORIES = {
    "phishing_messages",
    "upi_payment_scams",
    "banking_impersonation",
    "otp_fraud",
    "job_recruitment_scams",
    "investment_scams",
    "legitimate_banking_notifications",
    "legitimate_promotional_messages",
    "normal_personal_communication",
}

ALLOWED_LABELS = {"Scam", "Suspicious", "Safe"}
ALLOWED_LANGUAGES = {"en", "hi", "hinglish", "hi-en-mixed"}
ALLOWED_PROVENANCE = {"public_dataset", "manually_annotated", "synthetic_fixture"}

_PII_PATTERNS = [
    (re.compile(r"\b(?:\d[ -]*?){13,16}\b"), "[REDACTED_CARD]"),
    (re.compile(r"\b\d{4}[\s-]?\d{4}[\s-]?\d{4}\b"), "[REDACTED_ID]"),
    (re.compile(r"(?:\+91[-.\s]?|0)?[6-9]\d{9}\b"), "[REDACTED_PHONE]"),
    (re.compile(r"\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b"), "[REDACTED_EMAIL]"),
    (
        re.compile(r"\b((?:otp|pin|cvv|mpin|password|code)\s*(?:is|:|=)?\s*)\d{4,8}\b", re.I),
        r"\1[REDACTED_SECRET]",
    ),
]


def scrub_pii(text: str) -> str:
    cleaned = str(text or "")
    for pattern, repl in _PII_PATTERNS:
        cleaned = pattern.sub(repl, cleaned)
    return cleaned.strip()


def normalize_for_dedup(text: str) -> str:
    lowered = str(text or "").lower()
    lowered = re.sub(r"https?://\S+", " [url] ", lowered)
    lowered = re.sub(r"\d+", "0", lowered)
    lowered = re.sub(r"[^\w\s\u0900-\u097F]", " ", lowered)
    return re.sub(r"\s+", " ", lowered).strip()


def _token_shingles(norm_text: str) -> set[str]:
    tokens = norm_text.split()
    if len(tokens) < 3:
        return set(tokens)
    return {" ".join(tokens[i : i + 3]) for i in range(len(tokens) - 2)}


def _jaccard(a: set[str], b: set[str]) -> float:
    if not a or not b:
        return 0.0
    return len(a & b) / len(a | b)


def assign_near_duplicate_groups(
    records: list[dict[str, Any]],
    similarity_threshold: float = 0.8,
) -> list[str]:
    """
    Groups near-duplicate messages together before train/val/test splitting
    so template variants cannot leak across splits.
    """
    shingles = [_token_shingles(normalize_for_dedup(r["text"])) for r in records]
    groups = [None] * len(records)
    group_idx = 0

    for i in range(len(records)):
        if groups[i] is not None:
            continue
        gid = f"grp_{group_idx}"
        group_idx += 1
        groups[i] = gid
        for j in range(i + 1, len(records)):
            if groups[j] is None and _jaccard(shingles[i], shingles[j]) >= similarity_threshold:
                groups[j] = gid

    return groups  # type: ignore[return-value]


def curate_records(
    raw_records: list[dict[str, Any]],
    allow_synthetic_for_training: bool = False,
) -> tuple[list[dict[str, Any]], dict[str, Any]]:
    """
    Validates schema, enforces provenance honesty, scrubs PII, removes exact duplicates,
    and reports class & language distribution.
    """
    seen_hashes: set[str] = set()
    curated: list[dict[str, Any]] = []
    rejected_count = 0
    duplicate_count = 0

    for item in raw_records:
        category = item.get("category")
        label = item.get("label")
        language = item.get("language")
        provenance = item.get("provenance")
        source_name = item.get("source_name")
        license_name = item.get("license")
        text = scrub_pii(item.get("text", ""))

        if (
            not text
            or category not in ALLOWED_CATEGORIES
            or label not in ALLOWED_LABELS
            or language not in ALLOWED_LANGUAGES
            or provenance not in ALLOWED_PROVENANCE
            or not source_name
            or not license_name
        ):
            rejected_count += 1
            continue

        if provenance == "synthetic_fixture" and not allow_synthetic_for_training:
            rejected_count += 1
            continue

        norm = normalize_for_dedup(text)
        text_hash = hashlib.sha256(norm.encode("utf-8")).hexdigest()
        if text_hash in seen_hashes:
            duplicate_count += 1
            continue
        seen_hashes.add(text_hash)

        curated.append(
            {
                "id": item.get("id") or text_hash[:12],
                "text": text,
                "norm_text": norm,
                "text_hash": text_hash,
                "category": category,
                "label": label,
                "language": language,
                "provenance": provenance,
                "source_name": source_name,
                "license": license_name,
            }
        )

    groups = assign_near_duplicate_groups(curated)
    for rec, gid in zip(curated, groups, strict=True):
        rec["group_id"] = gid

    summary = compute_dataset_summary(curated, rejected_count, duplicate_count)
    return curated, summary


def compute_dataset_summary(
    records: list[dict[str, Any]],
    rejected_count: int = 0,
    duplicate_count: int = 0,
) -> dict[str, Any]:
    label_counts = dict(Counter(r["label"] for r in records))
    category_counts = dict(Counter(r["category"] for r in records))
    language_counts = dict(Counter(r["language"] for r in records))
    provenance_counts = dict(Counter(r["provenance"] for r in records))

    imbalance_ratio = None
    if len(label_counts) >= 2:
        counts = list(label_counts.values())
        imbalance_ratio = round(max(counts) / max(1, min(counts)), 2)

    return {
        "total_records": len(records),
        "rejected_records": rejected_count,
        "exact_duplicates_removed": duplicate_count,
        "label_distribution": label_counts,
        "category_distribution": category_counts,
        "language_distribution": language_counts,
        "provenance_distribution": provenance_counts,
        "class_imbalance_ratio": imbalance_ratio,
    }


def split_dataset_grouped_stratified(
    records: list[dict[str, Any]],
    seed: int = 42,
) -> tuple[list[dict[str, Any]], list[dict[str, Any]], list[dict[str, Any]]]:
    """
    Produces leakage-free train / validation / test splits using StratifiedGroupKFold
    when enough distinct groups exist, preserving group integrity.
    """
    if len(records) < 10:
        raise ValueError("Dataset must contain at least 10 curated records to split.")

    labels = [r["label"] for r in records]
    groups = [r["group_id"] for r in records]
    unique_groups = set(groups)

    if len(unique_groups) >= 5:
        outer = StratifiedGroupKFold(n_splits=5, shuffle=True, random_state=seed)
        train_val_idx, test_idx = next(outer.split(records, labels, groups))
        train_val = [records[i] for i in train_val_idx]
        test = [records[i] for i in test_idx]

        tv_labels = [r["label"] for r in train_val]
        tv_groups = [r["group_id"] for r in train_val]
        if len(set(tv_groups)) >= 5:
            inner = StratifiedGroupKFold(n_splits=5, shuffle=True, random_state=seed)
            tr_idx, val_idx = next(inner.split(train_val, tv_labels, tv_groups))
            train = [train_val[i] for i in tr_idx]
            val = [train_val[i] for i in val_idx]
            return train, val, test

    # Small-sample fallback (stratified without group splitting if <5 distinct groups)
    skf = StratifiedKFold(n_splits=5, shuffle=True, random_state=seed)
    train_val_idx, test_idx = next(skf.split(records, labels))
    train_val = [records[i] for i in train_val_idx]
    test = [records[i] for i in test_idx]
    mid = max(1, len(train_val) // 5)
    return train_val[mid:], train_val[:mid], test


def verify_no_split_leakage(
    train: list[dict[str, Any]],
    val: list[dict[str, Any]],
    test: list[dict[str, Any]],
) -> dict[str, Any]:
    """
    Verifies zero exact-hash overlap and zero near-duplicate group overlap
    across train, validation, and test splits.
    """
    tr_hashes = {r["text_hash"] for r in train}
    va_hashes = {r["text_hash"] for r in val}
    te_hashes = {r["text_hash"] for r in test}

    tr_groups = {r["group_id"] for r in train}
    va_groups = {r["group_id"] for r in val}
    te_groups = {r["group_id"] for r in test}

    hash_overlap = len((tr_hashes & va_hashes) | (tr_hashes & te_hashes) | (va_hashes & te_hashes))
    group_overlap = len((tr_groups & va_groups) | (tr_groups & te_groups) | (va_groups & te_groups))

    return {
        "leakage_free": hash_overlap == 0 and group_overlap == 0,
        "hash_overlap_count": hash_overlap,
        "group_overlap_count": group_overlap,
    }

