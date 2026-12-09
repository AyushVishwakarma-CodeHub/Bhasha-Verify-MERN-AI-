from types import SimpleNamespace

import numpy as np
import pytest
from fastapi.testclient import TestClient

from app.core.config import Settings
from app.data.dataset_governance import (
    curate_records,
    split_dataset_grouped_stratified,
    verify_no_split_leakage,
)
from app.engines.language import detect_language
from app.engines.ml_classifier import MlClassifierEngine
from app.engines.rag import RagVerifier
from app.engines.research_models import get_research_candidates_status
from app.engines.transcription import TranscriptionEngine, validate_audio_bytes
from app.evaluation.runner import evaluate_engine_on_dataset, fuse_available_engines
from app.evaluation.train_baseline import train_and_save_baseline
from app.main import create_app


class DeterministicTestEmbedder:
    """
    Lightweight keyword-projection test embedder used ONLY in unit tests to exercise
    real FAISS indexing and cosine similarity without downloading HuggingFace weights.
    """

    KEYWORDS = [
        "sbi",
        "hdfc",
        "icici",
        "rbi",
        "npci",
        "upi",
        "kyc",
        "otp",
        "pin",
        "bank",
        "phishing",
        "cert-in",
        "sanchar",
        "cybercrime",
        "1930",
        "anydesk",
        "apk",
        "blocked",
    ]

    def encode(self, texts, normalize_embeddings=True):
        rows = []
        for text in texts:
            lower = text.lower()
            vec = np.array(
                [1.0 if kw in lower else 0.05 for kw in self.KEYWORDS],
                dtype=np.float32,
            )
            if normalize_embeddings:
                norm = np.linalg.norm(vec)
                if norm > 0:
                    vec = vec / norm
            rows.append(vec)
        return np.vstack(rows)


def make_wav_bytes(extra: int = 64) -> bytes:
    header = bytearray(44 + extra)
    header[0:4] = b"RIFF"
    header[8:12] = b"WAVE"
    header[12:16] = b"fmt "
    header[36:40] = b"data"
    return bytes(header)


def make_test_settings(tmp_path, **overrides) -> Settings:
    defaults = {
        "ENVIRONMENT": "test",
        "INTERNAL_SERVICE_SECRET": "test-internal-shared-secret",
        "FAISS_INDEX_DIR": str(tmp_path / "faiss_index"),
        "ML_MODEL_DIR": str(tmp_path / "models"),
        "ML_ACTIVE_MODEL_VERSION": "uninitialized",
        "MAX_AUDIO_SIZE_MB": 1,
        "TRANSCRIPTION_TIMEOUT_SECONDS": 5,
    }
    defaults.update(overrides)
    return Settings(**defaults)


def test_health_and_internal_auth(tmp_path):
    settings = make_test_settings(tmp_path)
    app = create_app(
        settings,
        rag_verifier=RagVerifier(settings, embedder=DeterministicTestEmbedder()),
    )
    client = TestClient(app)

    health = client.get("/health")
    assert health.status_code == 200
    body = health.json()
    assert body["success"] is True
    assert body["engines"]["ml"]["operational"] is False
    assert "X-Process-Time-Ms" in health.headers

    # Missing or invalid internal secret -> 401
    unauth = client.post("/analyze/rag", json={"text": "hello"})
    assert unauth.status_code == 401

    wrong_auth = client.post(
        "/analyze/rag",
        json={"text": "hello"},
        headers={"X-Internal-Secret": "wrong-secret"},
    )
    assert wrong_auth.status_code == 401

    # Unconfigured internal secret -> 503
    no_secret_app = create_app(make_test_settings(tmp_path, INTERNAL_SERVICE_SECRET=""))
    no_secret_client = TestClient(no_secret_app)
    res_503 = no_secret_client.post(
        "/analyze/heuristics",
        json={"text": "hello"},
        headers={"X-Internal-Secret": "anything"},
    )
    assert res_503.status_code == 503


