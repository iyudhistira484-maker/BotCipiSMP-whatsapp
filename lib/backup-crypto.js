/**
 * Backup Crypto — enkripsi at-rest snapshot database (AES-256-GCM).
 *
 * Format file `.cpenc`:
 *   MAGIC(6) "CPENC1" | SALT(16) | IV(12) | TAG(16) | CIPHERTEXT
 * Kunci diturunkan dari `BACKUP_ENCRYPT_KEY` memakai scrypt.
 */
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const config = require('../config');
const { logger } = require('./logger');

const MAGIC = Buffer.from('CPENC1', 'utf8');
const SALT_LEN = 16;
const IV_LEN = 12;
const TAG_LEN = 16;
const KEY_LEN = 32;

function getKeyMaterial() {
  return String(config.security.backupEncryptKey || '').trim();
}

function isEnabled() {
  return Boolean(config.security.backupEncryptEnabled && getKeyMaterial());
}

function deriveKey(salt) {
  return crypto.scryptSync(getKeyMaterial(), salt, KEY_LEN);
}

function encryptBuffer(plain, { key } = {}) {
  if (!Buffer.isBuffer(plain) || !plain.length) {
    return { ok: false, reason: 'empty_input' };
  }
  const secret = String(key || getKeyMaterial());
  if (!secret) return { ok: false, reason: 'missing_key' };

  const salt = crypto.randomBytes(SALT_LEN);
  const iv = crypto.randomBytes(IV_LEN);
  const cipher = crypto.createCipheriv('aes-256-gcm', crypto.scryptSync(secret, salt, KEY_LEN), iv);
  const ciphertext = Buffer.concat([cipher.update(plain), cipher.final()]);
  const tag = cipher.getAuthTag();
  return {
    ok: true,
    buffer: Buffer.concat([MAGIC, salt, iv, tag, ciphertext]),
    algorithm: 'aes-256-gcm',
    bytes: plain.length,
  };
}

function decryptBuffer(payload, { key } = {}) {
  if (!Buffer.isBuffer(payload) || payload.length < MAGIC.length + SALT_LEN + IV_LEN + TAG_LEN + 1) {
    return { ok: false, reason: 'invalid_payload' };
  }
  if (!payload.subarray(0, MAGIC.length).equals(MAGIC)) {
    return { ok: false, reason: 'not_encrypted' };
  }
  const secret = String(key || getKeyMaterial());
  if (!secret) return { ok: false, reason: 'missing_key' };

  const salt = payload.subarray(MAGIC.length, MAGIC.length + SALT_LEN);
  const iv = payload.subarray(MAGIC.length + SALT_LEN, MAGIC.length + SALT_LEN + IV_LEN);
  const tagStart = MAGIC.length + SALT_LEN + IV_LEN;
  const tag = payload.subarray(tagStart, tagStart + TAG_LEN);
  const ciphertext = payload.subarray(tagStart + TAG_LEN);

  try {
    const decipher = crypto.createDecipheriv('aes-256-gcm', crypto.scryptSync(secret, salt, KEY_LEN), iv);
    decipher.setAuthTag(tag);
    const plain = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    return { ok: true, buffer: plain, bytes: plain.length };
  } catch {
    return { ok: false, reason: 'bad_key_or_tampered' };
  }
}

function encryptFile(filePath, { key } = {}) {
  const plain = fs.readFileSync(filePath);
  const result = encryptBuffer(plain, { key });
  if (!result.ok) return result;
  const outPath = `${filePath}.enc`;
  fs.writeFileSync(outPath, result.buffer, { mode: 0o600 });
  return { ok: true, input: filePath, output: outPath, bytes: result.bytes, encryptedBytes: result.buffer.length };
}

function decryptFile(encPath, { key, outPath = null } = {}) {
  const payload = fs.readFileSync(encPath);
  const result = decryptBuffer(payload, { key });
  if (!result.ok) return result;
  const target = outPath || encPath.replace(/\.enc$/, '').replace(/\.cpenc$/, '');
  fs.writeFileSync(target, result.buffer, { mode: 0o600 });
  return { ok: true, input: encPath, output: target, bytes: result.bytes };
}

/** Buat salinan terenkripsi dari snapshot `.db` (opsional hapus plaintext). */
function createEncryptedCopy(dbFilePath, { removePlain = config.security.backupEncryptRemovePlain, key } = {}) {
  if (!fs.existsSync(dbFilePath)) return { ok: false, reason: 'file_not_found' };
  const result = encryptFile(dbFilePath, { key });
  if (!result.ok) return result;
  if (removePlain) fs.rmSync(dbFilePath, { force: true });
  logger.info('BACKUP', `Snapshot dienkripsi: ${path.basename(result.output)}`);
  return { ...result, removedPlain: Boolean(removePlain) };
}

function listEncryptedBackups(dir = config.paths.backupsDir) {
  try {
    if (!fs.existsSync(dir)) return [];
    return fs
      .readdirSync(dir)
      .filter((name) => name.endsWith('.enc'))
      .map((name) => {
        const fullPath = path.join(dir, name);
        const stat = fs.statSync(fullPath);
        return { fileName: name, path: fullPath, sizeBytes: stat.size, modifiedAt: stat.mtimeMs };
      })
      .sort((a, b) => b.modifiedAt - a.modifiedAt);
  } catch {
    return [];
  }
}

function rotateEncryptedBackups(keepLast = config.backup.keepLast || 7) {
  const files = listEncryptedBackups();
  if (files.length <= keepLast) return [];
  const removed = [];
  for (const item of files.slice(keepLast)) {
    try {
      fs.unlinkSync(item.path);
      removed.push(item.fileName);
    } catch {
      // abaikan file yang gagal dihapus
    }
  }
  return removed;
}

function verifyEncryptedFile(filePath, { key } = {}) {
  try {
    const result = decryptFile(filePath, { key, outPath: path.join(os.tmpdir(), `cipi-verify-${Date.now()}.db`) });
    if (result.ok && fs.existsSync(result.output)) {
      const header = Buffer.alloc(16);
      const fd = fs.openSync(result.output, 'r');
      const read = fs.readSync(fd, header, 0, 16, 0);
      fs.closeSync(fd);
      fs.rmSync(result.output, { force: true });
      return { ok: true, sqliteHeader: read >= 16 && header.subarray(0, 6).toString('utf8') === 'SQLite' };
    }
    return result;
  } catch (err) {
    return { ok: false, reason: 'read_error', message: err.message };
  }
}

function getCryptoStatus() {
  return {
    enabled: isEnabled(),
    hasKey: Boolean(getKeyMaterial()),
    removePlain: Boolean(config.security.backupEncryptRemovePlain),
    algorithm: 'AES-256-GCM (scrypt KDF)',
    encryptedBackups: listEncryptedBackups().length,
  };
}

module.exports = {
  MAGIC,
  isEnabled,
  encryptBuffer,
  decryptBuffer,
  encryptFile,
  decryptFile,
  createEncryptedCopy,
  listEncryptedBackups,
  rotateEncryptedBackups,
  verifyEncryptedFile,
  getCryptoStatus,
};
