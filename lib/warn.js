/**
 * Sistem peringatan (Warn) bertingkat + mute terkelola.
 *
 * Alur: admin memberi `.warn @user alasan` -> tersimpan di tabel `warnings`.
 * Saat jumlah warn aktif mencapai `config.warn.muteThreshold`, member otomatis
 * di-mute (pesannya dihapus bot) sampai `muted_until`. Bila `kickThreshold`
 * diaktifkan (default 0 = nonaktif) member otomatis dikeluarkan.
 */
const config = require('../config');
const { getDb, normalizeUserJid, addAuditLog } = require('./database');
const { logger } = require('./logger');

let purgeTimer = null;

function nowMs() {
  return Date.now();
}

function normalize(rawJid) {
  return normalizeUserJid(String(rawJid || ''));
}

function getActiveWarningCount(groupJid, targetJid) {
  const row = getDb().get(
    'SELECT COUNT(*) AS total FROM warnings WHERE group_jid = ? AND target_jid = ? AND active = 1',
    [groupJid, normalize(targetJid)]
  );
  return Number(row?.total || 0);
}

function listWarnings({ groupJid, targetJid = null, activeOnly = true, limit = 50 } = {}) {
  if (!groupJid) return [];
  const clauses = ['group_jid = ?'];
  const params = [groupJid];
  if (targetJid) {
    clauses.push('target_jid = ?');
    params.push(normalize(targetJid));
  }
  if (activeOnly) clauses.push('active = 1');
  params.push(Math.max(1, Number(limit) || 50));
  return getDb().all(
    `SELECT * FROM warnings WHERE ${clauses.join(' AND ')} ORDER BY created_at DESC LIMIT ?`,
    params
  );
}

function muteMember({ groupJid, targetJid, hours = config.warn.muteHours, reason = '', actorJid = 'system' }) {
  const target = normalize(targetJid);
  const until = nowMs() + Math.max(1, Number(hours) || 1) * 3600 * 1000;
  getDb().run(
    `INSERT INTO group_mutes (group_jid, target_jid, muted_until, reason, created_at)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(group_jid, target_jid) DO UPDATE SET
       muted_until = excluded.muted_until,
       reason = excluded.reason,
       created_at = excluded.created_at`,
    [groupJid, target, until, String(reason || '').slice(0, 240), nowMs()]
  );
  addAuditLog({
    level: 'warn',
    category: 'moderation',
    actorJid,
    target,
    action: 'member_muted',
    details: { groupJid, hours, until },
  });
  return { ok: true, mutedUntil: until };
}

function unmuteMember({ groupJid, targetJid, actorJid = 'system' }) {
  const target = normalize(targetJid);
  const res = getDb().run('DELETE FROM group_mutes WHERE group_jid = ? AND target_jid = ?', [groupJid, target]);
  if (res?.changes) {
    addAuditLog({
      level: 'info',
      category: 'moderation',
      actorJid,
      target,
      action: 'member_unmuted',
      details: { groupJid },
    });
  }
  return { ok: true, removed: Number(res?.changes || 0) > 0 };
}

function getMuteState(groupJid, targetJid) {
  const row = getDb().get(
    'SELECT * FROM group_mutes WHERE group_jid = ? AND target_jid = ?',
    [groupJid, normalize(targetJid)]
  );
  if (!row) return { muted: false, untilMs: 0, remainingMs: 0, reason: '' };
  const remainingMs = Number(row.muted_until || 0) - nowMs();
  if (remainingMs <= 0) {
    getDb().run('DELETE FROM group_mutes WHERE group_jid = ? AND target_jid = ?', [groupJid, normalize(targetJid)]);
    return { muted: false, untilMs: 0, remainingMs: 0, reason: '' };
  }
  return { muted: true, untilMs: Number(row.muted_until), remainingMs, reason: row.reason || '' };
}

function isMuted(groupJid, targetJid) {
  return getMuteState(groupJid, targetJid).muted;
}

/**
 * Tambahkan satu peringatan. Mengembalikan aksi otomatis yang harus dieksekusi
 * pemanggil (mute / kick / none) agar modul ini tetap bebas dari socket WA.
 */
function addWarning({ groupJid, targetJid, actorJid = '', reason = '' }) {
  const target = normalize(targetJid);
  const created = nowMs();
  const info = getDb().run(
    'INSERT INTO warnings (group_jid, target_jid, actor_jid, reason, active, created_at) VALUES (?, ?, ?, ?, 1, ?)',
    [groupJid, target, normalize(actorJid), String(reason || '').slice(0, 240), created]
  );

  const count = getActiveWarningCount(groupJid, target);
  let action = 'none';
  let mutedUntil = 0;

  if (config.warn.kickThreshold > 0 && count >= config.warn.kickThreshold) {
    action = 'kick';
  } else if (count >= config.warn.muteThreshold) {
    const res = muteMember({ groupJid, targetJid: target, actorJid, reason: `Auto-mute: ${count}x warn` });
    action = 'mute';
    mutedUntil = res.mutedUntil;
  }

  addAuditLog({
    level: 'warn',
    category: 'moderation',
    actorJid: normalize(actorJid),
    target,
    action: 'member_warned',
    details: { groupJid, reason, count, action },
  });

  return { ok: true, id: Number(info?.lastInsertRowid || 0), count, action, mutedUntil };
}

