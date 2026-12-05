import mongoose from 'mongoose';

const experimentLogSchema = new mongoose.Schema(
  {
    experimentId: {
      type: String,
      required: true,
      trim: true,
      maxlength: 120,
    },
    runName: {
      type: String,
      default: '',
      trim: true,
      maxlength: 160,
    },
    detectionMethod: {
      type: String,
      enum: ['rule_based', 'ml', 'llm', 'rag', 'hybrid'],
      required: true,
    },
    modelVersion: {
      type: mongoose.Schema.Types.Mixed,
      required: true,
    },
    datasetVersion: {
      type: String,
      required: true,
      trim: true,
      maxlength: 120,
    },
    inputLanguage: {
      type: String,
      default: 'all',
      trim: true,
      maxlength: 32,
    },
    evaluationMetrics: {
      accuracy: { type: Number, min: 0, max: 1, default: null },
      precision: { type: Number, min: 0, max: 1, default: null },
      recall: { type: Number, min: 0, max: 1, default: null },
      macroF1: { type: Number, min: 0, max: 1, default: null },
      falsePositiveRate: { type: Number, min: 0, max: 1, default: null },
      rocAuc: { type: Number, min: 0, max: 1, default: null },
      confusionMatrix: { type: [[Number]], default: [] },
      languageBreakdown: { type: mongoose.Schema.Types.Mixed, default: {} },
      latencyMs: {
        p50: { type: Number, default: null },
        p95: { type: Number, default: null },
        mean: { type: Number, default: null },
      },
    },
    sampleCount: {
      type: Number,
      min: 0,
      default: 0,
    },
    recordedAt: {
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

experimentLogSchema.index({ experimentId: 1, recordedAt: -1 });
experimentLogSchema.index({ detectionMethod: 1, datasetVersion: 1 });

export const ExperimentLog = mongoose.model('ExperimentLog', experimentLogSchema);

