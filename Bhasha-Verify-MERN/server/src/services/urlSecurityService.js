import net from 'node:net';
import axios from 'axios';
import { logger } from '../utils/logger.js';
import {
  isRestrictedIp,
  isRestrictedHostname,
  isOfficialDomain,
  validateAndPinDestination,
} from './urlFetchCore.js';
import { createUrlFetchService } from './urlFetchService.js';

export { isRestrictedIp, isRestrictedHostname, isOfficialDomain, validateAndPinDestination };

const OFFICIAL_DOMAINS = [
  'sbi.co.in',
  'onlinesbi.sbi',
  'remit.sbi',
  'yonobusiness.sbi',
  'bank.sbi',
  'sbi.bank.in',
  'onlinesbi.sbi.bank.in',
  'sbipayments.com',
  'sbigeneral.in',
  'sbisecurities.in',
  'sbimf.com',
  'sbilife.co.in',
  'sbicard.com',
  'hdfcbank.com',
  'hdfc.bank.in',
  'hdfcbank.bank.in',
  'icicibank.com',
  'icici.bank.in',
  'axisbank.com',
  'axis.bank.in',
  'pnbindia.in',
  'pnb.bank.in',
  'bankofbaroda.in',
  'bankofbaroda.bank.in',
  'rbi.org.in',
  'rbi.bank.in',
  'rbiretaildirect.org.in',
  'npci.org.in',
  'npci.bank.in',
  'incometax.gov.in',
  'uidai.gov.in',
  'paytm.com',
  'phonepe.com',
];

const SHORTENER_HOSTS = new Set([
  'bit.ly',
  'tinyurl.com',
  'is.gd',
  'goo.gl',
  't.co',
  'ow.ly',
  'lnkd.in',
  'db.tt',
  'qr.ae',
  'adf.ly',
  'bitly.com',
  'cutt.ly',
  'rebrand.ly',
  'shorte.st',
  'tiny.cc',
]);

const SUSPICIOUS_TLDS = new Set([
  'tk',
  'ml',
  'ga',
  'cf',
  'gq',
  'xyz',
  'top',
  'buzz',
  'click',
  'work',
  'zip',
  'mov',
]);

const BRAND_TOKENS = [
  'sbi',
  'hdfc',
  'icici',
  'axis',
  'pnb',
  'rbi',
  'npci',
  'paytm',
  'phonepe',
  'uidai',
  'aadhaar',
  'incometax',
];

function levenshtein(a, b) {
  const m = a.length;
  const n = b.length;
  const dp = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0));
  for (let i = 0; i <= m; i++) dp[i][0] = i;
  for (let j = 0; j <= n; j++) dp[0][j] = j;
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[i][j] = Math.min(
        dp[i - 1][j] + 1,
        dp[i][j - 1] + 1,
        dp[i - 1][j - 1] + cost
      );
    }
  }
  return dp[m][n];
}

