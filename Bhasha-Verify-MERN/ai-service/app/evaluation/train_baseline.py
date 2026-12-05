import json
import time
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import joblib
import numpy as np
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import (
    accuracy_score,
    confusion_matrix,
    f1_score,
    precision_score,
    recall_score,
    roc_auc_score,
)
from sklearn.pipeline import FeatureUnion, Pipeline

LABEL_ORDER = ["Safe", "Suspicious", "Scam"]


def build_tfidf_lr_pipeline(c_param: float = 2.0, max_iter: int = 1000) -> Pipeline:
    """
    Reproducible multilingual baseline combining word n-grams (1,2) and
    subword character n-grams (3,5) with class-balanced Logistic Regression.
    """
    features = FeatureUnion(
        [
            (
                "word_tfidf",
                TfidfVectorizer(
                    analyzer="word",
                    ngram_range=(1, 2),
                    min_df=1,
                    sublinear_tf=True,
                ),
            ),
            (
                "char_tfidf",
                TfidfVectorizer(
                    analyzer="char_wb",
                    ngram_range=(3, 5),
                    min_df=1,
                    sublinear_tf=True,
                ),
            ),
        ]
    )

    return Pipeline(
        [
            ("features", features),
            (
                "clf",
                LogisticRegression(
                    C=c_param,
                    max_iter=max_iter,
                    class_weight="balanced",
                    random_state=42,
                ),
            ),
        ]
    )


def compute_classification_metrics(
    y_true: list[str],
    y_pred: list[str],
    y_prob: np.ndarray | None = None,
    classes: list[str] | None = None,
    languages: list[str] | None = None,
    latencies_ms: list[float] | None = None,
) -> dict[str, Any]:
    present_labels = [lbl for lbl in LABEL_ORDER if lbl in set(y_true) | set(y_pred)]
    if not present_labels:
        present_labels = sorted(set(y_true) | set(y_pred))

    cm = confusion_matrix(y_true, y_pred, labels=present_labels)

    # Binary False Positive Rate treating Safe vs (Scam|Suspicious)
    safe_indices = [i for i, y in enumerate(y_true) if y == "Safe"]
    fpr = None
    if safe_indices:
        fp = sum(1 for i in safe_indices if y_pred[i] != "Safe")
        fpr = round(fp / len(safe_indices), 4)

    roc_auc = None
    if y_prob is not None and classes is not None and len(set(y_true)) >= 2:
        try:
            if len(classes) == 2:
                pos_col = 1 if classes[1] != "Safe" else 0
                y_bin = [1 if y != "Safe" else 0 for y in y_true]
                roc_auc = round(float(roc_auc_score(y_bin, y_prob[:, pos_col])), 4)
            else:
                y_true_aligned = y_true
                roc_auc = round(
                    float(
                        roc_auc_score(
                            y_true_aligned,
                            y_prob,
                            multi_class="ovr",
                            average="macro",
                            labels=classes,
                        )
                    ),
                    4,
                )
        except ValueError:
            roc_auc = None

    lang_breakdown: dict[str, Any] = {}
    if languages:
        for lang in sorted(set(languages)):
            idxs = [i for i, lang_val in enumerate(languages) if lang_val == lang]
            lt = [y_true[i] for i in idxs]
            lp = [y_pred[i] for i in idxs]
            lang_breakdown[lang] = {
                "count": len(idxs),
                "accuracy": round(float(accuracy_score(lt, lp)), 4),
                "precision_macro": round(
                    float(precision_score(lt, lp, average="macro", zero_division=0)), 4
                ),
                "recall_macro": round(
                    float(recall_score(lt, lp, average="macro", zero_division=0)), 4
                ),
                "macro_f1": round(
                    float(f1_score(lt, lp, average="macro", zero_division=0)), 4
                ),
            }

    latency_stats = None
    if latencies_ms:
        arr = np.asarray(latencies_ms, dtype=np.float64)
        latency_stats = {
            "p50": round(float(np.percentile(arr, 50)), 3),
            "p95": round(float(np.percentile(arr, 95)), 3),
            "mean": round(float(np.mean(arr)), 3),
        }

    return {
        "labels_order": present_labels,
        "accuracy": round(float(accuracy_score(y_true, y_pred)), 4),
        "precision_macro": round(
            float(precision_score(y_true, y_pred, average="macro", zero_division=0)), 4
        ),
        "recall_macro": round(
            float(recall_score(y_true, y_pred, average="macro", zero_division=0)), 4
        ),
        "macro_f1": round(
            float(f1_score(y_true, y_pred, average="macro", zero_division=0)), 4
        ),
        "weighted_f1": round(
            float(f1_score(y_true, y_pred, average="weighted", zero_division=0)), 4
        ),
        "false_positive_rate": fpr,
        "roc_auc": roc_auc,
        "confusion_matrix": cm.tolist(),
        "language_breakdown": lang_breakdown,
        "latency_ms": latency_stats,
    }


def train_and_save_baseline(
    train_records: list[dict[str, Any]],
    test_records: list[dict[str, Any]],
    output_dir: Path,
    model_version: str,
    dataset_version: str,
) -> dict[str, Any]:
    """
    Trains the TF-IDF + Logistic Regression baseline, evaluates on test_records,
    and saves versioned artifacts + metadata.
    """
    pipeline = build_tfidf_lr_pipeline()
    x_train = [r["text"] for r in train_records]
    y_train = [r["label"] for r in train_records]
    pipeline.fit(x_train, y_train)

    x_test = [r["text"] for r in test_records]
    y_test = [r["label"] for r in test_records]
    langs_test = [r["language"] for r in test_records]

    y_pred: list[str] = []
    prob_rows: list[np.ndarray] = []
    latencies: list[float] = []
    for text in x_test:
        t0 = time.perf_counter()
        probs = pipeline.predict_proba([text])[0]
        pred = pipeline.classes_[int(probs.argmax())]
        latencies.append((time.perf_counter() - t0) * 1000)
        y_pred.append(pred)
        prob_rows.append(probs)

    y_prob = np.vstack(prob_rows)
    metrics = compute_classification_metrics(
        y_true=y_test,
        y_pred=y_pred,
        y_prob=y_prob,
        classes=list(pipeline.classes_),
        languages=langs_test,
        latencies_ms=latencies,
    )

    version_dir = output_dir / model_version
    version_dir.mkdir(parents=True, exist_ok=True)

    joblib.dump(pipeline, version_dir / "model.joblib")
    metadata = {
        "model_version": model_version,
        "dataset_version": dataset_version,
        "architecture": "TF-IDF (word 1-2 + char_wb 3-5) + LogisticRegression(balanced)",
        "training_config": {
            "word_ngram_range": [1, 2],
            "char_ngram_range": [3, 5],
            "classifier": "LogisticRegression",
            "class_weight": "balanced",
            "train_size": len(train_records),
            "test_size": len(test_records),
        },
        "evaluation_metrics": metrics,
        "trained_at": datetime.now(UTC).isoformat(),
    }
    (version_dir / "metadata.json").write_text(
        json.dumps(metadata, indent=2),
        encoding="utf-8",
    )
    return metadata

