/**
 * Auto-whitelist Minecraft setelah akun WhatsApp berhasil ditautkan (.link).
 *
 * Alur lengkap:
 *   1. User `.link NamaMC`  -> bot kirim PIN 6 digit lewat whisper MC (lib/bridge.js)
 *   2. User `.verif <PIN>`  -> tautan statusnya jadi 'linked'
 *   3. Modul ini menjalankan `whitelist add <nama>` (+ `whitelist reload`) lewat
 *      RCON/Pterodactyl, lalu menyimpan statusnya di tabel `links`.
 *
 * Semua eksekusi perintah bisa disuntikkan (`send`) supaya gampang diuji tanpa
 * server Minecraft sungguhan.
 */
const config = require('../config');
const { getDb, normalizeUserJid, addAuditLog } = require('./database');
const { executeMinecraftCommand } = require('./ptero');
const { logger } = require('./logger');

const DEFAULT_OPTIONS = {
  send: executeMinecraftCommand,
  dryRun: null,
};

function resolveWhitelistName(mcUsername = '', isBedrock = false) {
  const clean = String(mcUsername || '').trim();
  if (!clean) return '';
  if (isBedrock && config.minecraft.whitelistBedrockPrefix !== false) {
    const prefix = config.minecraft.bedrockPrefix || '.';
    return clean.startsWith(prefix) ? clean : `${prefix}${clean}`;
  }
  return clean;
}

function getLinkRow(rawJid = '') {
  const jid = normalizeUserJid(rawJid);
  if (!jid) return null;
  return getDb().get(
    "SELECT * FROM links WHERE jid = ? AND status IN ('linked','verified') ORDER BY updated_at DESC LIMIT 1",
    [jid]
  );
}

function getWhitelistState(rawJid = '') {
  const row = getLinkRow(rawJid);
  if (!row) return { linked: false };
  return {
    linked: true,
    mcUsername: row.mc_username,
    isBedrock: Boolean(row.is_bedrock),
    status: row.whitelist_status || 'pending',
    note: row.whitelist_note || '',
    whitelistedAt: row.whitelisted_at || null,
  };
}

function markWhitelistStatus(rowId, status, note = '', whitelistedAt = null) {
  getDb().run(
    `UPDATE links
     SET whitelist_status = ?, whitelist_note = ?, whitelisted_at = COALESCE(?, whitelisted_at), updated_at = ?
     WHERE id = ?`,
    [status, String(note || '').slice(0, 240), whitelistedAt, Date.now(), rowId]
  );
}

/**
 * Tambahkan pemain (yang tautannya sudah terverifikasi) ke whitelist server.
 * @returns {Promise<{ok:boolean, status:string, mcUsername?:string, dryRun?:boolean, error?:string}>}
 */
async function syncWhitelistForJid(rawJid = '', options = {}) {
  const opts = { ...DEFAULT_OPTIONS, ...options };
  const send = opts.send || executeMinecraftCommand;
  const row = getLinkRow(rawJid);
  if (!row) return { ok: false, status: 'not_linked', error: 'Akun Minecraft belum ditautkan.' };

  const targetName = resolveWhitelistName(row.mc_username, row.is_bedrock);
  if (!targetName) {
    markWhitelistStatus(row.id, 'failed', 'Nama Minecraft kosong.');
    return { ok: false, status: 'failed', error: 'Nama Minecraft kosong.' };
  }

  if (row.whitelist_status === 'added' && row.whitelisted_at) {
    return { ok: true, status: 'already_added', mcUsername: row.mc_username, dryRun: false };
  }

  const addRes = await send(`whitelist add ${targetName}`);
  if (!addRes || addRes.ok !== true) {
    const reason = addRes?.error || 'Gagal mengeksekusi whitelist add.';
    markWhitelistStatus(row.id, 'failed', reason);
    addAuditLog({
      level: 'warn',
      category: 'mc_whitelist',
      actorJid: normalizeUserJid(rawJid),
      target: targetName,
      action: 'whitelist_add_failed',
      details: { reason },
    });
    logger.warn('MC', `Auto-whitelist gagal untuk ${targetName}: ${reason}`);
    return { ok: false, status: 'failed', mcUsername: row.mc_username, error: reason };
  }

  // Reload hanya bila sukses dan bukan simulasi, agar perubahan langsung aktif
  if (!addRes.dryRun) {
    await send('whitelist reload').catch(() => null);
  }

  const now = Date.now();
  markWhitelistStatus(row.id, 'added', addRes.dryRun ? 'DRY-RUN' : 'Ditambahkan otomatis', now);
  addAuditLog({
    level: 'info',
    category: 'mc_whitelist',
    actorJid: normalizeUserJid(rawJid),
    target: targetName,
    action: addRes.dryRun ? 'whitelist_add_dryrun' : 'whitelist_added',
    details: { via: addRes.via || 'unknown', isBedrock: Boolean(row.is_bedrock) },
  });
  logger.info('MC', `Auto-whitelist ${targetName} berhasil (via ${addRes.via || 'dry-run'}).`);

  return {
    ok: true,
    status: 'added',
    mcUsername: row.mc_username,
    whitelistName: targetName,
    dryRun: Boolean(addRes.dryRun),
    response: addRes.response || '',
  };
}

/**
 * Cabut akses whitelist saat user `.unlink`.
 */
async function removeWhitelistForJid(rawJid = '', options = {}) {
  const opts = { ...DEFAULT_OPTIONS, ...options };
  const send = opts.send || executeMinecraftCommand;
  const row = getLinkRow(rawJid);
  if (!row) return { ok: false, status: 'not_linked' };

  const targetName = resolveWhitelistName(row.mc_username, row.is_bedrock);
  const res = await send(`whitelist remove ${targetName}`);
  if (res?.ok) {
    await send('whitelist reload').catch(() => null);
    markWhitelistStatus(row.id, 'removed', 'Dicabut saat unlink');
  }
  addAuditLog({
    level: 'info',
    category: 'mc_whitelist',
    actorJid: normalizeUserJid(rawJid),
    target: targetName,
    action: res?.ok ? 'whitelist_removed' : 'whitelist_remove_failed',
    details: { error: res?.error || '' },
  });
  return { ok: Boolean(res?.ok), status: res?.ok ? 'removed' : 'failed', error: res?.error };
}

module.exports = {
  resolveWhitelistName,
  getWhitelistState,
  syncWhitelistForJid,
  removeWhitelistForJid,
};
