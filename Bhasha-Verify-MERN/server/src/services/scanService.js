import crypto from 'node:crypto';
import mongoose from 'mongoose';
import { Scan } from '../models/Scan.js';
import { AppError } from '../utils/AppError.js';
import { ruleEngine } from './engines/ruleEngine.js';
import { createMlEngine } from './engines/mlEngine.js';
import { createRagEngine } from './engines/ragEngine.js';
import { fuseEngineSignals } from './engines/hybridEngine.js';
import { isOfficialDomain } from './urlSecurityService.js';

/**
 * Redacts high-risk personal/financial numbers (OTPs, Aadhaar, card digits, phone numbers)
 * before persisting user messages unless RETAIN_RAW_MESSAGES=true.
 */
export function redactSensitivePii(message) {
  return String(message || '')
    .replace(/\b(?:\d[ -]*?){13,16}\b/g, '[REDACTED_CARD]')
    .replace(/\b\d{4}[\s-]?\d{4}[\s-]?\d{4}\b/g, '[REDACTED_ID]')
    .replace(/(?:\+91[-.\s]?|0)?[6-9]\d{9}\b/g, '[REDACTED_PHONE]')
    .replace(
      /\b((?:otp|pin|cvv|mpin|password|code)\s*(?:is|:|=)?\s*)(?:\d{4,8}|\d{2,4}[,\s]\d{2,4})\b/gi,
      '$1[REDACTED_SECRET]'
    )
    .replace(
      /((?:ओटीपी|पिन|पासवर्ड)\s*(?::|=)?\s*)(?:\d{4,8}|\d{2,4}[,\s]\d{2,4})/g,
      '$1[REDACTED_SECRET]'
    )
    .slice(0, 4000);
}

function buildExplanations({ rule, llm, urlResults, rag }) {
  const explanations = [];

  if (rule?.matches?.urgency?.length) {
    explanations.push(`Urgency tactics detected: ${rule.matches.urgency.join(', ')}.`);
  }
  if (rule?.matches?.otpRequests?.length) {
    explanations.push('Sensitive credential or OTP request indicators detected.');
  }
  if (rule?.matches?.sensitiveActions?.length) {
    explanations.push(
      `Suspicious action prompts: ${rule.matches.sensitiveActions.join(', ')}.`
    );
  }
  if (urlResults?.length) {
    for (const u of urlResults) {
      for (const sig of u.riskSignals || []) {
        explanations.push(`${u.domain || u.url}: ${sig}`);
      }
      if (u.fetchStatus === 'unavailable' && (!u.riskSignals || !u.riskSignals.some((s) => s.includes('unavailable')))) {
        explanations.push(
          `${u.domain || u.url}: Webpage content could not be retrieved; continuing with rule, lexical URL, and AI engines.`
        );
      }
    }
  }
  if (llm?.status === 'completed' && llm.result?.explanation) {
    explanations.push(llm.result.explanation);
  } else if (llm?.status === 'unavailable') {
    explanations.push(
      'AI semantic engine was unavailable; score reflects operational rule and URL signals only.'
    );
  }
  if (rag?.status === 'completed' && rag.mismatchFlags?.length) {
    explanations.push(...rag.mismatchFlags);
  }

  if (explanations.length === 0) {
    explanations.push('No high-risk rule or URL threat signals detected.');
  }

  return [...new Set(explanations)].slice(0, 6);
}

