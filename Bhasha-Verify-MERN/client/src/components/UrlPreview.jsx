import React from 'react';
import { motion } from 'framer-motion';
import {
  Link2,
  AlertTriangle,
  ShieldAlert,
  HelpCircle,
  Globe,
  ShieldBan,
  FileText,
  ArrowRight,
  Info,
  Lock,
  LockOpen,
  Eye,
} from 'lucide-react';

const STATUS_META = {
  malicious: {
    label: 'Malicious',
    badgeClass: 'bg-neon-red/20 text-neon-red border-neon-red/40',
    borderClass: 'border-l-neon-red',
    Icon: ShieldAlert,
    note: 'Flagged by threat intelligence feeds. Do not visit or enter credentials.',
  },
  suspicious: {
    label: 'Suspicious',
    badgeClass: 'bg-neon-yellow/20 text-neon-yellow border-neon-yellow/40',
    borderClass: 'border-l-neon-yellow',
    Icon: AlertTriangle,
    note: 'Suspicious domain, redirect, or webpage indicators detected.',
  },
  unverified: {
    label: 'Unverified',
    badgeClass: 'bg-white/10 text-gray-300 border-white/20',
    borderClass: 'border-l-gray-500',
    Icon: HelpCircle,
    note: 'Not listed in checked threat feeds. Absence of a listing does NOT prove safety.',
  },
  unknown: {
    label: 'Unverified',
    badgeClass: 'bg-white/10 text-gray-300 border-white/20',
    borderClass: 'border-l-gray-500',
    Icon: HelpCircle,
    note: 'URL reputation could not be verified.',
  },
  error: {
    label: 'Check Error',
    badgeClass: 'bg-white/10 text-gray-400 border-white/20',
    borderClass: 'border-l-gray-500',
    Icon: HelpCircle,
    note: 'Threat intelligence lookup failed; treat as unverified.',
  },
};

const FETCH_STATUS_META = {
  retrieved: {
    label: 'Content Retrieved',
    badgeClass: 'bg-blue-500/15 text-blue-300 border-blue-400/30',
    Icon: FileText,
  },
  partial: {
    label: 'Content Partially Retrieved',
    badgeClass: 'bg-neon-yellow/15 text-neon-yellow border-neon-yellow/30',
    Icon: FileText,
  },
  unavailable: {
    label: 'Content Unavailable',
    badgeClass: 'bg-white/10 text-gray-400 border-white/20',
    Icon: HelpCircle,
  },
  blocked: {
    label: 'Blocked for Security',
    badgeClass: 'bg-neon-red/20 text-neon-red border-neon-red/40',
    Icon: ShieldBan,
  },
};

