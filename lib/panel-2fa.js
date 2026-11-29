/**
 * Keamanan Cipi Panel: 2FA (TOTP RFC 6238) + manajemen sesi per-device.
 *
 * - Secret disimpan di tabel `settings` (bukan di file .env) agar bisa
 *   diaktifkan langsung dari panel tanpa restart.
 * - Setiap login menghasilkan `jti` yang dicatat di tabel `panel_sessions`
 *   (IP + user-agent), sehingga bisa dicabut satu-satu atau sekaligus
 *   ("logout semua device") dengan menaikkan `panel_session_epoch`.
 */
const crypto = require('crypto');
const { getDb, getSetting, setSetting, addAuditLog } = require('./database');

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const DEFAULT_STEP_SEC = 30;
const DEFAULT_DIGITS = 6;
const DEFAULT_ISSUER = 'Cipi Panel';

const SETTING_SECRET = 'panel_2fa_secret';
const SETTING_ENABLED = 'panel_2fa_enabled';
const SETTING_ENABLED_AT = 'panel_2fa_enabled_at';
const SETTING_EPOCH = 'panel_session_epoch';

// ── Base32 (RFC 4648, tanpa padding) ────────────────────────────────
function base32Encode(buffer) {
  const bytes = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer || '');
  let bits = 0;
  let value = 0;
  let output = '';
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  return output;
}

