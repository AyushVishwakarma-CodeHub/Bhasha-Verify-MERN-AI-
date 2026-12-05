import React, { useState, useMemo } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { ShieldAlert, Mail, Lock, User, ArrowRight } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { GoogleLogin } from '@react-oauth/google';
import { useAuth } from '../context/useAuth';
import WhatsAppBotModal from '../components/WhatsAppBotModal';

const FLOATING_SCAMS = [
  { text: '"आपका अकाउंट ब्लॉक हो गया है..."', x: '5%', y: '15%', delay: 0, color: 'rgba(255,77,77,0.12)' },
  { text: '"KYC update karo nahi to account band..."', x: '65%', y: '10%', delay: 1.5, color: 'rgba(255,77,77,0.1)' },
  { text: '"₹50,000 lottery jeet gaye! Click here..."', x: '10%', y: '75%', delay: 3, color: 'rgba(255,200,87,0.1)' },
  { text: '"OTP share karo verify karne ke liye..."', x: '70%', y: '80%', delay: 4.5, color: 'rgba(255,77,77,0.08)' },
  { text: '"Dear customer, your SBI card..."', x: '75%', y: '45%', delay: 2, color: 'rgba(255,200,87,0.08)' },
  { text: '"Police station se bol raha hoon..."', x: '3%', y: '50%', delay: 5, color: 'rgba(255,77,77,0.1)' },
];

