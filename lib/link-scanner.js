/**
 * Pemindai tautan penipuan untuk Antilink grup.
 *
 * Lapisan pemeriksaan:
 *  1. heuristik URL   : IP literal, punycode (xn--), port aneh, TLD murah
 *  2. daftar hitam    : domain dari ANTISCAM_BLOCKED_HOSTS + bawaan
 *  3. kata kunci      : judi/slot/gacor/togel/phishing pada host maupun path
 *  4. shortlink       : bit.ly/tinyurl/s.id/... di-resolve (HEAD/GET, ikuti redirect)
 *                       lalu hasil akhirnya diperiksa ulang oleh lapisan 1-3
 *
 * Semua fungsi murni kecuali `resolveShortLink`, sehingga mudah diuji dengan
 * menyuntikkan `fetchImpl` palsu.
 */
const config = require('../config');

const URL_REGEX = /\bhttps?:\/\/[^\s<>"'`]+/gi;

const SHORTENER_HOSTS = new Set([
  'bit.ly',
  'bitly.com',
  'tinyurl.com',
  't.co',
  'goo.gl',
  'is.gd',
  'v.gd',
  'cutt.ly',
  'rb.gy',
  'rebrand.ly',
  'shorturl.at',
  's.id',
  't.ly',
  'tiny.cc',
  'shorte.st',
  'adf.ly',
  'ouo.io',
  'linkvertise.com',
  'linkshortify.com',
  'clk.sh',
  'shrinke.me',
  'short.gy',
  'bl.ink',
  'lnk.to',
  'surl.li',
  'tiny.one',
  'spoo.me',
  'justpaste.it',
]);

const BUILTIN_BLOCKED_HOSTS = [
  'sbcash88.com',
  'slotgacor.com',
  'maxwin77.com',
  'togelsydney.net',
];

// Kata kunci kuat: aman dicocokkan sebagai substring (tidak lazim di kata lain)
const STRONG_KEYWORDS = [
  'gacor',
  'maxwin',
  'togel',
  'judol',
  'judi',
  'sbobet',
  'slot88',
  'slotgacor',
  'deposit-pulsa',
  'poker88',
  'bandarqq',
  'free-nitro',
  'steamcommunity-gift',
  'claim-airdrop',
  'verifikasi-akun',
  'cek-pemenang',
  'login-ulang',
  'akun-terblokir',
  'topup-murah',
  'claim-hadiah',
];

// Subset kata kunci di atas yang menandakan phishing (bukan judi)
const PHISHING_KEYWORDS = [
  'free-nitro',
  'steamcommunity-gift',
  'claim-airdrop',
  'verifikasi-akun',
  'cek-pemenang',
  'login-ulang',
  'akun-terblokir',
  'topup-murah',
  'claim-hadiah',
];

// Kata kunci lemah: hanya dicocokkan sebagai kata utuh agar tidak salah tuduh
// (mis. "slot" di dalam "slotted", "rtp" di dalam "sertp").
const WEAK_KEYWORDS = ['slot', 'rtp', 'zeus', 'scatter', 'casino', 'jackpot', 'poker', 'roulette', 'toto'];

const GAMBLING_KEYWORDS = [...STRONG_KEYWORDS, ...WEAK_KEYWORDS];

const SUSPICIOUS_TLDS = [
  '.xyz',
  '.top',
  '.click',
  '.live',
  '.icu',
  '.cam',
  '.biz',
  '.monster',
  '.sbs',
  '.cfd',
  '.rest',
  '.bar',
  '.quest',
  '.fit',
  '.bond',
];

const IP_LITERAL_HOST = /^(\d{1,3}\.){3}\d{1,3}$/;

function safeParseUrl(rawUrl = '') {
  try {
    const url = new URL(String(rawUrl || '').trim());
    if (!['http:', 'https:'].includes(url.protocol)) return null;
    return url;
  } catch {
    return null;
  }
}

function extractUrls(text = '') {
  const found = String(text || '').match(URL_REGEX) || [];
  const cleaned = found
    .map((raw) => raw.replace(/[),.;!?]+$/, ''))
    .filter((raw) => safeParseUrl(raw));
  return [...new Set(cleaned)];
}

function normalizeHost(host = '') {
  return String(host || '')
    .toLowerCase()
    .replace(/^www\./, '')
    .replace(/\.$/, '');
}

function isShortenerHost(host = '') {
  const clean = normalizeHost(host);
  if (SHORTENER_HOSTS.has(clean)) return true;
  return [...SHORTENER_HOSTS].some((s) => clean.endsWith(`.${s}`));
}

function isBlockedHost(host = '') {
  const clean = normalizeHost(host);
  const list = [...BUILTIN_BLOCKED_HOSTS, ...(config.antiscam.blockedHosts || [])].map(normalizeHost);
  return list.some((blocked) => clean === blocked || clean.endsWith(`.${blocked}`));
}

function keywordHit(text = '') {
  const haystack = String(text || '').toLowerCase();
  for (const word of STRONG_KEYWORDS) {
    if (haystack.includes(word)) {
      const kind = PHISHING_KEYWORDS.includes(word) ? 'phishing' : 'judi';
      return { kind, word };
    }
  }
  for (const word of WEAK_KEYWORDS) {
    const pattern = new RegExp(`(?:^|[^a-z0-9])${word}(?:[^a-z0-9]|$)`);
    if (pattern.test(haystack)) return { kind: 'judi', word };
  }
  return null;
}

