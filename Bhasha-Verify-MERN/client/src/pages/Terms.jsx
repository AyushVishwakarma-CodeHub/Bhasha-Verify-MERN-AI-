import React from 'react';
import { motion } from 'framer-motion';
import { ShieldAlert, ArrowLeft } from 'lucide-react';
import { useNavigate } from 'react-router-dom';

export default function Terms() {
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
          <h1 className="text-3xl md:text-4xl font-bold text-white">
            Terms of Service
          </h1>
        </div>
        <p className="text-gray-500 text-sm mb-8">Last Updated: December 1, 2026</p>

        <div className="space-y-8 text-gray-300 leading-relaxed text-sm md:text-base">
          <section>
            <h2 className="text-xl font-semibold text-white mb-3">
              1. Acceptance of Terms
            </h2>
            <p>
              By accessing or using Bhasha-Verify, you agree to be bound by these
              Terms of Service.
            </p>
          </section>

          <section>
            <h2 className="text-xl font-semibold text-white mb-3">
              2. Informational Nature
            </h2>
            <p>
              Analysis outputs are generated using rule-based heuristics, URL
              reputation feeds, and AI models for security awareness and research.
              Results are not guaranteed to be 100% accurate and do not constitute
              legal or financial advice. Absence of a threat listing does not certify
              a URL or message as safe.
            </p>
          </section>

          <section>
            <h2 className="text-xl font-semibold text-white mb-3">
              3. User Responsibilities
            </h2>
            <ul className="list-disc list-inside space-y-2 ml-2">
              <li>Do not submit classified or unauthorized confidential data.</li>
              <li>Do not attempt to abuse, bypass, or disrupt platform APIs.</li>
            </ul>
          </section>

          <section>
            <h2 className="text-xl font-semibold text-white mb-3">4. Contact</h2>
            <p>
              Questions:{' '}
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

