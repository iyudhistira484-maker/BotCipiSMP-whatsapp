/**
 * group-whitelist.js — kontrol grup mana yang boleh memakai bot.
 *
 * Konsep:
 *  - Saat mode whitelist AKTIF, bot hanya merespons grup yang terdaftar.
 *  - Grup lain diabaikan total (tidak ada balasan, tanpa XP/antilink/welcome) supaya
 *    bot tidak "hidup" di grup yang belum diizinkan pemilik.
 *  - Chat pribadi (DM) tidak terpengaruh.
 *  - Owner tetap bisa menambah/mengeluarkan grup lewat `.grouplist` walau dijalankan
 *    dari grup yang belum terdaftar — supaya tidak terjebak.
 *
 * Daftar grup disimpan di SQLite (tabel group_whitelist) agar tidak hilang saat restart.
 * Status ON/OFF disimpan di tabel settings dengan kunci `group_whitelist_enabled`;
 * GROUP_WHITELIST_ENABLED di .env hanya jadi nilai awal sampai Owner menekan on/off.
 */
'use strict';

const config = require('../config');
const { getDb, getSetting, setSetting } = require('./database');
const { logger } = require('./logger');

const ENABLED_KEY = 'group_whitelist_enabled';
const SEEDED_KEY = 'group_whitelist_seeded';
const MANAGEMENT_COMMANDS = new Set([
  'grouplist',
  'gwl',
  'wg',
  'grupwhitelist',
  'whitelistgrup',
]);

/**
 * Ubah input jadi JID grup baku (1203...@g.us).
 * Menerima juga JID grup lama bergaya `6281234567890-1587654321@g.us`
 * (grup yang dibuat sebelum format ID numerik baru).
 */
function normalizeGroupJid(input) {
  const raw = String(input || '').trim();
  if (!raw) return null;
  const candidate = raw.endsWith('@g.us')
    ? raw
    : /^[0-9][0-9-]{3,38}[0-9]$/.test(raw)
      ? `${raw}@g.us`
      : null;
  if (!candidate) return null;

  const match = candidate.match(/^([0-9][0-9-]{3,38}[0-9])@g\.us$/);
  if (!match) return null;
  const digits = match[1].replace(/[^0-9]/g, '');
  if (digits.length < 5) return null;
  return `${match[1]}@g.us`;
}

let schemaReady = false;
let warnedMissingTable = false;

function tableReady() {
  if (schemaReady) return true;
  try {
    const row = getDb().get(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'group_whitelist'"
    );
    schemaReady = Boolean(row);
    if (!schemaReady && !warnedMissingTable) {
      warnedMissingTable = true;
      logger.warn(
        'WHITELIST',
        'Tabel group_whitelist belum ada — whitelist grup tidak aktif sampai migrasi database selesai.'
      );
    }
    return schemaReady;
  } catch {
    return false;
  }
}

/**
 * Mode whitelist aktif?
 * Prioritas: pilihan Owner lewat .grouplist on/off > GROUP_WHITELIST_ENABLED di .env.
 * Baris setting bawaan migrasi punya updated_at = 0 (belum pernah disentuh),
 * jadi .env tetap dihormati sampai Owner menekan on/off pertama kali.
 */
function isEnabled() {
  if (!tableReady()) return false;
  const envDefault = Boolean(config.groupWhitelist && config.groupWhitelist.enabled);
  const row = getDb().get('SELECT value, updated_at FROM settings WHERE key = ?', [ENABLED_KEY]);
  if (!row || Number(row.updated_at || 0) === 0) return envDefault;
  return String(row.value).toLowerCase() === 'true';
}

/** Aktifkan / matikan mode whitelist */
function setEnabled(enabled, actorJid = 'system') {
  const value = enabled ? 'true' : 'false';
  setSetting(ENABLED_KEY, value);
  logger.info(
    'WHITELIST',
    `Mode whitelist grup ${enabled ? 'DIAKTIFKAN' : 'DIMATIKAN'} oleh ${actorJid}`
  );
  return value === 'true';
}

function isWhitelisted(groupJid) {
  if (!tableReady()) return false;
  const jid = normalizeGroupJid(groupJid);
  if (!jid) return false;
  const row = getDb().get('SELECT jid FROM group_whitelist WHERE jid = ?', [jid]);
  return Boolean(row);
}

function getEntry(groupJid) {
  if (!tableReady()) return null;
  const jid = normalizeGroupJid(groupJid);
  if (!jid) return null;
  return getDb().get('SELECT * FROM group_whitelist WHERE jid = ?', [jid]) || null;
}

