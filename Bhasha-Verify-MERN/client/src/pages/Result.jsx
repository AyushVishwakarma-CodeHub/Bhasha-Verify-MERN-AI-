import React, { useState, useEffect } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import { motion } from 'framer-motion';
import { ArrowLeft, FileAudio, Activity, Cpu } from 'lucide-react';
import { scansApi } from '../api/client';
import TrustScoreGauge from '../components/TrustScoreGauge';
import RiskHighlights from '../components/RiskHighlights';
import AIExplanation from '../components/AIExplanation';
import UrlPreview from '../components/UrlPreview';
import RAGVerificationCard from '../components/RAGVerificationCard';

export default function Result() {
  const location = useLocation();
  const navigate = useNavigate();
  const { id } = useParams();

  const stateScan = location.state?.data || null;
  const [scan, setScan] = useState(stateScan);
  const [loading, setLoading] = useState(!stateScan && Boolean(id));
  const [error, setError] = useState('');

  useEffect(() => {
    if (stateScan || !id) return;

    let cancelled = false;
    const loadScan = async () => {
      setLoading(true);
      setError('');
      try {
        const res = await scansApi.getById(id);
        if (!cancelled) {
          setScan(res.data.scan);
        }
      } catch (err) {
        if (!cancelled) {
          setError(
            err.response?.data?.error?.message ||
              'Unable to load scan result.'
          );
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    };

    loadScan();
    return () => {
      cancelled = true;
    };
  }, [id, stateScan]);

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center flex-col gap-3 bg-dark">
        <Activity className="animate-spin text-neon-green" size={36} />
        <p className="text-gray-400 text-sm">Loading scan report...</p>
      </div>
    );
  }

  if (error || !scan) {
    return (
      <div className="min-h-screen flex items-center justify-center flex-col gap-4 px-4 bg-dark text-center">
        <p className="text-neon-red text-base">
          {error || 'No scan data available.'}
        </p>
        <button
          type="button"
          onClick={() => navigate('/scanner')}
          className="text-neon-green underline"
        >
          Back to Scanner
        </button>
      </div>
    );
  }

  const probability = scan.riskScore ?? 0;
  const riskLevel = scan.detectionResult || 'Unknown';
  const breakdown = scan.engineBreakdown || {};
  const heuristicMatches = breakdown.heuristic?.matches || {};
  const operationalEngines = breakdown.operationalEngines || [];
  const unavailableEngines = breakdown.unavailableEngines || [];

  return (
    <div className="min-h-screen p-6 md:p-12 relative bg-dark">
      <button
        type="button"
        onClick={() => navigate('/scanner')}
        className="flex items-center gap-2 text-gray-400 hover:text-white transition-colors mb-8"
      >
        <ArrowLeft size={20} /> New Scan
      </button>

      <div className="max-w-6xl mx-auto">
        {(scan.source === 'audio' || scan.source === 'whatsapp_audio') && scan.transcription && (
          <motion.div
            initial={{ opacity: 0, y: -10 }}
            animate={{ opacity: 1, y: 0 }}
            className="glass-panel p-5 mb-8 border-l-4 border-l-neon-yellow"
          >
            <div className="flex items-center gap-3 mb-3">
              <div className="p-2 bg-neon-yellow/10 rounded-full">
                <FileAudio size={20} className="text-neon-yellow" />
              </div>
              <div>
                <span className="text-white font-semibold">
                  {scan.source === 'whatsapp_audio'
                    ? 'Source: WhatsApp Voice Note'
                    : 'Source: Audio Recording'}
                </span>
                {scan.telemetry?.modelVersions?.transcriptionEngine && (
                  <span className="text-gray-500 text-sm ml-3">
                    Transcribed via {scan.telemetry.modelVersions.transcriptionEngine}
                  </span>
                )}
              </div>
            </div>
            <div className="bg-black/40 rounded-xl p-4 text-gray-300 text-base leading-relaxed italic">
              "{scan.transcription}"
            </div>
          </motion.div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
          <div className="col-span-1 flex flex-col gap-6">
            <motion.div
              initial={{ opacity: 0, x: -20 }}
              animate={{ opacity: 1, x: 0 }}
              className="glass-panel p-8 flex flex-col items-center text-center"
            >
              <TrustScoreGauge probability={probability} riskLevel={riskLevel} />
            </motion.div>

            {Array.isArray(scan.explanations) && scan.explanations.length > 0 && (
              <motion.div
                initial={{ opacity: 0, y: 20 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: 0.2 }}
                className="glass-panel p-6"
              >
                <h3 className="text-xl font-semibold mb-4 text-white border-b border-gray-800 pb-2">
                  Why?
                </h3>
                <ul className="space-y-3">
                  {scan.explanations.map((exp, idx) => (
                    <li key={idx} className="flex gap-3 text-gray-300 text-sm">
                      <span className="text-neon-yellow mt-0.5">•</span>
                      <span>{exp}</span>
                    </li>
                  ))}
                </ul>
              </motion.div>
            )}

            <div className="glass-panel p-6 space-y-2 text-xs text-gray-400">
              <div className="flex items-center gap-2 text-white font-semibold text-sm mb-2">
                <Cpu size={16} className="text-neon-green" /> Engine Telemetry
              </div>
              <p>
                Language:{' '}
                <span className="text-gray-200 font-mono">
                  {scan.detectedLanguage || 'unknown'}
                </span>
              </p>
              <p>
                Operational engines:{' '}
                <span className="text-neon-green font-mono">
                  {operationalEngines.length > 0
                    ? operationalEngines.join(', ')
                    : 'none'}
                </span>
              </p>
              {unavailableEngines.length > 0 && (
                <p>
                  Not operational:{' '}
                  <span className="text-gray-500 font-mono">
                    {unavailableEngines.join(', ')}
                  </span>
                </p>
              )}
              {typeof scan.telemetry?.totalMs === 'number' && (
                <p>
                  Processing time:{' '}
                  <span className="text-gray-200 font-mono">
                    {scan.telemetry.totalMs} ms
                  </span>
                </p>
              )}
            </div>
          </div>

          <div className="col-span-1 lg:col-span-2 flex flex-col gap-6">
            <motion.div
              initial={{ opacity: 0, scale: 0.98 }}
              animate={{ opacity: 1, scale: 1 }}
              transition={{ delay: 0.1 }}
            >
              <AIExplanation llmBreakdown={breakdown.llm} />
            </motion.div>

            <motion.div
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: 0.25 }}
            >
              <RiskHighlights
                message={scan.originalMessage}
                heuristics={heuristicMatches}
              />
              <UrlPreview urlAnalysis={scan.urlAnalysis} />
              <RAGVerificationCard ragBreakdown={breakdown.rag} />
            </motion.div>

            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              transition={{ delay: 0.4 }}
              className="glass-panel p-6 border-l-4 border-l-neon-green"
            >
              <h3 className="font-semibold text-white mb-2">Suggested Action:</h3>
              <p className="text-gray-400">
                {riskLevel === 'Scam'
                  ? 'Do not click any links, share OTPs, or send money. Block and report the sender immediately (Helpline 1930 / cybercrime.gov.in).'
                  : riskLevel === 'Suspicious'
                    ? 'Verify directly with the official organization through its verified app or website. Do not trust links or numbers inside this message.'
                    : 'No immediate threat pattern was triggered, but always verify unexpected financial or credential requests independently.'}
              </p>
            </motion.div>
          </div>
        </div>
      </div>
    </div>
  );
}

