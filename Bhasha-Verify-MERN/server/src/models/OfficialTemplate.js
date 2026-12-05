import mongoose from 'mongoose';

const officialTemplateSchema = new mongoose.Schema(
  {
    sourceOrganization: {
      type: String,
      required: true,
      trim: true,
      maxlength: 100,
    },
    category: {
      type: String,
      enum: ['alert', 'otp', 'kyc_advisory', 'tax_notice', 'upi_advisory', 'other'],
      required: true,
    },
    language: {
      type: String,
      default: 'en',
      trim: true,
      maxlength: 32,
    },
    content: {
      type: String,
      required: true,
      maxlength: 5000,
    },
    officialDomains: {
      type: [String],
      default: [],
    },
    sourceUrl: {
      type: String,
      required: true,
      trim: true,
    },
    verifiedAt: {
      type: Date,
      default: Date.now,
      required: true,
    },
    verifiedBy: {
      type: String,
      default: 'system',
      trim: true,
    },
    isActive: {
      type: Boolean,
      default: true,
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

officialTemplateSchema.index({ sourceOrganization: 1, category: 1 });
officialTemplateSchema.index({ isActive: 1, language: 1 });

export const OfficialTemplate = mongoose.model('OfficialTemplate', officialTemplateSchema);

