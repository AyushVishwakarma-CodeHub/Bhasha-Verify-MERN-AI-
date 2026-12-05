import re
import time
from typing import Any

from app.engines.language import detect_language_details

URGENCY_TERMS = [
    "urgent",
    "immediately",
    "action required",
    "blocked",
    "last chance",
    "suspended",
    "verify now",
    "account locked",
    "within 24 hours",
    "penalty",
    "update kyc",
    "pan link",
    "permanently block",
    "jaldi",
    "turant",
    "abhi",
    "band ho jayega",
    "block ho jayega",
    "तुरंत",
    "जल्दी",
    "ब्लॉक",
    "बंद हो जाएगा",
]

SHORTENER_RE = re.compile(
    r"\b(?:https?://)?(?:bit\.ly|tinyurl\.com|is\.gd|goo\.gl|t\.co|ow\.ly|cutt\.ly|rebrand\.ly|tiny\.cc)(?:/[^\s]*)?",
    re.IGNORECASE,
)
OTP_RE = re.compile(
    r"\b(?:otp|one[- ]time[- ]password|cvv|mpin|atm\s+pin|upi\s+pin|password|passcode)\b"
    r"|\b(?<!safety\s)pin(?!\s*(?:codes?|this|it|that|here|to|on|down|up)\b)\b"
    r"|(?:ओटीपी|पिन|पासवर्ड)",
    re.IGNORECASE,
)
SENSITIVE_ACTION_RE = re.compile(
    r"\b(?:click here|verify kyc|update kyc|kyc update|pan card|aadhaar|aadhar|"
    r"anydesk|teamviewer|download apk|collect request)\b|(?:केवाईसी|आधार|पैन कार्ड)",
    re.IGNORECASE,
)


def evaluate_heuristics(text: str) -> dict[str, Any]:
    start = time.perf_counter()
    msg = text or ""
    lower = msg.lower()
    score = 0.0
    matched: list[str] = []

    for term in URGENCY_TERMS:
        is_ascii = bool(re.fullmatch(r"[a-z0-9\s]+", term))
        hit = (
            bool(re.search(rf"\b{re.escape(term)}\b", lower))
            if is_ascii
            else term.lower() in lower
        )
        if hit:
            score += 12.0
            matched.append(f"urgency:{term}")

    if SHORTENER_RE.search(msg):
        score += 35.0
        matched.append("shortener_url")
    if OTP_RE.search(msg):
        score += 35.0
        matched.append("otp_or_pin_request")
    if SENSITIVE_ACTION_RE.search(msg):
        score += 22.0
        matched.append("sensitive_action_or_apk")

    capped = min(100.0, score)
    if capped >= 70.0:
        label = "Scam"
    elif capped >= 40.0:
        label = "Suspicious"
    else:
        label = "Safe"

    lang_info = detect_language_details(msg)

    return {
        "status": "completed",
        "score": capped,
        "label": label,
        "language": lang_info["language"],
        "language_confidence": lang_info["confidence"],
        "language_method": lang_info["method"],
        "matched_signals": matched,
        "latency_ms": round((time.perf_counter() - start) * 1000, 2),
    }

