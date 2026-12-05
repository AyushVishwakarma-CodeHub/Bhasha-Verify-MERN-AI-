import React, { useState, useEffect, useMemo } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import { motion, AnimatePresence } from 'framer-motion';
import {
  ShieldCheck,
  ShieldAlert,
  Mic,
  Globe,
  ArrowRight,
  CheckCircle,
  Lock,
  Activity,
  MessageSquare,
  Link2,
  Sparkles,
  Radar,
  Eye,
} from 'lucide-react';
import { useAuth } from '../context/useAuth';

const DEMO_SCENARIOS = [
  {
    id: 'hinglish-kyc',
    tabLabel: 'Hinglish KYC',
    language: 'Hinglish',
    verdict: 'SCAM',
    riskScore: 91,
    accent: 'red',
    message:
      'Aapka SBI KYC block ho jayega jaldi OTP [REDACTED] bhejo: http://sbi-kyc-help.tk',
    summary: 'Fake KYC urgency + unofficial domain + OTP theft detected.',
    signals: [
      'Sandboxed URL proof extracted fake credential form',
      'RAG matched official SBI KYC advisory contradiction',
    ],
    engines: ['Heuristics', 'LLM', 'URL Sandbox', 'RAG'],
  },
  {
    id: 'hindi-otp',
    tabLabel: 'Hindi OTP',
    language: 'Hindi',
    verdict: 'SCAM',
    riskScore: 89,
    accent: 'red',
    message:
      'तुरंत केवाईसी अपडेट करें अन्यथा आपका एसबीआई खाता बंद हो जाएगा, ओटीपी [REDACTED] भेजें।',
    summary: 'High-urgency Devanagari phishing pattern with OTP solicitation.',
    signals: [
      'PII automatically redacted (ओटीपी -> [REDACTED_SECRET])',
      'Matches bank impersonation and threat urgency tactics',
    ],
    engines: ['Heuristics', 'LLM', 'RAG'],
  },
  {
    id: 'bank-safe',
    tabLabel: '.bank.in Verified',
    language: 'English',
    verdict: 'SAFE',
    riskScore: 5,
    accent: 'green',
    message: 'Check official notice at https://www.hdfc.bank.in/',
    summary: 'Verified RBI .bank.in portal; 0 phishing forms detected in DOM.',
    signals: [
      'Isolated worker verified HTTPS + extracted title cleanly',
      'Matches official RBI .bank.in institutional domain',
    ],
    engines: ['Heuristics', 'LLM', 'URL Sandbox', 'RAG'],
  },
];

const FLOATING_SIGNALS = [
  { text: '"आपका KYC अपडेट करें..."', x: '4%', y: '18%', delay: 0 },
  { text: '"UPI PIN mat share karo"', x: '72%', y: '14%', delay: 1.4 },
  { text: 'OTP [REDACTED_SECRET]', x: '7%', y: '64%', delay: 2.8 },
  { text: 'onlinesbi.sbi.bank.in ✓', x: '75%', y: '72%', delay: 4.1 },
];

const ENGINE_FEATURES = [
  {
    title: 'Text & WhatsApp',
    description:
      'Scan SMS and WhatsApp forwards for fake bank alerts, urgency pressure, UPI collect traps, and OTP theft.',
    icon: MessageSquare,
    accentBg: 'bg-neon-green/10 group-hover:bg-neon-green',
    accentText: 'text-neon-green group-hover:text-dark',
    hoverBorder: 'hover:border-neon-green/50',
    tag: 'SMS / Chat',
  },
  {
    title: 'Audio Call Shield',
    description:
      'Upload call recordings. Transcribes multilingual speech and flags impersonation scripts while stripping OTP digits.',
    icon: Mic,
    accentBg: 'bg-blue-400/10 group-hover:bg-blue-400',
    accentText: 'text-blue-400 group-hover:text-dark',
    hoverBorder: 'hover:border-blue-400/50',
    tag: 'Whisper ASR',
  },
  {
    title: 'Hinglish & Hindi AI',
    description:
      'Built for mixed Hindi-English (Hinglish) and Devanagari messages where conventional English filters miss.',
    icon: Globe,
    accentBg: 'bg-purple-400/10 group-hover:bg-purple-400',
    accentText: 'text-purple-400 group-hover:text-dark',
    hoverBorder: 'hover:border-purple-400/50',
    tag: 'Multilingual',
  },
  {
    title: 'Isolated URL Proof',
    description:
      'Inspects links inside a secret-free worker with SSRF guards, content extraction, and sandboxed visual preview.',
    icon: Link2,
    accentBg: 'bg-neon-yellow/10 group-hover:bg-neon-yellow',
    accentText: 'text-neon-yellow group-hover:text-dark',
    hoverBorder: 'hover:border-neon-yellow/50',
    tag: 'SSRF-Guarded',
  },
];

