import { spawn } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import axios from 'axios';
import { secureFetchWebpage } from './urlFetchCore.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const WORKER_SCRIPT_PATH = path.join(__dirname, 'urlFetchWorker.js');

/**
 * Invokes urlFetchWorker.js inside a secret-scrubbed child process.
 * Strictly strips MONGODB_URI, JWT secrets, LLM API keys, and Twilio tokens from child env.
 */
function runIsolatedWorkerProcess(
  url,
  {
    maxRedirects,
    timeoutMs,
    maxBytes,
    maxTextChars,
    captureScreenshot,
    screenshotTimeoutMs,
    screenshotMaxBytes,
  }
) {
  return new Promise((resolve) => {
    const wallTimeoutMs = Math.min(
      42000,
      timeoutMs * (maxRedirects + 1) + (captureScreenshot ? screenshotTimeoutMs * 2 + 2500 : 0) + 2500
    );

    const scrubbedEnv = {
      NODE_ENV: 'production',
      URL_FETCH_MAX_REDIRECTS: String(maxRedirects),
      URL_FETCH_TIMEOUT_MS: String(timeoutMs),
      URL_FETCH_MAX_BYTES: String(maxBytes),
      URL_FETCH_MAX_TEXT_CHARS: String(maxTextChars),
      URL_SCREENSHOT_ENABLED: String(Boolean(captureScreenshot)),
      URL_SCREENSHOT_TIMEOUT_MS: String(screenshotTimeoutMs),
      URL_SCREENSHOT_MAX_BYTES: String(screenshotMaxBytes),
      ...(process.env.PATH ? { PATH: process.env.PATH } : {}),
      ...(process.env.SystemRoot ? { SystemRoot: process.env.SystemRoot } : {}),
    };

    const child = spawn(process.execPath, [WORKER_SCRIPT_PATH], {
      cwd: os.tmpdir(),
      env: scrubbedEnv,
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe'],
    });

    const stdoutChunks = [];
    let totalStdout = 0;
    const maxStdoutBytes =
      maxBytes + (captureScreenshot ? Math.ceil(screenshotMaxBytes * 1.45) : 0) + 65536;
    let settled = false;

    const finish = (payload) => {
      if (settled) return;
      settled = true;
      clearTimeout(killTimer);
      resolve(payload);
    };

    const killTimer = setTimeout(() => {
      try {
        child.kill('SIGKILL');
      } catch {
        // ignore
      }
      finish({
        fetchStatus: 'unavailable',
        resolvedUrl: null,
        redirectChain: [url],
        originalDomain: null,
        finalDomain: null,
        httpStatus: null,
        errorCode: 'FETCH_WORKER_TIMEOUT',
        errorMessage: 'Isolated URL fetch worker exceeded maximum execution time.',
        webpage: {
          title: null,
          metaDescription: null,
          ogTitle: null,
          ogDescription: null,
          originalDomain: null,
          finalDomain: null,
          finalUrl: null,
          httpStatus: null,
          contentType: null,
          truncated: false,
          contentSummary: '',
          suspiciousIndicators: [],
          embeddedLinks: [],
          limitations: ['Webpage fetch timed out inside isolated worker boundary.'],
        },
      });
    }, wallTimeoutMs);

    child.stdout.on('data', (chunk) => {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      totalStdout += buf.length;
      if (totalStdout > maxStdoutBytes) {
        try {
          child.kill('SIGKILL');
        } catch {
          // ignore
        }
        finish({
          fetchStatus: 'unavailable',
          resolvedUrl: null,
          redirectChain: [url],
          originalDomain: null,
          finalDomain: null,
          httpStatus: null,
          errorCode: 'WORKER_OUTPUT_EXCEEDED',
          errorMessage: 'Isolated URL fetch worker output exceeded safety limit.',
          webpage: {
            title: null,
            metaDescription: null,
            ogTitle: null,
            ogDescription: null,
            originalDomain: null,
            finalDomain: null,
            finalUrl: null,
            httpStatus: null,
            contentType: null,
            truncated: false,
            contentSummary: '',
            suspiciousIndicators: [],
            embeddedLinks: [],
            limitations: ['Webpage content exceeded isolated worker output limits.'],
          },
        });
        return;
      }
      stdoutChunks.push(buf);
    });

    child.on('error', (err) => {
      finish({
        fetchStatus: 'unavailable',
        resolvedUrl: null,
        redirectChain: [url],
        originalDomain: null,
        finalDomain: null,
        httpStatus: null,
        errorCode: 'WORKER_SPAWN_ERROR',
        errorMessage: err?.message || 'Unable to launch isolated URL fetch worker.',
        webpage: {
          title: null,
          metaDescription: null,
          ogTitle: null,
          ogDescription: null,
          originalDomain: null,
          finalDomain: null,
          finalUrl: null,
          httpStatus: null,
          contentType: null,
          truncated: false,
          contentSummary: '',
          suspiciousIndicators: [],
          embeddedLinks: [],
          limitations: ['Isolated URL fetch worker unavailable.'],
        },
      });
    });

    child.on('close', () => {
      try {
        const parsed = JSON.parse(Buffer.concat(stdoutChunks).toString('utf8'));
        finish(parsed);
      } catch {
        finish({
          fetchStatus: 'unavailable',
          resolvedUrl: null,
          redirectChain: [url],
          originalDomain: null,
          finalDomain: null,
          httpStatus: null,
          errorCode: 'WORKER_PARSE_ERROR',
          errorMessage: 'Isolated URL fetch worker returned invalid output.',
          webpage: {
            title: null,
            metaDescription: null,
            ogTitle: null,
            ogDescription: null,
            originalDomain: null,
            finalDomain: null,
            finalUrl: null,
            httpStatus: null,
            contentType: null,
            truncated: false,
            contentSummary: '',
            suspiciousIndicators: [],
            embeddedLinks: [],
            limitations: ['Webpage fetch worker returned unreadable output.'],
          },
        });
      }
    });

    child.stdin.write(
      JSON.stringify({
        url,
        maxRedirects,
        timeoutMs,
        maxBytes,
        maxTextChars,
        captureScreenshot,
        screenshotTimeoutMs,
        screenshotMaxBytes,
      })
    );
    child.stdin.end();
  });
}

