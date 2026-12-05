import React from 'react';
import { Bot, AlertTriangle, ShieldCheck, Zap, Info } from 'lucide-react';

export default function AIExplanation({ llmBreakdown }) {
  if (!llmBreakdown) return null;

  const isUnavailable = llmBreakdown.status !== 'completed' || !llmBreakdown.result;

  if (isUnavailable) {
    return (
      <div className="glass-panel p-6 border-l-4 border-l-neon-yellow flex flex-col gap-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-3">
            <Bot className="text-neon-yellow" size={28} />
            <h3 className="text-xl font-semibold text-white">AI Semantic Analysis</h3>
          </div>
          <span className="text-xs px-3 py-1 rounded-full bg-white/10 text-neon-yellow uppercase tracking-wider">
            Unavailable
          </span>
        </div>
        <div className="text-sm text-gray-300 bg-black/30 p-4 rounded-xl flex items-start gap-2">
          <Info size={16} className="text-neon-yellow shrink-0 mt-0.5" />
          <span>
            External LLM semantic analysis was unavailable for this scan. The risk verdict reflects operational rule and URL threat signals only.
          </span>
        </div>
      </div>
    );
  }

  const { provider, model, failoverUsed, latencyMs, result } = llmBreakdown;
  const isScam = result.intent === 'scam';
  const isSafe = result.intent === 'safe';

  return (
    <div
      className={`glass-panel p-6 border-l-4 flex flex-col gap-4 ${
        isScam
          ? 'border-l-neon-red'
          : isSafe
            ? 'border-l-neon-green'
            : 'border-l-neon-yellow'
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-3">
          <Bot
            className={
              isScam
                ? 'text-neon-red'
                : isSafe
                  ? 'text-neon-green'
                  : 'text-neon-yellow'
            }
            size={28}
          />
          <h3 className="text-xl font-semibold text-white">AI Semantic Analysis</h3>
        </div>

        <div className="flex items-center gap-2">
          {failoverUsed && (
            <span className="text-[10px] px-2.5 py-1 rounded-full bg-neon-yellow/15 text-neon-yellow uppercase tracking-wider font-semibold">
              Failover
            </span>
          )}
          <span className="text-xs px-3 py-1 rounded-full bg-white/10 text-gray-300 uppercase tracking-wider">
            {provider === 'gemini' ? 'Gemini' : provider === 'groq' ? 'Groq' : provider}
            {model ? ` • ${model}` : ''}
          </span>
        </div>
      </div>

      <div
        className={`text-lg leading-relaxed bg-black/30 p-4 rounded-xl ${
          isScam ? 'text-neon-red/90' : 'text-gray-300'
        }`}
      >
        <span className="italic">
          "{result.explanation || 'No explanation returned.'}"
        </span>
      </div>

      <div className="flex flex-wrap gap-3 mt-1">
        <div
          className={`flex items-center gap-2 px-4 py-2 rounded-full text-sm font-bold uppercase ${
            isScam
              ? 'bg-neon-red/15 text-neon-red'
              : isSafe
                ? 'bg-neon-green/15 text-neon-green'
                : 'bg-neon-yellow/15 text-neon-yellow'
          }`}
        >
          {isScam ? <AlertTriangle size={14} /> : <ShieldCheck size={14} />}
          {result.intent}
        </div>

        {result.urgency && (
          <div
            className={`flex items-center gap-2 px-4 py-2 rounded-full text-sm font-bold uppercase ${
              result.urgency === 'high'
                ? 'bg-neon-red/15 text-neon-red'
                : result.urgency === 'medium'
                  ? 'bg-neon-yellow/15 text-neon-yellow'
                  : 'bg-neon-green/15 text-neon-green'
            }`}
          >
            <Zap size={14} />
            Urgency: {result.urgency}
          </div>
        )}

        {result.sensitiveRequest && (
          <div className="flex items-center gap-2 px-4 py-2 rounded-full text-sm font-bold bg-neon-red/15 text-neon-red">
            <AlertTriangle size={14} />
            Requests Sensitive Info
          </div>
        )}

        {typeof latencyMs === 'number' && latencyMs > 0 && (
          <span className="text-xs text-gray-500 self-center ml-auto font-mono">
            {latencyMs} ms
          </span>
        )}
      </div>
    </div>
  );
}

