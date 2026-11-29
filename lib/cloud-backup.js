/**
 * Upload backup database ke cloud (Google Drive / OneDrive / S3) lewat rclone.
 *
 * Konfigurasi: `BACKUP_CLOUD_ENABLED=true` + `BACKUP_CLOUD_REMOTE=gdrive:CipiSMP-Backup`.
 * Modul ini tidak menyimpan kredensial apa pun — rclone di VPS mengurus auth
 * (`rclone config`). Semua hasil upload dicatat di tabel `cloud_backups`.
 */
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const config = require('../config');
const { getDb } = require('./database');
const { logger } = require('./logger');

function nowMs() {
  return Date.now();
}

function isConfigured() {
  return Boolean(config.cloudBackup.enabled && config.cloudBackup.remote);
}

function getCloudStatus() {
  const db = getDb();
  const last = db.get("SELECT * FROM cloud_backups ORDER BY uploaded_at DESC LIMIT 1");
  const totals = db.get(
    `SELECT COUNT(*) AS total,
            COALESCE(SUM(CASE WHEN status = 'uploaded' THEN 1 ELSE 0 END),0) AS uploaded,
            COALESCE(SUM(CASE WHEN status = 'simulated' THEN 1 ELSE 0 END),0) AS simulated,
            COALESCE(SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END),0) AS failed,
            COALESCE(SUM(size_bytes),0) AS bytes
     FROM cloud_backups`
  );
  return {
    enabled: Boolean(config.cloudBackup.enabled),
    configured: isConfigured(),
    remote: config.cloudBackup.remote || '',
    dryRun: Boolean(config.dryRun),
    lastUploadAt: last ? Number(last.uploaded_at) : null,
    lastStatus: last ? last.status : null,
    uploaded: Number(totals?.uploaded || 0),
    simulated: Number(totals?.simulated || 0),
    failed: Number(totals?.failed || 0),
    totalBytes: Number(totals?.bytes || 0),
  };
}

function recordCloudBackup({ fileName, remote, sizeBytes, status, message }) {
  const info = getDb().run(
    'INSERT INTO cloud_backups (file_name, remote, size_bytes, status, message, uploaded_at) VALUES (?, ?, ?, ?, ?, ?)',
    [fileName, remote || '', Number(sizeBytes) || 0, status, String(message || '').slice(0, 400), nowMs()]
  );
  return Number(info?.lastInsertRowid || 0);
}

function listCloudBackups(limit = 10) {
  return getDb().all('SELECT * FROM cloud_backups ORDER BY uploaded_at DESC LIMIT ?', [Math.max(1, Number(limit) || 10)]);
}

function defaultRunner(args, { timeoutMs = config.cloudBackup.timeoutMs } = {}) {
  return new Promise((resolve) => {
    execFile(
      config.cloudBackup.rcloneBin,
      args,
      { timeout: timeoutMs, maxBuffer: 1024 * 1024 },
      (err, stdout, stderr) => {
        if (err) {
          resolve({ ok: false, error: err.message, stdout: String(stdout || ''), stderr: String(stderr || '') });
          return;
        }
        resolve({ ok: true, stdout: String(stdout || ''), stderr: String(stderr || '') });
      }
    );
  });
}

/**
 * Upload satu file backup ke remote rclone.
 * @param {string} fileName nama file di folder backups
 */
async function uploadBackup(fileName, { runner = defaultRunner, force = false } = {}) {
  const clean = path.basename(String(fileName || ''));
  if (!clean) return { ok: false, reason: 'invalid_file' };
  if (!force && !config.cloudBackup.enabled) return { ok: false, reason: 'disabled' };
  if (!config.cloudBackup.remote) return { ok: false, reason: 'remote_not_configured' };

  const filePath = path.join(config.paths.backupsDir, clean);
  if (!fs.existsSync(filePath)) return { ok: false, reason: 'file_not_found' };

  const stat = fs.statSync(filePath);
  const remoteTarget = `${config.cloudBackup.remote.replace(/\/+$/, '')}/${clean}`;

  if (config.dryRun) {
    recordCloudBackup({
      fileName: clean,
      remote: remoteTarget,
      sizeBytes: stat.size,
      status: 'simulated',
      message: 'DRY_RUN aktif — upload tidak dijalankan',
    });
    return { ok: true, simulated: true, file: clean, remote: remoteTarget, size: stat.size };
  }

  const res = await runner(['copyto', filePath, remoteTarget, '--stats-one-line']);
  if (res?.ok) {
    recordCloudBackup({
      fileName: clean,
      remote: remoteTarget,
      sizeBytes: stat.size,
      status: 'uploaded',
      message: res.stdout || 'OK',
    });
    logger.info('CLOUD', `Backup ${clean} berhasil diunggah ke ${remoteTarget}`);
    return { ok: true, file: clean, remote: remoteTarget, size: stat.size };
  }

  const message = res?.error || res?.stderr || 'rclone gagal';
  recordCloudBackup({ fileName: clean, remote: remoteTarget, sizeBytes: stat.size, status: 'failed', message });
  logger.error('CLOUD', `Upload backup ${clean} gagal: ${message}`);
  return { ok: false, reason: 'rclone_failed', message };
}

async function uploadLatestBackup(opts = {}) {
  const dir = config.paths.backupsDir;
  if (!fs.existsSync(dir)) return { ok: false, reason: 'no_backup' };
  const rows = fs
    .readdirSync(dir)
    // Sertakan snapshot terenkripsi (`.enc`) supaya upload terbaru tetap jalan
    // ketika plaintext dihapus lewat BACKUP_ENCRYPT_REMOVE_PLAIN=true.
    .filter((f) => f.startsWith('cipismp-backup-') && (f.endsWith('.db') || f.endsWith('.db.enc') || f.endsWith('.enc')))
    .map((f) => ({ f, mtime: fs.statSync(path.join(dir, f)).mtimeMs }))
    .sort((a, b) => b.mtime - a.mtime);
  if (!rows.length) return { ok: false, reason: 'no_backup' };
  return uploadBackup(rows[0].f, opts);
}

/** Dipanggil otomatis oleh penjadwal backup (lihat lib/backup.js). */
async function autoUploadAfterBackup(fileName) {
  if (!config.cloudBackup.enabled || !config.cloudBackup.uploadAfterBackup) return { ok: false, reason: 'disabled' };
  try {
    return await uploadBackup(fileName);
  } catch (err) {
    logger.error('CLOUD', `Auto-upload backup gagal: ${err.message}`);
    return { ok: false, reason: 'exception', message: err.message };
  }
}

module.exports = {
  isConfigured,
  getCloudStatus,
  uploadBackup,
  uploadLatestBackup,
  autoUploadAfterBackup,
  listCloudBackups,
  recordCloudBackup,
};
