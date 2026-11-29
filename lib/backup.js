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
function isEncryptedBackupName(fileName = '') {
  return fileName.endsWith('.db.enc') || fileName.endsWith('.cpenc');
}

function isBackupFileName(fileName = '', { includeEncrypted = false } = {}) {
  if (!String(fileName).startsWith('cipismp-backup-')) return false;
  if (fileName.endsWith('.db')) return true;
  return includeEncrypted && isEncryptedBackupName(fileName);
}

function listBackups({ includeEncrypted = false } = {}) {
  if (!fs.existsSync(config.paths.backupsDir)) return [];
  return fs
    .readdirSync(config.paths.backupsDir)
    .filter((f) => isBackupFileName(f, { includeEncrypted }))
    .map((fileName) => {
      const filePath = path.join(config.paths.backupsDir, fileName);
      const stat = fs.statSync(filePath);
      return {
        fileName,
        filePath,
        mtimeMs: stat.mtimeMs,
        sizeBytes: stat.size,
        encrypted: isEncryptedBackupName(fileName),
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
  // Kelompokkan plaintext + `.enc` sebagai satu snapshot supaya rotasi tidak
  // menyisakan file terenkripsi yatim saat BACKUP_ENCRYPT_REMOVE_PLAIN aktif.
  const groups = new Map();
  for (const item of listBackups({ includeEncrypted: true })) {
    const key = item.fileName.replace(/\.(enc|cpenc)$/, '');
    if (!groups.has(key)) groups.set(key, { key, mtimeMs: 0, files: [] });
    const group = groups.get(key);
    group.files.push(item);
    group.mtimeMs = Math.max(group.mtimeMs, item.mtimeMs);
  }
  const ordered = Array.from(groups.values()).sort((a, b) => b.mtimeMs - a.mtimeMs);
  if (ordered.length <= keepLast) return [];

  const removed = [];
  for (const group of ordered.slice(keepLast)) {
    for (const item of group.files) {
      try {
        fs.unlinkSync(item.filePath);
        removed.push(item.fileName);
      } catch (err) {
        logger.warn('BACKUP', `Gagal menghapus backup lama ${item.fileName}`, err.message);
      }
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
  if (!isBackupFileName(fileName, { includeEncrypted: true })) return null;
  const filePath = path.join(config.paths.backupsDir, fileName);
  if (!fs.existsSync(filePath)) return null;
  const stat = fs.statSync(filePath);
  return {
    fileName,
    filePath,
    mtimeMs: stat.mtimeMs,
    sizeBytes: stat.size,
    encrypted: isEncryptedBackupName(fileName),
  };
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

  // Backup terenkripsi: dekripsi ke file sementara dulu, lalu validasi header
  // SQLite sebelum menyentuh database aktif.
  let sourcePath = entry.filePath;
  let decryptedTemp = null;
  if (entry.encrypted) {
    const backupCrypto = require('./backup-crypto');
    decryptedTemp = path.join(config.paths.backupsDir, `.restore-${Date.now()}-${process.pid}.db`);
    const dec = backupCrypto.decryptFile(entry.filePath, { outPath: decryptedTemp });
    if (!dec.ok) {
      return {
        ok: false,
        reason: 'decrypt_failed',
        error: `Gagal mendekripsi backup (${dec.reason}). Pastikan BACKUP_ENCRYPT_KEY sama dengan saat backup dibuat.`,
      };
    }
    try {
      const fd = fs.openSync(decryptedTemp, 'r');
      const header = Buffer.alloc(16);
      fs.readSync(fd, header, 0, 16, 0);
      fs.closeSync(fd);
      if (header.subarray(0, 15).toString('utf8') !== 'SQLite format 3') {
        fs.rmSync(decryptedTemp, { force: true });
        return { ok: false, reason: 'invalid_sqlite_file', error: 'Hasil dekripsi bukan file database SQLite.' };
      }
    } catch (err) {
      fs.rmSync(decryptedTemp, { force: true });
      return { ok: false, reason: 'decrypt_failed', error: err.message };
    }
    sourcePath = decryptedTemp;
  }

  const cleanupTemp = () => {
    if (decryptedTemp) {
      try {
        fs.rmSync(decryptedTemp, { force: true });
      } catch {
        // abaikan
      }
    }
  };

  const safety = await createBackup('pre-restore').catch((err) => ({ error: err.message }));
  if (!safety || safety.error) {
    cleanupTemp();
    return { ok: false, reason: 'safety_backup_failed', error: safety?.error || 'Gagal membuat backup pengaman.' };
  }

  const dbFile = config.paths.databaseFile;
  const isSimulated = simulate === null ? config.dryRun : Boolean(simulate);
  const tmpFile = `${dbFile}.restore-${Date.now()}.tmp`;

  try {
    fs.mkdirSync(path.dirname(dbFile), { recursive: true });
    fs.copyFileSync(sourcePath, tmpFile);
  } catch (err) {
    cleanupTemp();
    try {
      fs.unlinkSync(tmpFile);
    } catch {
      // abaikan
    }
    return { ok: false, reason: 'copy_failed', error: err.message };
  }
  cleanupTemp();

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
    details: { safetyBackup: safety.fileName, simulated: isSimulated, encryptedSource: Boolean(entry.encrypted) },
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
    encryptedSource: Boolean(entry.encrypted),
    safetyBackup: safety.fileName,
    needsRestart: !isSimulated,
    restart: restartInfo,
  };
}

module.exports = {
  listBackups,
  isEncryptedBackupName,
  isBackupFileName,
  getBackupByName,
  restoreBackup,
  rotateBackups,
  createBackup,
  startBackupScheduler,
  stopBackupScheduler,
};
