import dns from 'node:dns/promises';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';

const ALLOWED_WEB_PORTS = new Set([80, 443, 8080, 8443]);

const ALLOWED_HTML_CONTENT_TYPES = new Set([
  'text/html',
  'application/xhtml+xml',
]);

const RESTRICTED_HOSTNAMES = new Set([
  'localhost',
  'localhost.localdomain',
  'ip6-localhost',
  'ip6-loopback',
  'metadata',
  'metadata.google.internal',
  'metadata.goog',
  'metadata.azure.com',
  'instance-data',
]);

const RESTRICTED_DOMAIN_SUFFIXES = [
  '.localhost',
  '.local',
  '.internal',
  '.arpa',
  '.localdomain',
  '.home.arpa',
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

function ipv4ToInt(ip) {
  return ip
    .split('.')
    .reduce((acc, octet) => ((acc << 8) + Number(octet)) >>> 0, 0);
}

function inCidr4(ipInt, baseStr, maskBits) {
  const baseInt = ipv4ToInt(baseStr);
  const mask = maskBits === 0 ? 0 : (~0 << (32 - maskBits)) >>> 0;
  return (ipInt & mask) === (baseInt & mask);
}

function parseMappedHexPairToIpv4(hexGroup) {
  const parts = hexGroup.split(':').filter(Boolean);
  if (parts.length === 0 || parts.length > 2) return null;
  if (!parts.every((p) => /^[0-9a-f]{1,4}$/i.test(p))) return null;
  const hi = parts.length === 2 ? Number.parseInt(parts[0], 16) : 0;
  const lo = Number.parseInt(parts[parts.length - 1], 16);
  return `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
}

/**
 * Checks if an IPv4 or IPv6 address is loopback, private, link-local,
 * cloud metadata, CGNAT, tunneling, or otherwise non-routable.
 */
export function isRestrictedIp(rawIp) {
  if (!rawIp || typeof rawIp !== 'string') return true;
  const ip = rawIp.trim().toLowerCase().split('%')[0];

  if (ip.startsWith('::ffff:')) {
    const mapped = ip.slice(7);
    if (net.isIPv4(mapped)) {
      return isRestrictedIp(mapped);
    }
    const hexIpv4 = parseMappedHexPairToIpv4(mapped);
    if (hexIpv4 && net.isIPv4(hexIpv4)) {
      return isRestrictedIp(hexIpv4);
    }
    return true;
  }

  // IPv4-compatible IPv6 (e.g. ::127.0.0.1 or WHATWG normalized ::7f00:1)
  const compatMatch = ip.match(/^::(\d+\.\d+\.\d+\.\d+)$/);
  if (compatMatch && net.isIPv4(compatMatch[1])) {
    return isRestrictedIp(compatMatch[1]);
  }
  if (ip.startsWith('::') && ip !== '::' && ip !== '::1') {
    const tail = ip.slice(2);
    const hexCompat = parseMappedHexPairToIpv4(tail);
    if (hexCompat && net.isIPv4(hexCompat)) {
      return isRestrictedIp(hexCompat);
    }
  }

  if (net.isIPv4(ip)) {
    const val = ipv4ToInt(ip);
    const blockedRanges = [
      ['0.0.0.0', 8],       // Unspecified / current network
      ['10.0.0.0', 8],      // RFC 1918 private
      ['100.64.0.0', 10],   // CGNAT RFC 6598
      ['127.0.0.0', 8],     // Loopback
      ['169.254.0.0', 16],  // Link-local & AWS/GCP/Azure/ECS metadata
      ['172.16.0.0', 12],   // RFC 1918 private
      ['192.0.0.0', 24],    // IETF protocol assignments
      ['192.0.2.0', 24],    // TEST-NET-1
      ['192.88.99.0', 24],  // 6to4 relay anycast
      ['192.168.0.0', 16],  // RFC 1918 private
      ['198.18.0.0', 15],   // Benchmarking
      ['198.51.100.0', 24], // TEST-NET-2
      ['203.0.113.0', 24],  // TEST-NET-3
      ['224.0.0.0', 4],     // Multicast
      ['240.0.0.0', 4],     // Reserved / broadcast
    ];
    return blockedRanges.some(([cidr, bits]) => inCidr4(val, cidr, bits));
  }

  if (net.isIPv6(ip)) {
    if (ip === '::' || ip === '::1') return true;
    if (
      ip.startsWith('fe8') ||
      ip.startsWith('fe9') ||
      ip.startsWith('fea') ||
      ip.startsWith('feb')
    ) {
      return true; // fe80::/10 link-local
    }
    if (ip.startsWith('fc') || ip.startsWith('fd')) {
      return true; // fc00::/7 ULA (includes AWS IPv6 metadata fd00:ec2::254)
    }
    if (ip.startsWith('ff')) {
      return true; // ff00::/8 multicast
    }
    if (
      ip.startsWith('100::') ||
      ip.startsWith('2001:db8:') ||
      ip.startsWith('2001:0db8:') ||
      ip.startsWith('2002:') ||
      ip.startsWith('2001:0:') ||
      ip.startsWith('2001::') ||
      ip.startsWith('64:ff9b:')
    ) {
      return true; // Discard, documentation, 6to4, Teredo, NAT64
    }
    return false;
  }

  return true;
}

export function isRestrictedHostname(hostname) {
  const host = String(hostname || '')
    .toLowerCase()
    .replace(/^\[|\]$/g, '')
    .replace(/\.$/, '');
  if (!host) return true;
  if (RESTRICTED_HOSTNAMES.has(host)) return true;
  if (RESTRICTED_DOMAIN_SUFFIXES.some((suffix) => host.endsWith(suffix))) {
    return true;
  }
  if (net.isIP(host) !== 0) {
    return isRestrictedIp(host);
  }
  // Reject dotless internal service hostnames (e.g. redis, mongo, ai-service)
  if (!host.includes('.')) {
    return true;
  }
  return false;
}

function makeUrlSecurityError(message, code, category = 'blocked') {
  const err = new Error(message);
  err.code = code;
  err.category = category;
  return err;
}

/**
 * Validates URL scheme, hostname, port, and resolved DNS IPs, returning a pinned IP
 * to prevent DNS rebinding between validation and TCP connection.
 */
export async function validateAndPinDestination(
  rawUrl,
  dnsLookup = (host) => dns.lookup(host, { all: true })
) {
  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw makeUrlSecurityError('Malformed URL', 'INVALID_URL', 'unavailable');
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw makeUrlSecurityError(
      `Blocked URL protocol: ${parsed.protocol}`,
      'SSRF_BLOCKED_PROTOCOL',
      'blocked'
    );
  }

  if (parsed.username || parsed.password) {
    throw makeUrlSecurityError(
      'Blocked URL containing embedded userinfo credentials',
      'SSRF_BLOCKED_CREDENTIALS',
      'blocked'
    );
  }

  const effectivePort = parsed.port
    ? Number(parsed.port)
    : parsed.protocol === 'https:'
      ? 443
      : 80;
  if (!ALLOWED_WEB_PORTS.has(effectivePort)) {
    throw makeUrlSecurityError(
      `Blocked non-standard destination port (${effectivePort})`,
      'SSRF_BLOCKED_PORT',
      'blocked'
    );
  }

  const hostname = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (isRestrictedHostname(hostname)) {
    throw makeUrlSecurityError(
      `Blocked restricted host: ${hostname}`,
      'SSRF_BLOCKED_HOST',
      'blocked'
    );
  }

  if (net.isIP(hostname) !== 0) {
    if (isRestrictedIp(hostname)) {
      throw makeUrlSecurityError(
        `Blocked restricted IP: ${hostname}`,
        'SSRF_BLOCKED_IP',
        'blocked'
      );
    }
    return { parsed, pinnedIp: hostname, family: net.isIPv6(hostname) ? 6 : 4 };
  }

  const records = await dnsLookup(hostname);
  if (!Array.isArray(records) || records.length === 0) {
    throw makeUrlSecurityError(
      `DNS resolution returned no records for ${hostname}`,
      'DNS_FAILED',
      'unavailable'
    );
  }

  for (const rec of records) {
    if (isRestrictedIp(rec.address)) {
      throw makeUrlSecurityError(
        `DNS resolved to restricted IP (${rec.address}) for ${hostname}`,
        'SSRF_BLOCKED_DNS_IP',
        'blocked'
      );
    }
  }

  return {
    parsed,
    pinnedIp: records[0].address,
    family: records[0].family || (net.isIPv6(records[0].address) ? 6 : 4),
  };
}

function detectDisallowedBinaryMagic(buffer) {
  if (!buffer || buffer.length === 0) return null;
  if (buffer.length >= 2 && buffer[0] === 0x4d && buffer[1] === 0x5a) {
    return 'Executable binary (PE/MZ) rejected';
  }
  if (
    buffer.length >= 4 &&
    buffer[0] === 0x7f &&
    buffer[1] === 0x45 &&
    buffer[2] === 0x4c &&
    buffer[3] === 0x46
  ) {
    return 'Executable binary (ELF) rejected';
  }
  if (
    buffer.length >= 4 &&
    buffer[0] === 0x50 &&
    buffer[1] === 0x4b &&
    (buffer[2] === 0x03 || buffer[2] === 0x05)
  ) {
    return 'Archive or APK/ZIP package rejected';
  }
  if (
    buffer.length >= 4 &&
    buffer[0] === 0x52 &&
    buffer[1] === 0x61 &&
    buffer[2] === 0x72 &&
    buffer[3] === 0x21
  ) {
    return 'RAR archive rejected';
  }
  if (
    buffer.length >= 6 &&
    buffer[0] === 0x37 &&
    buffer[1] === 0x7a &&
    buffer[2] === 0xbc &&
    buffer[3] === 0xaf
  ) {
    return '7z archive rejected';
  }
  if (
    buffer.length >= 3 &&
    buffer[0] === 0x1f &&
    buffer[1] === 0x8b &&
    buffer[2] === 0x08
  ) {
    return 'GZIP compressed binary rejected';
  }
  if (buffer.subarray(0, 5).toString('ascii') === '%PDF-') {
    return 'PDF document rejected';
  }
  const sample = buffer.subarray(0, Math.min(512, buffer.length));
  if (sample.includes(0x00)) {
    return 'Binary null-byte payload rejected';
  }
  return null;
}

function defaultStreamRequest({
  parsed,
  pinnedIp,
  family,
  method = 'GET',
  timeoutMs = 5000,
  maxBytes = 524288,
}) {
  return new Promise((resolve, reject) => {
    const client = parsed.protocol === 'https:' ? https : http;
    let settled = false;
    const finishErr = (err) => {
      if (settled) return;
      settled = true;
      reject(err);
    };
    const finishOk = (val) => {
      if (settled) return;
      settled = true;
      resolve(val);
    };

    const req = client.request(
      parsed.toString(),
      {
        method,
        agent: false, // Never reuse sockets across hops or bypass pinned lookup
        lookup: (_host, opts, cb) => {
          if (typeof opts === 'function') {
            return opts(null, pinnedIp, family);
          }
          if (opts && opts.all) {
            return cb(null, [{ address: pinnedIp, family }]);
          }
          return cb(null, pinnedIp, family);
        },
        headers: {
          'User-Agent': 'BhashaVerify-SafeFetcher/1.0 (+no-js)',
          Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.1',
          'Accept-Encoding': 'identity',
        },
        timeout: timeoutMs,
      },
      (res) => {
        const status = res.statusCode || 0;
        const headers = res.headers || {};

        if (status >= 300 && status < 400 && headers.location) {
          res.resume();
          finishOk({ status, headers, body: '', truncated: false });
          return;
        }

        const contentLength = Number(headers['content-length'] || 0);
        if (contentLength > maxBytes) {
          req.destroy();
          finishErr(
            makeUrlSecurityError(
              `Response exceeded maximum allowed size (${maxBytes} bytes)`,
              'RESPONSE_TOO_LARGE',
              'unavailable'
            )
          );
          return;
        }

        const rawContentType = String(headers['content-type'] || '')
          .split(';')[0]
          .trim()
          .toLowerCase();
        if (rawContentType && !ALLOWED_HTML_CONTENT_TYPES.has(rawContentType)) {
          req.destroy();
          finishErr(
            makeUrlSecurityError(
              `Unsupported response content type: ${rawContentType}`,
              'UNSUPPORTED_CONTENT_TYPE',
              'unavailable'
            )
          );
          return;
        }

        if (method === 'HEAD') {
          res.resume();
          finishOk({ status, headers, body: '', truncated: false });
          return;
        }

        const chunks = [];
        let receivedBytes = 0;
        let truncated = false;
        let checkedFirstChunk = false;

        res.on('data', (chunk) => {
          const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
          if (!checkedFirstChunk) {
            checkedFirstChunk = true;
            const magicErr = detectDisallowedBinaryMagic(buf);
            if (magicErr) {
              req.destroy();
              finishErr(
                makeUrlSecurityError(magicErr, 'BINARY_FILE_REJECTED', 'unavailable')
              );
              return;
            }
          }

          if (receivedBytes + buf.length > maxBytes) {
            const remaining = Math.max(0, maxBytes - receivedBytes);
            if (remaining > 0) {
              chunks.push(buf.subarray(0, remaining));
              receivedBytes += remaining;
            }
            truncated = true;
            res.removeAllListeners('data');
            req.destroy();
            finishOk({
              status,
              headers,
              body: Buffer.concat(chunks).toString('utf8'),
              truncated: true,
            });
            return;
          }

          chunks.push(buf);
          receivedBytes += buf.length;
        });

        res.on('end', () => {
          finishOk({
            status,
            headers,
            body: Buffer.concat(chunks).toString('utf8'),
            truncated,
          });
        });

        res.on('error', (err) => {
          if (!settled) {
            finishErr(
              makeUrlSecurityError(err.message || 'Response stream failed', 'FETCH_FAILED', 'unavailable')
            );
          }
        });
      }
    );

    const overallTimer = setTimeout(() => {
      req.destroy(
        makeUrlSecurityError(
          `Webpage fetch timed out after ${timeoutMs}ms`,
          'FETCH_TIMEOUT',
          'unavailable'
        )
      );
    }, timeoutMs);

    req.on('close', () => clearTimeout(overallTimer));
    req.on('timeout', () => {
      req.destroy(
        makeUrlSecurityError(
          `Socket timed out after ${timeoutMs}ms`,
          'FETCH_TIMEOUT',
          'unavailable'
        )
      );
    });
    req.on('error', (err) => {
      if (err?.code === 'FETCH_TIMEOUT' || err?.code === 'RESPONSE_TOO_LARGE') {
        finishErr(err);
      } else {
        finishErr(
          makeUrlSecurityError(
            err.message || 'Network request failed',
            err.code || 'FETCH_FAILED',
            'unavailable'
          )
        );
      }
    });

    req.end();
  });
}

function decodeHtmlEntities(str) {
  return String(str || '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_m, dec) => {
      const code = Number(dec);
      return code >= 32 && code <= 0x10ffff ? String.fromCodePoint(code) : ' ';
    })
    .replace(/&#x([0-9a-f]+);/gi, (_m, hex) => {
      const code = Number.parseInt(hex, 16);
      return code >= 32 && code <= 0x10ffff ? String.fromCodePoint(code) : ' ';
    });
}

function stripControlChars(str) {
  let out = '';
  for (let i = 0; i < str.length; i++) {
    const code = str.charCodeAt(i);
    out += (code >= 32 && code !== 127) || code === 9 || code === 10 ? str[i] : ' ';
  }
  return out;
}

function sanitizeDisplayText(str, maxLen = 300) {
  return stripControlChars(decodeHtmlEntities(String(str || '')))
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

function parseAttributes(attrString) {
  const attrs = {};
  const attrRe = /([a-zA-Z0-9:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/g;
  let match;
  while ((match = attrRe.exec(attrString)) !== null) {
    const key = match[1].toLowerCase();
    const val = match[2] ?? match[3] ?? match[4] ?? '';
    attrs[key] = decodeHtmlEntities(val).trim();
  }
  return attrs;
}

export function isOfficialDomain(hostname) {
  const host = String(hostname || '').toLowerCase();
  return OFFICIAL_DOMAINS.some((d) => host === d || host.endsWith(`.${d}`));
}

function classifyEmbeddedLink(rawHref, baseUrl) {
  let parsed;
  try {
    parsed = new URL(rawHref, baseUrl);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    if (parsed.protocol === 'javascript:' || parsed.protocol === 'data:') {
      const normalized = rawHref.trim().toLowerCase();
      if (/^javascript:\s*(?:void\s*\(\s*0\s*\)|;?)\s*;?$/.test(normalized)) {
        return null;
      }
      return {
        url: rawHref.slice(0, 200),
        domain: null,
        suspicious: true,
        reason: `Unsafe link protocol (${parsed.protocol})`,
      };
    }
    return null;
  }

  const host = parsed.hostname.toLowerCase();
  const parts = host.split('.');
  const tld = parts[parts.length - 1] || '';
  const reasons = [];

  if (isRestrictedHostname(host)) {
    reasons.push('Points to restricted/internal host');
  }
  if (net.isIP(host) !== 0) {
    reasons.push('Uses raw IP address');
  }
  if (SHORTENER_HOSTS.has(host)) {
    reasons.push('Uses URL shortener');
  }
  if (SUSPICIOUS_TLDS.has(tld)) {
    reasons.push(`Abused TLD (.${tld})`);
  }
  if (host.includes('xn--')) {
    reasons.push('Punycode homograph domain');
  }
  if (!isOfficialDomain(host)) {
    for (const brand of BRAND_TOKENS) {
      if (host.includes(brand)) {
        reasons.push(`Impersonates brand keyword (${brand}) on unofficial domain`);
        break;
      }
    }
  }

  return {
    url: parsed.toString().slice(0, 300),
    domain: host,
    suspicious: reasons.length > 0,
    reason: reasons.join('; ') || null,
  };
}

/**
 * Pure non-executing HTML extractor: strips scripts/styles/events and extracts metadata,
 * visible text, phishing form/input indicators, and suspicious outbound links.
 */
export function extractWebpageEvidence(
  html,
  { finalUrl, originalDomain, finalDomain, httpStatus, contentType, truncated = false, maxTextChars = 2500 }
) {
  const rawHtml = String(html || '');

  const titleMatch = rawHtml.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i);
  const title = titleMatch
    ? sanitizeDisplayText(titleMatch[1].replace(/<[^>]+>/g, ''), 180)
    : null;

  let metaDescription = null;
  let ogTitle = null;
  let ogDescription = null;
  let hasMetaRefresh = false;

  const metaRe = /<meta\b([^>]*?)\/?>/gi;
  let metaMatch;
  while ((metaMatch = metaRe.exec(rawHtml)) !== null) {
    const attrs = parseAttributes(metaMatch[1]);
    const name = (attrs.name || '').toLowerCase();
    const prop = (attrs.property || '').toLowerCase();
    const equiv = (attrs['http-equiv'] || '').toLowerCase();
    const content = attrs.content || '';

    if (name === 'description' && content && !metaDescription) {
      metaDescription = sanitizeDisplayText(content, 320);
    } else if (prop === 'og:title' && content && !ogTitle) {
      ogTitle = sanitizeDisplayText(content, 180);
    } else if (prop === 'og:description' && content && !ogDescription) {
      ogDescription = sanitizeDisplayText(content, 320);
    } else if (equiv === 'refresh') {
      hasMetaRefresh = true;
    }
  }

  const indicators = new Set();
  if (hasMetaRefresh) {
    indicators.add('Contains meta-refresh automatic redirect directive');
  }

  // Inspect form actions and sensitive inputs statically
  const formRe = /<form\b([^>]*)>/gi;
  let formMatch;
  let formCount = 0;
  let hasForms = false;
  while ((formMatch = formRe.exec(rawHtml)) !== null) {
    hasForms = true;
    formCount += 1;
    const attrs = parseAttributes(formMatch[1]);
    if (attrs.action) {
      const target = classifyEmbeddedLink(attrs.action, finalUrl);
      if (target && (target.suspicious || (target.domain && target.domain !== finalDomain))) {
        indicators.add(
          `Form submits credentials/data to external or suspicious target (${target.domain || target.url})`
        );
      }
    }
  }

  const inputRe = /<input\b([^>]*)>/gi;
  let inputMatch;
  let hasPasswordInput = false;
  let hasOtpOrPinInput = false;
  let sensitiveInputCount = 0;
  while ((inputMatch = inputRe.exec(rawHtml)) !== null) {
    const attrs = parseAttributes(inputMatch[1]);
    const inputType = (attrs.type || '').toLowerCase();
    const descriptor = `${attrs.name || ''} ${attrs.id || ''} ${attrs.placeholder || ''}`.toLowerCase();
    const isPass = inputType === 'password';
    const isOtpPin = /\b(otp|pin|cvv|mpin|aadhaar|aadhar|pan)\b/.test(descriptor);
    if (isPass) hasPasswordInput = true;
    if (isOtpPin) hasOtpOrPinInput = true;
    if (isPass || isOtpPin) sensitiveInputCount += 1;
  }

  if (hasPasswordInput && !isOfficialDomain(finalDomain)) {
    indicators.add('Password input field hosted on non-official domain');
  }
  if (hasOtpOrPinInput && !isOfficialDomain(finalDomain)) {
    indicators.add('OTP/PIN/KYC input field hosted on non-official domain');
  }
  if (hasForms && !hasPasswordInput && !hasOtpOrPinInput && !isOfficialDomain(finalDomain)) {
    indicators.add('Interactive submission form hosted on unverified domain');
  }

  // Extract candidate links cleanly without fetching them
  const embeddedLinks = [];
  const seenUrls = new Set();
  const linkRe = /<a\b[^>]*\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi;
  let linkMatch;
  while ((linkMatch = linkRe.exec(rawHtml)) !== null && embeddedLinks.length < 15) {
    const rawHref = (linkMatch[1] ?? linkMatch[2] ?? linkMatch[3] ?? '').trim();
    if (!rawHref || rawHref.startsWith('#')) continue;
    const classified = classifyEmbeddedLink(rawHref, finalUrl);
    if (!classified || seenUrls.has(classified.url)) continue;
    seenUrls.add(classified.url);
    if (classified.suspicious) {
      embeddedLinks.push(classified);
    }
  }

  if (embeddedLinks.length > 0) {
    indicators.add(
      `Page contains ${embeddedLinks.length} suspicious outbound/unsafe link(s)`
    );
  }

  const scriptTags = rawHtml.match(/<script\b/gi) || [];
  const hasScriptBlocks = scriptTags.length > 0;

  const headings = [];
  const seenHeadings = new Set();
  const headingRe = /<h[12]\b[^>]*>([\s\S]*?)<\/h[12]>/gi;
  let headingMatch;
  while ((headingMatch = headingRe.exec(rawHtml)) !== null && headings.length < 4) {
    const cleanedHeading = sanitizeDisplayText(
      headingMatch[1].replace(/<[^>]+>/g, ' '),
      120
    );
    if (cleanedHeading && !seenHeadings.has(cleanedHeading)) {
      seenHeadings.add(cleanedHeading);
      headings.push(cleanedHeading);
    }
  }

  // Strip active/non-visible tags cleanly (including unclosed trailing blocks) without running anything
  const strippedHtml = rawHtml
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(
      /<(script|style|noscript|svg|template|iframe|object|embed|title)\b[^>]*>[\s\S]*?<\/\1>/gi,
      ' '
    )
    .replace(
      /<(script|style|noscript|svg|template|iframe|object|embed)\b[^>]*>[\s\S]*$/gi,
      ' '
    )
    .replace(/<\/?(?:p|div|br|li|tr|h[1-6]|section|article|header|footer|label|button)\b[^>]*>/gi, ' ')
    .replace(/<[^>]+>/g, ' ');

  const visibleText = sanitizeDisplayText(strippedHtml, maxTextChars);
  const textTruncated =
    truncated || visibleText.length >= maxTextChars;

  // Check brand/scam wording inside visible page text
  const pageTextForCheck = `${title || ''} ${metaDescription || ''} ${visibleText}`.toLowerCase();
  if (!isOfficialDomain(finalDomain)) {
    for (const brand of BRAND_TOKENS) {
      if (new RegExp(`\\b${brand}\\b`, 'i').test(pageTextForCheck)) {
        indicators.add(
          `Page content references ${brand.toUpperCase()} on unofficial domain (${finalDomain})`
        );
        break;
      }
    }
    if (/\b(?:update\s+kyc|verify\s+kyc|enter\s+otp|upi\s+pin|collect\s+request)\b/i.test(pageTextForCheck)) {
      indicators.add('Page text contains KYC/OTP/UPI credential or APK prompt');
    }
  }
  if (/\bdownload\s+apk\b/i.test(pageTextForCheck)) {
    indicators.add('Page text contains KYC/OTP/UPI credential or APK prompt');
  }

  const limitations = [
    'Static HTML inspection only; webpage JavaScript, iframes, and external assets are never executed.',
  ];
  if (hasScriptBlocks) {
    limitations.push('Dynamic client-side JavaScript blocks were stripped without execution.');
  }
  if (textTruncated) {
    limitations.push(`Extracted content was truncated to ${maxTextChars} characters / byte limit.`);
  }
  if (!visibleText && (title || metaDescription || ogTitle || ogDescription)) {
    limitations.push('Visible body text was minimal or dynamically rendered; metadata only was extracted.');
  }

  const fetchStatus =
    !visibleText && !title && !metaDescription && !ogTitle && !ogDescription
      ? 'unavailable'
      : textTruncated || (!visibleText && Boolean(title || metaDescription || ogTitle))
        ? 'partial'
        : 'retrieved';

  return {
    fetchStatus,
    webpage: {
      title: title || ogTitle || null,
      metaDescription: metaDescription || ogDescription || null,
      ogTitle,
      ogDescription,
      originalDomain,
      finalDomain,
      finalUrl,
      httpStatus,
      contentType: contentType || 'text/html',
      truncated: textTruncated,
      headings,
      domStats: {
        bytesFetched: Buffer.byteLength(rawHtml, 'utf8'),
        formCount,
        sensitiveInputCount,
        scriptCountStripped: scriptTags.length,
        totalLinkCount: seenUrls.size,
      },
      contentSummary: visibleText,
      suspiciousIndicators: [...indicators],
      embeddedLinks: embeddedLinks.slice(0, 8),
      limitations,
    },
  };
}

export function validateRasterImageMagic(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 16) return null;
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    return 'image/png';
  }
  // JPEG: FF D8 FF
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return 'image/jpeg';
  }
  // WebP: RIFF....WEBP
  if (
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'image/webp';
  }
  return null;
}

const ALLOWED_SCREENSHOT_HOSTS = [
  'image.thum.io',
  'thum.io',
  'api.microlink.io',
  'microlink.io',
  's0.wp.com',
  'wp.com',
];

function isAllowedScreenshotProviderHost(hostname) {
  const host = String(hostname || '').toLowerCase();
  return ALLOWED_SCREENSHOT_HOSTS.some(
    (allowed) => host === allowed || host.endsWith(`.${allowed}`)
  );
}

function defaultBinaryImageRequest({
  parsed,
  pinnedIp,
  family,
  timeoutMs = 8000,
  maxBytes = 786432,
}) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const doneErr = (err) => {
      if (!settled) {
        settled = true;
        reject(err);
      }
    };
    const doneOk = (val) => {
      if (!settled) {
        settled = true;
        resolve(val);
      }
    };

    const req = https.request(
      parsed.toString(),
      {
        method: 'GET',
        agent: false,
        lookup: (_host, opts, cb) => {
          if (typeof opts === 'function') return opts(null, pinnedIp, family);
          if (opts && opts.all) return cb(null, [{ address: pinnedIp, family }]);
          return cb(null, pinnedIp, family);
        },
        headers: {
          'User-Agent':
            'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
          Accept: 'image/webp,image/png,image/jpeg,*/*;q=0.8',
        },
        timeout: timeoutMs,
      },
      (res) => {
        const status = res.statusCode || 0;
        const headers = res.headers || {};

        if (status >= 300 && status < 400 && headers.location) {
          res.resume();
          return doneOk({ status, headers, buffer: Buffer.alloc(0) });
        }

        const contentLength = Number(headers['content-length'] || 0);
        if (contentLength > maxBytes) {
          req.destroy();
          return doneErr(new Error(`Screenshot exceeds ${maxBytes} bytes`));
        }

        const chunks = [];
        let total = 0;
        res.on('data', (chunk) => {
          const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
          if (total + buf.length > maxBytes) {
            req.destroy();
            return doneErr(new Error(`Screenshot stream exceeded ${maxBytes} bytes`));
          }
          chunks.push(buf);
          total += buf.length;
        });
        res.on('end', () => {
          doneOk({ status, headers, buffer: Buffer.concat(chunks) });
        });
        res.on('error', (err) => doneErr(err));
      }
    );

    const timer = setTimeout(() => {
      req.destroy(new Error(`Screenshot fetch timed out after ${timeoutMs}ms`));
    }, timeoutMs);
    req.on('close', () => clearTimeout(timer));
    req.on('timeout', () => {
      req.destroy(new Error(`Screenshot socket timed out after ${timeoutMs}ms`));
    });
    req.on('error', (err) => doneErr(err));
    req.end();
  });
}

async function fetchProviderScreenshot(
  providerUrl,
  providerLabel,
  { timeoutMs, maxBytes, dnsLookup, binaryRequest }
) {
  let currentUrl = providerUrl;
  for (let hop = 0; hop <= 2; hop++) {
    const { parsed, pinnedIp, family } = await validateAndPinDestination(
      currentUrl,
      dnsLookup
    );
    if (
      parsed.protocol !== 'https:' ||
      !isAllowedScreenshotProviderHost(parsed.hostname)
    ) {
      return { ok: false, reason: 'Disallowed screenshot host' };
    }

    const res = await binaryRequest({
      parsed,
      pinnedIp,
      family,
      timeoutMs,
      maxBytes,
    });

    if (res.status >= 300 && res.status < 400 && res.headers?.location) {
      currentUrl = new URL(res.headers.location, parsed).toString();
      continue;
    }

    if (res.status !== 200) {
      return { ok: false, reason: `HTTP ${res.status}` };
    }

    const verifiedMime = validateRasterImageMagic(res.buffer);
    if (!verifiedMime) {
      return { ok: false, reason: 'Non-raster or placeholder image skipped' };
    }

    return {
      ok: true,
      provider: providerLabel,
      mime: verifiedMime,
      bytes: res.buffer.length,
      dataUrl: `data:${verifiedMime};base64,${res.buffer.toString('base64')}`,
    };
  }
  return { ok: false, reason: 'Exceeded screenshot redirect hops' };
}

/**
 * Captures a sandboxed raster screenshot of a public, non-SSRF HTTP(S) target URL
 * through isolated headless rendering providers without ever using the local browser.
 */
export async function captureIsolatedScreenshot(
  targetUrl,
  {
    timeoutMs = 8000,
    maxBytes = 786432,
    dnsLookup = (host) => dns.lookup(host, { all: true }),
    binaryRequest = defaultBinaryImageRequest,
  } = {}
) {
  let validatedTarget;
  try {
    validatedTarget = await validateAndPinDestination(targetUrl, dnsLookup);
  } catch (err) {
    return { ok: false, reason: err?.message || 'Target URL blocked' };
  }

  const cleanUrl = validatedTarget.parsed.toString().split('#')[0].slice(0, 500);
  const candidates = [
    {
      label: 'thum.io',
      url: `https://image.thum.io/get/width/800/noanimate/${cleanUrl}`,
      retryOnPlaceholder: false,
    },
    {
      label: 'microlink.io',
      url: `https://api.microlink.io/?url=${encodeURIComponent(cleanUrl)}&screenshot=true&screenshot.type=jpeg&viewport.width=960&viewport.height=600&embed=screenshot.url`,
      retryOnPlaceholder: false,
    },
    {
      label: 's0.wp.com',
      url: `https://s0.wp.com/mshots/v1/${encodeURIComponent(cleanUrl)}?w=800`,
      retryOnPlaceholder: true,
    },
  ];

  const failures = [];
  for (const candidate of candidates) {
    try {
      let attempt = await fetchProviderScreenshot(candidate.url, candidate.label, {
        timeoutMs,
        maxBytes,
        dnsLookup,
        binaryRequest,
      });
      if (
        !attempt.ok &&
        candidate.retryOnPlaceholder &&
        attempt.reason === 'Non-raster or placeholder image skipped'
      ) {
        await new Promise((r) => setTimeout(r, 1800));
        attempt = await fetchProviderScreenshot(candidate.url, candidate.label, {
          timeoutMs,
          maxBytes,
          dnsLookup,
          binaryRequest,
        });
      }
      if (attempt.ok) return attempt;
      failures.push(`${candidate.label}: ${attempt.reason}`);
    } catch (err) {
      failures.push(`${candidate.label}: ${err?.message || 'request failed'}`);
    }
  }

  return {
    ok: false,
    reason: failures[0] || 'Screenshot capture unavailable',
  };
}

