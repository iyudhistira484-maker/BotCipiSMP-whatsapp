/**
 * Diagnostik kesehatan sistem (`.doctor` + panel Health Card).
 * Semua pemeriksaan bersifat read-only dan tidak pernah mengirim data ke luar.
 */
const fs = require('fs');
const path = require('path');
const config = require('../config');
const { getDb } = require('./database');
const { listBackups } = require('./backup');
const { getCloudStatus } = require('./cloud-backup');
const { getWatchdogStatus, listIncidents } = require('./server-watchdog');
const panel2fa = require('./panel-2fa');

function safeCheck(id, label, fn) {
  const started = Date.now();
  try {
    const res = fn();
    return { id, label, status: res.status || 'ok', detail: res.detail || '', ms: Date.now() - started };
  } catch (err) {
    return { id, label, status: 'fail', detail: err.message, ms: Date.now() - started };
  }
}

function runDoctor({ commandCount = 0 } = {}) {
  const startedAt = Date.now();
  const checks = [];

  checks.push(
    safeCheck('db_integrity', 'Integritas SQLite', () => {
      const row = getDb().get('PRAGMA integrity_check');
      const value = String(Object.values(row || {})[0] || '');
      return { status: value.toLowerCase() === 'ok' ? 'ok' : 'fail', detail: value || 'tidak ada hasil' };
    })
  );

  checks.push(
    safeCheck('db_size', 'Ukuran & WAL Database', () => {
      const dbFile = config.paths.databaseFile;
      const size = fs.existsSync(dbFile) ? fs.statSync(dbFile).size : 0;
      const walFile = `${dbFile}-wal`;
      const walSize = fs.existsSync(walFile) ? fs.statSync(walFile).size : 0;
      const mb = (size / 1048576).toFixed(1);
      const walMb = (walSize / 1048576).toFixed(1);
      return {
        status: walSize > 256 * 1024 * 1024 ? 'warn' : 'ok',
        detail: `DB ${mb} MB · WAL ${walMb} MB`,
      };
    })
  );

  checks.push(
    safeCheck('disk', 'Ruang Disk VPS', () => {
      if (typeof fs.statfsSync !== 'function') return { status: 'warn', detail: 'statfs tidak tersedia di Node ini' };
      const st = fs.statfsSync(config.paths.databaseDir);
      const freePct = (st.bavail / st.blocks) * 100;
      const freeGb = (st.bavail * st.bsize) / 1073741824;
      return {
        status: freePct < 5 ? 'fail' : freePct < 15 ? 'warn' : 'ok',
        detail: `${freeGb.toFixed(1)} GB bebas (${freePct.toFixed(1)}%)`,
      };
    })
  );

  checks.push(
    safeCheck('backup', 'Kesegaran Backup', () => {
      const list = listBackups();
      if (!list.length) return { status: 'fail', detail: 'Belum ada backup sama sekali' };
      const newest = list[0];
      const ageMs = Date.now() - Number(newest.createdAt || newest.mtime || 0);
      const ageHours = ageMs / 3600000;
      return {
        status: ageHours > 36 ? 'warn' : 'ok',
        detail: `${list.length} file · terbaru ${ageHours < 1 ? 'baru saja' : `${ageHours.toFixed(1)} jam lalu`}`,
      };
    })
  );

  checks.push(
    safeCheck('cloud_backup', 'Backup Cloud', () => {
      const cloud = getCloudStatus();
      if (!cloud.enabled) return { status: 'warn', detail: 'Nonaktif (BACKUP_CLOUD_ENABLED=false)' };
      if (!cloud.configured) return { status: 'warn', detail: 'Remote rclone belum diisi' };
      return {
        status: cloud.failed > 0 ? 'warn' : 'ok',
        detail: `${cloud.uploaded} terunggah · ${cloud.failed} gagal`,
      };
    })
  );

  checks.push(
    safeCheck('wa_session', 'Sesi WhatsApp', () => {
      const creds = path.join(config.paths.session, 'creds.json');
      return {
        status: fs.existsSync(creds) ? 'ok' : 'warn',
        detail: fs.existsSync(creds) ? 'creds.json tersedia' : 'Session belum tertaut (pairing code diperlukan)',
      };
    })
  );

  checks.push(
    safeCheck('owner', 'Nomor Owner', () => {
      const owners = Array.isArray(config.ownerNumbers) ? config.ownerNumbers : [];
      if (!owners.length) {
        return {
          status: 'fail',
          detail: 'OWNER_NUMBERS kosong — command ownerOnly (.start, .console, .bc) tidak bisa dipakai siapa pun',
        };
      }
      const mask = (n) => `${String(n).slice(0, 4)}****${String(n).slice(-3)}`;
      const mirroredBot = owners.includes(
        String(config.pairingNumber || process.env.PAIRING_NUMBER || '').replace(/[^0-9]/g, '')
      );
      return {
        status: mirroredBot && owners.length === 1 ? 'warn' : 'ok',
        detail:
          `${owners.length} nomor: ${owners.map(mask).join(', ')}` +
          (mirroredBot && owners.length === 1
            ? ' — sepertinya nomor bot sendiri yang dipakai sebagai owner'
            : ''),
      };
    })
  );

  checks.push(
    safeCheck('pterodactyl', 'Pterodactyl API', () => {
      const cfg = config.pterodactyl || {};
      const filled = Boolean(cfg.panelUrl && cfg.apiKey && cfg.serverId);
      return {
        status: filled ? 'ok' : 'warn',
        detail: filled ? `Server ${cfg.serverId}` : 'PTERO_PANEL_URL/CLIENT_API_KEY/SERVER_ID belum lengkap',
      };
    })
  );

  checks.push(
    safeCheck('rcon', 'RCON Fallback', () => {
      const rcon = config.rcon || {};
      const filled = Boolean(rcon.host && rcon.port && rcon.password);
      return { status: filled ? 'ok' : 'warn', detail: filled ? `${rcon.host}:${rcon.port}` : 'RCON belum dikonfigurasi' };
    })
  );

  checks.push(
    safeCheck('watchdog', 'Server Watchdog', () => {
      const wd = typeof getWatchdogStatus === 'function' ? getWatchdogStatus() : {};
      const open = listIncidents(50).filter((i) => !i.resolvedAt);
      return {
        status: open.length > 0 ? 'warn' : 'ok',
        detail: `${wd.running ? 'berjalan' : 'siaga'} · ${open.length} insiden terbuka`,
      };
    })
  );

  checks.push(
    safeCheck('panel_2fa', 'Keamanan Panel', () => {
      const enabled = panel2fa.is2faEnabled();
      return {
        status: enabled ? 'ok' : config.panel.require2fa ? 'fail' : 'warn',
        detail: enabled ? '2FA TOTP aktif' : '2FA belum diaktifkan',
      };
    })
  );

  checks.push(
    safeCheck('commands', 'Registry Command', () => {
      const count = Number(commandCount) || 0;
      return { status: count > 0 ? 'ok' : 'warn', detail: `${count} command utama dimuat` };
    })
  );

  const ok = checks.filter((c) => c.status === 'ok').length;
  const warn = checks.filter((c) => c.status === 'warn').length;
  const fail = checks.filter((c) => c.status === 'fail').length;

  return {
    total: checks.length,
    ok,
    warn,
    fail,
    healthy: fail === 0,
    checks,
    durationMs: Date.now() - startedAt,
    generatedAt: Date.now(),
  };
}

function formatDoctorReport(report) {
  const icon = (status) => (status === 'ok' ? '✅' : status === 'warn' ? '⚠️' : '❌');
  const lines = [
    `Status : ${report.healthy ? 'SEHAT ✿' : 'PERLU PERHATIAN'}`,
    `Ringkas: ${report.ok} OK · ${report.warn} peringatan · ${report.fail} gagal`,
    '',
    ...report.checks.map((c) => `${icon(c.status)} ${c.label} — ${c.detail} (${c.ms}ms)`),
  ];
  return lines.join('\n');
}

module.exports = { runDoctor, formatDoctorReport };
