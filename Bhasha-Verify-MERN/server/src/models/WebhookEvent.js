import mongoose from 'mongoose';

const webhookEventSchema = new mongoose.Schema({
  messageSid: {
    type: String,
    required: true,
    unique: true,
    trim: true,
  },
  provider: {
    type: String,
    enum: ['twilio_whatsapp'],
    default: 'twilio_whatsapp',
    required: true,
  },
  status: {
    type: String,
    enum: ['accepted', 'processing', 'completed', 'failed'],
    default: 'accepted',
    required: true,
  },
  createdAt: {
    type: Date,
    default: Date.now,
    expires: 86400, // 24-hour automatic TTL cleanup
  },
});

export const WebhookEvent = mongoose.model('WebhookEvent', webhookEventSchema);

