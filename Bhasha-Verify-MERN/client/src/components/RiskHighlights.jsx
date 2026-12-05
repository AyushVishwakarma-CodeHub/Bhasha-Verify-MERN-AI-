import React from 'react';
import { AlertCircle } from 'lucide-react';

const SEVERITY_STYLES = {
  critical:
    'bg-[#FF4D4D]/30 text-[#FF4D4D] font-bold px-1 rounded shadow-[0_0_6px_rgba(255,77,77,0.45)]',
  suspicious:
    'bg-[#FFC857]/30 text-[#FFC857] font-bold px-1 rounded shadow-[0_0_6px_rgba(255,200,87,0.4)]',
};

function escapeRegExp(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function collectSpans(text, terms, severity) {
  if (!Array.isArray(terms) || terms.length === 0) return [];
  const spans = [];

  for (const term of terms) {
    if (typeof term !== 'string' || term.trim().length < 2) continue;
    const regex = new RegExp(escapeRegExp(term.trim()), 'gi');
    let match;
    while ((match = regex.exec(text)) !== null) {
      if (match[0].length === 0) break;
      spans.push({
        start: match.index,
        end: match.index + match[0].length,
        severity,
      });
    }
  }
  return spans;
}

function mergeOverlappingSpans(spans) {
  if (spans.length === 0) return [];
  const sorted = [...spans].sort((a, b) => {
    if (a.start !== b.start) return a.start - b.start;
    if (a.severity !== b.severity) return a.severity === 'critical' ? -1 : 1;
    return b.end - a.end;
  });

  const merged = [];
  for (const span of sorted) {
    const prev = merged[merged.length - 1];
    if (!prev || span.start >= prev.end) {
      merged.push({ ...span });
    } else if (span.end > prev.end) {
      if (prev.severity === span.severity) {
        prev.end = span.end;
      } else if (span.severity === 'critical') {
        prev.end = span.start;
        if (prev.end <= prev.start) merged.pop();
        merged.push({ ...span });
      }
    }
  }
  return merged;
}

/**
 * Safely renders highlighted risk tokens using pure React text/span nodes.
 * Eliminates dangerouslySetInnerHTML and regex HTML corruption vulnerabilities.
 */
export default function RiskHighlights({ message, heuristics }) {
  const safeMessage =
    typeof message === 'string' ? message : String(message || '');

  const criticalTerms = [
    ...(heuristics?.suspiciousLinks || heuristics?.suspicious_links || []),
    ...(heuristics?.otpRequests || heuristics?.otp_requests || []),
    ...(heuristics?.upiHandles || []),
  ];

  const suspiciousTerms = [
    ...(heuristics?.urgency || []),
    ...(heuristics?.sensitiveActions || heuristics?.sensitive_actions || []),
    ...(heuristics?.phoneNumbers || []),
  ];

  const hasAnyTerms = criticalTerms.length > 0 || suspiciousTerms.length > 0;

  if (!heuristics || !hasAnyTerms) {
    return (
      <div className="glass-panel p-6 border-l-4 border-l-neon-green flex items-center gap-3 text-white">
        <AlertCircle className="text-neon-green shrink-0" />
        <span>No explicit risk keywords or patterns identified.</span>
      </div>
    );
  }

  const rawSpans = [
    ...collectSpans(safeMessage, criticalTerms, 'critical'),
    ...collectSpans(safeMessage, suspiciousTerms, 'suspicious'),
  ];
  const spans = mergeOverlappingSpans(rawSpans);

  const segments = [];
  let cursor = 0;

  spans.forEach((span, idx) => {
    if (span.start > cursor) {
      segments.push(
        <React.Fragment key={`txt-${idx}-${cursor}`}>
          {safeMessage.slice(cursor, span.start)}
        </React.Fragment>
      );
    }
    segments.push(
      <span key={`hl-${idx}-${span.start}`} className={SEVERITY_STYLES[span.severity]}>
        {safeMessage.slice(span.start, span.end)}
      </span>
    );
    cursor = span.end;
  });

  if (cursor < safeMessage.length) {
    segments.push(
      <React.Fragment key={`tail-${cursor}`}>
        {safeMessage.slice(cursor)}
      </React.Fragment>
    );
  }

  return (
    <div className="glass-panel p-6 border-l-4 border-l-neon-red flex flex-col gap-4">
      <div className="flex items-center gap-3">
        <AlertCircle className="text-neon-red" size={24} />
        <h3 className="text-xl font-semibold text-white">Highlighted Risks</h3>
      </div>

      <div
        data-testid="highlighted-message-body"
        className="text-gray-300 text-lg leading-relaxed bg-black/40 p-4 rounded-xl whitespace-pre-wrap break-words"
      >
        {segments}
      </div>

      <div className="flex gap-4 mt-2 text-sm text-gray-400">
        <div className="flex items-center gap-2">
          <span className="w-3 h-3 rounded-full bg-[#FF4D4D]" /> Critical Risk
        </div>
        <div className="flex items-center gap-2">
          <span className="w-3 h-3 rounded-full bg-[#FFC857]" /> Suspicious
        </div>
      </div>
    </div>
  );
}

