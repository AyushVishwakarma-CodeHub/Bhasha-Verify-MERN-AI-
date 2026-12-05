import React, { useState, useMemo, useCallback } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  ArrowRight,
  MessageSquareText,
  Mic,
  History,
  Upload,
  X,
  FileAudio,
  BarChart3,
  LogOut,
  ChevronLeft,
  ChevronRight,
} from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { scansApi } from '../api/client';
import { useAuth } from '../context/useAuth';
import LoadingAnalyzer from '../components/LoadingAnalyzer';
import WhatsAppBotModal from '../components/WhatsAppBotModal';

const TABS = [
  { id: 'text', label: 'TEXT', mobileLabel: 'TEXT', icon: MessageSquareText },
  { id: 'audio', label: 'CALL RECORDING', mobileLabel: 'AUDIO', icon: Mic },
  { id: 'history', label: 'HISTORY', mobileLabel: 'HISTORY', icon: History },
];

export default function Home() {
  const [activeTab, setActiveTab] = useState('text');
  const [message, setMessage] = useState('');
  const [audioFile, setAudioFile] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [whatsappOpen, setWhatsappOpen] = useState(false);
  const [history, setHistory] = useState([]);
  const [pagination, setPagination] = useState({ page: 1, totalPages: 1, total: 0 });
  const [loadingHistory, setLoadingHistory] = useState(false);
  const navigate = useNavigate();
  const { user, isAdmin, logout } = useAuth();

  const particles = useMemo(
    () =>
      Array.from({ length: 14 }, (_, i) => ({
        size: (i % 2) + 1.5,
        color: i % 3 === 0 ? '#00FF9F' : i % 3 === 1 ? '#3B82F6' : '#A855F7',
        left: `${(i * 23 + 9) % 100}%`,
        top: `${(i * 31 + 13) % 100}%`,
        yOffset: -(50 + ((i * 19) % 90)),
        duration: 5 + (i % 5),
        delay: (i * 0.5) % 7,
      })),
    []
  );

  const matrixStreams = useMemo(
    () =>
      Array.from({ length: 12 }, (_, i) => ({
        left: `${(i + 0.5) * (100 / 12)}%`,
        duration: 15 + (i % 7),
        delay: (i * 0.4) % 5,
        bits: `${((i + 1) * 10110101).toString(2)}01011010`,
      })),
    []
  );

  const handleLogout = async () => {
    await logout();
    navigate('/auth');
  };

  const fetchHistory = useCallback(async (page = 1) => {
    setLoadingHistory(true);
    setError(null);
    try {
      const response = await scansApi.getHistory({ page, limit: 20 });
      setHistory(response.data.scans || []);
      setPagination(
        response.data.pagination || { page: 1, totalPages: 1, total: 0 }
      );
    } catch (err) {
      setError(err.response?.data?.error?.message || 'Failed to load scan history.');
    } finally {
      setLoadingHistory(false);
    }
  }, []);

  const handleAnalyzeText = async () => {
    if (!message.trim()) return;
    setLoading(true);
    setError(null);
    try {
      const response = await scansApi.scanText({ message: message.trim() });
      const scan = response.data.scan;
      navigate(`/result/${scan._id}`, { state: { data: scan } });
    } catch (err) {
      setError(
        err.response?.data?.error?.message || 'Unable to reach the server.'
      );
      setLoading(false);
    }
  };

  const handleAnalyzeAudio = async () => {
    if (!audioFile) return;
    setLoading(true);
    setError(null);
    try {
      const formData = new FormData();
      formData.append('audio', audioFile);
      const response = await scansApi.scanAudio(formData);
      const scan = response.data.scan;
      navigate(`/result/${scan._id}`, { state: { data: scan } });
    } catch (err) {
      setError(
        err.response?.data?.error?.message || 'Audio analysis failed.'
      );
      setLoading(false);
    }
  };

  const clearAudio = () => {
    setAudioFile(null);
    const input = document.getElementById('audio-upload');
    if (input) input.value = '';
  };

  const riskBadgeClass = (risk) => {
    if (risk === 'Scam') return 'bg-red-500/20 text-red-400 border-red-500/30';
    if (risk === 'Suspicious')
      return 'bg-yellow-500/20 text-yellow-400 border-yellow-500/30';
    return 'bg-green-500/20 text-green-400 border-green-500/30';
  };

  if (loading) return <LoadingAnalyzer />;

  return (
    <div className="flex flex-col items-center justify-center min-h-screen px-4 py-6 relative overflow-hidden bg-[#030306]">
      {/* ═══ BG LAYER 1: 3D PERSPECTIVE GRID ═══ */}
      <div
        className="absolute bottom-0 left-0 right-0 h-[55%] overflow-hidden pointer-events-none"
        style={{ perspective: '400px' }}
      >
        <div
          className="w-full h-full"
          style={{
            backgroundImage: `
              linear-gradient(rgba(0,255,159,0.04) 1px, transparent 1px),
              linear-gradient(90deg, rgba(0,255,159,0.025) 1px, transparent 1px)
            `,
            backgroundSize: '60px 60px',
            transform: 'rotateX(65deg)',
            transformOrigin: 'center top',
            maskImage: 'linear-gradient(to top, rgba(0,0,0,0.5) 0%, transparent 65%)',
            WebkitMaskImage:
              'linear-gradient(to top, rgba(0,0,0,0.5) 0%, transparent 65%)',
          }}
        />
      </div>

      {/* ═══ BG LAYER 2: FLOATING SCAM MESSAGES ═══ */}
      {[
        { text: '"आपका अकाउंट ब्लॉक..."', x: '2%', y: '20%', delay: 0 },
        { text: '"KYC update karo..."', x: '78%', y: '12%', delay: 2 },
        { text: '"₹50,000 lottery jeet gaye!"', x: '5%', y: '82%', delay: 4 },
        { text: '"OTP share karo..."', x: '80%', y: '78%', delay: 6 },
      ].map((msg, i) => (
        <motion.div
          key={`msg-${i}`}
          className="absolute pointer-events-none px-2.5 py-1.5 rounded-lg text-[10px] font-mono truncate max-w-[160px]"
          style={{
            left: msg.x,
            top: msg.y,
            background: 'rgba(255,77,77,0.08)',
            border: '1px solid rgba(255,77,77,0.12)',
            color: 'rgba(255,255,255,0.2)',
          }}
          animate={{ y: [0, -12, 0], opacity: [0.2, 0.5, 0.2] }}
          transition={{
            duration: 6 + i,
            repeat: Infinity,
            delay: msg.delay,
            ease: 'easeInOut',
          }}
        >
          {msg.text}
        </motion.div>
      ))}

      {/* ═══ BG LAYER 3: 3D AI DATA CORE ═══ */}
      <motion.div
        className="absolute pointer-events-none"
        style={{
          top: '50%',
          left: '50%',
          x: '-50%',
          y: '-50%',
          perspective: '1000px',
        }}
      >
        <motion.div
          animate={{ rotateY: 360, rotateX: [15, -15, 15] }}
          transition={{
            rotateY: { duration: 20, repeat: Infinity, ease: 'linear' },
            rotateX: { duration: 10, repeat: Infinity, ease: 'easeInOut' },
          }}
          style={{ transformStyle: 'preserve-3d' }}
        >
          <svg
            width="400"
            height="400"
            viewBox="0 0 400 400"
            fill="none"
            className="opacity-80"
          >
            <circle
              cx="200"
              cy="200"
              r="150"
              stroke="#3B82F6"
              strokeWidth="0.5"
              strokeDasharray="5 5"
              fill="none"
            />
            <circle
              cx="200"
              cy="200"
              r="120"
              stroke="#A855F7"
              strokeWidth="1"
              fill="none"
              opacity="0.3"
            />
            <path
              d="M200 130 L260 165 L260 235 L200 270 L140 235 L140 165 Z"
              stroke="#00FF9F"
              strokeWidth="2"
              fill="rgba(0,255,159,0.05)"
            />
            <path
              d="M200 130 L200 200 L260 235"
              stroke="#00FF9F"
              strokeWidth="1.5"
              fill="none"
            />
            <path
              d="M200 200 L140 235"
              stroke="#00FF9F"
              strokeWidth="1.5"
              fill="none"
            />
            <circle
              cx="200"
              cy="200"
              r="8"
              fill="#00FF9F"
              className="animate-pulse"
              style={{ filter: 'drop-shadow(0 0 15px rgba(0,255,159,1))' }}
            />
          </svg>
        </motion.div>
      </motion.div>

      {/* ═══ BG LAYER 5: PARTICLES ═══ */}
      {particles.map((p, i) => (
        <motion.div
          key={`hp-${i}`}
          className="absolute rounded-full pointer-events-none"
          style={{
            width: `${p.size}px`,
            height: `${p.size}px`,
            background: p.color,
            left: p.left,
            top: p.top,
          }}
          animate={{ y: [0, p.yOffset, 0], opacity: [0, 0.6, 0] }}
          transition={{
            duration: p.duration,
            repeat: Infinity,
            delay: p.delay,
            ease: 'easeInOut',
          }}
        />
      ))}

      {/* ═══ BG LAYER 7: MATRIX DATA STREAM ═══ */}
      <div className="absolute inset-0 overflow-hidden pointer-events-none opacity-[0.03] z-0">
        {matrixStreams.map((m, i) => (
          <motion.div
            key={`matrix-${i}`}
            className="absolute text-neon-green font-mono text-[10px] whitespace-nowrap"
            style={{ left: m.left, top: '-20%' }}
            animate={{ y: ['0vh', '120vh'] }}
            transition={{
              duration: m.duration,
              repeat: Infinity,
              ease: 'linear',
              delay: m.delay,
            }}
          >
            {m.bits}
            <br />
            {m.bits}
          </motion.div>
        ))}
      </div>

      {/* ─── HEADER BAR ─── */}
      <div className="absolute top-4 right-4 md:top-12 md:right-12 flex items-center gap-2 z-20">
        <span className="text-gray-400 text-sm hidden md:block">
          Welcome,{' '}
          <span className="text-white font-medium">{user?.fullName || 'User'}</span>
        </span>
        <motion.button
          type="button"
          initial={{ opacity: 0, y: -20 }}
          animate={{ opacity: 1, y: 0 }}
          className="flex items-center gap-1.5 px-3 py-1.5 md:px-4 md:py-2 bg-blue-500/10 hover:bg-blue-500/20 text-blue-400 rounded-full border border-blue-500/20 transition-colors text-xs md:text-sm"
          onClick={() => navigate('/admin')}
        >
          <BarChart3 size={16} />
          <span className="font-semibold tracking-wider hidden sm:inline">
            {isAdmin ? 'ADMIN' : 'ANALYTICS'}
          </span>
        </motion.button>
        <motion.button
          type="button"
          initial={{ opacity: 0, y: -20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.1 }}
          className="flex items-center gap-1.5 px-3 py-1.5 md:px-4 md:py-2 bg-red-500/10 hover:bg-red-500/20 text-red-500 rounded-full border border-red-500/20 transition-colors text-xs md:text-sm"
          onClick={handleLogout}
        >
          <LogOut size={16} />
          <span className="font-semibold tracking-wider hidden sm:inline">EXIT</span>
        </motion.button>
      </div>

      {/* ─── MAIN CONTENT ─── */}
      <motion.div
        initial={{ opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.8, ease: 'easeOut' }}
        className="text-center max-w-3xl w-full mt-16 sm:mt-0 z-10"
      >
        <div className="flex items-center justify-center gap-3 mb-4 md:mb-6">
          <motion.div
            initial={{ scale: 0.8 }}
            animate={{ scale: 1 }}
            className="w-3 h-3 rounded-full bg-neon-green shadow-[0_0_12px_rgba(0,255,159,0.7)]"
          />
          <h2 className="text-xl md:text-2xl font-bold tracking-widest uppercase">
            <span className="text-white">Bhasha</span>
            <span className="text-neon-green"> -Verify</span>
          </h2>
        </div>

        <h1 className="text-3xl sm:text-5xl md:text-7xl font-bold mb-3 md:mb-4 tracking-tight text-white leading-tight">
          Is this message <span className="neon-text-green">safe?</span>
        </h1>

        <p className="text-gray-400 text-sm sm:text-lg md:text-xl mb-4 md:mb-6 max-w-2xl mx-auto px-2">
          Your Digital Bodyguard. Paste any SMS, WhatsApp text, email, or{' '}
          <span className="text-neon-green font-medium">upload a call recording</span>{' '}
          to detect scams using hybrid AI analysis.
        </p>

        <div className="flex justify-center mb-6 md:mb-10">
          <motion.button
            type="button"
            onClick={() => setWhatsappOpen(true)}
            whileHover={{ scale: 1.05 }}
            className="flex items-center gap-2 px-4 py-2 md:px-6 md:py-2.5 bg-[#25D366]/10 hover:bg-[#25D366]/20 text-[#25D366] rounded-full border border-[#25D366]/30 transition-all font-medium text-xs md:text-sm"
          >
            <span className="hidden sm:inline">Better on WhatsApp? Try the Bot</span>
            <span className="sm:hidden">WhatsApp Bot</span>
          </motion.button>
        </div>

        <WhatsAppBotModal
          isOpen={whatsappOpen}
          onClose={() => setWhatsappOpen(false)}
        />

        {/* ─── TAB NAVIGATION ─── */}
        <div className="flex items-center justify-center gap-0 mb-6 border-b border-gray-800 overflow-x-auto">
          {TABS.map((tab) => {
            const Icon = tab.icon;
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => {
                  setActiveTab(tab.id);
                  setError(null);
                  if (tab.id === 'history') {
                    fetchHistory(1);
                  }
                }}
                className={`relative flex items-center gap-1.5 px-3 sm:px-6 py-3 text-[11px] sm:text-sm font-semibold tracking-wider uppercase transition-colors duration-200 whitespace-nowrap ${
                  isActive
                    ? 'text-neon-green'
                    : 'text-gray-500 hover:text-gray-300'
                }`}
              >
                <Icon size={14} className="sm:w-4 sm:h-4" />
                <span className="hidden sm:inline">{tab.label}</span>
                <span className="sm:hidden">{tab.mobileLabel}</span>
                {isActive && (
                  <motion.div
                    layoutId="activeTabUnderline"
                    className="absolute bottom-0 left-0 right-0 h-[2px] bg-neon-green shadow-[0_0_8px_rgba(0,255,159,0.6)]"
                    transition={{ type: 'spring', stiffness: 400, damping: 30 }}
                  />
                )}
              </button>
            );
          })}
        </div>

        {/* ─── TAB CONTENT ─── */}
        <AnimatePresence mode="wait">
          {activeTab === 'text' && (
            <motion.div
              key="text-tab"
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -10 }}
              className="glow-border-wrap w-full mt-2"
            >
              <div className="glow-inner glass-panel p-2 flex flex-col items-center w-full">
                <textarea
                  aria-label="Message to analyze"
                  value={message}
                  onChange={(e) => setMessage(e.target.value)}
                  placeholder="e.g., URGENT: Your SBI account is blocked..."
                  className="w-full bg-transparent border-none outline-none resize-none text-white text-base md:text-lg p-4 md:p-6 min-h-[120px] md:min-h-[160px] placeholder-gray-600"
                />
                <div className="w-full flex justify-between items-center px-4 pb-4">
                  <span className="text-gray-500 text-xs md:text-sm">
                    {message.length} chars
                  </span>
                  <button
                    type="button"
                    onClick={handleAnalyzeText}
                    disabled={!message.trim()}
                    className="group flex items-center gap-2 bg-white text-dark px-4 py-2.5 md:px-6 md:py-3 rounded-full font-semibold hover:bg-neon-green transition-all text-sm md:text-base disabled:opacity-50"
                  >
                    Analyze <ArrowRight size={16} />
                  </button>
                </div>
              </div>
            </motion.div>
          )}

          {activeTab === 'audio' && (
            <motion.div
              key="audio-tab"
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -10 }}
              className="glow-border-wrap w-full mt-2"
            >
              <div className="glow-inner glass-panel p-4 md:p-8 flex flex-col items-center w-full gap-4 md:gap-6">
                {!audioFile ? (
                  <div
                    role="button"
                    tabIndex={0}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        document.getElementById('audio-upload')?.click();
                      }
                    }}
                    className="w-full border-2 border-dashed border-gray-700 rounded-xl p-6 md:p-10 flex flex-col items-center cursor-pointer hover:border-neon-green/50"
                    onClick={() => document.getElementById('audio-upload')?.click()}
                  >
                    <Upload size={32} className="text-neon-green mb-3" />
                    <p className="text-gray-300 font-medium text-sm md:text-base">
                      Tap to upload audio
                    </p>
                    <p className="text-gray-600 text-xs mt-1">
                      MP3, WAV, M4A, OGG, WEBM • Max 25MB
                    </p>
                  </div>
                ) : (
                  <div className="w-full bg-black/40 rounded-xl p-4 md:p-6 flex items-center justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <FileAudio size={24} className="text-neon-green shrink-0" />
                      <p className="text-white truncate text-sm md:text-base">
                        {audioFile.name}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={clearAudio}
                      className="text-gray-400 hover:text-red-500 shrink-0"
                    >
                      <X size={20} />
                    </button>
                  </div>
                )}
                <input
                  id="audio-upload"
                  type="file"
                  accept="audio/*"
                  className="hidden"
                  onChange={(e) => {
                    if (e.target.files?.[0]) setAudioFile(e.target.files[0]);
                  }}
                />
                <button
                  type="button"
                  onClick={handleAnalyzeAudio}
                  disabled={!audioFile}
                  className="bg-white text-dark px-5 py-2.5 md:px-6 md:py-3 rounded-full font-semibold hover:bg-neon-green transition-all text-sm md:text-base disabled:opacity-50"
                >
                  Transcribe & Analyze
                </button>
              </div>
            </motion.div>
          )}

          {activeTab === 'history' && (
            <motion.div
              key="history-tab"
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -10 }}
              className="glass-panel p-4 md:p-6 flex flex-col items-center w-full min-h-[200px] md:min-h-[300px]"
            >
              {loadingHistory ? (
                <p className="text-gray-500 py-10">Loading...</p>
              ) : history.length === 0 ? (
                <p className="text-gray-500 py-10">No scans yet</p>
              ) : (
                <>
                  <div className="w-full space-y-2 md:space-y-3 max-h-[400px] overflow-y-auto">
                    {history.map((item) => (
                      <div
                        key={item._id}
                        role="button"
                        tabIndex={0}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            navigate(`/result/${item._id}`, { state: { data: item } });
                          }
                        }}
                        className="bg-black/40 p-3 md:p-4 rounded-xl flex justify-between items-center gap-3 cursor-pointer hover:bg-black/60 transition-colors text-left"
                        onClick={() =>
                          navigate(`/result/${item._id}`, { state: { data: item } })
                        }
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2 mb-1">
                            <span
                              className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${riskBadgeClass(
                                item.detectionResult
                              )}`}
                            >
                              {item.detectionResult}
                            </span>
                            <span className="text-xs text-gray-500 font-mono">
                              {Math.round(item.riskScore ?? 0)}%
                            </span>
                            <span className="text-[10px] text-gray-600 uppercase">
                              {item.source}
                            </span>
                          </div>
                          <p className="text-gray-300 truncate text-sm">
                            {item.originalMessage}
                          </p>
                        </div>
                        <ArrowRight size={16} className="text-gray-600 shrink-0" />
                      </div>
                    ))}
                  </div>

                  {pagination.totalPages > 1 && (
                    <div className="w-full flex items-center justify-between pt-4 mt-3 border-t border-white/10 text-xs text-gray-400">
                      <button
                        type="button"
                        disabled={pagination.page <= 1}
                        onClick={() => fetchHistory(pagination.page - 1)}
                        className="flex items-center gap-1 px-3 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 disabled:opacity-40"
                      >
                        <ChevronLeft size={14} /> Prev
                      </button>
                      <span>
                        Page {pagination.page} of {pagination.totalPages} (
                        {pagination.total} scans)
                      </span>
                      <button
                        type="button"
                        disabled={pagination.page >= pagination.totalPages}
                        onClick={() => fetchHistory(pagination.page + 1)}
                        className="flex items-center gap-1 px-3 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 disabled:opacity-40"
                      >
                        Next <ChevronRight size={14} />
                      </button>
                    </div>
                  )}
                </>
              )}
            </motion.div>
          )}
        </AnimatePresence>

        {error && (
          <motion.div
            role="alert"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            className="mt-4 md:mt-6 text-neon-red font-medium text-left glass-panel p-3 md:p-4 border border-neon-red/30 text-sm"
          >
            {error}
          </motion.div>
        )}
      </motion.div>
    </div>
  );
}
