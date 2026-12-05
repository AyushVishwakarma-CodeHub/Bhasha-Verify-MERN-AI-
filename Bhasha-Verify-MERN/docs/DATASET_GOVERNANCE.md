# Dataset Preparation & Governance Strategy

## 1. Target Taxonomy (9 Categories)

| Category Key | Mapped Risk Class | Description |
| :--- | :--- | :--- |
| `phishing_messages` | `Scam` | Credential-harvesting links, fake courier/utility notices |
| `upi_payment_scams` | `Scam` | Fake collect requests, "enter UPI PIN to receive money/cashback" |
| `banking_impersonation` | `Scam` | Spoofed bank/RBI KYC block threats |
| `otp_fraud` | `Scam` | Direct OTP, CVV, MPIN, or remote-access app (AnyDesk/TeamViewer) solicitation |
| `job_recruitment_scams` | `Scam` | Prepaid task scams, fake part-time job offers |
| `investment_scams` | `Scam` | Fraudulent crypto/stock/guaranteed-return schemes |
| `legitimate_banking_notifications` | `Safe` | Authentic debit/credit alerts, OTP warnings without phishing links |
| `legitimate_promotional_messages` | `Safe` | Valid commercial alerts (may contain `Suspicious` edge cases during annotation) |
| `normal_personal_communication` | `Safe` | Everyday personal SMS/WhatsApp conversations |

Supported Languages: `en` (English), `hi` (Hindi Devanagari), `hinglish` (Romanized Hindi-English), `hi-en-mixed`.

---

## 2. Public Dataset Sources & Licensing (Evaluated, Not Yet Locally Bundled)

| Candidate Source | Scope & Languages | License | Governance Notes |
| :--- | :--- | :--- | :--- |
| **UCI SMS Spam Collection** (`ucirvine/sms_spam`) | 5,574 English SMS (`ham`/`spam`) | CC BY 4.0 (with Almeida et al., 2011 citation) | English-only binary labels; lacks Indian UPI/KYC categories and Hindi/Hinglish. |
| **Hinglish Scam Text Datasets** (HuggingFace: e.g. `Yash1072006/hinglish-scam-text-dataset`) | Mixed English + Hinglish financial/scam texts | CC BY 4.0 | Requires manual deduplication against UCI overlaps and verification of synthetic vs. real sample provenance. |
| **Indian Cyber Scam Hinglish Dataset** (HuggingFace: e.g. `chinna887/Indian_Cyber_Scam_PhoneCall_Hinglish_Dataset`) | Hinglish scam call transcripts & texts | Apache 2.0 | Useful for Indian telecom/UPI context; requires PII scrubbing and category mapping. |

> **Current Phase 4 Status**: No real-world 9-category multilingual dataset file is bundled in this repository yet. Per project governance rules, **no synthetic messages are disguised as real-world data**, and **no production ML model is marked operational** until a verified, balanced, multi-language dataset is curated and audited.

---

## 3. Leakage Prevention & Hygiene Pipeline (`app/data/dataset_governance.py`)

1. **Provenance Tracking**: Every sample must carry `provenance` (`public_dataset`, `manually_annotated`, or `synthetic_fixture`), `source_name`, and `license`. `synthetic_fixture` records are rejected from production training by default.
2. **PII Scrubbing**: Masks credit/debit cards, 12-digit IDs, Indian mobile numbers, emails, and inline OTPs/PINs before indexing or storage.
3. **Deduplication & Near-Duplicate Grouping**: Normalizes URLs/digits/punctuation, removes exact SHA-256 hash duplicates, and clusters 3-shingle Jaccard (`>= 0.8`) near-duplicates into `group_id`s.
4. **Grouped Stratified Splitting**: Uses `StratifiedGroupKFold` so near-duplicate template variants never appear in both training and validation/test splits, enforced by `verify_no_split_leakage()`.