def test_invalid_payload_rejection(tmp_path):
    settings = make_test_settings(tmp_path)
    app = create_app(settings)
    client = TestClient(app)

    res = client.post(
        "/analyze/heuristics",
        json={"text": ""},
        headers={"X-Internal-Secret": settings.internal_service_secret},
    )
    assert res.status_code == 422


def test_audio_validation_and_transcription_failure_handling(tmp_path):
    settings = make_test_settings(tmp_path, MAX_AUDIO_SIZE_MB=1)

    class FailingModel:
        def transcribe(self, *_args, **_kwargs):
            raise RuntimeError("Whisper decode error")

    class SuccessModel:
        def transcribe(self, *_args, **_kwargs):
            segs = [SimpleNamespace(text="Aapka SBI khata block ho jayega OTP batayein")]
            info = SimpleNamespace(language="hi", language_probability=0.92, duration=3.5)
            return segs, info

    failing_app = create_app(
        settings,
        transcription_engine=TranscriptionEngine(settings, model_factory=lambda _s: FailingModel()),
    )
    failing_client = TestClient(failing_app)
    headers = {"X-Internal-Secret": settings.internal_service_secret}

    # Invalid magic bytes -> 400
    bad_audio = failing_client.post(
        "/transcribe",
        files={"audio": ("bad.mp3", b"NOT_AN_AUDIO_FILE_HEADER", "audio/mpeg")},
        headers=headers,
    )
    assert bad_audio.status_code == 400

    # Oversized file -> 413
    oversized = b"RIFF" + b"\x00" * (1024 * 1024 + 100)
    big_audio = failing_client.post(
        "/transcribe",
        files={"audio": ("big.wav", oversized, "audio/wav")},
        headers=headers,
    )
    assert big_audio.status_code == 413

    # Engine failure -> 503 (never returns fabricated transcript)
    failed_asr = failing_client.post(
        "/transcribe",
        files={"audio": ("ok.wav", make_wav_bytes(), "audio/wav")},
        headers=headers,
    )
    assert failed_asr.status_code == 503
    assert "text" not in failed_asr.json()

    # Valid multilingual transcription
    ok_app = create_app(
        settings,
        transcription_engine=TranscriptionEngine(settings, model_factory=lambda _s: SuccessModel()),
    )
    ok_client = TestClient(ok_app)
    ok_res = ok_client.post(
        "/transcribe",
        files={"audio": ("call.wav", make_wav_bytes(), "audio/wav")},
        headers=headers,
    )
    assert ok_res.status_code == 200
    assert ok_res.json()["language"] == "hi"
    assert "OTP" in ok_res.json()["text"]

    # Direct validator unit check
    with pytest.raises(ValueError):
        validate_audio_bytes(b"tiny", 1000)


def test_language_detection():
    assert detect_language("Your package will arrive tomorrow morning.") == "en"
    assert detect_language("आपका खाता तुरंत ब्लॉक हो जाएगा") == "hi"
    assert detect_language("Aapka khata band ho jayega jaldi OTP bhejo") == "hinglish"
    assert detect_language("Urgent: आपका SBI account block हो गया") == "hi-en-mixed"


