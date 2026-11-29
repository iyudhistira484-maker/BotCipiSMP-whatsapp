/**
 * Broadcast terjadwal & tersegmentasi.
 *
 * Pesan disimpan di `scheduled_broadcasts` lalu dikirim otomatis oleh worker
 * (interval 30 detik) ke segmen audiens: semua user, grup, VIP, aktif 7 hari,
 * level >= 10, atau akun yang sudah menautkan Minecraft.
 */
const config = require('../config');
const { getDb, normalizeUserJid, addAuditLog } = require('./database');
const { sanitizeBroadcastInput } = require('./broadcast');
const notifier = require('./notifier');
const { logger } = require('./logger');

const AUDIENCES = {
  all: 'Semua member terdaftar',
  vip: 'Member Sakura VIP aktif',
  active7d: 'Aktif dalam 7 hari terakhir',
  level10: 'Level 10 ke atas',
  linked_mc: 'Akun Minecraft tertaut',
  groups: 'Semua grup terdaftar',
};

const STATUSES = ['scheduled', 'sending', 'sent', 'failed', 'cancelled'];
let workerTimer = null;

function nowMs() {
  return Date.now();
}

function sanitizeAudience(audience) {
  const key = String(audience || 'all').toLowerCase();
  return AUDIENCES[key] ? key : null;
}

function createScheduledBroadcast({ message, audience = 'all', scheduledAt, createdBy = '' }) {
  if (!config.scheduledBroadcast.enabled) return { ok: false, reason: 'disabled' };
  const sanitized = sanitizeBroadcastInput(message);
  if (!sanitized || !sanitized.valid || String(sanitized.safeWaText || '').length < 5) {
    return { ok: false, reason: 'invalid_message' };
  }
  const aud = sanitizeAudience(audience);
  if (!aud) return { ok: false, reason: 'invalid_audience' };

  const when = Number(scheduledAt);
  // Toleransi 45 detik agar jadwal cepat seperti `.jadwal 1m` tidak ditolak
  // karena selisih eksekusi beberapa milidetik.
  if (!Number.isFinite(when) || when < nowMs() + 45 * 1000) return { ok: false, reason: 'time_too_soon' };
  if (when > nowMs() + config.scheduledBroadcast.maxDaysAhead * 86400000) {
    return { ok: false, reason: 'time_too_far' };
  }

  const pending = getDb().get("SELECT COUNT(*) AS total FROM scheduled_broadcasts WHERE status IN ('scheduled','sending')");
  if (Number(pending?.total || 0) >= config.scheduledBroadcast.maxPending) {
    return { ok: false, reason: 'too_many_pending' };
  }

  const info = getDb().run(
    `INSERT INTO scheduled_broadcasts (message, audience, scheduled_at, status, created_by, created_at)
     VALUES (?, ?, ?, 'scheduled', ?, ?)`,
    [sanitized.safeWaText, aud, when, normalizeUserJid(createdBy) || String(createdBy || ''), nowMs()]
  );

  addAuditLog({
    level: 'info',
    category: 'broadcast',
    actorJid: `panel:${createdBy}`,
    target: `broadcast#${info.lastInsertRowid}`,
    action: 'broadcast_scheduled',
    details: { audience: aud, scheduledAt: when },
  });

  return {
    ok: true,
    id: Number(info.lastInsertRowid || 0),
    audience: aud,
    scheduledAt: when,
    message: sanitized.safeWaText,
  };
}

function listScheduledBroadcasts(limit = 20) {
  return getDb().all('SELECT * FROM scheduled_broadcasts ORDER BY scheduled_at DESC LIMIT ?', [
    Math.max(1, Number(limit) || 20),
  ]);
}

function cancelScheduledBroadcast(id, actor = 'panel') {
  const row = getDb().get('SELECT * FROM scheduled_broadcasts WHERE id = ?', [Number(id) || 0]);
  if (!row) return { ok: false, reason: 'not_found' };
  if (!['scheduled', 'sending'].includes(row.status)) return { ok: false, reason: 'not_pending' };
  getDb().run("UPDATE scheduled_broadcasts SET status = 'cancelled', message_note = ? WHERE id = ?", [
    `Dibatalkan oleh ${actor}`,
    row.id,
  ]);
  addAuditLog({
    level: 'warn',
    category: 'broadcast',
    actorJid: `panel:${actor}`,
    target: `broadcast#${row.id}`,
    action: 'broadcast_cancelled',
  });
  return { ok: true, id: row.id };
}