function clearWarnings({ groupJid, targetJid = null, id = null, actorJid = 'system' }) {
  const db = getDb();
  if (id) {
    const res = db.run('UPDATE warnings SET active = 0 WHERE id = ? AND group_jid = ?', [Number(id), groupJid]);
    return { ok: true, cleared: Number(res?.changes || 0) };
  }
  if (!targetJid) return { ok: false, cleared: 0, reason: 'no_target' };
  const res = db.run('UPDATE warnings SET active = 0 WHERE group_jid = ? AND target_jid = ? AND active = 1', [
    groupJid,
    normalize(targetJid),
  ]);
  unmuteMember({ groupJid, targetJid, actorJid });
  return { ok: true, cleared: Number(res?.changes || 0) };
}

/** Bersihkan warn lama & mute yang kedaluwarsa (dijalankan scheduler). */
function purgeExpired({ warnDays = config.warn.expiryDays } = {}) {
  const db = getDb();
  const cutoff = nowMs() - Math.max(1, warnDays) * 24 * 3600 * 1000;
  const warnRes = db.run('UPDATE warnings SET active = 0 WHERE active = 1 AND created_at < ?', [cutoff]);
  const muteRes = db.run('DELETE FROM group_mutes WHERE muted_until < ?', [nowMs()]);
  try {
    db.run('DELETE FROM warnings WHERE active = 0 AND created_at < ?', [cutoff - 90 * 24 * 3600 * 1000]);
  } catch (err) {
    logger.warn('WARN', `Gagal memangkas riwayat warn lama: ${err.message}`);
  }
  return { expiredWarnings: Number(warnRes?.changes || 0), expiredMutes: Number(muteRes?.changes || 0), cutoff };
}

function getWarnSummary(groupJid) {
  const db = getDb();
  const row = db.get(
    `SELECT COUNT(*) AS total, COUNT(DISTINCT target_jid) AS members
     FROM warnings WHERE group_jid = ? AND active = 1`,
    [groupJid]
  );
  const mutes = db.get('SELECT COUNT(*) AS total FROM group_mutes WHERE group_jid = ? AND muted_until > ?', [
    groupJid,
    nowMs(),
  ]);
  return {
    total: Number(row?.total || 0),
    members: Number(row?.members || 0),
    muted: Number(mutes?.total || 0),
  };
}

/**
 * Hook moderasi: hapus pesan member yang sedang di-mute & bersihkan warn lama.
 */
function register(helpers = {}) {
  if (typeof helpers.registerHook === 'function') {
    helpers.registerHook('onMessagePreCommand', async (ctx) => {
      try {
        if (!ctx?.isGroup || !ctx.chatJid || !ctx.senderJid) return;
        if (ctx.msg?.key?.fromMe) return;
        const state = getMuteState(ctx.chatJid, ctx.senderJid);
        if (!state.muted) return;

        let adminFlags = null;
        try {
          adminFlags = await helpers.getGroupAdminFlags(ctx.sock, ctx.chatJid, ctx.senderJid);
        } catch {
          adminFlags = null;
        }
        if (adminFlags?.isAdmin) return;
        // Owner selalu kebal dari mute grup
        const ownerCheck = require('./database').isOwner?.(ctx.senderJid);
        if (ownerCheck) return;

        try {
          await ctx.sock.sendMessage(ctx.chatJid, { delete: ctx.msg.key });
        } catch (err) {
          logger.warn('WARN', `Gagal menghapus pesan member ter-mute: ${err.message}`);
        }
        return { stopProcessing: true };
      } catch (err) {
        logger.warn('WARN', `Hook mute gagal: ${err.message}`);
        return undefined;
      }
    });
  }

  if (!purgeTimer) {
    purgeTimer = setInterval(() => {
      try {
        const res = purgeExpired();
        if (res.expiredWarnings || res.expiredMutes) {
          logger.info('WARN', `Pembersihan otomatis: ${res.expiredWarnings} warn kedaluwarsa, ${res.expiredMutes} mute dicabut`);
        }
      } catch (err) {
        logger.warn('WARN', `Purge warn gagal: ${err.message}`);
      }
    }, 6 * 3600 * 1000);
    if (typeof purgeTimer.unref === 'function') purgeTimer.unref();
  }

  logger.info('MODERATION', 'Modul warn bertingkat aktif (auto-mute + pembersihan berkala)');
}

function stop() {
  if (purgeTimer) {
    clearInterval(purgeTimer);
    purgeTimer = null;
  }
}

module.exports = {
  register,
  stop,
  addWarning,
  clearWarnings,
  listWarnings,
  getActiveWarningCount,
  getMuteState,
  isMuted,
  muteMember,
  unmuteMember,
  purgeExpired,
  getWarnSummary,
};
