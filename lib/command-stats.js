/**
 * Statistik pemakaian command (harian, WIB) untuk panel & halaman /status publik.
 * Ringan: satu baris per (hari, command) dengan UPSERT counter.
 */
const config = require('../config');
const { getDb } = require('./database');
const { logger } = require('./logger');

function wibDayKey(date = new Date()) {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Jakarta',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(date);
  } catch {
    return new Date(date.getTime() + 7 * 3600 * 1000).toISOString().slice(0, 10);
  }
}

function recordCommand(commandName, { day = wibDayKey() } = {}) {
  if (!config.commandStats.enabled) return { ok: false, reason: 'disabled' };
  const name = String(commandName || '').trim().toLowerCase();
  if (!name) return { ok: false, reason: 'invalid' };
  try {
    getDb().run(
      `INSERT INTO command_stats (day, command, count) VALUES (?, ?, 1)
       ON CONFLICT(day, command) DO UPDATE SET count = count + 1`,
      [day, name]
    );
    return { ok: true, day, command: name };
  } catch (err) {
    logger.warn('STATS', `Gagal mencatat statistik command: ${err.message}`);
    return { ok: false, reason: 'db_error' };
  }
}

function getTopCommands(limit = 10, { day = null, days = 7 } = {}) {
  const db = getDb();
  if (day) {
    return db.all('SELECT command, count FROM command_stats WHERE day = ? ORDER BY count DESC LIMIT ?', [
      day,
      Math.max(1, Number(limit) || 10),
    ]);
  }
  const since = new Date(Date.now() - Math.max(1, Number(days) || 7) * 86400000);
  return db.all(
    `SELECT command, SUM(count) AS count FROM command_stats WHERE day >= ? GROUP BY command ORDER BY count DESC LIMIT ?`,
    [wibDayKey(since), Math.max(1, Number(limit) || 10)]
  );
}

function getDailySeries(days = 14) {
  const db = getDb();
  const span = Math.max(1, Number(days) || 14);
  const start = new Date(Date.now() - (span - 1) * 86400000);
  const rows = db.all(
    'SELECT day, SUM(count) AS total FROM command_stats WHERE day >= ? GROUP BY day ORDER BY day ASC',
    [wibDayKey(start)]
  );
  const map = new Map(rows.map((r) => [r.day, Number(r.total || 0)]));
  const out = [];
  for (let i = span - 1; i >= 0; i -= 1) {
    const key = wibDayKey(new Date(Date.now() - i * 86400000));
    out.push({ day: key, total: map.get(key) || 0 });
  }
  return out;
}

function getStatsSummary() {
  const db = getDb();
  const today = wibDayKey();
  const todayRow = db.get('SELECT COALESCE(SUM(count),0) AS total FROM command_stats WHERE day = ?', [today]);
  const allRow = db.get('SELECT COALESCE(SUM(count),0) AS total, COUNT(DISTINCT command) AS commands FROM command_stats');
  return {
    enabled: Boolean(config.commandStats.enabled),
    today: Number(todayRow?.total || 0),
    allTime: Number(allRow?.total || 0),
    distinctCommands: Number(allRow?.commands || 0),
    todayKey: today,
  };
}

function purgeOldStats() {
  const cutoff = wibDayKey(new Date(Date.now() - config.commandStats.retentionDays * 86400000));
  const res = getDb().run('DELETE FROM command_stats WHERE day < ?', [cutoff]);
  return { removed: Number(res?.changes || 0), cutoff };
}

let purgeTimer = null;

function register(helpers = {}) {
  if (typeof helpers.registerHook !== 'function') return;
  helpers.registerHook('onCommandSuccess', async ({ commandName }) => {
    recordCommand(commandName);
  });

  if (!purgeTimer) {
    purgeTimer = setInterval(() => {
      try {
        const res = purgeOldStats();
        if (res.removed) logger.info('STATS', `Statistik lama dipangkas: ${res.removed} baris (< ${res.cutoff})`);
      } catch (err) {
        logger.warn('STATS', `Gagal memangkas statistik: ${err.message}`);
      }
    }, 24 * 3600 * 1000);
    if (typeof purgeTimer.unref === 'function') purgeTimer.unref();
  }

  logger.info('STATS', 'Pencatat statistik command aktif (WIB harian)');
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
  recordCommand,
  getTopCommands,
  getDailySeries,
  getStatsSummary,
  purgeOldStats,
  wibDayKey,
};