export function createScanService(
  env,
  { llmService, urlSecurityService, mlEngine = null, ragEngine = null }
) {
  const ml = mlEngine || createMlEngine(env);
  const rag = ragEngine || createRagEngine(env);

  async function executeScanPipeline({
    message,
    source = 'text',
    userId = null,
    transcription = null,
    transcriptionMeta = null,
    useLite = false,
  }) {
    const pipelineStart = Date.now();

    // Stage 1: Fast local rules, ML check, and isolated URL fetch + reputation checks
    const baseRuleResult = ruleEngine.analyze(message);
    const [urlResults, mlResult] = await Promise.all([
      urlSecurityService.analyzeTextUrls(message),
      ml.analyze(message),
    ]);

    const retrievedUrlEvidence = urlResults.filter(
      (u) =>
        u.webpage &&
        (u.fetchStatus === 'retrieved' || u.fetchStatus === 'partial')
    );

    const untrustedPageText = retrievedUrlEvidence
      .filter((u) => !isOfficialDomain(u.webpage?.finalDomain || u.domain))
      .map((u) => {
        const wp = u.webpage;
        return [
          wp.title,
          wp.metaDescription,
          wp.ogTitle,
          wp.ogDescription,
          wp.contentSummary,
          ...(wp.suspiciousIndicators || []),
        ]
          .filter(Boolean)
          .join(' ');
      })
      .join('\n')
      .trim();

    let ruleResult = baseRuleResult;
    if (untrustedPageText) {
      const pageRuleResult = ruleEngine.analyze(untrustedPageText);
      ruleResult = {
        ...baseRuleResult,
        // Keep baseRuleResult.matches bound to originalMessage for RiskHighlights.jsx
        score: Math.max(baseRuleResult.score, pageRuleResult.score),
        webpageScore: pageRuleResult.score,
        webpageMatches: pageRuleResult.matches,
      };
    }

    const ragInput = untrustedPageText
      ? `${String(message).slice(0, 1200)}\n${untrustedPageText.slice(0, 1500)}`
      : message;

    // Stage 2: LLM & RAG inspect original message alongside retrieved webpage evidence
    const [llmResult, ragResult] = await Promise.all([
      llmService.analyze(message, {
        useLite,
        webpageEvidence: retrievedUrlEvidence,
      }),
      rag.analyze(ragInput),
    ]);

    const fused = fuseEngineSignals({
      rule: ruleResult,
      llm: llmResult,
      urlResults,
      ml: mlResult,
      rag: ragResult,
    });

    const detectedLanguage =
      (llmResult?.status === 'completed' &&
        llmResult.result?.detectedLanguage &&
        llmResult.result.detectedLanguage !== 'unknown' &&
        llmResult.result.detectedLanguage) ||
      transcriptionMeta?.language ||
      ruleResult.detectedLanguage ||
      'unknown';

    const explanations = buildExplanations({
      rule: ruleResult,
      llm: llmResult,
      urlResults,
      rag: ragResult,
    });

    const totalMs = Date.now() - pipelineStart;
    const messageHash = crypto
      .createHash('sha256')
      .update(String(message))
      .digest('hex');

    const storedMessage = env.retainRawMessages
      ? String(message).slice(0, 4000)
      : redactSensitivePii(message);

    const storedTranscription = transcription
      ? env.retainRawMessages
        ? String(transcription).slice(0, 4000)
        : redactSensitivePii(transcription)
      : null;

    const scanDoc = await Scan.create({
      userId: userId || null,
      source,
      originalMessage: storedMessage,
      messageHash,
      piiRedacted: !env.retainRawMessages,
      transcription: storedTranscription,
      detectedLanguage,
      detectionResult: fused.detectionResult,
      riskScore: fused.riskScore,
      explanations,
      engineBreakdown: {
        heuristic: ruleResult,
        ml: mlResult,
        llm: llmResult,
        rag: ragResult,
        fusionWeights: fused.fusionWeights,
        operationalEngines: fused.operationalEngines,
        unavailableEngines: fused.unavailableEngines,
      },
      urlAnalysis: urlResults.map((u) => ({
        url: u.url,
        resolvedUrl: u.resolvedUrl,
        domain: u.domain,
        reputationStatus: u.reputationStatus,
        fetchStatus: u.fetchStatus || 'unavailable',
        redirectChain: Array.isArray(u.redirectChain) ? u.redirectChain : [],
        webpage: u.webpage
          ? {
              ...u.webpage,
              title:
                !env.retainRawMessages && u.webpage.title
                  ? redactSensitivePii(u.webpage.title)
                  : u.webpage.title,
              metaDescription:
                !env.retainRawMessages && u.webpage.metaDescription
                  ? redactSensitivePii(u.webpage.metaDescription)
                  : u.webpage.metaDescription,
              contentSummary:
                !env.retainRawMessages && u.webpage.contentSummary
                  ? redactSensitivePii(u.webpage.contentSummary)
                  : u.webpage.contentSummary,
            }
          : null,
        providers: u.providers,
        riskSignals: u.riskSignals,
      })),
      telemetry: {
        totalMs,
        perEngineMs: {
          ruleMs: ruleResult.latencyMs,
          llmMs: llmResult.latencyMs || 0,
          mlMs: mlResult.latencyMs || 0,
          ragMs: ragResult.latencyMs || 0,
          transcriptionMs: transcriptionMeta?.latencyMs || 0,
        },
        modelVersions: {
          rule: ruleResult.version,
          llmProvider: llmResult.provider,
          llmModel: llmResult.model,
          mlModel: mlResult.modelVersion || null,
          transcriptionEngine: transcriptionMeta?.engine || null,
          transcriptionModel: transcriptionMeta?.model || null,
        },
      },
      scannedAt: new Date(),
    });

    return scanDoc.toJSON();
  }

  async function listUserScans({
    userId,
    page = 1,
    limit = 20,
    riskLevel = null,
    source = null,
  }) {
    const filter = { userId };
    if (riskLevel) filter.detectionResult = riskLevel;
    if (source) filter.source = source;

    const skip = (page - 1) * limit;
    const [items, total] = await Promise.all([
      Scan.find(filter).sort({ scannedAt: -1 }).skip(skip).limit(limit).lean(),
      Scan.countDocuments(filter),
    ]);

    return {
      scans: items,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit) || 1,
      },
    };
  }

  async function getScanById({ scanId, requesterId, requesterRole }) {
    if (!mongoose.isValidObjectId(scanId)) {
      throw new AppError('Invalid scan ID format', 400, 'INVALID_ID');
    }

    const scan = await Scan.findById(scanId).lean();
    if (!scan) {
      throw new AppError('Scan record not found', 404, 'SCAN_NOT_FOUND');
    }

    const isOwner =
      scan.userId && scan.userId.toString() === requesterId.toString();
    if (!isOwner && requesterRole !== 'admin') {
      throw new AppError('Access denied to this scan record', 403, 'FORBIDDEN');
    }

    return scan;
  }

  async function getAnalytics({ userId = null }) {
    const matchStage = userId
      ? { $match: { userId: new mongoose.Types.ObjectId(userId) } }
      : { $match: {} };

    const [summary, riskGroups, sourceGroups, languageGroups, timelineGroups] =
      await Promise.all([
        Scan.aggregate([
          matchStage,
          {
            $group: {
              _id: null,
              totalScans: { $sum: 1 },
              avgRiskScore: { $avg: '$riskScore' },
            },
          },
        ]),
        Scan.aggregate([
          matchStage,
          { $group: { _id: '$detectionResult', count: { $sum: 1 } } },
        ]),
        Scan.aggregate([
          matchStage,
          { $group: { _id: '$source', count: { $sum: 1 } } },
        ]),
        Scan.aggregate([
          matchStage,
          { $group: { _id: '$detectedLanguage', count: { $sum: 1 } } },
        ]),
        Scan.aggregate([
          matchStage,
          {
            $group: {
              _id: {
                $dateToString: { format: '%Y-%m-%d', date: '$scannedAt' },
              },
              count: { $sum: 1 },
            },
          },
          { $sort: { _id: -1 } },
          { $limit: 7 },
        ]),
      ]);

    const riskDistribution = { Safe: 0, Suspicious: 0, Scam: 0 };
    for (const g of riskGroups) {
      if (g._id in riskDistribution) {
        riskDistribution[g._id] = g.count;
      }
    }

    const sourceDistribution = {
      text: 0,
      audio: 0,
      whatsapp_text: 0,
      whatsapp_audio: 0,
    };
    for (const g of sourceGroups) {
      if (g._id in sourceDistribution) {
        sourceDistribution[g._id] = g.count;
      }
    }

    const languageDistribution = {};
    for (const g of languageGroups) {
      languageDistribution[g._id || 'unknown'] = g.count;
    }

    return {
      totalScans: summary[0]?.totalScans || 0,
      avgProbability: Number((summary[0]?.avgRiskScore || 0).toFixed(1)),
      riskDistribution,
      sourceDistribution,
      languageDistribution,
      recentActivity: timelineGroups
        .map((d) => ({ date: d._id, count: d.count }))
        .reverse(),
    };
  }

  return {
    executeScanPipeline,
    listUserScans,
    getScanById,
    getAnalytics,
  };
}

