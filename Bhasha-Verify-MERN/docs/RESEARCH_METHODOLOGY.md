# Bhasha-Verify Research & Evaluation Methodology

## 1. Research Objective & Ablation Design

To support rigorous academic evaluation, Bhasha-Verify isolates **five independent detection configurations** across identical input corpora:

1. **Rule-Based (`rule_only`)**: Deterministic multilingual regexes, URL shortener/lexical patterns, phone/UPI matching, and script-aware urgency/OTP rules.
2. **ML-Based (`ml_only`)**: Supervised classifiers (TF-IDF + Logistic Regression baseline, FastText, IndicBERTv2, XLM-RoBERTa) evaluated without LLM or RAG inputs.
3. **LLM-Based (`llm_only`)**: Structured semantic inference (Google Gemini primary, Groq Llama-3.3-70B secondary) evaluated independently.
4. **RAG-Based (`rag_only`)**: Sentence Transformer embeddings + FAISS cosine similarity against curated official bank/UPI/government templates + brand-domain consistency checks.
5. **Hybrid (`hybrid`)**: Calibrated fusion combining Rule, ML, LLM, RAG, and URL threat intelligence signals (with explicit weight attribution).

---

## 2. Strict Separation: Production Traffic vs. Research Experiments

- **Production User Scans (`scans` collection)**: Never assumed to have ground-truth labels; never mixed into academic benchmark metrics.
- **Controlled Research Runs (`experimentLogs` collection)**: Execute against versioned, de-duplicated, labeled datasets with fixed random seeds, deterministic prompt temperatures (`<= 0.1`), and recorded model versions.

---

## 3. Dataset Governance (Pre-Training Rule)

No ML model is trained until:
1. A curated multilingual dataset is assembled spanning **English**, **Hindi (Devanagari)**, **Hinglish (Romanized code-mixed)**, and target regional languages, annotated with clear guidelines (`Scam`, `Suspicious`, `Safe`).
2. Near-duplicate messages (e.g., template variants) are clustered before splitting so train/validation/test sets suffer zero data leakage.
3. Stratified splits (`70% train / 15% validation / 15% test`) and language distributions are frozen and checksummed.
4. Synthetic or augmented samples (if used) are restricted strictly to the training split, never the test split.

---

## 4. Recorded Experiment Schema (`experimentLogs`)

Every experimental prediction records:
- `experimentId` & `runName`
- `datasetVersion` & `sampleId`
- `inputLanguage` (`en`, `hi-Deva`, `hi-Latn`, etc.)
- `detectionMethod` (`rule_based`, `ml`, `llm`, `rag`, `hybrid`)
- `groundTruthLabel` (`Scam`, `Suspicious`, `Safe`)
- `predictedClass` (`Scam`, `Suspicious`, `Safe`)
- `riskScore` (`0.0 – 100.0` continuous probability/score)
- `processingTimeMs` (total and per-stage latency in milliseconds)
- `modelVersion` (exact regex ruleset version, ML checkpoint hash, LLM model ID, embedding model ID)
- `degradationFlag` (boolean if an external API failed/rate-limited; failed calls are logged as errors, never fabricated)

---

## 5. Evaluation Metrics

The offline evaluation suite (`ai-service/app/evaluation/`) computes:
- **Overall & Per-Class Metrics**: Accuracy, Precision, Recall, Macro F1-score, and Weighted F1-score.
- **Security-Critical Error Metrics**: Full Confusion Matrix and **False Positive Rate (FPR)** / **False Negative Rate (FNR)** (missing a scam is tracked separately from false alarms).
- **Threshold-Independent Discrimination**: **ROC-AUC** and **PR-AUC** using continuous `riskScore` (for binary `Scam vs. Non-Scam` and one-vs-rest multiclass).
- **Language-Wise Stratification**: Precision, Recall, Macro F1, and FPR broken down per `inputLanguage` (English vs. Hinglish vs. Devanagari).
- **Systems Performance**: Median (p50) and tail (p95) `processingTimeMs` per detection method.

> **Integrity Policy**: Experimental results are generated solely from real executions against verified test splits. Unrun benchmarks must never be estimated or fabricated.

