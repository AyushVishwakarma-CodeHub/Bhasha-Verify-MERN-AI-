import re
from typing import Any

from langdetect import DetectorFactory, LangDetectException, detect_langs

DetectorFactory.seed = 42

DEVANAGARI_RE = re.compile(r"[\u0900-\u097F]")
LATIN_RE = re.compile(r"[A-Za-z]")
HINGLISH_MARKERS_RE = re.compile(
    r"\b(aapka|aapke|apna|apne|karo|karein|kijiye|jaldi|turant|khata|band|"
    r"jayega|ho\s+jayega|batao|bhejo|bhejiye|dijiye|nahi|mat|paise|paisa|"
    r"jeet|gaye|gaya|link\s+par|kripya|rupaye|baje|yaad\s+rakhna|mera|meri|hai)\b",
    re.IGNORECASE,
)
ENGLISH_ANCHORS_RE = re.compile(
    r"\b(the|is|are|was|were|will|your|you|my|our|this|that|for|with|from|"
    r"urgent|verify|blocked|suspended|account|bank|otp|kyc|click|here|now|"
    r"package|tomorrow|morning|meeting|lunch|dinner|payment|receipt|card|"
    r"password|security|hello|thanks|update|expire|expired|action|required|"
    r"loan|job|prize|winner|transfer|immediately|today|warning|alert|notice)\b",
    re.IGNORECASE,
)


def detect_language_details(text: str) -> dict[str, Any]:
    """
    Detects English ('en'), Devanagari Hindi ('hi'), Romanized Hinglish ('hinglish'),
    code-mixed Devanagari+Latin ('hi-en-mixed'), or 'unknown' with confidence metadata.

    Avoids passing short/acronym-heavy inputs (where character n-gram classifiers
    frequently misclassify English banking text as 'de'/'nl'/'et') to langdetect.
    """
    cleaned = (text or "").strip()
    if not cleaned:
        return {"language": "unknown", "confidence": 0.0, "method": "empty_input"}

    has_devanagari = bool(DEVANAGARI_RE.search(cleaned))
    has_latin = bool(LATIN_RE.search(cleaned))

    if has_devanagari and has_latin:
        return {"language": "hi-en-mixed", "confidence": 0.95, "method": "script_mixed"}
    if has_devanagari:
        return {"language": "hi", "confidence": 0.95, "method": "script_devanagari"}

    if not has_latin:
        return {
            "language": "unknown",
            "confidence": 0.0,
            "method": "insufficient_context",
        }

    if HINGLISH_MARKERS_RE.search(cleaned):
        return {"language": "hinglish", "confidence": 0.88, "method": "hinglish_lexicon"}

    alpha_chars = len(LATIN_RE.findall(cleaned))
    word_tokens = re.findall(r"[A-Za-z]{2,}", cleaned)
    has_english_anchors = bool(ENGLISH_ANCHORS_RE.search(cleaned))

    # Only invoke statistical langdetect when sufficient Latin text context exists
    if alpha_chars >= 28 and len(word_tokens) >= 5:
        try:
            candidates = detect_langs(cleaned)
            if candidates:
                top = candidates[0]
                if top.lang in {"en", "hi"} and top.prob >= 0.70:
                    return {
                        "language": top.lang,
                        "confidence": round(float(top.prob), 2),
                        "method": "langdetect_confident",
                    }
                if top.prob >= 0.90 and not has_english_anchors:
                    return {
                        "language": top.lang,
                        "confidence": round(float(top.prob), 2),
                        "method": "langdetect_confident",
                    }
        except LangDetectException:
            pass

    if has_english_anchors:
        return {
            "language": "en",
            "confidence": 0.75,
            "method": "english_domain_anchors",
        }

    if alpha_chars >= 10 and len(word_tokens) >= 2:
        return {
            "language": "en",
            "confidence": 0.45,
            "method": "short_latin_fallback",
        }

    return {
        "language": "unknown",
        "confidence": 0.2,
        "method": "insufficient_context",
    }


def detect_language(text: str) -> str:
    """Backward-compatible wrapper returning detected language code."""
    return detect_language_details(text)["language"]
