import { loadEnv } from '../config/env.js';
import {
  connectDatabase,
  disconnectDatabase,
  redactMongoUriCredentials,
} from '../config/db.js';
import {
  initializeFreshDatabaseSchema,
  inspectApplicationDatabaseState,
} from '../config/initDatabase.js';

export const INIT_CONFIRMATION_TOKEN = 'CONFIRM_FRESH_ATLAS_INIT';

function parseArgs(argv) {
  const args = {
    apply: false,
    confirm: '',
  };
  for (const token of argv) {
    if (token === '--apply') args.apply = true;
    else if (token.startsWith('--confirm=')) args.confirm = token.slice('--confirm='.length);
  }
  return args;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.apply && args.confirm !== INIT_CONFIRMATION_TOKEN) {
    console.error(
      `Refusing schema initialization without --apply and --confirm=${INIT_CONFIRMATION_TOKEN}`
    );
    process.exit(1);
  }

  const env = loadEnv(process.env);
  // Force autoIndex=false during connection so inspection never writes implicitly
  await connectDatabase({ ...env, isProduction: true });

  try {
    if (!args.apply) {
      const state = await inspectApplicationDatabaseState();
      console.log(
        JSON.stringify(
          {
            mode: 'inspect-only',
            state,
          },
          null,
          2
        )
      );
      return;
    }

    const initialized = await initializeFreshDatabaseSchema();
    const verifiedState = await inspectApplicationDatabaseState();
    console.log(
      JSON.stringify(
        {
          mode: 'initialized',
          initialized,
          verifiedState,
        },
        null,
        2
      )
    );
  } finally {
    await disconnectDatabase();
  }
}

main().catch((err) => {
  console.error(
    JSON.stringify({
      success: false,
      message: 'Atlas database initialization failed',
      error: redactMongoUriCredentials(err.message),
    })
  );
  process.exit(1);
});

