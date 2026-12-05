import React from 'react';
import { motion } from 'framer-motion';
import { ShieldAlert, ArrowLeft } from 'lucide-react';
import { useNavigate } from 'react-router-dom';

export default function Privacy() {
  const navigate = useNavigate();

  return (
    <div className="min-h-screen p-4 md:p-8 lg:p-16 max-w-4xl mx-auto bg-dark">
      <button
        type="button"
        onClick={() => navigate(-1)}
        className="flex items-center gap-2 text-gray-400 hover:text-white transition-colors text-sm mb-8"
      >
        <ArrowLeft size={18} /> Back
      </button>

      <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }}>
        <div className="flex items-center gap-3 mb-6">
          <ShieldAlert className="text-neon-green" size={32} />
          <h1 className="text-3xl md:text-4xl font-bold text-white">Privacy Policy</h1>
        </div>
        <p className="text-gray-500 text-sm mb-8">Last Updated: December 1, 2026</p>

        <div className="space-y-8 text-gray-300 leading-relaxed text-sm md:text-base">
          <section>
            <h2 className="text-xl font-semibold text-white mb-3">1. Introduction</h2>
            <p>
              Bhasha-Verify ("we", "us", "our") is an AI-powered scam detection
              platform. We are committed to protecting the privacy and security of
              our users.
            </p>
          </section>

          <section>
            <h2 className="text-xl font-semibold text-white mb-3">
              2. Information We Collect
            </h2>
            <ul className="list-disc list-inside space-y-2 ml-2">
              <li>
                <strong className="text-white">Account Information:</strong> Name,
                email address, and bcrypt-hashed password (never stored in plain
                text).
              </li>
              <li>
                <strong className="text-white">Scan Data:</strong> Submitted text or
                transcribed audio is analyzed to produce risk verdicts. Common
                sensitive identifiers (OTPs, Aadhaar, card digits, phone numbers)
                are redacted before database storage by default.
              </li>
              <li>
                <strong className="text-white">Audio Files:</strong> Uploaded audio
                recordings are deleted immediately after transcription.
              </li>
            </ul>
          </section>

          <section>
            <h2 className="text-xl font-semibold text-white mb-3">
              3. Third-Party Analysis
            </h2>
            <p>
              We do not sell personal information. For semantic reasoning, scan text
              may be processed via encrypted APIs (Google Gemini and Groq); free-tier
              AI API calls are subject to provider policies.
            </p>
          </section>

          <section>
            <h2 className="text-xl font-semibold text-white mb-3">
              4. Your Rights (DPDP Act, 2023)
            </h2>
            <p>
              You may submit an account deletion request at any time from your
              Analytics dashboard. Requests are tracked separately and processed
              within 72 hours.
            </p>
          </section>

          <section>
            <h2 className="text-xl font-semibold text-white mb-3">5. Contact</h2>
            <p>
              Contact:{' '}
              <a
                href="mailto:ayushvishwakarmadto29@gmail.com"
                className="text-neon-green hover:underline"
              >
                ayushvishwakarmadto29@gmail.com
              </a>
            </p>
          </section>
        </div>
      </motion.div>
    </div>
  );
}