export function createUrlFetchService(
  env,
  {
    dnsLookup = null,
    httpRequest = null,
    screenshotFetcher = null,
    httpClient = axios,
  } = {}
) {
  const maxRedirects = env.URL_MAX_REDIRECTS ?? 3;
  const timeoutMs = env.URL_FETCH_TIMEOUT_MS ?? env.URL_CHECK_TIMEOUT_MS ?? 5000;
  const maxBytes = env.URL_FETCH_MAX_BYTES ?? 524288;
  const maxTextChars = env.URL_FETCH_MAX_TEXT_CHARS ?? 2500;
  const captureScreenshot = Boolean(env.urlScreenshotEnabled);
  const screenshotTimeoutMs = env.URL_SCREENSHOT_TIMEOUT_MS ?? 8000;
  const screenshotMaxBytes = env.URL_SCREENSHOT_MAX_BYTES ?? 786432;

  return {
    fetchUrlEvidence: async (url) => {
      if (env.urlFetchEnabled === false) {
        return {
          fetchStatus: 'unavailable',
          resolvedUrl: null,
          redirectChain: [url],
          originalDomain: null,
          finalDomain: null,
          httpStatus: null,
          errorCode: 'FETCH_DISABLED',
          errorMessage: 'Server-side webpage fetching is disabled by configuration.',
          webpage: {
            title: null,
            metaDescription: null,
            ogTitle: null,
            ogDescription: null,
            originalDomain: null,
            finalDomain: null,
            finalUrl: null,
            httpStatus: null,
            contentType: null,
            truncated: false,
            contentSummary: '',
            suspiciousIndicators: [],
            embeddedLinks: [],
            limitations: ['Webpage fetching is disabled by server configuration.'],
          },
        };
      }

      // Remote isolated microservice container mode (holds zero DB/API secrets)
      if (env.URL_FETCH_SERVICE_URL && !dnsLookup && !httpRequest) {
        try {
          const endpoint = `${env.URL_FETCH_SERVICE_URL.replace(/\/$/, '')}/fetch`;
          const res = await httpClient.post(
            endpoint,
            { url, maxRedirects, timeoutMs, maxBytes, maxTextChars },
            {
              timeout: timeoutMs * (maxRedirects + 1) + 2000,
              headers: env.URL_FETCH_SERVICE_SECRET
                ? { 'X-Internal-Secret': env.URL_FETCH_SERVICE_SECRET }
                : {},
            }
          );
          if (res?.data && res.data.fetchStatus) {
            return res.data;
          }
        } catch (err) {
          return {
            fetchStatus: 'unavailable',
            resolvedUrl: null,
            redirectChain: [url],
            originalDomain: null,
            finalDomain: null,
            httpStatus: null,
            errorCode: 'REMOTE_FETCHER_UNAVAILABLE',
            errorMessage: err?.message || 'Isolated URL fetch service unavailable.',
            webpage: {
              title: null,
              metaDescription: null,
              ogTitle: null,
              ogDescription: null,
              originalDomain: null,
              finalDomain: null,
              finalUrl: null,
              httpStatus: null,
              contentType: null,
              truncated: false,
              contentSummary: '',
              suspiciousIndicators: [],
              embeddedLinks: [],
              limitations: ['Remote isolated URL fetch service could not be reached.'],
            },
          };
        }
      }

      // In-process injected transport only when caller supplies controlled test doubles
      if (dnsLookup || httpRequest || screenshotFetcher || env.urlFetchIsolatedWorker === false) {
        return secureFetchWebpage(url, {
          maxRedirects,
          timeoutMs,
          maxBytes,
          maxTextChars,
          captureScreenshot,
          screenshotTimeoutMs,
          screenshotMaxBytes,
          ...(dnsLookup ? { dnsLookup } : {}),
          ...(httpRequest ? { httpRequest } : {}),
          ...(screenshotFetcher ? { screenshotFetcher } : {}),
        });
      }

      return runIsolatedWorkerProcess(url, {
        maxRedirects,
        timeoutMs,
        maxBytes,
        maxTextChars,
        captureScreenshot,
        screenshotTimeoutMs,
        screenshotMaxBytes,
      });
    },
  };
}

