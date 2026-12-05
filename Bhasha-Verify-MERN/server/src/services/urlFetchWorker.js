import { secureFetchWebpage } from './urlFetchCore.js';

/**
 * Secret-isolated URL Fetch Worker entrypoint.
 * Executed as a scrubbed-environment subprocess (no MONGODB_URI, JWT secrets, or LLM keys).
 */
async function main() {
  const chunks = [];
  for await (const chunk of process.stdin) {
    chunks.push(chunk);
  }

  let payload;
  try {
    payload = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    process.stdout.write(
      JSON.stringify({
        fetchStatus: 'unavailable',
        errorCode: 'INVALID_WORKER_INPUT',
        errorMessage: 'Invalid URL fetch worker payload',
      })
    );
    process.exitCode = 0;
    return;
  }

  const maxRedirects = Number(process.env.URL_FETCH_MAX_REDIRECTS || payload.maxRedirects || 3);
  const timeoutMs = Number(process.env.URL_FETCH_TIMEOUT_MS || payload.timeoutMs || 5000);
  const maxBytes = Number(process.env.URL_FETCH_MAX_BYTES || payload.maxBytes || 524288);
  const maxTextChars = Number(process.env.URL_FETCH_MAX_TEXT_CHARS || payload.maxTextChars || 2500);
  const captureScreenshot =
    String(process.env.URL_SCREENSHOT_ENABLED ?? payload.captureScreenshot ?? 'false') === 'true';
  const screenshotTimeoutMs = Number(
    process.env.URL_SCREENSHOT_TIMEOUT_MS || payload.screenshotTimeoutMs || 8000
  );
  const screenshotMaxBytes = Number(
    process.env.URL_SCREENSHOT_MAX_BYTES || payload.screenshotMaxBytes || 786432
  );

  const result = await secureFetchWebpage(payload.url, {
    maxRedirects: Number.isFinite(maxRedirects) ? Math.min(Math.max(0, maxRedirects), 5) : 3,
    timeoutMs: Number.isFinite(timeoutMs) ? Math.min(Math.max(500, timeoutMs), 15000) : 5000,
    maxBytes: Number.isFinite(maxBytes) ? Math.min(Math.max(1024, maxBytes), 2097152) : 524288,
    maxTextChars: Number.isFinite(maxTextChars) ? Math.min(Math.max(200, maxTextChars), 10000) : 2500,
    captureScreenshot,
    screenshotTimeoutMs: Number.isFinite(screenshotTimeoutMs)
      ? Math.min(Math.max(1000, screenshotTimeoutMs), 15000)
      : 8000,
    screenshotMaxBytes: Number.isFinite(screenshotMaxBytes)
      ? Math.min(Math.max(16384, screenshotMaxBytes), 1572864)
      : 786432,
  });

  process.stdout.write(JSON.stringify(result));
}

main().catch((err) => {
  process.stdout.write(
    JSON.stringify({
      fetchStatus: 'unavailable',
      errorCode: 'WORKER_RUNTIME_ERROR',
      errorMessage: err?.message || 'Isolated URL fetch worker failed',
    })
  );
  process.exitCode = 0;
});

