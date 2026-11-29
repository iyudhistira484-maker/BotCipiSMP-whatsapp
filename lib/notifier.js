/**
 * Notifier terpusat untuk pesan proaktif bot -> Owner (WhatsApp).
 *
 * Modul lain (watchdog, raport mingguan, SLA tiket, backup) cukup memanggil
 * `notifyOwners(text)`; socket WhatsApp aktif di-attach sekali dari index.js
 * lewat `attachSock(sock)`. Saat DRY-RUN atau socket belum siap, pesan hanya
 * dicatat di log (tidak dianggap error).
 */
const config = require('../config');
const { normalizeUserJid } = require('./database');
const { logger } = require('./logger');

let activeSock = null;
let lastAttachedAt = 0;
const sentHistory = [];

function attachSock(sock) {
  activeSock = sock || null;
  lastAttachedAt = Date.now();
  return Boolean(activeSock);
}

function detachSock() {
  activeSock = null;
}

function getActiveSock() {
  return activeSock;
}

function isReady() {
  return Boolean(activeSock && typeof activeSock.sendMessage === 'function') && !config.dryRun;
}

function getOwnerJids() {
  return (config.ownerNumbers || [])
    .map((num) => normalizeUserJid(String(num || '').replace(/[^0-9]/g, '')))
    .filter(Boolean);
}

/**
 * Kirim pesan ke semua Owner.
 * @returns {Promise<{ok:boolean, sent:number, skipped:string}>}
 */
async function notifyOwners(text, { sock = null, tag = 'notify' } = {}) {
  const target = String(text || '').trim();
  if (!target) return { ok: false, sent: 0, skipped: 'empty' };

  const owners = getOwnerJids();
  if (owners.length === 0) return { ok: false, sent: 0, skipped: 'no_owner' };

  const client = sock || activeSock;
  if (!client || typeof client.sendMessage !== 'function') {
    logger.warn('NOTIFY', `[${tag}] Socket WhatsApp belum siap, pesan owner tidak terkirim.`);
    return { ok: false, sent: 0, skipped: 'no_socket' };
  }

  if (config.dryRun) {
    logger.info('NOTIFY', `[${tag}] DRY-RUN: ${target.split('\n')[0]}`);
    return { ok: true, sent: 0, skipped: 'dry_run' };
  }

  let sent = 0;
  for (const jid of owners) {
    try {
      await client.sendMessage(jid, { text: target });
      sent += 1;
    } catch (err) {
      logger.warn('NOTIFY', `Gagal kirim notifikasi ke ${jid}: ${err.message}`);
    }
  }

  sentHistory.push({ tag, at: Date.now(), sent, preview: target.slice(0, 120) });
  if (sentHistory.length > 50) sentHistory.shift();

  return { ok: sent > 0, sent, skipped: sent === 0 ? 'send_failed' : '' };
}

function getNotifyHistory(limit = 10) {
  return sentHistory.slice(-Math.max(1, Math.min(50, Number(limit || 10)))).reverse();
}

module.exports = {
  attachSock,
  getActiveSock,
  detachSock,
  isReady,
  getOwnerJids,
  notifyOwners,
  getNotifyHistory,
  getLastAttachedAt: () => lastAttachedAt,
};