export function analyzeLexicalUrl(urlString) {
  const signals = [];
  let lexicalScore = 0;

  let parsed;
  try {
    parsed = new URL(urlString);
  } catch {
    return { valid: false, domain: null, signals: ['Malformed URL'], lexicalScore: 40 };
  }

  const hostname = parsed.hostname.toLowerCase();
  const parts = hostname.split('.');
  const tld = parts[parts.length - 1] || '';

  if (parsed.username || parsed.password) {
    signals.push('URL contains embedded userinfo (@) obfuscation');
    lexicalScore += 30;
  }

  if (net.isIP(hostname) !== 0) {
    signals.push('URL uses raw IP address instead of domain name');
    lexicalScore += 35;
  }

  if (hostname.includes('xn--')) {
    signals.push('Punycode/IDN domain detected (homograph risk)');
    lexicalScore += 25;
  }

  if (SHORTENER_HOSTS.has(hostname)) {
    signals.push(`URL shortener detected (${hostname})`);
    lexicalScore += 25;
  }

  if (SUSPICIOUS_TLDS.has(tld)) {
    signals.push(`High-risk or commonly abused TLD (.${tld})`);
    lexicalScore += 20;
  }

  const isOfficial = isOfficialDomain(hostname);

  const effectiveParts = parts[0] === 'www' ? parts.slice(1) : parts;
  if (!isOfficial && effectiveParts.length >= 4) {
    signals.push('Excessive subdomain nesting');
    lexicalScore += 12;
  }

  if (parsed.protocol === 'http:') {
    signals.push('Unencrypted HTTP link');
    lexicalScore += 10;
  }

  if (!isOfficial) {
    for (const brand of BRAND_TOKENS) {
      if (hostname.includes(brand)) {
        signals.push(`Unofficial domain impersonating brand keyword (${brand})`);
        lexicalScore += 35;
        break;
      }
    }

    const baseDomain = parts.slice(-2).join('.');
    for (const official of OFFICIAL_DOMAINS) {
      const dist = levenshtein(baseDomain, official);
      if (dist > 0 && dist <= 2) {
        signals.push(`Possible typosquatting of official domain (${official})`);
        lexicalScore += 40;
        break;
      }
    }
  }

  return {
    valid: true,
    domain: hostname,
    isOfficial,
    signals: [...new Set(signals)],
    lexicalScore: Math.min(100, lexicalScore),
  };
}

