import path from 'node:path';
import { fileURLToPath } from 'node:url';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { loadEnv } from '../config/env.js';
import {
  connectDatabase,
  disconnectDatabase,
  redactMongoUriCredentials,
} from '../config/db.js';
import { User } from '../models/User.js';

export const ADMIN_PROVISION_CONFIRMATION = 'CONFIRM_PROVISION_ADMIN';

const adminProvisionSchema = z.object({
  email: z.string().trim().toLowerCase().email().max(180),
  fullName: z.string().trim().min(2).max(120),
  password: z
    .string()
    .min(12, 'ADMIN_PASSWORD must be at least 12 characters')
    .max(128)
    .refine(
      (v) => v === v.trim(),
      'ADMIN_PASSWORD must not have leading or trailing whitespace'
    )
    .refine(
      (v) => /[A-Za-z]/.test(v) && /[0-9]/.test(v),
      'ADMIN_PASSWORD must include at least one letter and one number'
    ),
});

function maskAdminEmail(email) {
  const idx = email.indexOf('@');
  if (idx <= 1) return '***';
  return `${email[0]}***${email[idx - 1]}@${email.slice(idx + 1)}`;
}

/**
 * Validates inputs and safely creates or promotes an administrator account.
 * Defaults to `dryRun: true`; writes require `dryRun: false` AND confirmation token.
 */
export async function provisionAdminAccount({
  email,
  fullName,
  password,
  bcryptCost = 12,
  dryRun = true,
  confirm = '',
} = {}) {
  if (!dryRun && confirm !== ADMIN_PROVISION_CONFIRMATION) {
    throw new Error(
      `Admin provisioning refused without confirmation token "${ADMIN_PROVISION_CONFIRMATION}"`
    );
  }

  const parsed = adminProvisionSchema.safeParse({ email, fullName, password });
  if (!parsed.success) {
    const details = parsed.error.issues
      .map((i) => `${i.path.join('.') || 'input'}: ${i.message}`)
      .join('; ');
    throw new Error(`Invalid admin provisioning parameters: ${details}`);
  }

  const { email: normalizedEmail, fullName: validName, password: validPassword } =
    parsed.data;

  const existing = await User.findOne({ email: normalizedEmail });
  const existingActiveAdminCount = await User.countDocuments({
    role: 'admin',
    accountStatus: 'active',
  });
  const isAlreadyActiveAdmin =
    existing?.role === 'admin' && existing.accountStatus === 'active';

  if (dryRun) {
    return {
      mode: 'dry-run',
      action: isAlreadyActiveAdmin
        ? 'already_admin'
        : existing
          ? 'would_promote_existing_user'
          : 'would_create_admin_user',
      emailMasked: maskAdminEmail(normalizedEmail),
      existingRole: existing ? existing.role : null,
      existingActiveAdminCount,
      wouldWrite: !isAlreadyActiveAdmin,
    };
  }

  if (isAlreadyActiveAdmin) {
    return {
      mode: 'execute',
      action: 'already_admin',
      userId: existing._id.toString(),
      emailMasked: maskAdminEmail(normalizedEmail),
      existingActiveAdminCount,
    };
  }

  if (existing) {
    existing.role = 'admin';
    existing.accountStatus = 'active';
    await existing.save();
    return {
      mode: 'execute',
      action: 'promoted_existing_user',
      userId: existing._id.toString(),
      emailMasked: maskAdminEmail(normalizedEmail),
      existingActiveAdminCount: existingActiveAdminCount + 1,
    };
  }

  const passwordHash = await bcrypt.hash(validPassword, bcryptCost);
  const created = await User.create({
    fullName: validName,
    email: normalizedEmail,
    passwordHash,
    role: 'admin',
    authProvider: 'local',
    accountStatus: 'active',
  });

  return {
    mode: 'execute',
    action: 'created_new_admin',
    userId: created._id.toString(),
    emailMasked: maskAdminEmail(normalizedEmail),
    existingActiveAdminCount: existingActiveAdminCount + 1,
  };
}

function parseCliArgs(argv) {
  const args = {
    execute: false,
    confirm: '',
  };
  for (const token of argv) {
    if (token === '--execute') args.execute = true;
    else if (token.startsWith('--confirm=')) args.confirm = token.slice('--confirm='.length);
  }
  return args;
}

async function runCli() {
  const args = parseCliArgs(process.argv.slice(2));
  const dryRun = !args.execute;

  const env = loadEnv();
  await connectDatabase(dryRun ? { ...env, isProduction: true } : env);

  try {
    const result = await provisionAdminAccount({
      email: process.env.ADMIN_EMAIL,
      fullName: process.env.ADMIN_NAME,
      password: process.env.ADMIN_PASSWORD,
      bcryptCost: env.BCRYPT_COST,
      dryRun,
      confirm: args.confirm,
    });
    console.log(JSON.stringify({ success: true, ...result }, null, 2));
  } finally {
    await disconnectDatabase();
  }
}

const isEntrypoint =
  process.argv[1] &&
  path.resolve(fileURLToPath(import.meta.url)) === path.resolve(process.argv[1]);

if (isEntrypoint) {
  runCli().catch((err) => {
    console.error(
      JSON.stringify({
        success: false,
        message: 'Admin provisioning failed',
        error: redactMongoUriCredentials(err.message),
      })
    );
    process.exit(1);
  });
}
