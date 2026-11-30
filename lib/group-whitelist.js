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
 * Status ON/OFF disimpan di tabel settings dengan kunci `group_whitelist_enabled`.
 */
'use strict';

const config = require('../config');
const { getDb, getSetting, setSetting } = require('./database');
const { logger } = require('./logger');

const ENABLED_KEY = 'group_whitelist_enabled';
const MANAGEMENT_COMMANDS = new Set([
  'grouplist',
  'gwl',
  'wg',
  'grupwhitelist',
  'whitelistgrup',
]);

/** Ubah input jadi JID grup baku (1203...@g.us) */
function normalizeGroupJid(input) {
  const raw = String(input || '').trim();
  if (!raw) return null;
  if (raw.endsWith('@g.us')) {
    return /^\d{5,25}@g\.us$/.test(raw) ? raw : null;
  }
  if (/^\d{5,25}$/.test(raw)) return `${raw}@g.us`;
  return null;
}

function tableReady() {
  try {
    const row = getDb().get(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'group_whitelist'"
    );
    return Boolean(row);
  } catch {
    return false;
  }
}

/** Mode whitelist aktif? (setting DB > default .env) */
function isEnabled() {
  if (!tableReady()) return false;
  const fallback = config.groupWhitelist && config.groupWhitelist.enabled ? 'true' : 'false';
  return String(getSetting(ENABLED_KEY, fallback)).toLowerCase() === 'true';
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
  if (!seed.length || countGroups() > 0) return 0;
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
