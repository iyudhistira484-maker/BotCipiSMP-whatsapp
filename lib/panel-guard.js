/**
 * Panel Guard — pertahanan login & sesi Cipi Panel.
 *
 * - Allowlist IP/CIDR (`PANEL_IP_ALLOWLIST`)
 * - Lockout persisten per IP & per username dengan eskalasi durasi
 * - Binding sesi ke IP klien (`PANEL_BIND_SESSION_IP`)
 * - Batas sesi aktif (`PANEL_MAX_SESSIONS`)
 * - Notifikasi login sukses/gagal beruntun ke Owner via WhatsApp
 */
const net = require('net');
const config = require('../config');
const { getDb, addAuditLog } = require('./database');
const { logger } = require('./logger');
const notifier = require('./notifier');

function nowMs() {
  return Date.now();
}

function normalizeIp(raw) {
  const ip = String(raw || '').trim();
  if (!ip) return '';
  if (ip.startsWith('::ffff:')) return ip.slice(7);
  if (ip === '::1') return '127.0.0.1';
  return ip.split(',')[0].trim();
}

function ipToLong(ip) {
  if (!net.isIPv4(ip)) return null;
  return ip.split('.').reduce((acc, part) => (acc << 8) + Number(part), 0) >>> 0;
}

function entryToRule(entry) {
  const raw = String(entry || '').trim();
  if (!raw) return null;
  if (raw.includes('/')) {
    const [base, bitsRaw] = raw.split('/');
    const long = ipToLong(base.trim());
    const bits = Number(bitsRaw);
    if (long === null || !Number.isFinite(bits) || bits < 0 || bits > 32) return null;
    const mask = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0;
    return { type: 'cidr', long, mask };
  }
  if (net.isIPv4(raw)) return { type: 'ip', long: ipToLong(raw) };
  // IPv6 boleh dicocokkan persis; string lain tidak akan pernah sama dengan
  // alamat IP klien sehingga dianggap tidak valid (fail-closed + warning).
  if (net.isIPv6(raw)) return { type: 'exact', value: raw.toLowerCase() };
  return null;
}