/**
 * Periksa satu URL tanpa jaringan.
 * @returns {{verdict: 'allow'|'block'|'resolve', reason: string, code: string}}
 */
function inspectUrl(rawUrl = '') {
  const url = safeParseUrl(rawUrl);
  if (!url) return { verdict: 'allow', reason: 'bukan URL http(s)', code: 'not_url' };

  const host = normalizeHost(url.hostname);

  if (isBlockedHost(host)) {
    return { verdict: 'block', reason: `domain ${host} ada di daftar hitam penipuan/judi`, code: 'blocked_host' };
  }

  if (IP_LITERAL_HOST.test(host)) {
    return { verdict: 'block', reason: `tautan memakai alamat IP langsung (${host})`, code: 'ip_literal' };
  }

  if (host.split('.').some((label) => label.startsWith('xn--'))) {
    return { verdict: 'block', reason: `domain punycode mencurigakan (${host})`, code: 'punycode' };
  }

  const hit = keywordHit(`${host} ${url.pathname} ${url.search}`);
  if (hit) {
    return {
      verdict: 'block',
      reason: `kata kunci ${hit.kind} terdeteksi ("${hit.word}")`,
      code: `${hit.kind}_keyword`,
    };
  }

  if (SUSPICIOUS_TLDS.some((tld) => host.endsWith(tld))) {
    return { verdict: 'block', reason: `TLD ${host.slice(host.lastIndexOf('.'))} sering dipakai situs judi`, code: 'suspicious_tld' };
  }

  if (isShortenerHost(host)) {
    return { verdict: 'resolve', reason: `shortlink ${host} perlu dibuka dulu`, code: 'shortener' };
  }

  return { verdict: 'allow', reason: 'aman', code: 'ok' };
}

/**
 * Ikuti redirect shortlink sampai URL final (dibatasi `maxHops`).
 * `fetchImpl` bisa diganti saat pengujian.
 */
async function resolveShortLink(rawUrl = '', { fetchImpl = globalThis.fetch, timeoutMs = config.antiscam.resolveTimeoutMs, maxHops = config.antiscam.maxResolveHops } = {}) {
  if (typeof fetchImpl !== 'function') {
    return { ok: false, reason: 'fetch_unavailable', url: rawUrl };
  }
  let current = String(rawUrl || '').trim();
  for (let hop = 0; hop < maxHops; hop += 1) {
    const controller = typeof AbortController === 'function' ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
    try {
      const res = await fetchImpl(current, {
        method: 'HEAD',
        redirect: 'manual',
        signal: controller ? controller.signal : undefined,
        headers: { 'User-Agent': 'CipiSMP-LinkScanner/1.0' },
      });
      if (timer) clearTimeout(timer);
      const status = Number(res?.status || 0);
      const location = res?.headers?.get ? res.headers.get('location') : null;
      if (status >= 300 && status < 400 && location) {
        const next = new URL(location, current).toString();
        if (next === current) return { ok: true, url: current, hops: hop + 1 };
        current = next;
        continue;
      }
      return { ok: true, url: current, hops: hop };
    } catch (err) {
      if (timer) clearTimeout(timer);
      return { ok: false, reason: err?.name === 'AbortError' ? 'timeout' : err?.message || 'fetch_error', url: current };
    }
  }
  return { ok: false, reason: 'too_many_redirects', url: current };
}

/**
 * Pindai seluruh teks pesan.
 * @returns {Promise<{blocked: boolean, reason: string, url: string, finalUrl: string, code: string}>}
 */
async function scanMessageLinks(text = '', opts = {}) {
  const urls = extractUrls(text);
  if (urls.length === 0) return { blocked: false, reason: '', url: '', finalUrl: '', code: 'no_url' };
  if (!config.antiscam.enabled && opts.force !== true) {
    return { blocked: false, reason: '', url: urls[0], finalUrl: urls[0], code: 'disabled' };
  }

  for (const url of urls) {
    const first = inspectUrl(url);
    if (first.verdict === 'block') {
      return { blocked: true, reason: first.reason, url, finalUrl: url, code: first.code };
    }
    if (first.verdict === 'resolve') {
      if (opts.resolve === false || config.antiscam.resolveShortlinks === false) continue;
      const resolved = await resolveShortLink(url, opts);
      if (!resolved.ok) continue;
      const finalCheck = inspectUrl(resolved.url);
      if (finalCheck.verdict !== 'allow') {
        return {
          blocked: true,
          reason: `shortlink ${normalizeHost(safeParseUrl(url)?.hostname || url)} mengarah ke tautan berbahaya: ${finalCheck.reason}`,
          url,
          finalUrl: resolved.url,
          code: `shortlink_${finalCheck.code}`,
        };
      }
    }
  }

  return { blocked: false, reason: '', url: urls[0], finalUrl: urls[0], code: 'ok' };
}

module.exports = {
  URL_REGEX,
  SHORTENER_HOSTS,
  GAMBLING_KEYWORDS,
  STRONG_KEYWORDS,
  WEAK_KEYWORDS,
  PHISHING_KEYWORDS,
  SUSPICIOUS_TLDS,
  extractUrls,
  normalizeHost,
  isShortenerHost,
  isBlockedHost,
  inspectUrl,
  resolveShortLink,
  scanMessageLinks,
};
