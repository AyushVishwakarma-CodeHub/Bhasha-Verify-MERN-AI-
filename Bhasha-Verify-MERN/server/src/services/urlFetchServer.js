import crypto from 'node:crypto';
import http from 'node:http';
import { secureFetchWebpage } from './urlFetchCore.js';

/**
 * Standalone Isolated URL Fetch Microservice.
 * Intentionally imports zero database drivers, zero AI SDKs, and reads zero database/API secrets.
 */
const PORT = Number(process.env.URL_FETCH_PORT || process.env.PORT || 8002);
const HOST = process.env.URL_FETCH_HOST || '127.0.0.1';
const SHARED_SECRET = process.env.URL_FETCH_SERVICE_SECRET || '';

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json',
    'Content-Length': Buffer.byteLength(body),
  });
  res.end(body);
}

const server = http.createServer(async (req, res) => {
  if (req.method === 'GET' && req.url === '/health') {
    return sendJson(res, 200, {
      success: true,
      status: 'ok',
      service: 'bhasha-verify-url-fetcher',
      isolated: true,
    });
  }

  if (req.method === 'POST' && req.url === '/fetch') {
    if (SHARED_SECRET) {
      const provided = String(req.headers['x-internal-secret'] || '');
      const a = Buffer.from(provided);
      const b = Buffer.from(SHARED_SECRET);
      if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
        return sendJson(res, 401, { error: 'Unauthorized internal call' });
      }
    }

    const chunks = [];
    let total = 0;
    req.on('data', (c) => {
      total += c.length;
      if (total > 16384) {
        req.destroy();
        return;
      }
      chunks.push(c);
    });

    req.on('end', async () => {
      let body;
      try {
        body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      } catch {
        return sendJson(res, 400, { error: 'Invalid JSON payload' });
      }
      if (!body?.url || typeof body.url !== 'string') {
        return sendJson(res, 400, { error: 'url is required' });
      }

      const result = await secureFetchWebpage(body.url, {
        maxRedirects: Math.min(Math.max(0, Number(body.maxRedirects ?? 3)), 5),
        timeoutMs: Math.min(Math.max(500, Number(body.timeoutMs ?? 5000)), 15000),
        maxBytes: Math.min(Math.max(1024, Number(body.maxBytes ?? 524288)), 2097152),
        maxTextChars: Math.min(Math.max(200, Number(body.maxTextChars ?? 2500)), 10000),
        captureScreenshot: Boolean(body.captureScreenshot),
        screenshotTimeoutMs: Math.min(
          Math.max(1000, Number(body.screenshotTimeoutMs ?? 8000)),
          15000
        ),
        screenshotMaxBytes: Math.min(
          Math.max(16384, Number(body.screenshotMaxBytes ?? 786432)),
          1572864
        ),
      });
      return sendJson(res, 200, result);
    });
    return;
  }

  return sendJson(res, 404, { error: 'Not found' });
});

server.listen(PORT, HOST, () => {
  process.stdout.write(
    JSON.stringify({
      level: 'info',
      service: 'bhasha-verify-url-fetcher',
      host: HOST,
      port: PORT,
    }) + '\n'
  );
});

