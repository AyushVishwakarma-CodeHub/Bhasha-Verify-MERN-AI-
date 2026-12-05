import { loadEnv } from './config/env.js';
import { connectDatabase, registerGracefulShutdown } from './config/db.js';
import { createApp } from './app.js';
import { logger } from './utils/logger.js';

async function startServer() {
  const env = loadEnv();
  await connectDatabase(env);

  const app = createApp(env);
  const server = app.listen(env.PORT, () => {
    logger.info('Bhasha-Verify API server started', {
      port: env.PORT,
      nodeEnv: env.NODE_ENV,
      geminiModel: env.GEMINI_MODEL,
      groqModel: env.GROQ_LLM_MODEL,
    });
  });

  registerGracefulShutdown(server);
}

startServer().catch((error) => {
  logger.error('Failed to start server', { error: error.message });
  process.exit(1);
});