/** Tambahkan grup (idempoten). Mengembalikan { ok, added, jid, reason } */
function addGroup(groupJid, { name = '', note = '', addedBy = 'system' } = {}) {
  if (!tableReady()) return { ok: false, reason: 'db_not_ready' };
  const jid = normalizeGroupJid(groupJid);
  if (!jid) return { ok: false, reason: 'invalid_jid' };

  const safeName = name == null ? '' : String(name);
  const safeNote = note == null ? '' : String(note);

  const existing = getEntry(jid);
  const now = Date.now();
  if (existing) {
    getDb().run('UPDATE group_whitelist SET name = ?, note = ?, updated_at = ? WHERE jid = ?', [
      safeName || existing.name || '',
      safeNote || existing.note || '',
      now,
      jid,
    ]);
    return { ok: true, added: false, jid };
  }

  getDb().run(
    `INSERT INTO group_whitelist (jid, name, note, added_by, added_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [jid, safeName, safeNote, addedBy, now, now]
  );
  logger.info('WHITELIST', `Grup ${jid} ditambahkan ke whitelist oleh ${addedBy}`);
  return { ok: true, added: true, jid };
}

/** Hapus grup dari whitelist */
function removeGroup(groupJid) {
  if (!tableReady()) return { ok: false, reason: 'db_not_ready' };
  const jid = normalizeGroupJid(groupJid);
  if (!jid) return { ok: false, reason: 'invalid_jid' };
  const res = getDb().run('DELETE FROM group_whitelist WHERE jid = ?', [jid]);
  if (res.changes > 0) logger.info('WHITELIST', `Grup ${jid} dikeluarkan dari whitelist`);
  return { ok: true, removed: res.changes > 0, jid };
}

function listGroups(limit = 50) {
  if (!tableReady()) return [];
  return getDb().all(
    'SELECT * FROM group_whitelist ORDER BY added_at ASC LIMIT ?',
    [Math.max(1, Number(limit) || 50)]
  );
}

function countGroups() {
  if (!tableReady()) return 0;
  const row = getDb().get('SELECT COUNT(*) AS total FROM group_whitelist');
  return Number(row?.total || 0);
}

/** Isi tabel dari GROUP_WHITELIST di .env bila masih kosong (sekali saat start) */
function seedFromConfig() {
  if (!tableReady()) return 0;
  const seed = (config.groupWhitelist && config.groupWhitelist.seed) || [];
  if (!seed.length) return 0;
  // Sekali saja: kalau Owner sengaja mengosongkan daftar, restart tidak boleh mengisinya lagi.
  if (String(getSetting(SEEDED_KEY, '0')) === '1') return 0;
  setSetting(SEEDED_KEY, '1');
  if (countGroups() > 0) return 0;

  let added = 0;
  for (const raw of seed) {
    const res = addGroup(raw, { name: '', addedBy: 'env' });
    if (res.ok && res.added) added += 1;
  }
  if (added > 0) logger.info('WHITELIST', `${added} grup dimuat dari GROUP_WHITELIST (.env)`);
  return added;
}

/** Apakah teks pesan berupa command pengelolaan whitelist? */
function isManagementText(body = '', prefix = config.prefix) {
  const p = prefix || '.';
  const text = String(body || '').trim();
  if (!text.startsWith(p)) return false;
  const word = text.slice(p.length).trim().split(/\s+/)[0].toLowerCase();
  return MANAGEMENT_COMMANDS.has(word);
}

/**
 * Keputusan inti: abaikan pesan grup ini atau tidak?
 * Dipakai langsung oleh index.js dan diuji di scripts/verify-group-whitelist.js
 */
function shouldIgnoreGroup({
  isGroup = false,
  chatJid = '',
  isOwnerSender = false,
  body = '',
  prefix = config.prefix,
} = {}) {
  if (!isGroup) return false; // DM tidak dibatasi
  if (!isEnabled()) return false; // mode whitelist mati
  if (isWhitelisted(chatJid)) return false; // grup terdaftar
  if (isOwnerSender && isManagementText(body, prefix)) return false; // owner mengelola dari grup baru
  return true;
}

module.exports = {
  ENABLED_KEY,
  SEEDED_KEY,
  normalizeGroupJid,
  isEnabled,
  setEnabled,
  isWhitelisted,
  getEntry,
  addGroup,
  removeGroup,
  listGroups,
  countGroups,
  seedFromConfig,
  isManagementText,
  shouldIgnoreGroup,
};