/**
 * Performs isolated SSRF-guarded HTTP/HTTPS GET retrieval with hop-by-hop DNS pinning,
 * strict byte & timeout caps, binary magic-byte rejection, and static HTML extraction.
 */
export async function secureFetchWebpage(
  initialUrl,
  {
    maxRedirects = 3,
    timeoutMs = 5000,
    maxBytes = 524288,
    maxTextChars = 2500,
    captureScreenshot = false,
    screenshotTimeoutMs = 8000,
    screenshotMaxBytes = 786432,
    dnsLookup = (host) => dns.lookup(host, { all: true }),
    httpRequest = defaultStreamRequest,
    screenshotFetcher = captureIsolatedScreenshot,
  } = {}
) {
  let currentUrl = initialUrl;
  const redirectChain = [initialUrl];
  let originalDomain = null;

  try {
    originalDomain = new URL(initialUrl).hostname.toLowerCase();
  } catch {
    originalDomain = null;
  }

  try {
    for (let hop = 0; hop <= maxRedirects; hop++) {
      const { parsed, pinnedIp, family } = await validateAndPinDestination(
        currentUrl,
        dnsLookup
      );

      const response = await httpRequest({
        parsed,
        pinnedIp,
        family,
        method: 'GET',
        timeoutMs,
        maxBytes,
      });

      const status = Number(response?.status || 0);
      const headers = response?.headers || {};
      const location = headers.location;

      if (status >= 300 && status < 400 && location) {
        if (hop === maxRedirects) {
          throw makeUrlSecurityError(
            `Exceeded maximum redirect hops (${maxRedirects})`,
            'MAX_REDIRECTS_EXCEEDED',
            'unavailable'
          );
        }
        const nextUrl = new URL(location, parsed).toString();
        redirectChain.push(nextUrl);
        currentUrl = nextUrl;
        continue;
      }

      const finalDomain = parsed.hostname.toLowerCase();
      const rawContentType = String(headers['content-type'] || '')
        .split(';')[0]
        .trim()
        .toLowerCase();

      if (status >= 400) {
        return {
          fetchStatus: 'unavailable',
          resolvedUrl: currentUrl,
          redirectChain,
          originalDomain,
          finalDomain,
          httpStatus: status,
          errorCode: `HTTP_${status}`,
          errorMessage: `Remote server returned HTTP ${status}; webpage content could not be retrieved.`,
          webpage: {
            title: null,
            metaDescription: null,
            ogTitle: null,
            ogDescription: null,
            originalDomain,
            finalDomain,
            finalUrl: currentUrl,
            httpStatus: status,
            contentType: rawContentType || null,
            truncated: false,
            contentSummary: '',
            suspiciousIndicators: [],
            embeddedLinks: [],
            limitations: [
              `Webpage content could not be retrieved (HTTP ${status}). Verdict relies on lexical URL, rule, and AI text signals.`,
            ],
          },
        };
      }

      if (rawContentType && !ALLOWED_HTML_CONTENT_TYPES.has(rawContentType)) {
        throw makeUrlSecurityError(
          `Unsupported content type (${rawContentType})`,
          'UNSUPPORTED_CONTENT_TYPE',
          'unavailable'
        );
      }

      const body = String(response?.body || '');
      const magicErr = detectDisallowedBinaryMagic(Buffer.from(body.slice(0, 512), 'utf8'));
      if (magicErr) {
        throw makeUrlSecurityError(magicErr, 'BINARY_FILE_REJECTED', 'unavailable');
      }

      const extracted = extractWebpageEvidence(body, {
        finalUrl: currentUrl,
        originalDomain,
        finalDomain,
        httpStatus: status || 200,
        contentType: rawContentType || 'text/html',
        truncated: Boolean(response?.truncated),
        maxTextChars,
      });

      if (originalDomain && finalDomain && originalDomain !== finalDomain) {
        extracted.webpage.suspiciousIndicators.unshift(
          `Cross-domain redirect detected (${originalDomain} -> ${finalDomain})`
        );
      }

      if (captureScreenshot) {
        const shot = await screenshotFetcher(currentUrl, {
          timeoutMs: screenshotTimeoutMs,
          maxBytes: screenshotMaxBytes,
          dnsLookup,
        });
        if (shot?.ok && shot.dataUrl) {
          extracted.webpage.screenshotDataUrl = shot.dataUrl;
          extracted.webpage.screenshotProvider = shot.provider || 'sandbox';
          extracted.webpage.screenshotStatus = 'captured';
        } else {
          extracted.webpage.screenshotStatus = 'unavailable';
          extracted.webpage.screenshotFailureReason =
            shot?.reason || 'Screenshot capture unavailable';
        }
      }

      return {
        fetchStatus: extracted.fetchStatus,
        resolvedUrl: currentUrl,
        redirectChain,
        originalDomain,
        finalDomain,
        httpStatus: status || 200,
        errorCode: null,
        errorMessage: null,
        webpage: extracted.webpage,
      };
    }

    throw makeUrlSecurityError('Exceeded maximum redirects', 'MAX_REDIRECTS_EXCEEDED', 'unavailable');
  } catch (error) {
    const fetchStatus =
      error?.category === 'blocked' || String(error?.code || '').startsWith('SSRF_BLOCKED')
        ? 'blocked'
        : 'unavailable';

    return {
      fetchStatus,
      resolvedUrl: fetchStatus === 'blocked' ? null : currentUrl,
      redirectChain,
      originalDomain,
      finalDomain: null,
      httpStatus: null,
      errorCode: error?.code || 'FETCH_FAILED',
      errorMessage: error?.message || 'Webpage content could not be retrieved.',
      webpage: {
        title: null,
        metaDescription: null,
        ogTitle: null,
        ogDescription: null,
        originalDomain,
        finalDomain: null,
        finalUrl: null,
        httpStatus: null,
        contentType: null,
        truncated: false,
        contentSummary: '',
        suspiciousIndicators:
          fetchStatus === 'blocked'
            ? [`Blocked unsafe URL destination (${error?.code || 'SSRF_BLOCKED'})`]
            : [],
        embeddedLinks: [],
        limitations: [
          fetchStatus === 'blocked'
            ? `URL fetch blocked for security (${error?.code || 'SSRF_BLOCKED'}).`
            : `Webpage content could not be retrieved (${error?.message || 'network failure'}).`,
        ],
      },
    };
  }
}
