import mongoose from 'mongoose';

const scanSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    source: {
      type: String,
      enum: ['text', 'audio', 'whatsapp_text', 'whatsapp_audio'],
      default: 'text',
      required: true,
    },
    originalMessage: {
      type: String,
      required: true,
      maxlength: 4000,
    },
    messageHash: {
      type: String,
      default: null,
      index: true,
    },
    piiRedacted: {
      type: Boolean,
      default: true,
    },
    transcription: {
      type: String,
      default: null,
      maxlength: 4000,
    },
    detectedLanguage: {
      type: String,
      default: 'unknown',
      trim: true,
      maxlength: 32,
    },
    detectionResult: {
      type: String,
      enum: ['Scam', 'Suspicious', 'Safe'],
      required: true,
    },
    riskScore: {
      type: Number,
      required: true,
      min: 0,
      max: 100,
    },
    explanations: {
      type: [String],
      default: [],
    },
    engineBreakdown: {
      heuristic: { type: mongoose.Schema.Types.Mixed, default: null },
      ml: { type: mongoose.Schema.Types.Mixed, default: null },
      llm: { type: mongoose.Schema.Types.Mixed, default: null },
      rag: { type: mongoose.Schema.Types.Mixed, default: null },
      fusionWeights: { type: mongoose.Schema.Types.Mixed, default: null },
      operationalEngines: { type: [String], default: [] },
      unavailableEngines: { type: [String], default: [] },
    },
    urlAnalysis: {
      type: [
        {
          url: { type: String, required: true },
          resolvedUrl: { type: String, default: null },
          domain: { type: String, default: null },
          reputationStatus: {
            type: String,
            enum: ['unverified', 'suspicious', 'malicious', 'unknown', 'error'],
            default: 'unverified',
          },
          fetchStatus: {
            type: String,
            enum: ['retrieved', 'partial', 'unavailable', 'blocked'],
            default: 'unavailable',
          },
          redirectChain: { type: [String], default: [] },
          webpage: { type: mongoose.Schema.Types.Mixed, default: null },
          providers: { type: mongoose.Schema.Types.Mixed, default: {} },
          riskSignals: { type: [String], default: [] },
        },
      ],
      default: [],
    },
    telemetry: {
      totalMs: { type: Number, default: 0 },
      perEngineMs: { type: mongoose.Schema.Types.Mixed, default: {} },
      modelVersions: { type: mongoose.Schema.Types.Mixed, default: {} },
    },
    scannedAt: {
      type: Date,
      default: Date.now,
      required: true,
    },
  },
  {
    timestamps: true,
    toJSON: {
      transform(_doc, ret) {
        delete ret.__v;
        return ret;
      },
    },
  }
);

scanSchema.index({ userId: 1, scannedAt: -1 });
scanSchema.index({ detectionResult: 1, scannedAt: -1 });
scanSchema.index({ source: 1, scannedAt: -1 });

export const Scan = mongoose.model('Scan', scanSchema);