const PIPELINE_STEPS = [
  {
    num: '1',
    title: 'Paste or Upload',
    desc: 'Submit any SMS, WhatsApp text, suspicious link, or call recording.',
  },
  {
    num: '2',
    title: 'Hybrid AI & URL Sandbox',
    desc: 'Runs multilingual heuristics, LLM reasoning, FAISS official advisories, and isolated URL inspection.',
  },
  {
    num: '3',
    title: 'Actionable Visual Proof',
    desc: 'Get a calibrated risk score, highlighted evidence, and sandboxed link proof without clicking unsafe URLs.',
  },
];

const Landing = () => {
  const navigate = useNavigate();
  const { isAuthenticated } = useAuth();
  const [activeDemoIdx, setActiveDemoIdx] = useState(0);
  const [autoCycle, setAutoCycle] = useState(true);

  useEffect(() => {
    if (!autoCycle) return undefined;
    const timer = setInterval(() => {
      setActiveDemoIdx((prev) => (prev + 1) % DEMO_SCENARIOS.length);
    }, 4500);
    return () => clearInterval(timer);
  }, [autoCycle]);

  const activeDemo = DEMO_SCENARIOS[activeDemoIdx];
  const isDemoScam = activeDemo.accent === 'red';

  const ambientParticles = useMemo(
    () =>
      Array.from({ length: 14 }, (_, i) => ({
        size: (i % 3) + 2,
        left: `${(i * 19 + 8) % 94}%`,
        top: `${(i * 23 + 10) % 86}%`,
        color: i % 3 === 0 ? '#00FF9F' : i % 3 === 1 ? '#3B82F6' : '#FFC857',
        duration: 4 + (i % 4),
        delay: (i * 0.4) % 4,
      })),
    []
  );

  const containerVariants = {
    hidden: { opacity: 0 },
    visible: {
      opacity: 1,
      transition: { staggerChildren: 0.14 },
    },
  };

  const itemVariants = {
    hidden: { opacity: 0, y: 24 },
    visible: {
      opacity: 1,
      y: 0,
      transition: { type: 'spring', stiffness: 120, damping: 18 },
    },
  };

  return (
    <div className="min-h-screen bg-dark text-white selection:bg-neon-green/30 selection:text-neon-green overflow-hidden relative">
      {/* --- ANIMATED BACKGROUND ATMOSPHERE --- */}
      <div className="fixed inset-0 pointer-events-none overflow-hidden z-0">
        <div
          className="absolute inset-0 opacity-[0.09]"
          style={{
            backgroundImage:
              'linear-gradient(to right, rgba(0,255,159,0.22) 1px, transparent 1px), linear-gradient(to bottom, rgba(0,255,159,0.16) 1px, transparent 1px)',
            backgroundSize: '64px 64px',
            maskImage:
              'radial-gradient(ellipse at center top, rgba(0,0,0,0.9) 10%, transparent 75%)',
            WebkitMaskImage:
              'radial-gradient(ellipse at center top, rgba(0,0,0,0.9) 10%, transparent 75%)',
          }}
        />
        <motion.div
          animate={{ scale: [1, 1.12, 1], opacity: [0.16, 0.28, 0.16] }}
          transition={{ duration: 9, repeat: Infinity, ease: 'easeInOut' }}
          className="absolute -top-32 left-1/4 w-[520px] h-[520px] rounded-full bg-neon-green/20 blur-[140px]"
        />
        <motion.div
          animate={{ scale: [1.08, 0.96, 1.08], opacity: [0.14, 0.24, 0.14] }}
          transition={{ duration: 11, repeat: Infinity, ease: 'easeInOut' }}
          className="absolute top-1/3 -right-24 w-[460px] h-[460px] rounded-full bg-blue-500/20 blur-[140px]"
        />
        {ambientParticles.map((p, idx) => (
          <motion.span
            key={idx}
            className="absolute rounded-full"
            style={{
              width: p.size,
              height: p.size,
              left: p.left,
              top: p.top,
              backgroundColor: p.color,
              boxShadow: `0 0 8px ${p.color}`,
            }}
            animate={{ y: [0, -28, 0], opacity: [0.15, 0.65, 0.15] }}
            transition={{
              duration: p.duration,
              repeat: Infinity,
              delay: p.delay,
              ease: 'easeInOut',
            }}
          />
        ))}
        {FLOATING_SIGNALS.map((sig, idx) => (
          <motion.div
            key={idx}
            className="hidden xl:block absolute px-3 py-1.5 rounded-lg border border-white/10 bg-white/[0.03] backdrop-blur-sm text-[11px] font-mono text-gray-400/70"
            style={{ left: sig.x, top: sig.y }}
            animate={{ y: [0, -14, 0], opacity: [0.25, 0.6, 0.25] }}
            transition={{
              duration: 6 + idx,
              repeat: Infinity,
              delay: sig.delay,
              ease: 'easeInOut',
            }}
          >
            {sig.text}
          </motion.div>
        ))}
      </div>

      {/* --- NAVIGATION --- */}
      <nav className="fixed top-0 left-0 right-0 z-[100] border-b border-white/10 bg-dark/70 backdrop-blur-xl">
        <div className="max-w-7xl mx-auto px-6 h-20 flex items-center justify-between">
          <Link to="/" className="flex items-center gap-2.5 group">
            <motion.div
              whileHover={{ rotate: 10, scale: 1.05 }}
              className="w-10 h-10 bg-neon-green rounded-xl flex items-center justify-center shadow-[0_0_20px_rgba(0,255,159,0.35)]"
            >
              <ShieldCheck className="text-dark" size={24} />
            </motion.div>
            <span className="text-xl font-bold tracking-tight">
              BHASHA <span className="text-neon-green">-VERIFY</span>
            </span>
          </Link>
          <div className="flex items-center gap-5 sm:gap-6">
            {isAuthenticated ? (
              <Link
                to="/scanner"
                className="px-5 py-2.5 bg-neon-green text-dark font-bold rounded-xl hover:bg-[#00D97E] transition-all flex items-center gap-2 group shadow-[0_0_24px_rgba(0,255,159,0.35)]"
              >
                Dashboard{' '}
                <ArrowRight
                  size={18}
                  className="group-hover:translate-x-1 transition-transform"
                />
              </Link>
            ) : (
              <>
                <Link
                  to="/auth"
                  className="text-gray-300 hover:text-white font-medium transition-colors"
                >
                  Login
                </Link>
                <Link
                  to="/auth"
                  className="px-5 py-2.5 bg-neon-green text-dark font-bold rounded-xl hover:bg-[#00D97E] hover:scale-[1.03] transition-all shadow-[0_0_24px_rgba(0,255,159,0.35)]"
                >
                  Get Started
                </Link>
              </>
            )}
          </div>
        </div>
      </nav>

      {/* --- HERO SECTION + LIVE THREAT SIMULATOR --- */}
      <section className="relative z-10 pt-32 pb-20 px-6">
        <div className="max-w-7xl mx-auto grid grid-cols-1 lg:grid-cols-12 gap-12 items-center">
          <motion.div
            className="lg:col-span-7 text-center lg:text-left"
            initial="hidden"
            animate="visible"
            variants={containerVariants}
          >
            <motion.div
              variants={itemVariants}
              className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full border border-neon-green/35 bg-neon-green/10 text-neon-green text-xs font-bold uppercase tracking-widest mb-7 shadow-[0_0_20px_rgba(0,255,159,0.15)]"
            >
              <span className="relative flex h-2.5 w-2.5">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-neon-green opacity-75" />
                <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-neon-green" />
              </span>
              AI-Powered Scam &amp; Link Shield
            </motion.div>

            <motion.h1
              variants={itemVariants}
              className="text-4xl sm:text-5xl xl:text-7xl font-extrabold mb-6 leading-[1.08] tracking-tight"
            >
              Stop Scams in Your <br />
              <span className="text-transparent bg-clip-text bg-gradient-to-r from-neon-green via-cyan-300 to-blue-400 animate-gradient-text">
                Regional Language
              </span>
            </motion.h1>

            <motion.p
              variants={itemVariants}
              className="text-gray-300/90 text-base sm:text-lg xl:text-xl mb-9 max-w-2xl mx-auto lg:mx-0 leading-relaxed"
            >
              Built for Hindi, Hinglish, and English messages. Inspect suspicious SMS,
              WhatsApp texts, call recordings, and sandboxed webpage links with official
              RBI &amp; bank advisory verification.
            </motion.p>

            <motion.div
              variants={itemVariants}
              className="flex flex-col sm:flex-row items-center justify-center lg:justify-start gap-4 mb-8"
            >
              <motion.button
                type="button"
                whileHover={{ scale: 1.03 }}
                whileTap={{ scale: 0.98 }}
                onClick={() => navigate(isAuthenticated ? '/scanner' : '/auth')}
                className="relative overflow-hidden w-full sm:w-auto px-8 py-4 bg-neon-green text-dark text-lg font-bold rounded-xl shadow-[0_0_32px_rgba(0,255,159,0.4)] flex items-center justify-center gap-2 group"
              >
                <span className="relative z-10 flex items-center gap-2">
                  Start Free Scan{' '}
                  <ArrowRight
                    size={20}
                    className="group-hover:translate-x-1 transition-transform"
                  />
                </span>
              </motion.button>
              <a
                href="#how-it-works"
                className="w-full sm:w-auto px-8 py-4 bg-white/5 border border-white/15 hover:bg-white/10 hover:border-white/30 text-white font-bold rounded-xl transition-all flex items-center justify-center gap-2"
              >
                <Radar size={18} className="text-neon-green" />
                How it Works
              </a>
            </motion.div>

            <motion.div
              variants={itemVariants}
              className="flex flex-wrap items-center justify-center lg:justify-start gap-2.5 text-xs text-gray-400"
            >
              {['English / हिन्दी / Hinglish', 'Auto PII Redaction', 'Isolated URL Proof', 'FAISS RBI Advisories'].map(
                (pill) => (
                  <span
                    key={pill}
                    className="px-3 py-1 rounded-full bg-white/[0.04] border border-white/10 font-mono text-[11px]"
                  >
                    {pill}
                  </span>
                )
              )}
            </motion.div>
          </motion.div>

          {/* Interactive Animated Live Detection Console */}
          <motion.div
            initial={{ opacity: 0, y: 28, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            transition={{ duration: 0.65, delay: 0.15 }}
            className="lg:col-span-5"
          >
            <div className="glow-border-wrap shadow-[0_0_50px_rgba(0,255,159,0.12)]">
              <div className="glow-inner relative overflow-hidden p-5 sm:p-6 bg-[#080b10]">
                {/* Animated Laser Scan Sweep */}
                <div className="auth-scan-line absolute left-0 right-0 h-[2px] bg-gradient-to-r from-transparent via-neon-green/60 to-transparent pointer-events-none z-20" />

                <div className="flex items-center justify-between gap-2 mb-4 pb-3 border-b border-white/10">
                  <div className="flex items-center gap-2">
                    <span className="w-2.5 h-2.5 rounded-full bg-red-500/80" />
                    <span className="w-2.5 h-2.5 rounded-full bg-yellow-400/80" />
                    <span className="w-2.5 h-2.5 rounded-full bg-green-400/80" />
                    <span className="ml-2 text-[11px] font-mono text-gray-400 uppercase tracking-wider">
                      Live Shield Preview
                    </span>
                  </div>
                  <span className="inline-flex items-center gap-1 text-[10px] font-mono px-2 py-0.5 rounded-full bg-neon-green/10 text-neon-green border border-neon-green/25">
                    <Sparkles size={10} /> Real-Time Pipeline
                  </span>
                </div>

                {/* Scenario Selector Pills */}
                <div className="flex flex-wrap gap-1.5 mb-4">
                  {DEMO_SCENARIOS.map((sc, idx) => (
                    <button
                      key={sc.id}
                      type="button"
                      onClick={() => {
                        setAutoCycle(false);
                        setActiveDemoIdx(idx);
                      }}
                      className={`text-[11px] font-mono px-2.5 py-1 rounded-lg border transition-all ${
                        idx === activeDemoIdx
                          ? 'bg-neon-green/15 border-neon-green/50 text-neon-green'
                          : 'bg-white/[0.03] border-white/10 text-gray-400 hover:text-white'
                      }`}
                    >
                      {sc.tabLabel}
                    </button>
                  ))}
                </div>

                <AnimatePresence mode="wait">
                  <motion.div
                    key={activeDemo.id}
                    initial={{ opacity: 0, y: 10 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -10 }}
                    transition={{ duration: 0.28 }}
                    className="space-y-4"
                  >
                    <div className="p-3.5 rounded-xl bg-black/60 border border-white/10 font-mono text-xs text-gray-200 leading-relaxed">
                      <span className="text-[10px] uppercase text-gray-500 block mb-1">
                        Detected Language: {activeDemo.language}
                      </span>
                      &ldquo;{activeDemo.message}&rdquo;
                    </div>

                    <div
                      className={`p-3.5 rounded-xl border ${
                        isDemoScam
                          ? 'bg-red-500/10 border-red-500/35'
                          : 'bg-neon-green/10 border-neon-green/35'
                      }`}
                    >
                      <div className="flex items-center justify-between mb-2">
                        <span
                          className={`inline-flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-wider ${
                            isDemoScam ? 'text-neon-red' : 'text-neon-green'
                          }`}
                        >
                          {isDemoScam ? <ShieldAlert size={15} /> : <ShieldCheck size={15} />}
                          {activeDemo.verdict}
                        </span>
                        <span className="font-mono text-xs font-bold text-white">
                          Risk Score: {activeDemo.riskScore}%
                        </span>
                      </div>

                      <div className="w-full h-2 rounded-full bg-black/60 overflow-hidden mb-2.5">
                        <motion.div
                          initial={{ width: 0 }}
                          animate={{ width: `${activeDemo.riskScore}%` }}
                          transition={{ duration: 0.6, ease: 'easeOut' }}
                          className={`h-full rounded-full ${
                            isDemoScam
                              ? 'bg-gradient-to-r from-orange-400 to-neon-red'
                              : 'bg-neon-green'
                          }`}
                        />
                      </div>

                      <p className="text-xs text-gray-200">{activeDemo.summary}</p>
                    </div>

                    <ul className="space-y-2 text-xs text-gray-300">
                      {activeDemo.signals.map((sig, sIdx) => (
                        <li key={sIdx} className="flex items-start gap-2">
                          <CheckCircle
                            size={14}
                            className={`shrink-0 mt-0.5 ${
                              isDemoScam ? 'text-neon-yellow' : 'text-neon-green'
                            }`}
                          />
                          <span>{sig}</span>
                        </li>
                      ))}
                    </ul>

                    <div className="flex flex-wrap gap-1.5 pt-2 border-t border-white/10">
                      {activeDemo.engines.map((eng) => (
                        <span
                          key={eng}
                          className="text-[10px] font-mono px-2 py-0.5 rounded bg-white/5 text-gray-400 border border-white/10"
                        >
                          {eng}
                        </span>
                      ))}
                    </div>
                  </motion.div>
                </AnimatePresence>
              </div>
            </div>
          </motion.div>
        </div>
      </section>

      {/* --- FEATURES GRID --- */}
      <section className="py-24 px-6 relative z-10 border-t border-white/10 bg-black/20">
        <div className="max-w-7xl mx-auto">
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true, amount: 0.25 }}
            transition={{ duration: 0.5 }}
            className="text-center mb-16"
          >
            <h2 className="text-3xl md:text-5xl font-bold mb-4">
              Protecting Every Interaction
            </h2>
            <p className="text-gray-400 max-w-2xl mx-auto">
              Global AI intelligence, localized for Indian users across text, voice, and
              sandboxed webpage previews.
            </p>
          </motion.div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6">
            {ENGINE_FEATURES.map((feat, idx) => {
              const Icon = feat.icon;
              return (
                <motion.div
                  key={feat.title}
                  initial={{ opacity: 0, y: 28 }}
                  whileInView={{ opacity: 1, y: 0 }}
                  viewport={{ once: true, amount: 0.2 }}
                  transition={{ duration: 0.45, delay: idx * 0.08 }}
                  whileHover={{ y: -8 }}
                  className={`p-7 rounded-3xl bg-white/[0.04] backdrop-blur-md border border-white/10 ${feat.hoverBorder} transition-all group flex flex-col`}
                >
                  <div className="flex items-center justify-between mb-6">
                    <div
                      className={`w-13 h-13 p-3 rounded-2xl flex items-center justify-center transition-colors ${feat.accentBg}`}
                    >
                      <Icon className={feat.accentText} size={26} />
                    </div>
                    <span className="text-[10px] font-mono uppercase tracking-wider px-2.5 py-1 rounded-full bg-white/5 border border-white/10 text-gray-400">
                      {feat.tag}
                    </span>
                  </div>
                  <h3 className="text-xl font-bold mb-3 text-white">{feat.title}</h3>
                  <p className="text-sm text-gray-400 leading-relaxed">
                    {feat.description}
                  </p>
                </motion.div>
              );
            })}
          </div>
        </div>
      </section>

      {/* --- HOW IT WORKS --- */}
      <section
        id="how-it-works"
        className="py-24 px-6 relative z-10 bg-white/[0.02] border-y border-white/10"
      >
        <div className="max-w-7xl mx-auto">
          <div className="flex flex-col lg:flex-row items-center gap-14">
            <motion.div
              initial={{ opacity: 0, x: -24 }}
              whileInView={{ opacity: 1, x: 0 }}
              viewport={{ once: true, amount: 0.2 }}
              transition={{ duration: 0.55 }}
              className="flex-1 w-full"
            >
              <span className="text-xs font-mono uppercase tracking-widest text-neon-green block mb-2">
                Three-Stage Pipeline
              </span>
              <h2 className="text-3xl md:text-4xl font-bold mb-8">Scan in Seconds</h2>

              <div className="space-y-7 relative before:content-[''] before:absolute before:left-4 before:top-4 before:bottom-4 before:w-[1px] before:bg-gradient-to-b before:from-neon-green/60 before:via-blue-400/40 before:to-transparent">
                {PIPELINE_STEPS.map((step, sIdx) => (
                  <motion.div
                    key={step.num}
                    initial={{ opacity: 0, x: -16 }}
                    whileInView={{ opacity: 1, x: 0 }}
                    viewport={{ once: true, amount: 0.2 }}
                    transition={{ delay: sIdx * 0.12 }}
                    className="flex gap-5 relative"
                  >
                    <div className="flex-shrink-0 w-8 h-8 rounded-full bg-neon-green text-dark flex items-center justify-center font-bold shadow-[0_0_16px_rgba(0,255,159,0.5)] z-10">
                      {step.num}
                    </div>
                    <div>
                      <h4 className="text-xl font-bold mb-1 text-white">{step.title}</h4>
                      <p className="text-gray-400 text-sm sm:text-base leading-relaxed">
                        {step.desc}
                      </p>
                    </div>
                  </motion.div>
                ))}
              </div>
            </motion.div>

            <motion.div
              initial={{ opacity: 0, x: 24 }}
              whileInView={{ opacity: 1, x: 0 }}
              viewport={{ once: true, amount: 0.2 }}
              transition={{ duration: 0.55 }}
              className="flex-1 w-full relative"
            >
              <div className="p-6 sm:p-8 rounded-3xl bg-gradient-to-br from-white/[0.08] to-black/60 border border-white/15 backdrop-blur-xl shadow-2xl space-y-4">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <div className="w-3 h-3 rounded-full bg-red-500" />
                    <div className="w-3 h-3 rounded-full bg-yellow-500" />
                    <div className="w-3 h-3 rounded-full bg-green-500" />
                  </div>
                  <span className="inline-flex items-center gap-1.5 text-[11px] font-mono text-blue-300 bg-blue-500/10 border border-blue-400/20 px-2.5 py-0.5 rounded-full">
                    <Eye size={12} /> Visual Proof &amp; Telemetry
                  </span>
                </div>

                <div className="p-4 bg-red-500/10 border border-red-500/30 rounded-xl">
                  <div className="flex items-center gap-2 text-red-400 font-bold text-sm mb-1.5">
                    <Activity size={16} className="animate-pulse" /> SCAM DETECTED
                  </div>
                  <p className="text-sm text-gray-200">
                    &ldquo;Urgent: Your SBI account is blocked. Click here to update KYC...&rdquo;
                  </p>
                </div>

                <div className="grid grid-cols-2 gap-2.5 text-xs font-mono">
                  {[
                    ['SSRF Guard', 'IP / DNS Pinned'],
                    ['HTML Sandbox', '0 Scripts Executed'],
                    ['PII Shield', 'OTP Redacted'],
                    ['Official RAG', 'RBI / SBI Advisories'],
                  ].map(([label, val]) => (
                    <div
                      key={label}
                      className="p-3 rounded-xl bg-black/50 border border-white/10"
                    >
                      <span className="text-gray-500 text-[10px] uppercase block">
                        {label}
                      </span>
                      <span className="text-neon-green font-semibold">{val}</span>
                    </div>
                  ))}
                </div>
              </div>
              <motion.div
                animate={{ scale: [1, 1.2, 1], opacity: [0.2, 0.45, 0.2] }}
                transition={{ duration: 5, repeat: Infinity }}
                className="absolute -top-8 -right-8 w-36 h-36 bg-neon-green/25 blur-3xl rounded-full pointer-events-none"
              />
            </motion.div>
          </div>
        </div>
      </section>

      {/* --- CTA SECTION --- */}
      <section className="py-28 px-6 relative z-10">
        <motion.div
          initial={{ opacity: 0, y: 24 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true, amount: 0.25 }}
          transition={{ duration: 0.55 }}
          className="max-w-5xl mx-auto rounded-[2.5rem] bg-gradient-to-br from-neon-green/20 via-black/70 to-blue-500/20 border border-white/15 p-10 md:p-20 text-center relative overflow-hidden shadow-2xl"
        >
          <motion.div
            animate={{ rotate: 360 }}
            transition={{ duration: 48, repeat: Infinity, ease: 'linear' }}
            className="absolute -top-10 -right-10 p-10 opacity-10 pointer-events-none"
          >
            <ShieldCheck size={220} className="text-neon-green" />
          </motion.div>
          <h2 className="text-4xl md:text-6xl font-extrabold mb-6 relative z-10">
            Ready to stay safe?
          </h2>
          <p className="text-gray-300 text-lg mb-10 max-w-xl mx-auto relative z-10">
            Stay protected against multilingual SMS, WhatsApp, voice scams, and deceptive
            links with sandboxed inspection.
          </p>
          <div className="flex flex-col sm:flex-row items-center justify-center gap-4 relative z-10">
            <motion.button
              type="button"
              whileHover={{ scale: 1.05 }}
              whileTap={{ scale: 0.97 }}
              onClick={() => navigate(isAuthenticated ? '/scanner' : '/auth')}
              className="w-full sm:w-auto px-10 py-4 bg-white text-dark text-xl font-bold rounded-2xl shadow-2xl"
            >
              {isAuthenticated ? 'Open Scanner' : 'Create Account'}
            </motion.button>
            <div className="flex items-center gap-2 text-gray-300 text-sm">
              <Lock size={17} className="text-neon-green" /> Secure &amp; Encrypted
            </div>
          </div>
        </motion.div>
      </section>

      {/* --- FOOTER --- */}
      <footer className="py-12 px-6 border-t border-white/10 relative z-10 bg-black/30">
        <div className="max-w-7xl mx-auto flex flex-col md:flex-row justify-between items-center gap-8">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 bg-neon-green rounded-lg flex items-center justify-center">
              <ShieldCheck className="text-dark" size={18} />
            </div>
            <span className="font-bold tracking-tight">BHASHA-VERIFY</span>
          </div>
          <div className="flex items-center gap-6 text-gray-400 text-sm">
            <span>© 2026 Bhasha-Verify.</span>
            <Link to="/privacy" className="hover:text-neon-green transition-colors">
              Privacy
            </Link>
            <Link to="/terms" className="hover:text-neon-green transition-colors">
              Terms
            </Link>
          </div>
          <Link
            to="/developer"
            className="text-gray-300 hover:text-neon-green transition-colors flex items-center gap-2 text-sm font-medium group"
          >
            <span>Know about Developer</span>
            <ArrowRight
              size={14}
              className="group-hover:translate-x-1 transition-transform"
            />
          </Link>
        </div>
      </footer>
    </div>
  );
};

export default Landing;