function sanitizeHttpUrl(rawUrl) {
  try {
    const parsed = new URL(String(rawUrl || ''));
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

function sanitizeRasterDataUrl(rawDataUrl) {
  const val = String(rawDataUrl || '').trim();
  if (/^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/i.test(val)) {
    return val;
  }
  return null;
}

function sanitizePlainText(value, maxLen = 2500) {
  let out = '';
  const raw = String(value || '');
  for (let i = 0; i < raw.length && out.length < maxLen; i++) {
    const code = raw.charCodeAt(i);
    if ((code >= 32 && code !== 127) || code === 9 || code === 10) {
      out += raw[i];
    } else {
      out += ' ';
    }
  }
  return out.replace(/\s+/g, ' ').trim();
}

function formatBytes(bytes) {
  const num = Number(bytes || 0);
  if (num < 1024) return `${num} B`;
  return `${(num / 1024).toFixed(1)} KB`;
}

export default function UrlPreview({ urlAnalysis }) {
  if (!Array.isArray(urlAnalysis) || urlAnalysis.length === 0) return null;

  return (
    <motion.div
      initial={{ opacity: 0, y: 20 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ delay: 0.35 }}
      className="glass-panel p-6 border-l-4 border-l-neon-yellow mt-6 space-y-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-3">
          <Link2 className="text-neon-yellow" size={24} />
          <h3 className="text-xl font-semibold text-white">
            URL &amp; Webpage Evidence
          </h3>
        </div>
        <span className="text-xs px-3 py-1 rounded-full bg-white/10 text-gray-300 uppercase tracking-wider">
          {urlAnalysis.length} URL{urlAnalysis.length > 1 ? 's' : ''} Checked
        </span>
      </div>

      <div className="space-y-4">
        {urlAnalysis.map((entry, idx) => {
          const statusKey = entry.reputationStatus || 'unverified';
          const meta = STATUS_META[statusKey] || STATUS_META.unverified;
          const Icon = meta.Icon;

          const fetchKey = entry.fetchStatus || 'unavailable';
          const fetchMeta = FETCH_STATUS_META[fetchKey] || FETCH_STATUS_META.unavailable;
          const FetchIcon = fetchMeta.Icon;

          const safeOriginal = sanitizeHttpUrl(entry.url);
          const safeResolved = sanitizeHttpUrl(entry.resolvedUrl);
          const wp = entry.webpage || {};
          const redirectChain = Array.isArray(entry.redirectChain)
            ? entry.redirectChain
            : [];

          const pageTitle = sanitizePlainText(wp.title || wp.ogTitle, 200);
          const pageDescription = sanitizePlainText(
            wp.metaDescription || wp.ogDescription,
            340
          );
          const contentSummary = sanitizePlainText(wp.contentSummary, 1600);
          const displayDomain = sanitizePlainText(
            wp.originalDomain || entry.domain || '',
            160
          );
          const finalDomain = sanitizePlainText(wp.finalDomain || '', 160);
          const activeDisplayUrl = safeResolved || safeOriginal || sanitizePlainText(entry.url || '[Invalid URL]', 240);
          const isHttps = activeDisplayUrl.toLowerCase().startsWith('https://');
          const headings = Array.isArray(wp.headings) ? wp.headings : [];
          const domStats = wp.domStats || null;
          const safeScreenshot = sanitizeRasterDataUrl(wp.screenshotDataUrl);

          const mergedSignals = [
            ...new Set([
              ...(Array.isArray(entry.riskSignals) ? entry.riskSignals : []),
              ...(Array.isArray(wp.suspiciousIndicators)
                ? wp.suspiciousIndicators
                : []),
            ]),
          ];

          const limitations =
            Array.isArray(wp.limitations) && wp.limitations.length > 0
              ? wp.limitations
              : [
                  'Static inspection only; scripts are never executed and unflagged URLs are not proven safe.',
                ];

          const monogramChar = (finalDomain || displayDomain || 'W')
            .replace(/^www\./i, '')
            .charAt(0)
            .toUpperCase();

          return (
            <div
              key={`${entry.url}-${idx}`}
              className={`bg-black/45 rounded-xl p-4 border border-white/10 border-l-4 ${meta.borderClass} space-y-3`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-mono text-xs sm:text-sm text-gray-200 break-all">
                  {safeOriginal || sanitizePlainText(entry.url || '[Invalid URL]', 240)}
                </span>
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className={`inline-flex items-center gap-1.5 text-[11px] font-semibold px-2.5 py-1 rounded-full border ${fetchMeta.badgeClass}`}
                  >
                    <FetchIcon size={12} />
                    {fetchMeta.label}
                  </span>
                  <span
                    className={`inline-flex items-center gap-1.5 text-xs font-bold px-2.5 py-1 rounded-full border uppercase ${meta.badgeClass}`}
                  >
                    <Icon size={13} />
                    {meta.label}
                  </span>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-gray-400">
                {displayDomain && (
                  <span className="inline-flex items-center gap-1 font-mono">
                    <Globe size={12} className="text-gray-500" />
                    Domain: <strong className="text-gray-200">{displayDomain}</strong>
                  </span>
                )}
                {finalDomain && finalDomain !== displayDomain && (
                  <span className="inline-flex items-center gap-1 font-mono text-neon-yellow">
                    <ArrowRight size={12} />
                    Final domain: <strong>{finalDomain}</strong>
                  </span>
                )}
                {wp.httpStatus && (
                  <span className="font-mono text-gray-400">
                    HTTP {wp.httpStatus}
                  </span>
                )}
              </div>

              {redirectChain.length > 1 && (
                <div className="bg-black/35 border border-white/5 rounded-lg p-2.5 text-xs text-gray-400 space-y-1">
                  <p className="text-gray-300 font-semibold">
                    Redirect Path ({redirectChain.length - 1} hop
                    {redirectChain.length - 1 > 1 ? 's' : ''}):
                  </p>
                  <p className="font-mono break-all text-gray-400">
                    {redirectChain.map((u) => sanitizePlainText(u, 220)).join(' -> ')}
                  </p>
                </div>
              )}

              {(pageTitle || pageDescription || contentSummary || domStats || safeScreenshot) && (
                <div
                  data-testid="visual-webpage-proof"
                  className="rounded-xl border border-white/15 bg-[#090c12] overflow-hidden shadow-inner"
                >
                  {/* Sandboxed Browser Chrome Bar (Zero Execution Visual Link Proof) */}
                  <div className="flex items-center justify-between gap-2 px-3 py-2 bg-white/[0.04] border-b border-white/10">
                    <div className="flex items-center gap-1.5 shrink-0">
                      <span className="w-2.5 h-2.5 rounded-full bg-red-500/70" />
                      <span className="w-2.5 h-2.5 rounded-full bg-yellow-400/70" />
                      <span className="w-2.5 h-2.5 rounded-full bg-green-400/70" />
                    </div>
                    <div className="flex-1 min-w-0 mx-2 px-2.5 py-1 rounded-md bg-black/60 border border-white/10 flex items-center gap-1.5 text-[11px] font-mono text-gray-300">
                      {fetchKey === 'blocked' ? (
                        <ShieldBan size={12} className="text-neon-red shrink-0" />
                      ) : isHttps ? (
                        <Lock size={12} className="text-neon-green shrink-0" />
                      ) : (
                        <LockOpen size={12} className="text-neon-yellow shrink-0" />
                      )}
                      <span className="truncate">{activeDisplayUrl}</span>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <span className="inline-flex items-center gap-1 text-[10px] font-mono px-2 py-0.5 rounded bg-blue-500/15 text-blue-300 border border-blue-400/20">
                        <Eye size={11} />
                        Visual Link Proof
                      </span>
                      {wp.httpStatus && (
                        <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-white/10 text-gray-200">
                          {wp.httpStatus}
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Visual Page Header, Isolated Screenshot & Content Preview */}
                  <div className="p-4 space-y-3">
                    {safeScreenshot ? (
                      <div className="rounded-lg overflow-hidden border border-gray-800 bg-gray-900 min-h-[180px] flex items-center justify-center relative">
                        <img
                          src={safeScreenshot}
                          alt={`Isolated sandbox visual proof of ${displayDomain || 'webpage'}`}
                          className="w-full max-h-[420px] object-cover object-top opacity-90 hover:opacity-100 transition-opacity"
                        />
                        <div className="absolute inset-0 bg-gradient-to-t from-black/75 via-transparent to-transparent pointer-events-none" />
                        <div className="absolute bottom-3 left-3 right-3 flex items-center justify-center pointer-events-none">
                          <span
                            className={`text-[11px] font-bold tracking-wider uppercase px-3 py-1 rounded backdrop-blur-sm border ${
                              statusKey === 'malicious' || statusKey === 'suspicious'
                                ? 'bg-black/85 text-neon-red border-red-500/60'
                                : 'bg-black/85 text-white border-white/25'
                            }`}
                          >
                            {statusKey === 'malicious' || statusKey === 'suspicious'
                              ? 'DO NOT VISIT THIS SITE'
                              : 'ISOLATED SANDBOX CAPTURE • VERIFY BEFORE VISITING'}
                          </span>
                        </div>
                      </div>
                    ) : (
                      <div className="rounded-lg border border-dashed border-white/15 bg-black/40 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-[11px] text-gray-400">
                        <span>
                          Visual image preview unavailable for this URL; static HTML DOM proof and text snapshot were captured safely in isolation.
                        </span>
                        {wp.screenshotFailureReason && (
                          <span className="font-mono text-[10px] text-gray-500">
                            ({sanitizePlainText(wp.screenshotFailureReason, 120)})
                          </span>
                        )}
                      </div>
                    )}

                    {(pageTitle || pageDescription) && (
                      <div className="flex items-start gap-3">
                        <div className="w-10 h-10 rounded-lg bg-gradient-to-br from-neon-green/20 to-blue-500/20 border border-white/15 flex items-center justify-center text-base font-bold text-white shrink-0">
                          {monogramChar}
                        </div>
                        <div className="min-w-0 flex-1 space-y-1">
                          {pageTitle && (
                            <p className="text-sm font-semibold text-white break-words">
                              {pageTitle}
                            </p>
                          )}
                          {pageDescription && (
                            <p className="text-xs text-gray-300 break-words leading-relaxed">
                              {pageDescription}
                            </p>
                          )}
                        </div>
                      </div>
                    )}

                    {headings.length > 0 && (
                      <div className="flex flex-wrap gap-1.5">
                        {headings.map((hd, hIdx) => (
                          <span
                            key={hIdx}
                            className="text-[11px] px-2 py-0.5 rounded-md bg-white/5 border border-white/10 text-gray-300"
                          >
                            {sanitizePlainText(hd, 80)}
                          </span>
                        ))}
                      </div>
                    )}

                    {domStats && (
                      <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-[11px] font-mono">
                        <div className="bg-black/40 border border-white/5 rounded-lg px-2.5 py-1.5">
                          <span className="text-gray-500 block text-[10px]">HTML Read</span>
                          <span className="text-gray-200">{formatBytes(domStats.bytesFetched)}</span>
                        </div>
                        <div className="bg-black/40 border border-white/5 rounded-lg px-2.5 py-1.5">
                          <span className="text-gray-500 block text-[10px]">Forms</span>
                          <span className="text-gray-200">{domStats.formCount ?? 0}</span>
                        </div>
                        <div className="bg-black/40 border border-white/5 rounded-lg px-2.5 py-1.5">
                          <span className="text-gray-500 block text-[10px]">Sensitive Inputs</span>
                          <span className={domStats.sensitiveInputCount ? 'text-neon-red font-bold' : 'text-gray-200'}>
                            {domStats.sensitiveInputCount ?? 0}
                          </span>
                        </div>
                        <div className="bg-black/40 border border-white/5 rounded-lg px-2.5 py-1.5">
                          <span className="text-gray-500 block text-[10px]">Scripts Stripped</span>
                          <span className="text-gray-200">{domStats.scriptCountStripped ?? 0}</span>
                        </div>
                        <div className="bg-black/40 border border-white/5 rounded-lg px-2.5 py-1.5">
                          <span className="text-gray-500 block text-[10px]">Links Found</span>
                          <span className="text-gray-200">{domStats.totalLinkCount ?? 0}</span>
                        </div>
                      </div>
                    )}

                    {contentSummary && (
                      <div>
                        <span className="text-[10px] uppercase tracking-wider text-gray-500 block mb-1">
                          Visited Webpage Content Snapshot
                        </span>
                        <p
                          data-testid="webpage-content-summary"
                          className="text-xs text-gray-200 leading-relaxed break-words max-h-40 overflow-y-auto bg-black/55 border border-white/10 p-3 rounded-lg"
                        >
                          {contentSummary}
                        </p>
                      </div>
                    )}
                  </div>
                </div>
              )}

              {Array.isArray(wp.embeddedLinks) && wp.embeddedLinks.length > 0 && (
                <div className="bg-neon-red/5 border border-neon-red/20 rounded-lg p-3 space-y-1">
                  <p className="text-xs font-semibold text-neon-red">
                    Suspicious Links Found on Page:
                  </p>
                  <ul className="space-y-1 text-xs text-gray-300">
                    {wp.embeddedLinks.map((lnk, lIdx) => (
                      <li key={lIdx} className="font-mono break-all">
                        {sanitizePlainText(lnk.url, 220)}
                        {lnk.reason ? ` — ${sanitizePlainText(lnk.reason, 160)}` : ''}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              <p className="text-xs text-gray-400">{meta.note}</p>

              {mergedSignals.length > 0 && (
                <div className="space-y-1">
                  <p className="text-xs font-semibold text-neon-yellow">
                    Suspicious Indicators:
                  </p>
                  <ul className="list-disc list-inside text-xs text-gray-300 space-y-1">
                    {mergedSignals.map((sig, sIdx) => (
                      <li key={sIdx}>{sanitizePlainText(sig, 240)}</li>
                    ))}
                  </ul>
                </div>
              )}

              <div className="pt-2 border-t border-white/5 text-[11px] text-gray-500 flex items-start gap-1.5">
                <Info size={12} className="shrink-0 mt-0.5 text-gray-500" />
                <span>{limitations.map((l) => sanitizePlainText(l, 220)).join(' ')}</span>
              </div>
            </div>
          );
        })}
      </div>
    </motion.div>
  );
}
