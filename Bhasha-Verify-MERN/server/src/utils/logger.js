const REDACTED_KEYS = new Set([
  'password',
  'passwordhash',
  'token',
  'accesstoken',
  'refreshtoken',
  'tokenhash',
  'authorization',
  'cookie',
  'set-cookie',
  'apikey',
  'gemini_api_key',
  'groq_api_key',
  'jwt_access_secret',
  'jwt_refresh_secret',
  'secret',
]);

export function redactSecretStrings(text) {
  return String(text || '')
    .replace(/([?&](?:key|api_key|token|auth)=)[^&\s"']+/gi, '$1[REDACTED]')
    .replace(/\bAIza[0-9A-Za-z_-]{20,}\b/g, '[REDACTED_GEMINI_KEY]')
    .replace(/\bAQ\.[0-9A-Za-z._-]{20,}\b/g, '[REDACTED_GEMINI_KEY]')
    .replace(/\bgsk_[0-9A-Za-z_-]{20,}\b/g, '[REDACTED_GROQ_KEY]')
    .replace(/(Bearer\s+)[A-Za-z0-9._-]+/gi, '$1[REDACTED]')
    .replace(/(mongodb(?:\+srv)?:\/\/)([^/@\s]+@)/gi, '$1[REDACTED]@');
}

/**
 * Recursively strips sensitive credentials and tokens before writing logs.
 */
export function redactSensitive(value) {
  if (value === null || value === undefined) return value;
  if (typeof value === 'string') return redactSecretStrings(value);
  if (Array.isArray(value)) return value.map(redactSensitive);
  if (typeof value !== 'object') return value;

  const output = {};
  for (const [key, val] of Object.entries(value)) {
    if (REDACTED_KEYS.has(key.toLowerCase())) {
      output[key] = '[REDACTED]';
    } else if (typeof val === 'object' && val !== null) {
      output[key] = redactSensitive(val);
    } else {
      output[key] = val;
    }
  }
  return output;
}

function writeLog(level, message, meta = {}) {
  if (process.env.NODE_ENV === 'test' && level !== 'error') {
    return;
  }
  const entry = {
    timestamp: new Date().toISOString(),
    level,
    message,
    ...redactSensitive(meta),
  };
  const serialized = JSON.stringify(entry);
  if (level === 'error') {
    console.error(serialized);
  } else {
    console.log(serialized);
  }
}

export const logger = {
  info: (message, meta) => writeLog('info', message, meta),
  warn: (message, meta) => writeLog('warn', message, meta),
  error: (message, meta) => writeLog('error', message, meta),
};