def test_rag_indexing_retrieval_and_missing_evidence(tmp_path):
    settings = make_test_settings(tmp_path)
    rag = RagVerifier(settings, embedder=DeterministicTestEmbedder())
    app = create_app(settings, rag_verifier=rag)
    client = TestClient(app)
    headers = {"X-Internal-Secret": settings.internal_service_secret}

    # First query builds & persists FAISS index
    scam_res = client.post(
        "/analyze/rag",
        json={"text": "URGENT: Your SBI KYC is expired. Share OTP at http://sbi-kyc-help.xyz"},
        headers=headers,
    )
    assert scam_res.status_code == 200
    data = scam_res.json()
    assert data["evidence_status"] == "contradicts_official_advisory"
    assert data["risk_score"] == 85.0
    assert len(data["retrieved_evidence"]) >= 1
    assert data["retrieved_evidence"][0]["source_url"].startswith("https://")
    assert (tmp_path / "faiss_index" / "advisories.index").exists()

    # Reload from disk works identically
    rag_reloaded = RagVerifier(settings, embedder=DeterministicTestEmbedder())
    rag_reloaded.build_or_load_index()
    assert rag_reloaded._index is not None

    # Missing evidence: never classified 'safe' simply because no threat matched
    benign_or_unknown = client.post(
        "/analyze/rag",
        json={"text": "Let us meet for coffee at 5pm near the metro station."},
        headers=headers,
    )
    assert benign_or_unknown.status_code == 200
    b_data = benign_or_unknown.json()
    assert b_data["risk_score"] is None
    assert b_data["evidence_status"] != "safe"

    # Official domain followed by sentence punctuation must not be flagged as unofficial
    official_punct = client.post(
        "/analyze/rag",
        json={"text": "Check official notices only at https://www.sbi.co.in."},
        headers=headers,
    )
    assert official_punct.status_code == 200
    assert official_punct.json()["mismatch_flags"] == []

    # Official RBI .bank.in domain must be recognized without false mismatch
    official_bank_in = client.post(
        "/analyze/rag",
        json={"text": "HDFC Bank portal: https://www.hdfc.bank.in/"},
        headers=headers,
    )
    assert official_bank_in.status_code == 200
    assert official_bank_in.json()["mismatch_flags"] == []

    # Defensive disclaimers & official SBI sister domains must not trigger RAG false alarms
    official_sbi_disclaimer = client.post(
        "/analyze/rag",
        json={
            "text": (
                "SBI never asks for PIN and OTP from customers. "
                "Visit https://onlinesbi.sbi.bank.in/ or https://www.sbicard.com/"
            )
        },
        headers=headers,
    )
    assert official_sbi_disclaimer.status_code == 200
    sbi_data = official_sbi_disclaimer.json()
    assert sbi_data["mismatch_flags"] == []
    assert sbi_data["risk_score"] is None
    assert sbi_data["evidence_status"] != "contradicts_official_advisory"


def _build_synthetic_test_fixture_dataset():
    # Marked explicitly as synthetic_fixture — used ONLY inside unit tests
    scam_samples = [
        (
            "Urgent SBI KYC blocked click bit.ly/sbi-kyc share OTP 482910",
            "banking_impersonation",
            "en",
        ),
        (
            "Aapka HDFC account band ho jayega jaldi OTP batao 9876543210",
            "otp_fraud",
            "hinglish",
        ),
        (
            "Receive Rs 5000 UPI cashback by entering your UPI PIN now",
            "upi_payment_scams",
            "en",
        ),
        (
            "Earn 8000 daily part time job work from home WhatsApp link",
            "job_recruitment_scams",
            "en",
        ),
        (
            "Double your crypto investment in 24 hours guaranteed profit",
            "investment_scams",
            "en",
        ),
        (
            "तुरंत केवाईसी अपडेट करें अन्यथा खाता बंद हो जाएगा ओटीपी भेजें",
            "banking_impersonation",
            "hi",
        ),
        (
            "ICICI verification download AnyDesk apk link par click karein",
            "phishing_messages",
            "hinglish",
        ),
        (
            "PAN card link expired penalty today verify at http://tax-refund.tk",
            "phishing_messages",
            "en",
        ),
        (
            "Axis Bank card suspended share CVV and PIN turant",
            "otp_fraud",
            "hinglish",
        ),
        (
            "PNB lottery winner claim prize pay processing fee via UPI",
            "upi_payment_scams",
            "en",
        ),
    ]
    safe_samples = [
        (
            "Hey, are we still meeting for lunch at 1pm today?",
            "normal_personal_communication",
            "en",
        ),
        (
            "Kal subah 10 baje college project review hai yaad rakhna",
            "normal_personal_communication",
            "hinglish",
        ),
        (
            "Dear customer, Rs 500 debited from a/c XX1234 at grocery store.",
            "legitimate_banking_notifications",
            "en",
        ),
        (
            "Weekend sale 20 percent off on winter jackets at our store.",
            "legitimate_promotional_messages",
            "en",
        ),
        (
            "कृपया शाम तक असाइनमेंट भेज दें धन्यवाद",
            "normal_personal_communication",
            "hi",
        ),
        (
            "Thanks for sending the notes, I will review them tonight.",
            "normal_personal_communication",
            "en",
        ),
        (
            "Dinner at 8pm? Let me know if you are free.",
            "normal_personal_communication",
            "en",
        ),
        (
            "Mummy ne bola ghar jaldi aa jana shaam ko",
            "normal_personal_communication",
            "hinglish",
        ),
        (
            "Your monthly electricity bill payment receipt is attached.",
            "legitimate_banking_notifications",
            "en",
        ),
        (
            "Happy birthday! Wishing you a great year ahead.",
            "normal_personal_communication",
            "en",
        ),
    ]
    records = []
    for i, (txt, cat, lang) in enumerate(scam_samples):
        records.append(
            {
                "id": f"scam_{i}",
                "text": txt,
                "category": cat,
                "label": "Scam",
                "language": lang,
                "provenance": "synthetic_fixture",
                "source_name": "pytest_unit_fixture",
                "license": "internal-test-only",
            }
        )
    for i, (txt, cat, lang) in enumerate(safe_samples):
        records.append(
            {
                "id": f"safe_{i}",
                "text": txt,
                "category": cat,
                "label": "Safe",
                "language": lang,
                "provenance": "synthetic_fixture",
                "source_name": "pytest_unit_fixture",
                "license": "internal-test-only",
            }
        )
    return records


