const BASE_WEIGHTS = {
  rule: 0.25,
  llm: 0.35,
  url: 0.20,
  ml: 0.10,
  rag: 0.10,
};

/**
 * Combines ONLY operational engine signals via calibrated, normalized weights.
 * Unavailable or abstaining engines (e.g. RAG with no contradiction / untrained ML)
 * are excluded rather than diluted with fabricated 0/50 scores.
 */
export function fuseEngineSignals({ rule, llm, urlResults, ml, rag }) {
  const activeSignals = [];
  const unavailableEngines = [];

  if (rule?.status === 'completed' && typeof rule.score === 'number') {
    activeSignals.push({ key: 'rule', score: rule.score, weight: BASE_WEIGHTS.rule });
  } else {
    unavailableEngines.push('rule');
  }

  if (llm?.status === 'completed' && typeof llm.score === 'number') {
    activeSignals.push({ key: 'llm', score: llm.score, weight: BASE_WEIGHTS.llm });
  } else {
    unavailableEngines.push('llm');
  }

  if (Array.isArray(urlResults) && urlResults.length > 0) {
    const urlScore = Math.max(...urlResults.map((u) => u.riskScore ?? 0));
    activeSignals.push({ key: 'url', score: urlScore, weight: BASE_WEIGHTS.url });
  }

  if (ml?.status === 'completed' && typeof ml.score === 'number') {
    activeSignals.push({ key: 'ml', score: ml.score, weight: BASE_WEIGHTS.ml });
  } else {
    unavailableEngines.push('ml');
  }

  if (rag?.status === 'completed' && typeof rag.score === 'number') {
    activeSignals.push({ key: 'rag', score: rag.score, weight: BASE_WEIGHTS.rag });
  } else if (rag?.status !== 'completed') {
    unavailableEngines.push('rag');
  }

  const totalWeight = activeSignals.reduce((sum, s) => sum + s.weight, 0);
  const normalizedWeights = {};
  let weightedSum = 0;

  if (totalWeight > 0) {
    for (const sig of activeSignals) {
      const normalized = sig.weight / totalWeight;
      normalizedWeights[sig.key] = Number(normalized.toFixed(4));
      weightedSum += sig.score * normalized;
    }
  }

  const riskScore = Math.min(100, Math.max(0, Math.round(weightedSum * 10) / 10));

  // Hard override: confirmed malicious URL from threat feeds guarantees >= 85 Scam
  const hasMaliciousUrl =
    Array.isArray(urlResults) &&
    urlResults.some((u) => u.reputationStatus === 'malicious');
  const finalRiskScore = hasMaliciousUrl ? Math.max(85, riskScore) : riskScore;

  let detectionResult = 'Safe';
  if (finalRiskScore >= 70) {
    detectionResult = 'Scam';
  } else if (finalRiskScore >= 40) {
    detectionResult = 'Suspicious';
  }

  return {
    riskScore: finalRiskScore,
    detectionResult,
    fusionWeights: normalizedWeights,
    operationalEngines: activeSignals.map((s) => s.key),
    unavailableEngines,
  };
}
