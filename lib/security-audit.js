/**
 * Security Posture Audit — pemeriksaan konfigurasi keamanan bot & panel.
 *
 * Dipakai `.security` (Owner) dan endpoint `/api/security/posture`.
 * Setiap temuan punya status pass / warn / fail + saran perbaikan singkat.
 */
const fs = require('fs');
const path = require('path');
const config = require('../config');
const { getDb, setSetting } = require('./database');
const { logger } = require('./logger');
const panel2fa = require('./panel-2fa');
const auditIntegrity = require('./audit-integrity');
const backupCrypto = require('./backup-crypto');
const lockdown = require('./lockdown');

const WEAK_PASSWORDS = new Set([
  'admin',
  'password',
  '12345678',
  '123456789',
  'qwerty123',
  'cipismp',
  'rahasia',
  'panel',
  'admin123',
]);

function check(id, label, evaluate) {
  try {
    const value = evaluate() || {};
    return {
      id,
      label,
      status: value.status || 'pass',
      detail: String(value.detail || ''),
      hint: String(value.hint || ''),
    };
  } catch (err) {
    return { id, label, status: 'fail', detail: `Pemeriksaan gagal: ${err.message}`, hint: 'Periksa konfigurasi.' };
  }
}

function fileMode(filePath) {
  try {
    if (!fs.existsSync(filePath)) return null;
    return fs.statSync(filePath).mode & 0o777;
  } catch {
    return null;
  }
}

function passwordCheck() {
  const password = String(config.panel.password || '');
  const username = String(config.panel.username || 'admin').toLowerCase();
  if (!password) {
    return {
      status: 'warn',
      detail: 'PANEL_PASSWORD kosong — PIN acak dibuat setiap restart.',
      hint: 'Set PANEL_PASSWORD minimal 12 karakter di .env.',
    };
  }
  if (password.length < 8 || WEAK_PASSWORDS.has(password.toLowerCase()) || password.toLowerCase() === username) {
    return { status: 'fail', detail: `Sandi panel terlalu lemah (${password.length} karakter).`, hint: 'Ganti dengan sandi 16+ karakter acak.' };
  }
  if (password.length < 12) {
    return { status: 'warn', detail: `Sandi panel ${password.length} karakter.`, hint: 'Gunakan minimal 12–16 karakter.' };
  }
  return { status: 'pass', detail: `Sandi panel kuat (${password.length} karakter).` };
}

function sessionSecretCheck() {
  const secret = String(config.panel.sessionSecret || '');
  if (!secret) {
    return { status: 'warn', detail: 'PANEL_SESSION_SECRET kosong (dibuat otomatis).', hint: 'Isi 64 karakter acak agar sesi tidak berubah saat restart.' };
  }
  if (secret.length < 32) {
    return { status: 'fail', detail: `PANEL_SESSION_SECRET hanya ${secret.length} karakter.`, hint: 'Gunakan 64 karakter hex acak.' };
  }
  return { status: 'pass', detail: `Secret sesi ${secret.length} karakter (HMAC-SHA256).` };
}

function bindHostCheck() {
  const host = String(config.panel.host || '0.0.0.0');
  const allowlist = Boolean(config.security.panelAllowlist);
  if (host === '127.0.0.1' || host === 'localhost' || host === '::1') {
    return { status: 'pass', detail: `Panel hanya mendengarkan di ${host}.` };
  }
  if (allowlist) return { status: 'pass', detail: `Panel terbuka di ${host}, tetapi allowlist IP aktif.` };
  return { status: 'warn', detail: `Panel mendengarkan di ${host} tanpa allowlist IP.`, hint: 'Isi PANEL_IP_ALLOWLIST atau bind ke 127.0.0.1 di balik reverse proxy.' };
}

function auditChainCheck() {
  const result = auditIntegrity.verifyChain({ limit: 300 });
  if (!result.ok) {
    return {
      status: 'fail',
      detail: `Rantai audit rusak di log #${result.brokenAt?.logId} (${result.reason}).`,
      hint: 'Audit log mungkin dimodifikasi. Periksa akses database & backup.',
    };
  }
  return { status: 'pass', detail: `${result.verified}/${result.checked} entri rantai audit valid.` };
}

function dbPermissionCheck() {
  const mode = fileMode(config.paths.databaseFile);
  if (mode === null) return { status: 'warn', detail: 'File database belum ada.', hint: 'Jalankan bot sekali agar DB terbentuk.' };
  if ((mode & 0o077) === 0) return { status: 'pass', detail: `Permission DB ${mode.toString(8)} (hanya pemilik).` };
  return { status: 'warn', detail: `Permission DB ${mode.toString(8)} dapat dibaca grup/lain.`, hint: `Jalankan: chmod 600 ${path.basename(config.paths.databaseFile)}` };
}

function envPermissionCheck() {
  const envPath = path.resolve(config.paths.root, '.env');
  const mode = fileMode(envPath);
  if (mode === null) return { status: 'pass', detail: 'Tidak ada file .env (konfigurasi via environment).' };
  if ((mode & 0o077) === 0) return { status: 'pass', detail: `Permission .env ${mode.toString(8)} aman.` };
  return { status: 'fail', detail: `.env bisa dibaca user lain (${mode.toString(8)}).`, hint: 'Jalankan: chmod 600 .env' };
}