def test_dataset_governance_leakage_ml_training_and_evaluation(tmp_path):
    raw = _build_synthetic_test_fixture_dataset()
    # Add an exact duplicate and near-duplicate to verify deduplication & grouping
    raw.append({**raw[0], "id": "dup_exact"})
    raw.append(
        {
            **raw[0],
            "id": "near_dup",
            "text": "Urgent SBI KYC blocked click bit.ly/sbi-kyc share OTP 999999",
        }
    )

    # Synthetic fixtures must be rejected unless explicitly opted in for testing
    strict_curated, _ = curate_records(raw, allow_synthetic_for_training=False)
    assert len(strict_curated) == 0

    curated, summary = curate_records(raw, allow_synthetic_for_training=True)
    assert summary["exact_duplicates_removed"] == 2  # PII scrubbing normalizes digits -> identical
    assert all("[REDACTED_PHONE]" in r["text"] or "9876543210" not in r["text"] for r in curated)

    train, val, test = split_dataset_grouped_stratified(curated, seed=42)
    leakage = verify_no_split_leakage(train, val, test)
    assert leakage["leakage_free"] is True

    # Uninitialized ML engine must explicitly report not_operational
    uninit_ml = MlClassifierEngine(make_test_settings(tmp_path))
    assert uninit_ml.predict("Share OTP now")["status"] == "not_operational"

    # Train TF-IDF + LogisticRegression baseline on fixture & verify saved artifact + metrics
    models_dir = tmp_path / "models"
    meta = train_and_save_baseline(
        train_records=train + val,
        test_records=test,
        output_dir=models_dir,
        model_version="baseline-test-v1",
        dataset_version="fixture-v1",
    )
    assert (models_dir / "baseline-test-v1" / "model.joblib").exists()
    assert meta["evaluation_metrics"]["macro_f1"] >= 0.0
    assert "confusion_matrix" in meta["evaluation_metrics"]

    # Serve via FastAPI /analyze/ml
    active_settings = make_test_settings(
        tmp_path, ML_ACTIVE_MODEL_VERSION="baseline-test-v1"
    )
    ml_engine = MlClassifierEngine(active_settings)
    app = create_app(active_settings, ml_engine=ml_engine)
    client = TestClient(app)

    ml_res = client.post(
        "/analyze/ml",
        json={"text": "Urgent SBI KYC update share OTP now"},
        headers={"X-Internal-Secret": active_settings.internal_service_secret},
    )
    assert ml_res.status_code == 200
    assert ml_res.json()["status"] == "completed"
    assert ml_res.json()["model_version"] == "baseline-test-v1"

    # Research evaluation runner across rule_based, ml, and hybrid
    rule_eval = evaluate_engine_on_dataset(test, detection_method="rule_based")
    ml_eval = evaluate_engine_on_dataset(test, detection_method="ml", ml_engine=ml_engine)
    hybrid_eval = evaluate_engine_on_dataset(
        test,
        detection_method="hybrid",
        ml_engine=ml_engine,
        rag_verifier=RagVerifier(active_settings, embedder=DeterministicTestEmbedder()),
    )

    assert rule_eval["status"] == "completed"
    assert ml_eval["status"] == "completed"
    assert hybrid_eval["status"] == "completed"
    assert "language_breakdown" in hybrid_eval["metrics"]

    # Fusion excludes unavailable engines cleanly
    fused = fuse_available_engines([("rule_based", 80.0, 0.30)])
    assert fused["weights"] == {"rule_based": 1.0}
    assert fused["score"] == 80.0

    # Research candidates remain honestly marked non-operational
    candidates = get_research_candidates_status()
    assert all(c["operational"] is False for c in candidates)


