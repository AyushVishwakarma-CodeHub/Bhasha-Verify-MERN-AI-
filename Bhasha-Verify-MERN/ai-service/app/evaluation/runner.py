import time
from typing import Any

import httpx

from app.engines.heuristics import evaluate_heuristics
from app.evaluation.train_baseline import compute_classification_metrics


def score_to_label(score: float) -> str:
    if score >= 70.0:
        return "Scam"
    if score >= 40.0:
        return "Suspicious"
    return "Safe"


def fuse_available_engines(signals: list[tuple[str, float, float]]) -> dict[str, Any]:
    """
    Calibrated linear fusion over ONLY operational engine signals (name, score, base_weight).
    Unavailable engines are strictly excluded and weights are renormalized.
    """
    if not signals:
        return {
            "status": "unavailable",
            "score": None,
            "label": None,
            "weights": {},
            "contributing_engines": [],
        }

    total_w = sum(w for _, _, w in signals)
    normalized = {name: round(w / total_w, 4) for name, _, w in signals}
    fused_score = round(
        min(100.0, max(0.0, sum(score * (w / total_w) for _, score, w in signals))),
        2,
    )
    return {
        "status": "completed",
        "score": fused_score,
        "label": score_to_label(fused_score),
        "weights": normalized,
        "contributing_engines": [name for name, _, _ in signals],
    }


def evaluate_engine_on_dataset(
    records: list[dict[str, Any]],
    detection_method: str,
    ml_engine: Any = None,
    rag_verifier: Any = None,
    llm_predictor: Any = None,
) -> dict[str, Any]:
    """
    Evaluates a single engine ('rule_based', 'ml', 'rag', 'llm') or 'hybrid'
    independently on a labeled dataset split without mixing into production scans.
    """
    y_true: list[str] = []
    y_pred: list[str] = []
    languages: list[str] = []
    latencies: list[float] = []
    skipped = 0

    for rec in records:
        text = rec["text"]
        t0 = time.perf_counter()

        if detection_method == "rule_based":
            out = evaluate_heuristics(text)
            pred_label = out["label"]
        elif detection_method == "ml":
            if ml_engine is None:
                raise ValueError("ml_engine is required for detection_method='ml'")
            out = ml_engine.predict(text)
            if out.get("status") != "completed":
                skipped += 1
                continue
            pred_label = out["label"]
        elif detection_method == "rag":
            if rag_verifier is None:
                raise ValueError("rag_verifier is required for detection_method='rag'")
            out = rag_verifier.verify(text)
            if out.get("risk_score") is None:
                # RAG with no contradiction / missing evidence abstains rather than guessing Safe
                skipped += 1
                continue
            pred_label = score_to_label(float(out["risk_score"]))
        elif detection_method == "llm":
            if llm_predictor is None:
                raise ValueError("llm_predictor is required for detection_method='llm'")
            out = llm_predictor(text)
            if out.get("status") != "completed":
                skipped += 1
                continue
            pred_label = out["label"]
        elif detection_method == "hybrid":
            signals: list[tuple[str, float, float]] = []
            rule_out = evaluate_heuristics(text)
            signals.append(("rule_based", float(rule_out["score"]), 0.30))

            if ml_engine is not None:
                ml_out = ml_engine.predict(text)
                if ml_out.get("status") == "completed" and ml_out.get("score") is not None:
                    signals.append(("ml", float(ml_out["score"]), 0.25))

            if rag_verifier is not None:
                rag_out = rag_verifier.verify(text)
                if rag_out.get("risk_score") is not None:
                    signals.append(("rag", float(rag_out["risk_score"]), 0.20))

            if llm_predictor is not None:
                llm_out = llm_predictor(text)
                if llm_out.get("status") == "completed" and llm_out.get("score") is not None:
                    signals.append(("llm", float(llm_out["score"]), 0.25))

            fused = fuse_available_engines(signals)
            pred_label = fused["label"]
        else:
            raise ValueError(f"Unsupported detection_method: {detection_method}")

        latencies.append((time.perf_counter() - t0) * 1000)
        y_true.append(rec["label"])
        y_pred.append(pred_label)
        languages.append(rec["language"])

    if not y_true:
        return {
            "detection_method": detection_method,
            "status": "no_evaluable_samples",
            "evaluated_count": 0,
            "skipped_count": skipped,
            "metrics": None,
        }

    metrics = compute_classification_metrics(
        y_true=y_true,
        y_pred=y_pred,
        languages=languages,
        latencies_ms=latencies,
    )
    return {
        "detection_method": detection_method,
        "status": "completed",
        "evaluated_count": len(y_true),
        "skipped_count": skipped,
        "metrics": metrics,
    }


async def submit_experiment_log_to_backend(
    backend_url: str,
    internal_secret: str,
    payload: dict[str, Any],
) -> dict[str, Any]:
    """
    Persists controlled evaluation metrics into MongoDB ExperimentLog via Node.js backend,
    completely separated from user Scan records.
    """
    async with httpx.AsyncClient(timeout=10.0) as client:
        res = await client.post(
            f"{backend_url.rstrip('/')}/api/research/experiments",
            json=payload,
            headers={"X-Internal-Secret": internal_secret},
        )
        res.raise_for_status()
        return res.json()