function backupDirCheck() {
  const mode = fileMode(config.paths.backupsDir);
  if (mode === null) return { status: 'pass', detail: 'Folder backup belum dibuat (akan dibuat otomatis).' };
  if ((mode & 0o007) === 0) return { status: 'pass', detail: `Folder backup ${mode.toString(8)} tidak world-readable.` };
  return { status: 'warn', detail: `Folder backup world-accessible (${mode.toString(8)}).`, hint: 'chmod 700 backups' };
}

function runSecurityAudit({ persist = true } = {}) {
  const startedAt = Date.now();
  const db = getDb();

  const checks = [
    check('panel_password', 'Kekuatan sandi panel', passwordCheck),
    check('panel_2fa', '2FA panel (TOTP)', () =>
      panel2fa.is2faEnabled()
        ? { status: 'pass', detail: '2FA aktif untuk login panel.' }
        : { status: 'warn', detail: '2FA belum aktif.', hint: 'Aktifkan dari tab Security → Enable 2FA.' }
    ),
    check('session_secret', 'Secret sesi HMAC', sessionSecretCheck),
    check('panel_bind', 'Binding host panel', bindHostCheck),
    check('ip_allowlist', 'Allowlist IP panel', () =>
      config.security.panelAllowlist
        ? { status: 'pass', detail: `${config.security.panelAllowlist.split(',').filter(Boolean).length} entri allowlist.` }
        : { status: 'warn', detail: 'Allowlist IP belum diisi.', hint: 'Set PANEL_IP_ALLOWLIST=ip/32 atau CIDR.' }
    ),
    check('session_binding', 'Binding sesi ke IP', () =>
      config.security.bindSessionIp
        ? { status: 'pass', detail: 'Sesi terikat ke IP klien.' }
        : { status: 'warn', detail: 'Sesi panel masih bisa dipakai lintas IP.', hint: 'Set PANEL_BIND_SESSION_IP=true.' }
    ),
    check('lockout', 'Lockout brute-force', () =>
      Number(config.security.lockoutThreshold) > 0
        ? {
            status: 'pass',
            detail: `${config.security.lockoutThreshold} gagal/${config.security.lockoutWindowMinutes} menit → kunci ${config.security.lockoutMinutes} menit (maks ${config.security.lockoutMaxMinutes}).`,
          }
        : { status: 'fail', detail: 'Lockout login tidak aktif.', hint: 'Set PANEL_LOCKOUT_THRESHOLD=5.' }
    ),
    check('max_sessions', 'Batas sesi aktif', () =>
      Number(config.security.maxSessions) <= 5
        ? { status: 'pass', detail: `Maksimal ${config.security.maxSessions} sesi panel.` }
        : { status: 'warn', detail: `Batas sesi ${config.security.maxSessions} terlalu longgar.`, hint: 'Set PANEL_MAX_SESSIONS=5.' }
    ),
    check('audit_chain', 'Integritas rantai audit', auditChainCheck),
    check('backup_encryption', 'Enkripsi backup', () =>
      backupCrypto.isEnabled()
        ? { status: 'pass', detail: 'Snapshot dienkripsi AES-256-GCM.' }
        : { status: 'warn', detail: 'Backup masih plaintext.', hint: 'Set BACKUP_ENCRYPT_ENABLED=true + BACKUP_ENCRYPT_KEY.' }
    ),
    check('db_permissions', 'Permission file database', dbPermissionCheck),
    check('env_permissions', 'Permission file .env', envPermissionCheck),
    check('backup_dir', 'Permission folder backup', backupDirCheck),
    check('owner_whitelist', 'Whitelist Owner', () =>
      (config.ownerNumbers || []).length > 0
        ? { status: 'pass', detail: `${config.ownerNumbers.length} nomor Owner terdaftar.` }
        : { status: 'fail', detail: 'OWNER_NUMBERS kosong — tidak ada yang bisa menjalankan command Owner.', hint: 'Isi OWNER_NUMBERS di .env.' }
    ),
    check('lockdown', 'Status lockdown', () =>
      lockdown.isActive()
        ? { status: 'warn', detail: `Lockdown aktif: ${lockdown.getStatus().reason}` }
        : { status: 'pass', detail: 'Bot dalam kondisi normal.' }
    ),
  ];

  const totals = { pass: 0, warn: 0, fail: 0 };
  for (const item of checks) totals[item.status] += 1;
  const score = Math.round(((totals.pass * 100 + totals.warn * 50) / checks.length) * 10) / 10;
  const grade = score >= 90 ? 'A' : score >= 75 ? 'B' : score >= 60 ? 'C' : 'D';
  const suggestions = checks.filter((c) => c.status !== 'pass').map((c) => `${c.label}: ${c.hint || c.detail}`);

  const result = {
    ok: true,
    score,
    grade,
    totals,
    checks,
    suggestions,
    ranAt: Date.now(),
    durationMs: Date.now() - startedAt,
    integrity: auditIntegrity.getIntegrityStatus(),
    guard: {
      allowlist: config.security.panelAllowlist || '',
      bindSessionIp: Boolean(config.security.bindSessionIp),
      maxSessions: Number(config.security.maxSessions),
    },
    lockdown: lockdown.getStatus(),
    backupCrypto: backupCrypto.getCryptoStatus(),
    auditLogCount: Number(db.get('SELECT COUNT(*) AS total FROM logs')?.total || 0),
  };

  if (persist) {
    try {
      setSetting('security.posture', JSON.stringify({ score, grade, totals, ranAt: result.ranAt }));
    } catch (err) {
      logger.warn('SECURITY', `Gagal menyimpan hasil audit: ${err.message}`);
    }
  }
  return result;
}

module.exports = {
  WEAK_PASSWORDS,
  runSecurityAudit,
};
