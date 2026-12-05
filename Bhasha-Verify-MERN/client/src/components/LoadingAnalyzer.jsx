import React, { useState, useEffect } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { FileSearch, BrainCircuit, ShieldCheck } from 'lucide-react';

const steps = [
  { id: 1, icon: FileSearch, text: 'Checking heuristics, links & keywords...' },
  { id: 2, icon: BrainCircuit, text: 'Running AI semantic & threat intelligence...' },
  { id: 3, icon: ShieldCheck, text: 'Verifying institutional context & scoring...' },
];

export default function LoadingAnalyzer() {
  const [currentStep, setCurrentStep] = useState(0);

  useEffect(() => {
    const timer1 = setTimeout(() => setCurrentStep(1), 600);
    const timer2 = setTimeout(() => setCurrentStep(2), 1200);
    return () => {
      clearTimeout(timer1);
      clearTimeout(timer2);
    };
  }, []);

  const ActiveIcon = steps[currentStep].icon;

  return (
    <div className="flex flex-col items-center justify-center min-h-screen bg-dark">
      <div className="glass-panel p-10 flex flex-col items-center text-center">
        <div className="relative w-24 h-24 mb-6">
          <motion.div
            className="absolute inset-0 border-t-4 border-neon-green rounded-full"
            animate={{ rotate: 360 }}
            transition={{ repeat: Infinity, duration: 1, ease: 'linear' }}
          />
          <div className="absolute inset-0 flex items-center justify-center">
            <ActiveIcon size={32} className="text-neon-green" />
          </div>
        </div>

        <AnimatePresence mode="wait">
          <motion.div
            key={currentStep}
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -10 }}
            transition={{ duration: 0.3 }}
            className="text-xl font-medium text-white"
          >
            {steps[currentStep].text}
          </motion.div>
        </AnimatePresence>
      </div>
    </div>
  );
}

