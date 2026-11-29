const fs = require('fs');
const path = require('path');
const cron = require('node-cron');
const config = require('../config');
const { getDb, addAuditLog } = require('./database');
const { logger, getWibParts } = require('./logger');
const { pruneOldDailyLimits } = require('./limits');

fs.mkdirSync(config.paths.backupsDir, { recursive: true });

let scheduledTask = null;
let midnightCleanupTask = null;

/**
 * Ambil daftar file backup database terurut dari yang terbaru ke terlama
 * @returns {{ fileName: string, filePath: string, mtimeMs: number, sizeBytes: number }[]}
 */
function listBackups() {
  if (!fs.existsSync(config.paths.backupsDir)) return [];
  return fs
    .readdirSync(config.paths.backupsDir)
    .filter((f) => f.startsWith('cipismp-backup-') && f.endsWith('.db'))
    .map((fileName) => {
      const filePath = path.join(config.paths.backupsDir, fileName);
      const stat = fs.statSync(filePath);
      return {
        fileName,
        filePath,
        mtimeMs: stat.mtimeMs,
        sizeBytes: stat.size,
      };
    })
    .sort((a, b) => b.mtimeMs - a.mtimeMs);
}

/**
 * Rotasi folder backups/ agar hanya menyimpan N backup terakhir (default 7)
 * @param {number} [keepLast]
 * @returns {string[]} daftar nama file lama yang dihapus
 */
function rotateBackups(keepLast = config.backup.keepLast || 7) {
  const backups = listBackups();
  if (backups.length <= keepLast) return [];

  const toDelete = backups.slice(keepLast);
  const removed = [];
  for (const item of toDelete) {
    try {
      fs.unlinkSync(item.filePath);
      removed.push(item.fileName);
    } catch (err) {
      logger.warn('BACKUP', `Gagal menghapus backup lama ${item.fileName}`, err.message);
    }
  }
  return removed;
}

/**
 * Buat snapshot backup SQLite baru secara aman (online backup API)
 * @param {string} [reason='auto']
 * @param {string} [actorJid='system']
 */
async function createBackup(reason = 'auto', actorJid = 'system') {
  fs.mkdirSync(config.paths.backupsDir, { recursive: true });
  const wib = getWibParts();
  const stamp = `${wib.year}${wib.month}${wib.day}-${wib.hour}${wib.minute}${wib.second}-${String(
    Date.now() % 1000
  ).padStart(3, '0')}`;
  const safeReason = String(reason || 'auto').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 16) || 'auto';
  const fileName = `cipismp-backup-${stamp}-${safeReason}.db`;
  const destPath = path.join(config.paths.backupsDir, fileName);

  const db = getDb();
  await db.backupTo(destPath);

  const stat = fs.statSync(destPath);
  const prunedFiles = rotateBackups(config.backup.keepLast || 7);
  const currentBackups = listBackups();

  // Salinan terenkripsi (AES-256-GCM) untuk distribusi / cloud upload
  let encryptedFile = null;
  let encryptedBytes = 0;
  let encryptedError = null;
  try {
    const backupCrypto = require('./backup-crypto');
    if (backupCrypto.isEnabled()) {
      const enc = backupCrypto.createEncryptedCopy(destPath, { removePlain: false });
      if (enc.ok) {
        encryptedFile = path.basename(enc.output);
        encryptedBytes = enc.encryptedBytes;
        backupCrypto.rotateEncryptedBackups(config.backup.keepLast || 7);
      } else {
        encryptedError = enc.reason || 'encrypt_failed';
      }
    }
  } catch (err) {
    encryptedError = err.message;
    logger.warn('BACKUP', `Enkripsi snapshot dilewati: ${err.message}`);
  }

  addAuditLog({
    level: 'info',
    category: 'backup',
    actorJid,
    target: fileName,
    action: 'create_backup',
    details: {
      reason: safeReason,
      sizeBytes: stat.size,
      keptCount: currentBackups.length,
      prunedCount: prunedFiles.length,
    },
  });

  logger.info(
    'BACKUP',
    `Backup database berhasil dibuat: ${fileName} (${(stat.size / 1024).toFixed(1)} KB, tersimpan: ${currentBackups.length}/${config.backup.keepLast})`
  );

  // Unggah otomatis ke cloud (rclone) bila dikonfigurasi; kegagalan tidak
  // boleh menggagalkan proses backup lokal.
  let cloud = { ok: false, reason: 'disabled' };
  try {
    const { autoUploadAfterBackup } = require('./cloud-backup');
    cloud = await autoUploadAfterBackup(encryptedFile || fileName);
  } catch (err) {
    logger.warn('BACKUP', `Auto-upload cloud dilewati: ${err.message}`);
  }

  // Opsional: hapus plaintext setelah salinan terenkripsi siap (setelah upload)
  let plainRemoved = false;
  if (encryptedFile && config.security.backupEncryptRemovePlain) {
    try {
      fs.rmSync(destPath, { force: true });
      plainRemoved = true;
    } catch (err) {
      logger.warn('BACKUP', `Gagal menghapus plaintext snapshot: ${err.message}`);
    }
  }

  return {
    fileName: plainRemoved && encryptedFile ? encryptedFile : fileName,
    filePath: plainRemoved && encryptedFile ? path.join(config.paths.backupsDir, encryptedFile) : destPath,
    sizeBytes: stat.size,
    totalKept: currentBackups.length,
    prunedFiles,
    encrypted: Boolean(encryptedFile),
    encryptedFile,
    encryptedBytes,
    encryptedError,
    plainRemoved,
    cloud,
  };
}