def test_short_message_language_and_false_positive_heuristics():
    from app.engines.heuristics import evaluate_heuristics
    from app.engines.language import detect_language_details

    # Regression: previously misclassified as 'de' by langdetect
    short_scam = evaluate_heuristics("Urgent SBI KYC OTP")
    assert short_scam["language"] == "en"
    assert short_scam["language_confidence"] >= 0.7

    short_kyc = evaluate_heuristics("Verify bank KYC now")
    assert short_kyc["language"] == "en"

    # Insufficient linguistic context -> 'unknown'
    digits_only = evaluate_heuristics("123456")
    assert digits_only["language"] == "unknown"
    assert digits_only["language_method"] == "insufficient_context"

    symbols_only = detect_language_details("??? !!!")
    assert symbols_only["language"] == "unknown"

    # Expanded Romanized Hinglish & Hindi handling
    assert detect_language("Kal subah 10 baje meeting hai") == "hinglish"
    assert detect_language("आपका खाता तुरंत बंद हो जाएगा") == "hi"
    assert detect_language("Urgent: आपका SBI account block हो गया") == "hi-en-mixed"

    # False-positive PIN guard: postal PIN code / UI pin action must NOT score +35
    postal = evaluate_heuristics("My office postal PIN code is 110001")
    assert postal["score"] == 0.0
    assert postal["label"] == "Safe"
    assert "otp_or_pin_request" not in postal["matched_signals"]

    ui_pin = evaluate_heuristics("Please pin this note to the board")
    assert ui_pin["score"] == 0.0
    assert ui_pin["label"] == "Safe"

    # True bank/UPI PIN request still flags
    real_pin = evaluate_heuristics("Share your UPI PIN and CVV immediately")
    assert "otp_or_pin_request" in real_pin["matched_signals"]
    assert real_pin["score"] >= 47.0


def test_rag_fast_degradation_when_uninitialized(tmp_path):
    settings = make_test_settings(
        tmp_path,
        EMBEDDING_MODEL_NAME="bhasha-verify/nonexistent-uncached-model",
        RAG_ALLOW_RUNTIME_DOWNLOAD=False,
    )
    app = create_app(settings)
    client = TestClient(app)
    headers = {"X-Internal-Secret": settings.internal_service_secret}

    health = client.get("/health").json()
    assert health["engines"]["rag"]["index_ready"] is False
    assert health["engines"]["rag"]["allow_runtime_download"] is False

    res = client.post(
        "/analyze/rag",
        json={"text": "Urgent SBI KYC blocked! Verify OTP 123456 now"},
        headers=headers,
    )
    assert res.status_code == 200
    body = res.json()
    assert body["status"] == "not_operational"
    assert body["evidence_status"] == "index_not_initialized"
    assert body["risk_score"] is None
    assert body["retrieved_evidence"] == []
    assert "SBI" in body["mentioned_entities"]
    assert body["latency_ms"] < 2000