function getAllowlistEntries() {
  return String(config.security.panelAllowlist || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

function getAllowlistRules() {
  return getAllowlistEntries().map((s) => entryToRule(s)).filter(Boolean);
}

/**
 * Allowlist dianggap aktif bila ADA entri yang diisi — termasuk entri tidak
 * valid — supaya salah tulis CIDR tidak diam-diam membuka panel (fail-closed).
 */
function isAllowlistEnabled() {
  return getAllowlistEntries().length > 0;
}

function getInvalidAllowlistEntries() {
  return getAllowlistEntries().filter((entry) => entryToRule(entry) === null);
}

function isIpAllowed(rawIp) {
  const ip = normalizeIp(rawIp);
  if (!isAllowlistEnabled()) return { allowed: true, enabled: false, ip };
  if (!ip) return { allowed: false, enabled: true, ip };
  if (ip === '127.0.0.1') return { allowed: true, enabled: true, ip, loopback: true };

  const rules = getAllowlistRules();
  if (!rules.length) {
    // Semua entri tidak valid: tolak semua kecuali loopback (fail-closed).
    return { allowed: false, enabled: true, ip, invalidEntries: getInvalidAllowlistEntries() };
  }

  const long = ipToLong(ip);
  for (const rule of rules) {
    if (rule.type === 'exact' && rule.value === ip.toLowerCase()) return { allowed: true, enabled: true, ip };
    if (rule.type === 'ip' && long !== null && rule.long === long) return { allowed: true, enabled: true, ip };
    if (rule.type === 'cidr' && long !== null && ((long & rule.mask) >>> 0) === ((rule.long & rule.mask) >>> 0)) {
      return { allowed: true, enabled: true, ip };
    }
  }
  return { allowed: false, enabled: true, ip };
}

function buildLockKeys({ ip, username }) {
  const keys = [];
  const normIp = normalizeIp(ip);
  if (normIp) keys.push({ key: `ip:${normIp}`, kind: 'ip' });
  const user = String(username || '').toLowerCase().slice(0, 32);
  if (user) keys.push({ key: `user:${user}`, kind: 'username' });
  return keys;
}

function countRecentFailures(column, value, windowMinutes) {
  if (!value) return 0;
  const col = column === 'ip' ? 'ip' : 'username';
  const row = getDb().get(
    `SELECT COUNT(*) AS total FROM login_attempts WHERE ${col} = ? AND success = 0 AND created_at >= ?`,
    [String(value), nowMs() - Number(windowMinutes) * 60000]
  );
  return Number(row?.total || 0);
}

function recordLoginAttempt({ ip, username, success, userAgent = '' }) {
  try {
    getDb().run(
      'INSERT INTO login_attempts (ip, username, success, user_agent, created_at) VALUES (?, ?, ?, ?, ?)',
      [normalizeIp(ip), String(username || '').toLowerCase().slice(0, 32), success ? 1 : 0, String(userAgent).slice(0, 160), nowMs()]
    );
  } catch (err) {
    logger.warn('GUARD', `Gagal mencatat percobaan login: ${err.message}`);
  }
}

function getActiveLock(lockKey) {
  const row = getDb().get('SELECT * FROM security_locks WHERE lock_key = ?', [String(lockKey)]);
  if (!row) return null;
  if (Number(row.locked_until) <= nowMs()) return null;
  return row;
}

function checkLogin({ ip, username }) {
  const allow = isIpAllowed(ip);
  if (!allow.allowed) {
    return {
      allowed: false,
      reason: 'ip_blocked',
      message: 'Alamat IP ini tidak diizinkan mengakses panel (PANEL_IP_ALLOWLIST).',
    };
  }

  for (const target of buildLockKeys({ ip, username })) {
    const lock = getActiveLock(target.key);
    if (lock) {
      return {
        allowed: false,
        reason: 'locked',
        retryAfterSec: Math.max(1, Math.ceil((Number(lock.locked_until) - nowMs()) / 1000)),
        lockedUntil: Number(lock.locked_until),
        lockKind: lock.kind,
        strikes: Number(lock.strikes || 1),
        message: `Akses dikunci sementara (${lock.kind === 'ip' ? 'IP' : 'username'}) karena percobaan login gagal berulang.`,
      };
    }
  }
  return { allowed: true, reason: 'ok' };
}

function applyLock(target, reason) {
  const db = getDb();
  const existing = db.get('SELECT * FROM security_locks WHERE lock_key = ?', [target.key]);
  const strikes = existing ? Math.min(6, Number(existing.strikes || 1) + 1) : 1;
  const baseMinutes = Number(config.security.lockoutMinutes || 15);
  const durationMs = Math.min(
    Number(config.security.lockoutMaxMinutes || 1440) * 60000,
    baseMinutes * 60000 * Math.pow(2, strikes - 1)
  );
  const lockedUntil = nowMs() + durationMs;
  db.run(
    `INSERT INTO security_locks (lock_key, kind, reason, strikes, locked_until, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(lock_key) DO UPDATE SET
       strikes = excluded.strikes,
       reason = excluded.reason,
       locked_until = excluded.locked_until,
       updated_at = excluded.updated_at`,
    [target.key, target.kind, String(reason || '').slice(0, 120), strikes, lockedUntil, nowMs(), nowMs()]
  );
  return { key: target.key, kind: target.kind, strikes, lockedUntil, durationMs };
}

function registerFailure({ ip, username, reason = 'wrong_credentials' }) {
  recordLoginAttempt({ ip, username, success: false });
  const threshold = Number(config.security.lockoutThreshold || 5);
  const windowMinutes = Number(config.security.lockoutWindowMinutes || 15);
  const locks = [];

  for (const target of buildLockKeys({ ip, username })) {
    const failures =
      target.kind === 'ip'
        ? countRecentFailures('ip', normalizeIp(ip), windowMinutes)
        : countRecentFailures('username', String(username || '').toLowerCase(), windowMinutes);
    if (failures >= threshold) locks.push(applyLock(target, reason));
  }

  if (locks.length) {
    addAuditLog({
      level: 'warn',
      category: 'panel_auth',
      actorJid: `ip:${normalizeIp(ip)}`,
      target: String(username || 'unknown').toLowerCase(),
      action: 'panel_login_locked',
      details: { locks: locks.map((l) => ({ key: l.key, strikes: l.strikes, until: l.lockedUntil })) },
    });
    logger.warn('GUARD', `Lockout login aktif untuk ${locks.map((l) => l.key).join(', ')}`);
  }

  return { locks };
}

function registerSuccess({ ip, username, userAgent = '' }) {
  recordLoginAttempt({ ip, username, success: true, userAgent });
  const db = getDb();
  for (const target of buildLockKeys({ ip, username })) {
    db.run('DELETE FROM security_locks WHERE lock_key = ?', [target.key]);
  }
}

function clearExpiredLocks() {
  const res = getDb().run('DELETE FROM security_locks WHERE locked_until <= ?', [nowMs()]);
  return { removed: Number(res?.changes || 0) };
}

function clearAllLocks(actor = 'panel') {
  const res = getDb().run('DELETE FROM security_locks');
  addAuditLog({
    level: 'warn',
    category: 'panel_auth',
    actorJid: String(actor),
    target: 'security_locks',
    action: 'panel_locks_cleared',
    details: { cleared: Number(res?.changes || 0) },
  });
  return { ok: true, cleared: Number(res?.changes || 0) };
}

function countActiveSessions() {
  const row = getDb().get('SELECT COUNT(*) AS total FROM panel_sessions WHERE revoked_at IS NULL');
  return Number(row?.total || 0);
}

function enforceSessionLimit(actor = 'panel') {
  const max = Number(config.security.maxSessions || 5);
  const db = getDb();
  const sessions = db.all(
    'SELECT jti FROM panel_sessions WHERE revoked_at IS NULL ORDER BY last_seen DESC'
  );
  if (sessions.length <= max) return { revoked: 0, max };
  const excess = sessions.slice(max);
  for (const sess of excess) {
    db.run('UPDATE panel_sessions SET revoked_at = ? WHERE jti = ?', [nowMs(), sess.jti]);
  }
  addAuditLog({
    level: 'warn',
    category: 'panel_auth',
    actorJid: actor,
    target: 'sessions',
    action: 'session_limit_enforced',
    details: { revoked: excess.length, max },
  });
  return { revoked: excess.length, max };
}

async function notifyLogin({ success, username, ip, userAgent = '', reason = '' }) {
  if (!config.security.notifyLogins) return { sent: false, reason: 'disabled' };
  try {
    if (!notifier.isReady || !notifier.isReady()) return { sent: false, reason: 'wa_offline' };
    const head = success ? 'LOGIN PANEL BERHASIL' : 'LOGIN PANEL GAGAL';
    const lines = [
      `${head}`,
      `Akun : ${String(username || 'unknown')}`,
      `IP   : ${normalizeIp(ip) || 'unknown'}`,
      `Waktu: ${new Date().toISOString()}`,
    ];
    if (!success && reason) lines.push(`Alasan: ${reason}`);
    if (userAgent) lines.push(`Device: ${String(userAgent).slice(0, 80)}`);
    await notifier.notifyOwners(lines.join('\n'), { tag: 'panel_login' });
    return { sent: true };
  } catch (err) {
    logger.warn('GUARD', `Notifikasi login gagal dikirim: ${err.message}`);
    return { sent: false, reason: 'error' };
  }
}

function pruneLoginAttempts(days = 30) {
  try {
    const res = getDb().run('DELETE FROM login_attempts WHERE created_at < ?', [
      nowMs() - Math.max(1, Number(days) || 30) * 86400000,
    ]);
    return { removed: Number(res?.changes || 0) };
  } catch {
    return { removed: 0 };
  }
}

function getGuardStatus() {
  const db = getDb();
  const now = nowMs();
  clearExpiredLocks();
  pruneLoginAttempts(30);
  const locks = db
    .all('SELECT * FROM security_locks WHERE locked_until > ? ORDER BY locked_until ASC', [now])
    .map((row) => ({
      key: row.lock_key,
      kind: row.kind,
      strikes: Number(row.strikes || 1),
      lockedUntil: Number(row.locked_until),
      reason: row.reason,
    }));
  const attempts24h = db.get('SELECT COUNT(*) AS total FROM login_attempts WHERE created_at >= ?', [now - 86400000]);
  const failures24h = db.get(
    'SELECT COUNT(*) AS total FROM login_attempts WHERE success = 0 AND created_at >= ?',
    [now - 86400000]
  );
  const recent = db.all(
    'SELECT ip, username, success, user_agent, created_at FROM login_attempts ORDER BY id DESC LIMIT 10'
  );

  return {
    allowlistEnabled: isAllowlistEnabled(),
    allowlist: getAllowlistEntries(),
    invalidAllowlistEntries: getInvalidAllowlistEntries(),
    lockout: {
      threshold: Number(config.security.lockoutThreshold),
      windowMinutes: Number(config.security.lockoutWindowMinutes),
      baseMinutes: Number(config.security.lockoutMinutes),
      maxMinutes: Number(config.security.lockoutMaxMinutes),
    },
    bindSessionIp: Boolean(config.security.bindSessionIp),
    maxSessions: Number(config.security.maxSessions),
    notifyLogins: Boolean(config.security.notifyLogins),
    activeLocks: locks,
    attempts24h: Number(attempts24h?.total || 0),
    failures24h: Number(failures24h?.total || 0),
    activeSessions: countActiveSessions(),
    recentAttempts: recent.map((row) => ({
      ip: row.ip,
      username: row.username,
      success: Boolean(row.success),
      userAgent: row.user_agent,
      createdAt: Number(row.created_at),
    })),
  };
}

module.exports = {
  normalizeIp,
  ipToLong,
  isIpAllowed,
  isAllowlistEnabled,
  checkLogin,
  registerFailure,
  registerSuccess,
  recordLoginAttempt,
  getActiveLock,
  clearExpiredLocks,
  clearAllLocks,
  enforceSessionLimit,
  notifyLogin,
  getGuardStatus,
  countActiveSessions,
  pruneLoginAttempts,
  getInvalidAllowlistEntries,
};
