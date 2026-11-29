/**
 * Emergency Lockdown — membekukan bot secara instan.
 *
 * Saat aktif: seluruh command dari non-Owner ditolak, mutasi panel diblokir,
 * dan bridge tidak meneruskan pesan keluar. Owner tetap bisa mematikan
 * lockdown lewat `.lockdown off` atau panel.
 */
const config = require('../config');
const { getSetting, setSetting, addAuditLog } = require('./database');
const { notifyOwners } = require('./notifier');
const { logger } = require('./logger');
const { getWibDateKey } = require('./logger');

const SETTING_KEY = 'security.lockdown';

function nowMs() {
  return Date.now();
}

function parseState(raw) {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return null;
    return parsed;
  } catch {
    return null;
  }
}

function getStatus() {
  const state = parseState(getSetting(SETTING_KEY, ''));
  if (!state) return { active: false, actor: null, reason: null, since: null, until: null, expired: false };
  const expired = state.until ? Number(state.until) <= nowMs() : false;
  if (expired) {
    setSetting(SETTING_KEY, '');
    return { ...state, active: false, expired: true };
  }
  return { ...state, active: Boolean(state.active), expired: false };
}

function isActive() {
  return Boolean(getStatus().active);
}

function enable({ actor = 'system', reason = '', minutes = null } = {}) {
  const duration = Math.max(1, Number(minutes || config.security.lockdownDefaultMinutes || 60));
  const state = {
    active: true,
    actor: String(actor),
    reason: String(reason || 'Lockdown darurat oleh Owner').slice(0, 160),
    since: nowMs(),
    until: nowMs() + duration * 60000,
  };
  setSetting(SETTING_KEY, JSON.stringify(state));
  addAuditLog({
    level: 'warn',
    category: 'security',
    actorJid: actor,
    target: 'bot',
    action: 'lockdown_enabled',
    details: { minutes: duration, reason: state.reason },
  });
  notifyOwners(
    [
      'LOCKDOWN AKTIF',
      `Oleh  : ${actor}`,
      `Alasan: ${state.reason}`,
      `Sampai: ${new Date(state.until).toISOString()}`,
      'Hanya Owner yang bisa memakai command sampai lockdown dimatikan.',
    ].join('\n'),
    { tag: 'lockdown' }
  ).catch(() => {});
  logger.warn('SECURITY', `Lockdown aktif oleh ${actor} selama ${duration} menit`);
  return { ok: true, ...state };
}

function disable({ actor = 'system' } = {}) {
  const current = getStatus();
  setSetting(SETTING_KEY, '');
  addAuditLog({
    level: 'info',
    category: 'security',
    actorJid: actor,
    target: 'bot',
    action: 'lockdown_disabled',
    details: { wasActive: Boolean(current.active), since: current.since || null },
  });
  notifyOwners(
    [
      'LOCKDOWN DIMATIKAN',
      `Oleh : ${actor}`,
      'Bot kembali melayani seluruh member.',
    ].join('\n'),
    { tag: 'lockdown' }
  ).catch(() => {});
  logger.info('SECURITY', `Lockdown dimatikan oleh ${actor}`);
  return { ok: true, active: false };
}

/**
 * Hook pre-command: blokir semua non-Owner saat lockdown aktif.
 * `isOwner` dihitung oleh index.js agar tidak terjadi impor melingkar.
 */
function guardCommand({ isOwner, commandName, senderJid }) {
  const status = getStatus();
  if (!status.active || isOwner) return { blocked: false, status };
  return {
    blocked: true,
    status,
    reply: [
      'MODE LOCKDOWN AKTIF',
      status.reason ? `Alasan: ${status.reason}` : 'Alasan: pemeliharaan keamanan',
      `Berakhir: ${status.until ? new Date(status.until).toISOString() : 'manual'}`,
      `Command .${commandName || ''} sementara hanya bisa dipakai Owner.`.trim(),
    ].join('\n'),
  };
}

function getSummary() {
  const status = getStatus();
  return {
    ...status,
    today: getWibDateKey(),
    defaultMinutes: Number(config.security.lockdownDefaultMinutes),
  };
}

module.exports = {
  SETTING_KEY,
  getStatus,
  isActive,
  enable,
  disable,
  guardCommand,
  getSummary,
};