function base32Decode(input = '') {
  const clean = String(input || '')
    .toUpperCase()
    .replace(/[^A-Z2-7]/g, '');
  let bits = 0;
  let value = 0;
  const out = [];
  for (const char of clean) {
    const idx = BASE32_ALPHABET.indexOf(char);
    if (idx === -1) continue;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

// ── TOTP ────────────────────────────────────────────────────────────
function generateSecret(bytes = 20) {
  return base32Encode(crypto.randomBytes(bytes));
}

function hotp(secret, counter, digits = DEFAULT_DIGITS) {
  const key = base32Decode(secret);
  if (!key.length) return '';
  const buf = Buffer.alloc(8);
  buf.writeUInt32BE(Math.floor(counter / 0x100000000), 0);
  buf.writeUInt32BE(counter % 0x100000000, 4);
  const hmac = crypto.createHmac('sha1', key).update(buf).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const binary =
    ((hmac[offset] & 0x7f) << 24) |
    ((hmac[offset + 1] & 0xff) << 16) |
    ((hmac[offset + 2] & 0xff) << 8) |
    (hmac[offset + 3] & 0xff);
  return String(binary % 10 ** digits).padStart(digits, '0');
}

function totpAt(secret, timeMs = Date.now(), stepSec = DEFAULT_STEP_SEC) {
  return hotp(secret, Math.floor(timeMs / 1000 / stepSec));
}

function normalizeCode(code = '') {
  return String(code || '').replace(/[\s-]+/g, '').trim();
}

/**
 * Verifikasi kode TOTP dengan toleransi ±window langkah (default 1 = ±30 detik).
 */
function verifyTotp(secret = '', code = '', { window = 1, timeMs = Date.now(), stepSec = DEFAULT_STEP_SEC } = {}) {
  const clean = normalizeCode(code);
  if (!secret || !/^\d{6}$/.test(clean)) return false;
  const counter = Math.floor(timeMs / 1000 / stepSec);
  for (let drift = -window; drift <= window; drift += 1) {
    const candidate = hotp(secret, counter + drift);
    if (candidate && crypto.timingSafeEqual(Buffer.from(candidate), Buffer.from(clean))) return true;
  }
  return false;
}

function buildOtpauthUri({ secret, username = 'admin', issuer = DEFAULT_ISSUER } = {}) {
  const label = encodeURIComponent(`${issuer}:${username}`);
  const params = new URLSearchParams({
    secret: String(secret || ''),
    issuer,
    algorithm: 'SHA1',
    digits: String(DEFAULT_DIGITS),
    period: String(DEFAULT_STEP_SEC),
  });
  return `otpauth://totp/${label}?${params.toString()}`;
}

// ── Status & aktivasi 2FA ───────────────────────────────────────────
function getSecret() {
  return String(getSetting(SETTING_SECRET, '') || '');
}

function is2faEnabled() {
  return String(getSetting(SETTING_ENABLED, '0')) === '1' && getSecret().length > 0;
}

function get2faStatus(username = 'admin') {
  const secret = getSecret();
  const enabled = is2faEnabled();
  return {
    enabled,
    enabledAt: Number(getSetting(SETTING_ENABLED_AT, 0) || 0) || null,
    pendingSetup: !enabled && secret.length > 0,
    // Secret hanya dikembalikan bila 2FA belum aktif (proses setup)
    secret: enabled ? null : secret || null,
    otpauthUri: !enabled && secret ? buildOtpauthUri({ secret, username }) : null,
    sessionsActive: countActiveSessions(),
    sessionEpoch: getSessionEpoch(),
  };
}

function startSetup(username = 'admin') {
  if (is2faEnabled()) {
    return { ok: false, reason: 'already_enabled', error: '2FA sudah aktif. Nonaktifkan dulu bila ingin membuat secret baru.' };
  }
  const secret = generateSecret();
  setSetting(SETTING_SECRET, secret);
  setSetting(SETTING_ENABLED, '0');
  addAuditLog({
    category: 'panel_auth',
    actorJid: `panel:${username}`,
    target: 'totp',
    action: '2fa_setup_started',
  });
  return {
    ok: true,
    secret,
    otpauthUri: buildOtpauthUri({ secret, username }),
    manualKey: secret.match(/.{1,4}/g)?.join(' ') || secret,
  };
}

function enable2fa(code, username = 'admin') {
  const secret = getSecret();
  if (!secret) return { ok: false, reason: 'no_secret', error: 'Mulai setup 2FA terlebih dahulu.' };
  if (!verifyTotp(secret, code)) return { ok: false, reason: 'invalid_code', error: 'Kode 2FA tidak cocok atau kedaluwarsa.' };

  setSetting(SETTING_ENABLED, '1');
  setSetting(SETTING_ENABLED_AT, Date.now());
  addAuditLog({
    category: 'panel_auth',
    actorJid: `panel:${username}`,
    target: 'totp',
    action: '2fa_enabled',
  });
  return { ok: true, enabled: true };
}

function disable2fa(code, username = 'admin') {
  if (!is2faEnabled()) return { ok: false, reason: 'not_enabled', error: '2FA belum aktif.' };
  if (!verifyTotp(getSecret(), code)) return { ok: false, reason: 'invalid_code', error: 'Kode 2FA tidak cocok.' };

  setSetting(SETTING_ENABLED, '0');
  setSetting(SETTING_SECRET, '');
  addAuditLog({
    level: 'warn',
    category: 'panel_auth',
    actorJid: `panel:${username}`,
    target: 'totp',
    action: '2fa_disabled',
  });
  return { ok: true, enabled: false };
}

// ── Sesi per-device ─────────────────────────────────────────────────
function getSessionEpoch() {
  return Number(getSetting(SETTING_EPOCH, 1) || 1);
}

function bumpSessionEpoch() {
  const next = getSessionEpoch() + 1;
  setSetting(SETTING_EPOCH, next);
  return next;
}

function registerSession({ jti, username = 'admin', ip = '', userAgent = '' } = {}) {
  const now = Date.now();
  getDb().run(
    `INSERT OR REPLACE INTO panel_sessions (jti, username, ip, user_agent, created_at, last_seen, revoked_at)
     VALUES (?, ?, ?, ?, ?, ?, NULL)`,
    [String(jti), String(username), String(ip).slice(0, 80), String(userAgent).slice(0, 200), now, now]
  );
  return { jti, username, createdAt: now };
}

function touchSession(jti) {
  if (!jti) return;
  getDb().run('UPDATE panel_sessions SET last_seen = ? WHERE jti = ?', [Date.now(), String(jti)]);
}

function getSession(jti) {
  if (!jti) return null;
  return getDb().get('SELECT * FROM panel_sessions WHERE jti = ?', [String(jti)]) || null;
}

function isSessionActive(jti) {
  if (!jti) return false;
  const row = getDb().get('SELECT revoked_at FROM panel_sessions WHERE jti = ?', [String(jti)]);
  return Boolean(row) && !row.revoked_at;
}

function revokeSession(jti, actor = 'panel') {
  const res = getDb().run('UPDATE panel_sessions SET revoked_at = ? WHERE jti = ? AND revoked_at IS NULL', [
    Date.now(),
    String(jti),
  ]);
  addAuditLog({
    level: 'warn',
    category: 'panel_auth',
    actorJid: String(actor),
    target: String(jti),
    action: 'session_revoked',
  });
  return { ok: true, revoked: Number(res?.changes || 0) };
}

function revokeAllSessions(actor = 'panel', { keepJti = null } = {}) {
  const now = Date.now();
  const epoch = bumpSessionEpoch();
  const res = getDb().run(
    'UPDATE panel_sessions SET revoked_at = ? WHERE revoked_at IS NULL AND jti <> ?',
    [now, String(keepJti || '')]
  );
  addAuditLog({
    level: 'warn',
    category: 'panel_auth',
    actorJid: String(actor),
    target: 'all_devices',
    action: 'session_revoke_all',
    details: { revoked: Number(res?.changes || 0), epoch },
  });
  return { ok: true, revoked: Number(res?.changes || 0), epoch };
}

/** Cabut seluruh sesi milik satu akun staff (dipakai saat role/status berubah). */
function revokeUserSessions(username, actor = 'panel') {
  const user = String(username || '').toLowerCase();
  if (!user) return { ok: false, revoked: 0 };
  const res = getDb().run(
    'UPDATE panel_sessions SET revoked_at = ? WHERE username = ? AND revoked_at IS NULL',
    [Date.now(), user]
  );
  addAuditLog({
    level: 'warn',
    category: 'panel_auth',
    actorJid: String(actor),
    target: user,
    action: 'session_revoke_user',
    details: { revoked: Number(res?.changes || 0) },
  });
  return { ok: true, revoked: Number(res?.changes || 0) };
}

function countActiveSessions() {
  const row = getDb().get('SELECT COUNT(*) AS total FROM panel_sessions WHERE revoked_at IS NULL');
  return Number(row?.total || 0);
}

function listSessions(limit = 20) {
  const safeLimit = Math.max(1, Math.min(100, Number(limit || 20)));
  return getDb()
    .all('SELECT * FROM panel_sessions ORDER BY last_seen DESC LIMIT ?', [safeLimit])
    .map((row) => ({
      jti: row.jti,
      username: row.username,
      ip: row.ip,
      userAgent: row.user_agent,
      createdAt: row.created_at,
      lastSeen: row.last_seen,
      revoked: Boolean(row.revoked_at),
      revokedAt: row.revoked_at || null,
    }));
}

module.exports = {
  base32Encode,
  base32Decode,
  generateSecret,
  totpAt,
  verifyTotp,
  buildOtpauthUri,
  is2faEnabled,
  getSecret,
  get2faStatus,
  startSetup,
  enable2fa,
  disable2fa,
  getSessionEpoch,
  bumpSessionEpoch,
  registerSession,
  touchSession,
  getSession,
  isSessionActive,
  revokeSession,
  revokeAllSessions,
  revokeUserSessions,
  countActiveSessions,
  listSessions,
};