export default function Auth() {
  const [isLogin, setIsLogin] = useState(true);
  const [formData, setFormData] = useState({ fullName: '', email: '', password: '' });
  const [consent, setConsent] = useState(false);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [whatsappOpen, setWhatsappOpen] = useState(false);
  const navigate = useNavigate();
  const { login, register, loginWithGoogle } = useAuth();

  const particles = useMemo(
    () =>
      Array.from({ length: 18 }, (_, i) => ({
        size: (i % 3) + 1.5,
        color: i % 3 === 0 ? '#00FF9F' : i % 3 === 1 ? '#3B82F6' : '#A855F7',
        left: `${(i * 19 + 7) % 100}%`,
        top: `${(i * 29 + 11) % 100}%`,
        yOffset: -(60 + ((i * 17) % 100)),
        duration: 4 + (i % 6),
        delay: (i * 0.45) % 8,
      })),
    []
  );

  const handleInputChange = (e) => {
    setFormData({ ...formData, [e.target.name]: e.target.value });
    setError('');
  };

  const handleGoogleSuccess = async (credentialResponse) => {
    if (!isLogin && !consent) {
      setError('You must agree to the Terms of Service & Privacy Policy to register.');
      return;
    }
    setLoading(true);
    setError('');
    try {
      await loginWithGoogle(credentialResponse.credential);
      navigate('/scanner');
    } catch (err) {
      setError(
        err.response?.data?.error?.message || 'Google authentication failed.'
      );
    } finally {
      setLoading(false);
    }
  };

  const handleGoogleError = () => setError('Failed to initialize Google Sign-In.');

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');

    if (!isLogin) {
      if (!consent) {
        setError('You must agree to the Terms of Service & Privacy Policy to register.');
        return;
      }
      if (formData.fullName.trim().length < 2) {
        setError('Please enter your full name (at least 2 characters).');
        return;
      }
      if (formData.password.length < 8) {
        setError('Password must be at least 8 characters long.');
        return;
      }
    }

    setLoading(true);
    try {
      if (isLogin) {
        await login({ email: formData.email, password: formData.password });
      } else {
        await register({
          fullName: formData.fullName.trim(),
          email: formData.email,
          password: formData.password,
        });
      }
      navigate('/scanner');
    } catch (err) {
      setError(
        err.response?.data?.error?.message ||
          'Authentication failed. Please check your credentials.'
      );
    } finally {
      setLoading(false);
    }
  };

  const hasGoogleClient = Boolean(import.meta.env.VITE_GOOGLE_CLIENT_ID);

  return (
    <div className="flex flex-col items-center justify-center min-h-screen px-4 py-8 relative overflow-hidden bg-[#030306]">
      {/* ═══ LAYER 1: 3D PERSPECTIVE GRID ═══ */}
      <div
        className="absolute bottom-0 left-0 right-0 h-[60%] overflow-hidden pointer-events-none"
        style={{ perspective: '400px' }}
      >
        <div
          className="w-full h-full"
          style={{
            backgroundImage: `
              linear-gradient(rgba(0,255,159,0.05) 1px, transparent 1px),
              linear-gradient(90deg, rgba(0,255,159,0.03) 1px, transparent 1px)
            `,
            backgroundSize: '60px 60px',
            transform: 'rotateX(65deg)',
            transformOrigin: 'center top',
            maskImage: 'linear-gradient(to top, rgba(0,0,0,0.6) 0%, transparent 70%)',
            WebkitMaskImage:
              'linear-gradient(to top, rgba(0,0,0,0.6) 0%, transparent 70%)',
          }}
        />
      </div>

      {/* ═══ LAYER 2: FLOATING SCAM MESSAGES ═══ */}
      {FLOATING_SCAMS.map((msg, i) => (
        <motion.div
          key={`msg-${i}`}
          className="absolute pointer-events-none px-3 py-2 rounded-lg border text-xs font-mono max-w-[200px] truncate"
          style={{
            left: msg.x,
            top: msg.y,
            background: msg.color,
            borderColor: msg.color,
            color: 'rgba(255,255,255,0.25)',
          }}
          animate={{
            y: [0, -15, 0],
            opacity: [0.3, 0.7, 0.3],
            scale: [0.95, 1, 0.95],
          }}
          transition={{
            duration: 5 + i,
            repeat: Infinity,
            delay: msg.delay,
            ease: 'easeInOut',
          }}
        >
          {msg.text}
        </motion.div>
      ))}

      {/* ═══ LAYER 3: CENTRAL SHIELD PULSE ═══ */}
      <motion.div
        className="absolute pointer-events-none"
        style={{ top: '50%', left: '50%', x: '-50%', y: '-50%' }}
        animate={{ scale: [1, 1.05, 1], opacity: [0.04, 0.08, 0.04] }}
        transition={{ duration: 4, repeat: Infinity, ease: 'easeInOut' }}
      >
        <svg width="400" height="400" viewBox="0 0 400 400" fill="none">
          <path
            d="M200 40L340 110V230C340 310 270 370 200 390C130 370 60 310 60 230V110L200 40Z"
            stroke="#00FF9F"
            strokeWidth="1.5"
            fill="rgba(0,255,159,0.02)"
          />
          <path
            d="M200 70L310 125V230C310 295 255 340 200 358C145 340 90 295 90 230V125L200 70Z"
            stroke="#00FF9F"
            strokeWidth="0.5"
            fill="none"
            opacity="0.3"
          />
          <motion.path
            d="M160 200L185 225L240 170"
            stroke="#00FF9F"
            strokeWidth="3"
            fill="none"
            strokeLinecap="round"
            strokeLinejoin="round"
            animate={{ pathLength: [0, 1, 1, 0], opacity: [0, 1, 1, 0] }}
            transition={{ duration: 4, repeat: Infinity, ease: 'easeInOut' }}
          />
        </svg>
      </motion.div>

      {/* ═══ LAYER 4: AURORA NEBULA ═══ */}
      <motion.div
        className="absolute top-[-20%] left-[-30%] w-[70%] h-[50%] rounded-full pointer-events-none"
        style={{
          background:
            'radial-gradient(ellipse, rgba(0,255,159,0.06) 0%, rgba(59,130,246,0.03) 40%, transparent 70%)',
          filter: 'blur(60px)',
        }}
        animate={{ x: [0, 80, 0], scale: [1, 1.15, 1], opacity: [0.4, 0.6, 0.4] }}
        transition={{ duration: 12, repeat: Infinity, ease: 'easeInOut' }}
      />

      {/* ═══ LAYER 5: FLOATING PARTICLES ═══ */}
      {particles.map((p, i) => (
        <motion.div
          key={`p-${i}`}
          className="absolute rounded-full pointer-events-none"
          style={{
            width: `${p.size}px`,
            height: `${p.size}px`,
            background: p.color,
            left: p.left,
            top: p.top,
          }}
          animate={{ y: [0, p.yOffset, 0], opacity: [0, 0.7, 0], scale: [0.5, 1.5, 0.5] }}
          transition={{
            duration: p.duration,
            repeat: Infinity,
            delay: p.delay,
            ease: 'easeInOut',
          }}
        />
      ))}

      {/* ═══ LAYER 6: ORBITING SECURITY RING ═══ */}
      <motion.div
        className="absolute w-[500px] h-[500px] rounded-full border border-neon-green/[0.06] pointer-events-none"
        style={{ top: '50%', left: '50%', x: '-50%', y: '-50%' }}
        animate={{ rotate: 360 }}
        transition={{ duration: 25, repeat: Infinity, ease: 'linear' }}
      >
        <div className="absolute top-0 left-1/2 -translate-x-1/2 -translate-y-1/2 w-2.5 h-2.5 bg-neon-green rounded-full shadow-[0_0_15px_rgba(0,255,159,0.8)]" />
      </motion.div>

      <motion.div
        initial={{ opacity: 0, scale: 0.95 }}
        animate={{ opacity: 1, scale: 1 }}
        className="w-full max-w-md z-10"
      >
        <div className="text-center mb-6 md:mb-8">
          <div className="flex items-center justify-center gap-2 md:gap-3 mb-2">
            <ShieldAlert className="text-neon-green" size={28} />
            <h1 className="text-2xl md:text-3xl font-bold bg-gradient-to-r from-neon-green to-blue-400 bg-clip-text text-transparent tracking-wide">
              Bhasha-Verify
            </h1>
          </div>
          <p className="text-gray-400 text-xs md:text-sm">Enterprise Scam Protection</p>
        </div>

        <div className="glass-panel p-5 sm:p-8 backdrop-blur-xl border border-white/10 rounded-2xl shadow-2xl relative">
          <div className="flex justify-between mb-6 md:mb-8 border-b border-gray-700 pb-3 md:pb-4">
            <button
              type="button"
              className={`w-1/2 text-center font-medium pb-2 transition-colors text-sm md:text-base ${
                isLogin
                  ? 'text-neon-green border-b-2 border-neon-green'
                  : 'text-gray-500'
              }`}
              onClick={() => {
                setIsLogin(true);
                setError('');
              }}
            >
              Sign In
            </button>
            <button
              type="button"
              className={`w-1/2 text-center font-medium pb-2 transition-colors text-sm md:text-base ${
                !isLogin
                  ? 'text-neon-green border-b-2 border-neon-green'
                  : 'text-gray-500'
              }`}
              onClick={() => {
                setIsLogin(false);
                setError('');
              }}
            >
              Register
            </button>
          </div>

          <form onSubmit={handleSubmit} className="flex flex-col gap-4 md:gap-5">
            <AnimatePresence mode="wait">
              {!isLogin && (
                <motion.div
                  initial={{ opacity: 0, height: 0 }}
                  animate={{ opacity: 1, height: 'auto' }}
                  exit={{ opacity: 0, height: 0 }}
                  className="relative"
                >
                  <label
                    htmlFor="fullName"
                    className="text-xs md:text-sm text-gray-400 mb-1 block"
                  >
                    Full Name
                  </label>
                  <div className="relative">
                    <User
                      className="absolute left-3 top-1/2 transform -translate-y-1/2 text-gray-500"
                      size={16}
                    />
                    <input
                      id="fullName"
                      type="text"
                      name="fullName"
                      placeholder="Your Name"
                      value={formData.fullName}
                      onChange={handleInputChange}
                      className="w-full bg-black/50 border border-gray-700 rounded-lg py-2.5 md:py-3 px-9 md:px-10 text-white text-sm md:text-base placeholder-gray-600 focus:outline-none focus:border-neon-green transition-colors"
                      required={!isLogin}
                    />
                  </div>
                </motion.div>
              )}
            </AnimatePresence>

            <div>
              <label
                htmlFor="email"
                className="text-xs md:text-sm text-gray-400 mb-1 block"
              >
                Email
              </label>
              <div className="relative">
                <Mail
                  className="absolute left-3 top-1/2 transform -translate-y-1/2 text-gray-500"
                  size={16}
                />
                <input
                  id="email"
                  type="email"
                  name="email"
                  placeholder="you@company.com"
                  value={formData.email}
                  onChange={handleInputChange}
                  className="w-full bg-black/50 border border-gray-700 rounded-lg py-2.5 md:py-3 px-9 md:px-10 text-white text-sm md:text-base placeholder-gray-600 focus:outline-none focus:border-neon-green transition-colors"
                  required
                />
              </div>
            </div>

            <div>
              <label
                htmlFor="password"
                className="text-xs md:text-sm text-gray-400 mb-1 block"
              >
                Password
              </label>
              <div className="relative">
                <Lock
                  className="absolute left-3 top-1/2 transform -translate-y-1/2 text-gray-500"
                  size={16}
                />
                <input
                  id="password"
                  type="password"
                  name="password"
                  placeholder="••••••••"
                  value={formData.password}
                  onChange={handleInputChange}
                  className="w-full bg-black/50 border border-gray-700 rounded-lg py-2.5 md:py-3 px-9 md:px-10 text-white text-sm md:text-base placeholder-gray-600 focus:outline-none focus:border-neon-green transition-colors"
                  required
                />
              </div>
            </div>

            <AnimatePresence mode="wait">
              {!isLogin && (
                <motion.div
                  initial={{ opacity: 0, height: 0 }}
                  animate={{ opacity: 1, height: 'auto' }}
                  exit={{ opacity: 0, height: 0 }}
                  className="flex items-start gap-2 mt-2"
                >
                  <input
                    type="checkbox"
                    id="consent"
                    checked={consent}
                    onChange={(e) => setConsent(e.target.checked)}
                    className="mt-1 bg-black border-gray-700 rounded text-neon-green focus:ring-neon-green focus:ring-offset-gray-900"
                  />
                  <label htmlFor="consent" className="text-xs text-gray-400 leading-tight">
                    I agree to the{' '}
                    <a
                      href="/terms"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-neon-green hover:underline"
                    >
                      Terms of Service
                    </a>{' '}
                    and acknowledge the{' '}
                    <a
                      href="/privacy"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-neon-green hover:underline"
                    >
                      Privacy Policy
                    </a>
                    .
                  </label>
                </motion.div>
              )}
            </AnimatePresence>

            {error && (
              <div
                role="alert"
                className="text-red-400 p-2.5 md:p-3 rounded text-xs md:text-sm text-center bg-red-500/10 border border-red-500/50"
              >
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={loading}
              className="w-full bg-neon-green text-black font-bold py-2.5 md:py-3 rounded-lg hover:bg-[#00e68f] transition-all flex items-center justify-center gap-2 text-sm md:text-base disabled:opacity-50"
            >
              {loading
                ? 'Authenticating...'
                : isLogin
                  ? 'Access Scanner'
                  : 'Create Account'}
              {!loading && <ArrowRight size={16} />}
            </button>
          </form>

          {hasGoogleClient && (
            <>
              <div className="mt-6 md:mt-8 flex items-center gap-3 md:gap-4">
                <div className="flex-1 h-px bg-gray-700" />
                <span className="text-gray-500 text-xs md:text-sm">OR</span>
                <div className="flex-1 h-px bg-gray-700" />
              </div>

              <div className="mt-4 md:mt-6 flex justify-center w-full relative z-10">
                <GoogleLogin
                  onSuccess={handleGoogleSuccess}
                  onError={handleGoogleError}
                  theme="filled_black"
                  shape="pill"
                  width="100%"
                />
              </div>
            </>
          )}

          <div className="mt-4 md:mt-6 flex flex-col items-center">
            <motion.button
              type="button"
              onClick={() => setWhatsappOpen(true)}
              whileHover={{ scale: 1.05 }}
              className="flex items-center gap-2 text-[#25D366] text-xs md:text-sm font-semibold"
            >
              <svg className="w-4 h-4 md:w-5 md:h-5 fill-current" viewBox="0 0 24 24">
                <path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.414 0 0 5.414 0 12.05c0 2.123.553 4.197 1.603 6.034L0 24l6.135-1.608a11.745 11.745 0 005.91 1.558h.005c6.632 0 12.05-5.414 12.05-12.05 0-3.217-1.252-6.242-3.525-8.514" />
              </svg>
              Prefer WhatsApp? Try the Bot
            </motion.button>
          </div>
        </div>
      </motion.div>

      <WhatsAppBotModal
        isOpen={whatsappOpen}
        onClose={() => setWhatsappOpen(false)}
      />
    </div>
  );
}