function resolveAudience(audience) {
  const db = getDb();
  const limit = config.scheduledBroadcast.maxRecipients;
  switch (audience) {
    case 'vip':
      return db.all(
        'SELECT DISTINCT p.jid FROM premium p WHERE p.active = 1 AND (p.expires_at IS NULL OR p.expires_at > ?) LIMIT ?',
        [nowMs(), limit]
      );
    case 'active7d':
      return db.all('SELECT jid FROM users WHERE last_seen >= ? ORDER BY last_seen DESC LIMIT ?', [nowMs() - 7 * 86400000, limit]);
    case 'level10':
      return db.all('SELECT jid FROM users WHERE level >= 10 ORDER BY level DESC LIMIT ?', [limit]);
    case 'linked_mc':
      return db.all("SELECT DISTINCT jid FROM links WHERE status IN ('linked','verified') LIMIT ?", [limit]);
    case 'groups':
      return db.all('SELECT jid FROM groups LIMIT ?', [limit]);
    case 'all':
    default:
      return db.all('SELECT jid FROM users ORDER BY last_seen DESC LIMIT ?', [limit]);
  }
}

async function dispatchBroadcast(row, { sock = null, force = false } = {}) {
  const targets = resolveAudience(row.audience).map((r) => r.jid).filter(Boolean);
  const result = { id: row.id, delivered: 0, failed: 0, targets: targets.length, simulated: false, deferred: false };

  // Socket WhatsApp belum siap: JANGAN tandai terkirim. Jadwal ditahan dan
  // worker akan mencobanya lagi (maksimal setiap 5 menit) sampai socket hidup.
  if (!sock) {
    if (config.dryRun) {
      result.simulated = true;
      getDb().run(
        "UPDATE scheduled_broadcasts SET status = 'sent', sent_at = ?, delivered = 0, failed = 0, message_note = ?, last_attempt_at = ? WHERE id = ?",
        [nowMs(), 'DRY_RUN: simulasi', nowMs(), row.id]
      );
      return result;
    }
    result.deferred = true;
    getDb().run(
      "UPDATE scheduled_broadcasts SET message_note = ?, last_attempt_at = ? WHERE id = ?",
      ['Menunggu socket WhatsApp aktif — akan dicoba lagi otomatis', nowMs(), row.id]
    );
    logger.warn('BC-SCHEDULE', `Broadcast #${row.id} ditahan: socket WhatsApp belum siap`);
    return result;
  }

  if (config.dryRun && !force) {
    result.simulated = true;
    getDb().run(
      "UPDATE scheduled_broadcasts SET status = 'sent', sent_at = ?, delivered = 0, failed = 0, message_note = ?, last_attempt_at = ? WHERE id = ?",
      [nowMs(), 'DRY_RUN: simulasi', nowMs(), row.id]
    );
    return result;
  }

  if (targets.length === 0) {
    result.simulated = false;
    getDb().run(
      "UPDATE scheduled_broadcasts SET status = 'sent', sent_at = ?, delivered = 0, failed = 0, message_note = ?, last_attempt_at = ? WHERE id = ?",
      [nowMs(), 'Tidak ada penerima pada segmen ini', nowMs(), row.id]
    );
    return result;
  }

  getDb().run("UPDATE scheduled_broadcasts SET status = 'sending', last_attempt_at = ? WHERE id = ?", [nowMs(), row.id]);
  for (const jid of targets) {
    try {
      await sock.sendMessage(jid, { text: row.message });
      result.delivered += 1;
    } catch (err) {
      result.failed += 1;
      logger.warn('BC-SCHEDULE', `Gagal mengirim ke ${jid}: ${err.message}`);
    }
  }

  const finalStatus = result.delivered > 0 ? 'sent' : 'failed';
  getDb().run(
    'UPDATE scheduled_broadcasts SET status = ?, sent_at = ?, delivered = ?, failed = ?, message_note = ? WHERE id = ?',
    [finalStatus, nowMs(), result.delivered, result.failed, result.delivered > 0 ? '' : 'Semua pengiriman gagal', row.id]
  );

  addAuditLog({
    level: 'info',
    category: 'broadcast',
    actorJid: `panel:${row.created_by}`,
    target: `broadcast#${row.id}`,
    action: 'broadcast_sent',
    details: { delivered: result.delivered, failed: result.failed, audience: row.audience },
  });

  return result;
}