/**
 * Aktifkan penjadwalan backup otomatis setiap 24 jam (WIB) & pembersihan tengah malam WIB
 */
async function startBackupScheduler() {
  if (scheduledTask) return;

  // Cek saat startup: bila belum ada backup dalam 24 jam terakhir, buat 1 backup awal
  try {
    const existing = listBackups();
    const newestAgeMs = existing.length > 0 ? Date.now() - existing[0].mtimeMs : Infinity;
    if (newestAgeMs >= 24 * 60 * 60 * 1000) {
      await createBackup('startup');
    }
  } catch (err) {
    logger.error('BACKUP', 'Gagal membuat backup awal saat startup', err);
  }

  // Cron 24 jam sekali pada pukul 00:05 WIB
  scheduledTask = cron.schedule(
    config.backup.cronSchedule || '5 0 * * *',
    async () => {
      try {
        await createBackup('daily');
      } catch (err) {
        logger.error('BACKUP', 'Backup terjadwal harian gagal dijalankan', err);
      }
    },
    { timezone: config.timezone || 'Asia/Jakarta' }
  );

  // Cron tengah malam 00:01 WIB untuk bersih-bersih data daily_limits lawas
  midnightCleanupTask = cron.schedule(
    '1 0 * * *',
    () => {
      try {
        const cleaned = pruneOldDailyLimits();
        if (cleaned > 0) {
          logger.info('LIMITS', `Reset harian WIB: membersihkan ${cleaned} baris limit lama`);
        }
      } catch (err) {
        logger.error('LIMITS', 'Gagal membersihkan histori daily_limits', err);
      }
    },
    { timezone: config.timezone || 'Asia/Jakarta' }
  );

  logger.info('BACKUP', `Penjadwal backup otomatis aktif (${config.backup.cronSchedule} WIB, simpan ${config.backup.keepLast} terakhir)`);
}

function stopBackupScheduler() {
  if (scheduledTask) {
    scheduledTask.stop();
    scheduledTask = null;
  }
  if (midnightCleanupTask) {
    midnightCleanupTask.stop();
    midnightCleanupTask = null;
  }
}


/**
 * Cari satu file backup berdasarkan nama (aman dari path traversal).
 */
function getBackupByName(rawName = '') {
  const fileName = path.basename(String(rawName || '').trim());
  if (!fileName.startsWith('cipismp-backup-') || !fileName.endsWith('.db')) {
    return null;
  }
  const filePath = path.join(config.paths.backupsDir, fileName);
  if (!fs.existsSync(filePath)) return null;
  const stat = fs.statSync(filePath);
  return { fileName, filePath, mtimeMs: stat.mtimeMs, sizeBytes: stat.size };
}

/**
 * Restore database dari file backup.
 *
 * Urutan aman:
 *   1. buat backup "pre-restore" dari kondisi sekarang (selalu bisa kembali)
 *   2. salin file backup ke file sementara di folder database, lalu rename
 *      (atomik) menimpa DB aktif, dan buang -wal/-shm lama
 *   3. minta proses bot dimuat ulang agar handle SQLite baru dipakai
 */
async function restoreBackup(rawName = '', { actorJid = 'panel', restart = true, simulate = null } = {}) {
  const entry = getBackupByName(rawName);
  if (!entry) {
    return { ok: false, reason: 'not_found', error: 'File backup tidak ditemukan atau namanya tidak valid.' };
  }

  const safety = await createBackup('pre-restore').catch((err) => ({ error: err.message }));
  if (!safety || safety.error) {
    return { ok: false, reason: 'safety_backup_failed', error: safety?.error || 'Gagal membuat backup pengaman.' };
  }

  const dbFile = config.paths.databaseFile;
  const isSimulated = simulate === null ? config.dryRun : Boolean(simulate);
  const tmpFile = `${dbFile}.restore-${Date.now()}.tmp`;

  try {
    fs.mkdirSync(path.dirname(dbFile), { recursive: true });
    fs.copyFileSync(entry.filePath, tmpFile);
  } catch (err) {
    try {
      fs.unlinkSync(tmpFile);
    } catch {
      // abaikan
    }
    return { ok: false, reason: 'copy_failed', error: err.message };
  }

  if (!isSimulated) {
    try {
      fs.renameSync(tmpFile, dbFile);
      for (const suffix of ['-wal', '-shm']) {
        try {
          fs.unlinkSync(`${dbFile}${suffix}`);
        } catch {
          // file tidak ada
        }
      }
    } catch (err) {
      return { ok: false, reason: 'replace_failed', error: err.message };
    }
  } else {
    try {
      fs.unlinkSync(tmpFile);
    } catch {
      // abaikan
    }
  }

  addAuditLog({
    level: 'warn',
    category: 'backup',
    actorJid: String(actorJid),
    target: entry.fileName,
    action: isSimulated ? 'restore_simulated' : 'restore_executed',
    details: { safetyBackup: safety.fileName, simulated: isSimulated },
  });

  let restartInfo = null;
  if (restart && !isSimulated) {
    try {
      const { triggerGracefulBotRestart } = require('./owner-manager');
      restartInfo = await triggerGracefulBotRestart({ actorJid });
    } catch (err) {
      restartInfo = { ok: false, error: err.message };
    }
  }

  return {
    ok: true,
    simulated: isSimulated,
    restoredFrom: entry.fileName,
    safetyBackup: safety.fileName,
    needsRestart: !isSimulated,
    restart: restartInfo,
  };
}

module.exports = {
  listBackups,
  getBackupByName,
  restoreBackup,
  rotateBackups,
  createBackup,
  startBackupScheduler,
  stopBackupScheduler,
};
