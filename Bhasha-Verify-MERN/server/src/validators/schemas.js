import { z } from 'zod';

export const registerSchema = z
  .object({
    fullName: z
      .string({ required_error: 'Full name is required' })
      .trim()
      .min(2, 'Full name must be at least 2 characters')
      .max(120, 'Full name must not exceed 120 characters'),
    email: z
      .string({ required_error: 'Email is required' })
      .trim()
      .email('Invalid email address')
      .max(180),
    password: z
      .string({ required_error: 'Password is required' })
      .min(8, 'Password must be at least 8 characters')
      .max(128, 'Password must not exceed 128 characters'),
  })
  .strict();

export const loginSchema = z
  .object({
    email: z
      .string({ required_error: 'Email is required' })
      .trim()
      .email('Invalid email address')
      .max(180),
    password: z
      .string({ required_error: 'Password is required' })
      .min(1, 'Password is required')
      .max(128),
  })
  .strict();

export const googleAuthSchema = z
  .object({
    idToken: z
      .string({ required_error: 'Google ID token is required' })
      .min(10, 'Invalid Google ID token')
      .max(4096),
  })
  .strict();

export const requestDeleteSchema = z
  .object({
    reason: z.string().trim().max(500).optional(),
  })
  .strict();

export const deleteUserSchema = z
  .object({
    userId: z
      .string({ required_error: 'userId is required' })
      .regex(/^[a-f\d]{24}$/i, 'Invalid userId format'),
  })
  .strict();

export const deletionRequestsQuerySchema = z
  .object({
    status: z.enum(['pending', 'completed', 'rejected']).optional(),
  })
  .strict();

export const scanTextSchema = z
  .object({
    message: z
      .string({ required_error: 'Message is required' })
      .trim()
      .min(1, 'Message cannot be empty')
      .max(4000, 'Message must not exceed 4000 characters'),
    useLite: z.boolean().optional(),
  })
  .strict();

export const scanHistoryQuerySchema = z
  .object({
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(20),
    riskLevel: z.enum(['Scam', 'Suspicious', 'Safe']).optional(),
    source: z
      .enum(['text', 'audio', 'whatsapp_text', 'whatsapp_audio'])
      .optional(),
  })
  .strict();

export const analyticsQuerySchema = z
  .object({
    scope: z.enum(['personal', 'global']).default('personal'),
  })
  .strict();

const optionalNonEmptyString = (schema) =>
  z.preprocess((val) => {
    if (typeof val === 'string' && val.trim() === '') return undefined;
    return val;
  }, schema.optional());

export const twilioWebhookSchema = z
  .object({
    MessageSid: z.string().trim().min(5).max(128),
    From: z.string().trim().min(5).max(64),
    To: optionalNonEmptyString(z.string().trim().max(64)),
    Body: z.string().max(4000).optional(),
    NumMedia: z.coerce.number().int().min(0).max(10).default(0),
    MediaUrl0: optionalNonEmptyString(z.string().url()),
    MediaContentType0: optionalNonEmptyString(z.string().max(128)),
  })
  .passthrough();