async function runDueBroadcasts({ sock = null } = {}) {
  // Saat lockdown aktif, tahan pengiriman massal sampai kondisi normal.
  try {
    if (require('./lockdown').isActive()) {
      return { processed: 0, results: [], held: true, reason: 'lockdown' };
    }
  } catch {
    // modul lockdown opsional
  }

  // Jadwal yang terlalu lama tertahan (24 jam) ditandai gagal agar antrean tidak macet.
  const now = nowMs();
  try {
    getDb().run(
      "UPDATE scheduled_broadcasts SET status = 'failed', message_note = ? WHERE status = 'scheduled' AND scheduled_at < ?",
      ['Kedaluwarsa: tidak terkirim dalam 24 jam', now - 24 * 60 * 60 * 1000]
    );
  } catch (err) {
    logger.warn('BC-SCHEDULE', `Gagal menandai jadwal kedaluwarsa: ${err.message}`);
  }

  // Pemulihan: baris yang tersangkut di status 'sending' (proses berhenti saat
  // mengirim) dikembalikan ke antrean setelah 10 menit.
  try {
    getDb().run(
      "UPDATE scheduled_broadcasts SET status = 'scheduled', message_note = ? WHERE status = 'sending' AND (last_attempt_at IS NULL OR last_attempt_at < ?)",
      ['Dipulihkan dari status sending', now - 10 * 60 * 1000]
    );
  } catch (err) {
    logger.warn('BC-SCHEDULE', `Gagal memulihkan status sending: ${err.message}`);
  }

  const explicitSock = Boolean(sock);
  const activeSock = sock || (typeof notifier.getActiveSock === 'function' ? notifier.getActiveSock() : null);
  const due = getDb().all(
    `SELECT * FROM scheduled_broadcasts
      WHERE status = 'scheduled' AND scheduled_at <= ?
        AND (last_attempt_at IS NULL OR last_attempt_at <= ?)
      ORDER BY scheduled_at ASC LIMIT 5`,
    [now, now - 5 * 60 * 1000]
  );
  const results = [];
  for (const row of due) {
    try {
      results.push(await dispatchBroadcast(row, { sock: activeSock, force: explicitSock }));
    } catch (err) {
      getDb().run("UPDATE scheduled_broadcasts SET status = 'failed', message_note = ? WHERE id = ?", [
        String(err.message || 'error').slice(0, 200),
        row.id,
      ]);
      results.push({ id: row.id, error: err.message });
    }
  }
  return {
    processed: results.length,
    sent: results.filter((r) => !r.deferred && !r.simulated && r.delivered > 0).length,
    deferred: results.filter((r) => r.deferred).length,
    results,
  };
}

function getScheduledStats() {
  const db = getDb();
  const rows = db.all('SELECT status, COUNT(*) AS total FROM scheduled_broadcasts GROUP BY status');
  const map = Object.fromEntries(rows.map((r) => [r.status, Number(r.total)]));
  return {
    enabled: Boolean(config.scheduledBroadcast.enabled),
    scheduled: map.scheduled || 0,
    sent: map.sent || 0,
    failed: map.failed || 0,
    cancelled: map.cancelled || 0,
    audiences: AUDIENCES,
  };
}

function register() {
  if (workerTimer) return;
  workerTimer = setInterval(() => {
    runDueBroadcasts().catch((err) => logger.warn('BC-SCHEDULE', `Worker gagal: ${err.message}`));
  }, 30 * 1000);
  if (typeof workerTimer.unref === 'function') workerTimer.unref();
  logger.info('BC-SCHEDULE', 'Worker broadcast terjadwal aktif (interval 30 detik)');
}

function stop() {
  if (workerTimer) {
    clearInterval(workerTimer);
    workerTimer = null;
  }
}

module.exports = {
  register,
  stop,
  AUDIENCES,
  STATUSES,
  createScheduledBroadcast,
  listScheduledBroadcasts,
  cancelScheduledBroadcast,
  resolveAudience,
  dispatchBroadcast,
  runDueBroadcasts,
  getScheduledStats,
};