export function extractUrlsFromText(text) {
  const input = String(text || '');
  const fullUrlRegex = /https?:\/\/[^\s<>"')]+/gi;
  const shortenerRegex =
    /\b(?:www\.|(?:bit\.ly|tinyurl\.com|is\.gd|goo\.gl|t\.co|cutt\.ly|rebrand\.ly|tiny\.cc)\/)[^\s<>"')]+/gi;

  const found = new Set();
  for (const m of input.match(fullUrlRegex) || []) {
    found.add(m.replace(/[.,;!?]+$/, ''));
  }
  for (const m of input.match(shortenerRegex) || []) {
    const cleaned = m.replace(/[.,;!?]+$/, '');
    if (![...found].some((existing) => existing.includes(cleaned))) {
      found.add(`https://${cleaned}`);
    }
  }
  return [...found].slice(0, 5);
}

function scoreWebpageEvidence(webpage) {
  if (!webpage) return 0;
  const indicators = Array.isArray(webpage.suspiciousIndicators)
    ? webpage.suspiciousIndicators
    : [];
  if (indicators.length === 0) return 0;

  let score = 0;
  for (const ind of indicators) {
    const lower = String(ind).toLowerCase();
    if (lower.includes('password input') || lower.includes('otp/pin/kyc input')) {
      score += 35;
    } else if (lower.includes('external or suspicious target')) {
      score += 30;
    } else if (lower.includes('references ') && lower.includes('unofficial domain')) {
      score += 30;
    } else if (lower.includes('kyc/otp/upi credential')) {
      score += 25;
    } else if (lower.includes('suspicious outbound/unsafe link')) {
      score += 20;
    } else if (lower.includes('cross-domain redirect')) {
      score += 18;
    } else {
      score += 12;
    }
  }
  return Math.min(90, score);
}

export function createUrlSecurityService(
  env,
  {
    httpClient = axios,
    dnsLookup = null,
    httpRequest = null,
    urlFetchService = null,
  } = {}
) {
  // Bridge mocked httpClient.request test doubles without weakening production SSRF guards
  const resolvedHttpRequest =
    httpRequest ||
    (httpClient && httpClient !== axios && typeof httpClient.request === 'function'
      ? async ({ parsed, pinnedIp, family, method, timeoutMs }) => {
          const response = await httpClient.request({
            url: parsed.toString(),
            method,
            maxRedirects: 0,
            timeout: timeoutMs,
            validateStatus: (status) => status >= 200 && status < 400,
            lookup: (_hostname, _opts, cb) => cb(null, pinnedIp, family),
          });
          return {
            status: response?.status ?? 200,
            headers: response?.headers || {},
            body: typeof response?.data === 'string' ? response.data : '',
            truncated: false,
          };
        }
      : null);

  const fetcher =
    urlFetchService ||
    createUrlFetchService(env, {
      dnsLookup,
      httpRequest: resolvedHttpRequest,
      httpClient,
    });

  async function checkGoogleSafeBrowsingOrWebRisk(url) {
    if (env.SAFE_BROWSING_MODE === 'disabled') {
      return { checked: false, status: 'disabled' };
    }

    if (env.SAFE_BROWSING_MODE === 'web_risk') {
      if (!env.GOOGLE_WEB_RISK_API_KEY) {
        return { checked: false, status: 'unconfigured' };
      }
      const res = await httpClient.get(
        'https://webrisk.googleapis.com/v1/uris:search',
        {
          params: {
            uri: url,
            threatTypes: ['MALWARE', 'SOCIAL_ENGINEERING', 'UNWANTED_SOFTWARE'],
            key: env.GOOGLE_WEB_RISK_API_KEY,
          },
          timeout: env.URL_CHECK_TIMEOUT_MS,
        }
      );
      const threat = res.data?.threat;
      return {
        checked: true,
        provider: 'google_web_risk',
        malicious: Boolean(threat),
        threatTypes: threat?.threatTypes || [],
      };
    }

    if (!env.GOOGLE_SAFE_BROWSING_API_KEY) {
      return { checked: false, status: 'unconfigured' };
    }

    const res = await httpClient.post(
      `https://safebrowsing.googleapis.com/v5/urls:search?key=${encodeURIComponent(
        env.GOOGLE_SAFE_BROWSING_API_KEY
      )}`,
      { urls: [url] },
      { timeout: env.URL_CHECK_TIMEOUT_MS }
    );
    const threats = res.data?.threats || [];
    return {
      checked: true,
      provider: 'google_safe_browsing_v5',
      malicious: threats.length > 0,
      threatTypes: threats.flatMap((t) => t.threatTypes || []),
    };
  }

  async function checkUrlhaus(url) {
    if (!env.URLHAUS_AUTH_KEY) {
      return { checked: false, status: 'unconfigured' };
    }
    const body = new URLSearchParams({ url }).toString();
    const res = await httpClient.post(
      'https://urlhaus-api.abuse.ch/v1/url/',
      body,
      {
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          'Auth-Key': env.URLHAUS_AUTH_KEY,
        },
        timeout: env.URL_CHECK_TIMEOUT_MS,
      }
    );
    const listed = res.data?.query_status === 'ok';
    return {
      checked: true,
      provider: 'urlhaus',
      malicious: listed,
      threat: res.data?.threat || null,
    };
  }

  async function checkPhishTank(url) {
    if (!env.PHISHTANK_APP_KEY) {
      return { checked: false, status: 'unconfigured' };
    }
    const body = new URLSearchParams({
      url,
      format: 'json',
      app_key: env.PHISHTANK_APP_KEY,
    }).toString();

    const res = await httpClient.post(
      'https://checkurl.phishtank.com/checkurl/',
      body,
      {
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          'User-Agent': env.PHISHTANK_USER_AGENT,
        },
        timeout: env.URL_CHECK_TIMEOUT_MS,
      }
    );
    const results = res.data?.results || {};
    return {
      checked: true,
      provider: 'phishtank',
      malicious: Boolean(results.in_database && results.valid),
    };
  }

  const analyzeUrl = async (rawUrl) => {
    const lexical = analyzeLexicalUrl(rawUrl);
    const riskSignals = [...lexical.signals];

    const fetchResult = await fetcher.fetchUrlEvidence(rawUrl);
    const fetchStatus = fetchResult?.fetchStatus || 'unavailable';
    const resolvedUrl = fetchResult?.resolvedUrl || null;
    const redirectChain = Array.isArray(fetchResult?.redirectChain)
      ? fetchResult.redirectChain
      : [rawUrl];
    const webpage = fetchResult?.webpage || null;

    if (fetchStatus === 'blocked') {
      riskSignals.push(`Blocked unsafe URL destination (${fetchResult?.errorCode || 'SSRF_BLOCKED'})`);
      return {
        url: rawUrl,
        resolvedUrl: null,
        domain: lexical.domain,
        reputationStatus: 'suspicious',
        fetchStatus: 'blocked',
        redirectChain,
        webpage,
        riskScore: Math.max(70, lexical.lexicalScore),
        providers: { ssrfBlocked: true },
        riskSignals: [...new Set(riskSignals)],
      };
    }

    if (redirectChain.length > 1) {
      riskSignals.push(`Redirected across ${redirectChain.length - 1} hop(s)`);
      if (resolvedUrl && resolvedUrl !== rawUrl) {
        const destLexical = analyzeLexicalUrl(resolvedUrl);
        riskSignals.push(...destLexical.signals);
      }
    }

    if (webpage?.suspiciousIndicators?.length) {
      riskSignals.push(...webpage.suspiciousIndicators);
    }

    if (fetchStatus === 'unavailable' && fetchResult?.errorMessage) {
      riskSignals.push(`Webpage fetch unavailable: ${fetchResult.errorMessage}`);
    }

    const targetToCheck = resolvedUrl || rawUrl;
    const [gsb, urlhaus, phishtank] = await Promise.allSettled([
      checkGoogleSafeBrowsingOrWebRisk(targetToCheck),
      checkUrlhaus(targetToCheck),
      checkPhishTank(targetToCheck),
    ]);

    const providers = {
      safeBrowsing:
        gsb.status === 'fulfilled'
          ? gsb.value
          : { checked: false, status: 'error', error: gsb.reason?.message },
      urlhaus:
        urlhaus.status === 'fulfilled'
          ? urlhaus.value
          : { checked: false, status: 'error', error: urlhaus.reason?.message },
      phishtank:
        phishtank.status === 'fulfilled'
          ? phishtank.value
          : { checked: false, status: 'error', error: phishtank.reason?.message },
    };

    const feedHits = [];
    if (providers.safeBrowsing.malicious) feedHits.push('Google Safe Browsing/Web Risk');
    if (providers.urlhaus.malicious) feedHits.push('URLhaus');
    if (providers.phishtank.malicious) feedHits.push('PhishTank');

    for (const hit of feedHits) {
      riskSignals.push(`Flagged as malicious by ${hit}`);
    }

    const pageRiskScore = scoreWebpageEvidence(webpage);
    let reputationStatus = 'unverified';
    let riskScore = Math.max(lexical.lexicalScore, pageRiskScore);

    if (feedHits.length > 0) {
      reputationStatus = 'malicious';
      riskScore = 95;
    } else if (riskScore >= 35) {
      reputationStatus = 'suspicious';
    } else {
      // Never mark 'safe' solely because feeds or webpage fetch returned no match
      reputationStatus = 'unverified';
    }

    return {
      url: rawUrl,
      resolvedUrl,
      domain: lexical.domain,
      reputationStatus,
      fetchStatus,
      redirectChain,
      webpage,
      riskScore: Math.min(100, riskScore),
      providers,
      riskSignals: [...new Set(riskSignals)],
    };
  };

  return {
    analyzeUrl,

    analyzeTextUrls: async (text) => {
      const urls = extractUrlsFromText(text);
      if (urls.length === 0) return [];
      const settled = await Promise.allSettled(urls.map((u) => analyzeUrl(u)));
      const results = [];
      for (let i = 0; i < settled.length; i++) {
        if (settled[i].status === 'fulfilled') {
          results.push(settled[i].value);
        } else {
          logger.warn('URL analysis error', { error: settled[i].reason?.message });
          results.push({
            url: urls[i],
            resolvedUrl: null,
            domain: null,
            reputationStatus: 'error',
            fetchStatus: 'unavailable',
            redirectChain: [urls[i]],
            webpage: null,
            riskScore: 0,
            providers: {},
            riskSignals: ['URL reputation check failed'],
          });
        }
      }
      return results;
    },
  };
}
