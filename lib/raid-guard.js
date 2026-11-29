/**
 * Anti-raid: deteksi lonjakan member join pada satu grup dalam jendela waktu
 * pendek. Bila terdeteksi, bot mencatat insiden, mengirim peringatan ke Owner,
 * dan (opsional) mengeluarkan akun-akun yang baru masuk.
 */
const config = require('../config');
const { getDb, normalizeUserJid, addAuditLog } = require('./database');
const { notifyOwners } = require('./notifier');
const { logger } = require('./logger');

const joinBuckets = new Map(); // groupJid -> [timestamp, ...]
const lastAlertAt = new Map(); // groupJid -> ts

function nowMs() {
  return Date.now();
}

function pruneBucket(groupJid, windowMs) {
  const cutoff = nowMs() - windowMs;
  const list = (joinBuckets.get(groupJid) || []).filter((ts) => ts >= cutoff);
  joinBuckets.set(groupJid, list);
  return list;
}

function recordRaidEvent({ groupJid, joins, windowSec, action, participants }) {
  const info = getDb().run(
    'INSERT INTO raid_events (group_jid, joins, window_sec, action, participants_json, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    [groupJid, Number(joins) || 0, Number(windowSec) || 0, action || '', JSON.stringify(participants || []), nowMs()]
  );
  addAuditLog({
    level: 'error',
    category: 'security',
    actorJid: 'system',
    target: groupJid,
    action: 'raid_guard_triggered',
    details: { joins, windowSec, action },
  });
  return Number(info?.lastInsertRowid || 0);
}

function listRaidEvents(limit = 20) {
  return getDb().all('SELECT * FROM raid_events ORDER BY created_at DESC LIMIT ?', [Math.max(1, Number(limit) || 20)]);
}

function getRaidStatus(groupJid) {
  const windowMs = config.raidGuard.windowSec * 1000;
  const joins = groupJid ? pruneBucket(groupJid, windowMs).length : 0;
  return {
    enabled: Boolean(config.raidGuard.enabled),
    threshold: config.raidGuard.threshold,
    windowSec: config.raidGuard.windowSec,
    autoKick: Boolean(config.raidGuard.autoKick),
    recentJoins: joins,
  };
}

/**
 * Catat peserta yang baru join dan putuskan apakah ini raid.
 * @returns {Promise<{triggered:boolean, joins:number, kicked:string[], notifyText:string}>}
 */
async function recordJoins({ groupJid, participants = [], notify = true, sock = null } = {}) {
  const result = { triggered: false, joins: 0, kicked: [], notifyText: '' };
  if (!config.raidGuard.enabled || !groupJid) return result;

  const windowMs = config.raidGuard.windowSec * 1000;
  const bucket = pruneBucket(groupJid, windowMs);
  const stamp = nowMs();
  for (let i = 0; i < participants.length; i += 1) bucket.push(stamp);
  joinBuckets.set(groupJid, bucket);
  result.joins = bucket.length;

  if (bucket.length < config.raidGuard.threshold) return result;

  const lastAlert = lastAlertAt.get(groupJid) || 0;
  if (stamp - lastAlert < config.raidGuard.cooldownMs) {
    result.notifyText = 'cooldown';
    return result;
  }
  lastAlertAt.set(groupJid, stamp);
  result.triggered = true;

  let action = 'alert';
  if (config.raidGuard.autoKick && sock && typeof sock.groupParticipantsUpdate === 'function') {
    try {
      await sock.groupParticipantsUpdate(groupJid, participants, 'remove');
      action = 'kick';
      result.kicked = participants.slice();
    } catch (err) {
      action = 'alert_kick_failed';
      logger.error('RAID', `Gagal mengeluarkan peserta raid: ${err.message}`);
    }
  }

  recordRaidEvent({
    groupJid,
    joins: bucket.length,
    windowSec: config.raidGuard.windowSec,
    action,
    participants,
  });

  joinBuckets.set(groupJid, []);

  result.notifyText = [
    '🚨 ANTI-RAID TERPICU',
    `Grup : ${groupJid}`,
    `Join : ${bucket.length} member dalam ${config.raidGuard.windowSec} detik`,
    `Aksi : ${action === 'kick' ? 'Peserta baru dikeluarkan otomatis' : 'Peringatan saja (auto-kick mati)'}`,
  ].join('\n');

  if (notify && config.raidGuard.notifyOwner) {
    await notifyOwners(result.notifyText).catch(() => {});
  }

  return result;
}

function register(helpers = {}) {
  if (typeof helpers.registerHook !== 'function') return;
  helpers.registerHook('onGroupParticipantsUpdate', async (sock, event) => {
    if (!event || event.action !== 'add' || !Array.isArray(event.participants) || !event.participants.length) return;
    const participants = event.participants
      .map((p) => normalizeUserJid(typeof p === 'object' ? p.id || p.jid || p.phoneNumber || '' : p))
      .filter(Boolean);
    if (!participants.length) return;
    try {
      await recordJoins({ groupJid: event.id, participants, notify: true, sock });
    } catch (err) {
      logger.error('RAID', `Kesalahan anti-raid: ${err.message}`);
    }
  });
  logger.info('SECURITY', 'Modul anti-raid grup aktif (deteksi lonjakan member join)');
}

module.exports = { register, recordJoins, listRaidEvents, getRaidStatus, recordRaidEvent };
