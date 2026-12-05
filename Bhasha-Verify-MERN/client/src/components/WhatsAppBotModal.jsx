import React, { useEffect, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  X,
  ExternalLink,
  Send,
  Copy,
  Check,
  ShieldCheck,
  AlertTriangle,
  MessageCircle,
  Loader2,
  ArrowRight,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { whatsappApi } from '../api/client';
import { useAuth } from '../context/useAuth';

const FALLBACK_WHATSAPP_BOT_URL =
  'https://wa.me/14155238886?text=join%20interior-famous';

function getSafeWhatsAppBotUrl() {
  const configured = String(import.meta.env.VITE_WHATSAPP_BOT_URL || '').trim();
  const candidate = configured || FALLBACK_WHATSAPP_BOT_URL;
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol === 'https:') {
      return parsed.toString();
    }
  } catch {
    // Fall back to safe Twilio sandbox link
  }
  return FALLBACK_WHATSAPP_BOT_URL;
}

const SAMPLE_SCAM =
  'URGENT: Your SBI KYC is blocked! Verify immediately at http://sbi-kyc-update.tk and share OTP 482910';
const SAMPLE_SAFE =
  'Check official banking security guidelines at https://www.sbi.co.in/';

export default function WhatsAppBotModal({ isOpen, onClose }) {
  const { isAuthenticated } = useAuth();
  const [status, setStatus] = useState(undefined);
  const [copiedJoin, setCopiedJoin] = useState(false);
  const [inputText, setInputText] = useState('');
  const [sending, setSending] = useState(false);
  const [simError, setSimError] = useState('');
  const [chatHistory, setChatHistory] = useState([]);

  const botUrl = getSafeWhatsAppBotUrl();
  const loadingStatus = isOpen && status === undefined;

  useEffect(() => {
    if (!isOpen) return undefined;
    let cancelled = false;
    whatsappApi
      .getStatus()
      .then((res) => {
        if (!cancelled) setStatus(res.data?.status || null);
      })
      .catch(() => {
        if (!cancelled) setStatus(null);
      });
    return () => {
      cancelled = true;
    };
  }, [isOpen]);

  const handleCopyJoin = async () => {
    try {
      await navigator.clipboard.writeText('join interior-famous');
      setCopiedJoin(true);
      setTimeout(() => setCopiedJoin(false), 2000);
    } catch {
      // Clipboard unavailable in restricted context
    }
  };

  const handleSimulate = async (e) => {
    e.preventDefault();
    const trimmed = inputText.trim();
    if (!trimmed || sending) return;

    setSending(true);
    setSimError('');
    try {
      const res = await whatsappApi.simulate(trimmed);
      setChatHistory((prev) => [
        ...prev,
        {
          id: `${Date.now()}`,
          incoming: trimmed,
          reply: res.data.reply,
          scan: res.data.scan,
        },
      ]);
      setInputText('');
    } catch (err) {
      setSimError(
        err.response?.data?.error?.message ||
          'Failed to run WhatsApp bot scan.'
      );
    } finally {
      setSending(false);
    }
  };

  return (
    <AnimatePresence>
      {isOpen && (
        <motion.div
          role="dialog"
          aria-modal="true"
          aria-label="Bhasha-Verify WhatsApp Bot"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          className="fixed inset-0 z-[10000] bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={onClose}
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.95, y: 12 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.95, y: 12 }}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-xl rounded-2xl bg-[#0b1014] border border-[#25D366]/35 shadow-[0_0_50px_rgba(37,211,102,0.18)] overflow-hidden"
          >
            {/* Header */}
            <div className="flex items-center justify-between px-5 py-4 border-b border-white/10 bg-[#0f171e]">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-full bg-[#25D366]/15 border border-[#25D366]/40 flex items-center justify-center text-[#25D366]">
                  <MessageCircle size={20} />
                </div>
                <div>
                  <h2 className="text-base font-bold text-white">
                    Bhasha-Verify WhatsApp Bot
                  </h2>
                  <p className="text-xs text-gray-400">
                    Forward SMS, links, or voice notes via Twilio WhatsApp
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close WhatsApp Bot dialog"
                className="p-2 rounded-lg text-gray-400 hover:text-white hover:bg-white/10 transition-colors"
              >
                <X size={18} />
              </button>
            </div>

            <div className="p-5 space-y-4 max-h-[82vh] overflow-y-auto">
              {/* Live Twilio Connection Status */}
              <div className="p-3.5 rounded-xl bg-black/50 border border-white/10 space-y-2.5">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <span className="text-xs font-mono uppercase tracking-wider text-gray-400">
                    Webhook Status
                  </span>
                  {loadingStatus ? (
                    <span className="inline-flex items-center gap-1.5 text-xs text-gray-400">
                      <Loader2 size={13} className="animate-spin" /> Checking...
                    </span>
                  ) : status?.readyForLiveTwilio ? (
                    <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-neon-green px-2.5 py-0.5 rounded-full bg-neon-green/10 border border-neon-green/30">
                      <ShieldCheck size={13} /> Live Twilio Webhook Ready
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-neon-yellow px-2.5 py-0.5 rounded-full bg-neon-yellow/10 border border-neon-yellow/30">
                      <AlertTriangle size={13} /> Sandbox Config Required for External Twilio
                    </span>
                  )}
                </div>

                {!loadingStatus && !status?.readyForLiveTwilio && (
                  <p className="text-xs text-gray-300 leading-relaxed">
                    External WhatsApp replies require Twilio credentials in{' '}
                    <code className="text-neon-green">server/.env</code> and a public
                    HTTPS webhook pointing to{' '}
                    <code className="text-neon-green">
                      {status?.webhookPath || '/api/webhooks/whatsapp'}
                    </code>
                    . You can still test the exact WhatsApp Bot scan &amp; reply flow
                    below.
                  </p>
                )}

                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <a
                    href={botUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-[#25D366] text-dark font-bold text-xs hover:brightness-110 transition-all"
                  >
                    Open in WhatsApp <ExternalLink size={14} />
                  </a>

                  <button
                    type="button"
                    onClick={handleCopyJoin}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs text-gray-200 transition-colors"
                  >
                    {copiedJoin ? (
                      <>
                        <Check size={13} className="text-neon-green" /> Copied join code
                      </>
                    ) : (
                      <>
                        <Copy size={13} /> Copy: join interior-famous
                      </>
                    )}
                  </button>
                </div>
              </div>

              {/* Interactive WhatsApp Bot Simulator */}
              <div className="rounded-xl border border-white/10 bg-[#080d11] overflow-hidden">
                <div className="px-4 py-2.5 border-b border-white/10 bg-white/[0.03] flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-gray-200">
                    Test WhatsApp Bot Flow (Live Engine)
                  </span>
                  {isAuthenticated && (
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setInputText(SAMPLE_SCAM)}
                        className="text-[11px] px-2 py-0.5 rounded bg-red-500/10 border border-red-500/30 text-red-300 hover:bg-red-500/20"
                      >
                        Sample Scam
                      </button>
                      <button
                        type="button"
                        onClick={() => setInputText(SAMPLE_SAFE)}
                        className="text-[11px] px-2 py-0.5 rounded bg-neon-green/10 border border-neon-green/30 text-neon-green hover:bg-neon-green/20"
                      >
                        Sample Safe
                      </button>
                    </div>
                  )}
                </div>

                {!isAuthenticated ? (
                  <div className="p-5 text-center space-y-3">
                    <p className="text-xs text-gray-400">
                      Sign in to test WhatsApp message scanning directly here and save
                      results to your Scan History.
                    </p>
                    <Link
                      to="/auth"
                      onClick={onClose}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-neon-green text-dark font-bold text-xs hover:bg-[#00D97E]"
                    >
                      Sign In to Test <ArrowRight size={14} />
                    </Link>
                  </div>
                ) : (
                  <div className="p-4 space-y-3">
                    <div className="space-y-3 max-h-56 overflow-y-auto pr-1">
                      {chatHistory.length === 0 ? (
                        <p className="text-xs text-gray-500 text-center py-4">
                          Send a message below to simulate a WhatsApp forward and inspect
                          the exact bot reply + full forensic report.
                        </p>
                      ) : (
                        chatHistory.map((item) => (
                          <div key={item.id} className="space-y-2">
                            <div className="flex justify-end">
                              <div className="max-w-[85%] rounded-2xl rounded-tr-sm bg-[#005c4b] text-white text-xs px-3.5 py-2.5 leading-relaxed">
                                {item.incoming}
                              </div>
                            </div>
                            <div className="flex justify-start">
                              <div className="max-w-[90%] rounded-2xl rounded-tl-sm bg-[#1f2c34] border border-white/10 text-gray-100 text-xs px-3.5 py-2.5 space-y-2">
                                <pre className="whitespace-pre-wrap font-sans leading-relaxed">
                                  {item.reply}
                                </pre>
                                {item.scan?._id && (
                                  <Link
                                    to={`/result/${item.scan._id}`}
                                    state={{ data: item.scan }}
                                    onClick={onClose}
                                    className="inline-flex items-center gap-1 text-[11px] font-semibold text-neon-green hover:underline pt-1"
                                  >
                                    View Full Forensic Report <ArrowRight size={12} />
                                  </Link>
                                )}
                              </div>
                            </div>
                          </div>
                        ))
                      )}
                    </div>

                    {simError && (
                      <p role="alert" className="text-xs text-neon-red">
                        {simError}
                      </p>
                    )}

                    <form onSubmit={handleSimulate} className="flex items-center gap-2">
                      <input
                        type="text"
                        value={inputText}
                        onChange={(e) => setInputText(e.target.value)}
                        placeholder="Paste suspicious WhatsApp text or URL..."
                        className="flex-1 bg-black/60 border border-white/15 rounded-xl px-3.5 py-2 text-xs text-white placeholder-gray-500 focus:outline-none focus:border-[#25D366]"
                      />
                      <button
                        type="submit"
                        disabled={sending || !inputText.trim()}
                        className="px-3.5 py-2 rounded-xl bg-[#25D366] text-dark font-bold text-xs inline-flex items-center gap-1.5 disabled:opacity-50"
                      >
                        {sending ? (
                          <Loader2 size={14} className="animate-spin" />
                        ) : (
                          <Send size={14} />
                        )}
                        Send
                      </button>
                    </form>
                  </div>
                )}
              </div>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

