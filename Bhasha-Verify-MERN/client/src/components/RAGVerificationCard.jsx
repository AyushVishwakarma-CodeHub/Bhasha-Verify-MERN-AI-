import React from 'react';
import { BookOpenCheck, ExternalLink, AlertTriangle, Info } from 'lucide-react';

function getSafeOfficialUrl(rawUrl) {
  try {
    const parsed = new URL(String(rawUrl || ''));
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

export default function RAGVerificationCard({ ragBreakdown }) {
  if (!ragBreakdown) return null;

  const notOperational = ragBreakdown.status !== 'completed';
  const evidence = Array.isArray(ragBreakdown.retrievedEvidence)
    ? ragBreakdown.retrievedEvidence
    : [];
  const mismatchFlags = Array.isArray(ragBreakdown.mismatchFlags)
    ? ragBreakdown.mismatchFlags
    : [];
  const contradicts = ragBreakdown.evidenceStatus === 'contradicts_official_advisory';

  return (
    <div
      className={`glass-panel p-6 border-l-4 mt-6 space-y-4 ${
        contradicts
          ? 'border-l-neon-red'
          : notOperational
            ? 'border-l-gray-500'
            : 'border-l-blue-400'
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-3">
          <BookOpenCheck
            className={contradicts ? 'text-neon-red' : 'text-blue-400'}
            size={24}
          />
          <h3 className="text-xl font-semibold text-white">
            Institutional Verification (RAG)
          </h3>
        </div>
        <span className="text-xs px-3 py-1 rounded-full bg-white/10 text-gray-300 uppercase tracking-wider">
          {notOperational
            ? 'Not Operational'
            : ragBreakdown.evidenceStatus?.replace(/_/g, ' ') || 'Checked'}
        </span>
      </div>

      {notOperational ? (
        <div className="text-sm text-gray-400 bg-black/30 p-4 rounded-xl flex items-start gap-2">
          <Info size={16} className="text-gray-400 shrink-0 mt-0.5" />
          <span>
            {ragBreakdown.reason ||
              'Semantic advisory verification service was not active for this scan.'}
          </span>
        </div>
      ) : (
        <>
          {mismatchFlags.length > 0 && (
            <div className="bg-neon-red/10 border border-neon-red/30 rounded-xl p-4 space-y-1.5">
              {mismatchFlags.map((flag, idx) => (
                <p
                  key={idx}
                  className="text-sm text-neon-red flex items-start gap-2"
                >
                  <AlertTriangle size={15} className="shrink-0 mt-0.5" />
                  <span>{flag}</span>
                </p>
              ))}
            </div>
          )}

          {evidence.length === 0 ? (
            <p className="text-sm text-gray-400 bg-black/30 p-4 rounded-xl">
              No matching official bank or cybersecurity advisory evidence retrieved.
              Absence of a match does not certify a message as safe.
            </p>
          ) : (
            <div className="space-y-3">
              {evidence.map((item, idx) => {
                const safeLink = getSafeOfficialUrl(item.source_url);
                return (
                  <div
                    key={item.id || idx}
                    className="bg-black/40 border border-white/10 rounded-xl p-4 space-y-2"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-sm font-semibold text-white">
                        {item.source_organization}
                        {item.category ? ` • ${item.category}` : ''}
                      </span>
                      <div className="flex items-center gap-2 text-xs text-gray-400">
                        {typeof item.similarity_score === 'number' && (
                          <span className="font-mono bg-white/5 px-2 py-0.5 rounded">
                            Similarity {(item.similarity_score * 100).toFixed(1)}%
                          </span>
                        )}
                        {item.verified_date && <span>Verified {item.verified_date}</span>}
                      </div>
                    </div>
                    <p className="text-xs sm:text-sm text-gray-300 leading-relaxed">
                      {item.content}
                    </p>
                    {safeLink && (
                      <a
                        href={safeLink}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-xs text-neon-green hover:underline"
                      >
                        Official Source <ExternalLink size={12} />
                      </a>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </>
      )}
    </div>
  );
}

