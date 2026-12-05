const URGENCY_TERMS = [
  // English
  'urgent',
  'immediately',
  'action required',
  'blocked',
  'last chance',
  'suspended',
  'verify now',
  'account locked',
  'within 24 hours',
  'penalty',
  'update kyc',
  'pan link',
  'permanently block',
  'expire today',
  // Romanized Hindi / Hinglish
  'jaldi',
  'turant',
  'abhi',
  'band ho jayega',
  'block ho jayega',
  'aakhri mauka',
  'ghabrana mat',
  // Devanagari Hindi
  'तुरंत',
  'जल्दी',
  'ब्लॉक',
  'बंद हो जाएगा',
  'सत्यापित करें',
];

const SHORTENER_REGEX =
  /\b(?:https?:\/\/)?(?:bit\.ly|tinyurl\.com|is\.gd|goo\.gl|t\.co|ow\.ly|lnkd\.in|db\.tt|qr\.ae|adf\.ly|bitly\.com|cutt\.ly|rebrand\.ly|shorte\.st|tiny\.cc)(?:\/[^\s]*)?/gi;

const OTP_REGEX =
  /\b(?:otp|one[- ]time[- ]password|cvv|mpin|atm\s+pin|upi\s+pin|password|passcode|secret code)\b|\b(?<!safety\s)pin(?!\s*(?:codes?|this|it|that|here|to|on|down|up)\b)\b|(?:ओटीपी|पिन|पासवर्ड)/gi;

const SENSITIVE_ACTION_REGEX =
  /\b(?:click here|verify kyc|update kyc|kyc update|pan card|aadhaar|aadhar|bank details|upi pin|collect request|approve payment|download apk|anydesk|teamviewer|quicksupport)\b|(?:केवाईसी|आधार|पैन कार्ड|लिंक पर क्लिक)/gi;

const UPI_HANDLE_REGEX = /\b[a-z0-9._-]{3,}@(?:ybl|okaxis|okhdfcbank|okicici|oksbi|paytm|ibl|axl|upi)\b/gi;

const PHONE_REGEX = /(?:\+91[-.\s]?|0)?[6-9]\d{9}\b/g;

function escapeRegex(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function detectBasicLanguage(text) {
  const cleaned = String(text || '').trim();
  if (!cleaned) return 'unknown';

  const hasDevanagari = /[\u0900-\u097F]/.test(cleaned);
  const hasLatin = /[a-zA-Z]/.test(cleaned);
  if (hasDevanagari && hasLatin) return 'hi-en-mixed';
  if (hasDevanagari) return 'hi';
  if (!hasLatin) return 'unknown';

  const hinglishMarkers =
    /\b(karo|karein|kijiye|jaldi|turant|khata|band|ho jayega|jayega|batao|bhejo|bhejiye|dijiye|aapka|aapke|nahi|paise|paisa|rupaye|baje|yaad rakhna|hai)\b/i;
  if (hinglishMarkers.test(cleaned)) return 'hinglish';

  const alphaCount = (cleaned.match(/[a-zA-Z]/g) || []).length;
  const wordCount = (cleaned.match(/[a-zA-Z]{2,}/g) || []).length;
  const englishAnchors =
    /\b(the|is|are|your|you|my|this|that|for|with|urgent|verify|blocked|suspended|account|bank|otp|kyc|click|here|now|package|tomorrow|morning|meeting|lunch|payment|card|password|security|hello|thanks|update)\b/i;

  if (englishAnchors.test(cleaned) || (alphaCount >= 10 && wordCount >= 2)) {
    return 'en';
  }
  return 'unknown';
}

export const ruleEngine = {
  version: 'rule-v2.0.0',

  analyze(message) {
    const start = Date.now();
    const text = String(message || '');
    const lower = text.toLowerCase();

    const matches = {
      urgency: [],
      suspiciousLinks: [],
      otpRequests: [],
      sensitiveActions: [],
      upiHandles: [],
      phoneNumbers: [],
    };

    let score = 0;

    for (const term of URGENCY_TERMS) {
      const isAscii = /^[a-z0-9\s]+$/i.test(term);
      const matched = isAscii
        ? new RegExp(`\\b${escapeRegex(term)}\\b`, 'i').test(lower)
        : lower.includes(term.toLowerCase());
      if (matched) {
        matches.urgency.push(term);
        score += 12;
      }
    }

    const shortenerHits = text.match(SHORTENER_REGEX);
    if (shortenerHits) {
      matches.suspiciousLinks = [...new Set(shortenerHits)];
      score += 35;
    }

    const otpHits = text.match(OTP_REGEX);
    if (otpHits) {
      matches.otpRequests = [...new Set(otpHits.map((m) => m.toLowerCase()))];
      score += 35;
    }

    const actionHits = text.match(SENSITIVE_ACTION_REGEX);
    if (actionHits) {
      matches.sensitiveActions = [...new Set(actionHits.map((m) => m.toLowerCase()))];
      score += 22;
    }

    const upiHits = text.match(UPI_HANDLE_REGEX);
    if (upiHits) {
      matches.upiHandles = [...new Set(upiHits)];
      score += 10;
    }

    const phoneHits = text.match(PHONE_REGEX);
    if (phoneHits) {
      matches.phoneNumbers = [...new Set(phoneHits)];
      score += 8;
    }

    const filteredMatches = Object.fromEntries(
      Object.entries(matches).filter(([, arr]) => arr.length > 0)
    );

    return {
      status: 'completed',
      version: this.version,
      detectedLanguage: detectBasicLanguage(text),
      score: Math.min(100, score),
      matches: filteredMatches,
      latencyMs: Date.now() - start,
    };
  },
};

