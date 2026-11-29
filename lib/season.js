/**
 * Sistem Musim (Season) + Hall of Fame.
 *
 * Setiap musim berjalan `config.season.lengthDays` hari. Poin dikumpulkan dari
 * aktivitas (pesan, command, tautan Minecraft). Saat musim berakhir, 3 teratas
 * menerima hadiah koin dan seluruh top-N dicatat ke Hall of Fame permanen.
 */
const cron = require('node-cron');
const config = require('../config');
const { getDb, normalizeUserJid, addAuditLog } = require('./database');
const { addBalance } = require('./economy');
const { notifyOwners } = require('./notifier');
const { logger } = require('./logger');

let seasonCron = null;

function nowMs() {
  return Date.now();
}

function seasonNameFor(startedAt) {
  const d = new Date(startedAt);
  const roman = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI', 'XII'];
  return `Musim ${roman[d.getMonth()]} ${d.getFullYear()}`;
}

function createSeason({ startedAt = nowMs() } = {}) {
  const db = getDb();
  let name = seasonNameFor(startedAt);
  let salt = 1;
  while (db.get('SELECT id FROM seasons WHERE name = ?', [name])) {
    salt += 1;
    name = `${seasonNameFor(startedAt)} #${salt}`;
  }
  const endedAt = startedAt + config.season.lengthDays * 24 * 3600 * 1000;
  const info = db.run('INSERT INTO seasons (name, started_at, ended_at, status) VALUES (?, ?, ?, ?)', [
    name,
    startedAt,
    endedAt,
    'active',
  ]);
  return db.get('SELECT * FROM seasons WHERE id = ?', [Number(info.lastInsertRowid || 0)]);
}

function getActiveSeason({ create = true } = {}) {
  const db = getDb();
  let season = db.get("SELECT * FROM seasons WHERE status = 'active' ORDER BY id DESC LIMIT 1");
  if (!season && create) season = createSeason();
  return season || null;
}

function getLeaderboard(limit = 10, seasonId = null) {
  const season = seasonId ? { id: seasonId } : getActiveSeason();
  if (!season) return [];
  return getDb().all(
    `SELECT sp.jid, sp.points, sp.messages, sp.commands, COALESCE(u.name,'') AS name
     FROM season_points sp LEFT JOIN users u ON u.jid = sp.jid
     WHERE sp.season_id = ? ORDER BY sp.points DESC, sp.updated_at ASC LIMIT ?`,
    [season.id, Math.max(1, Number(limit) || 10)]
  );
}

function getRank(jid, seasonId = null) {
  const season = seasonId ? { id: seasonId } : getActiveSeason();
  const userJid = normalizeUserJid(jid);
  if (!season || !userJid) return { rank: 0, points: 0, members: 0 };
  const rows = getDb().all('SELECT jid, points FROM season_points WHERE season_id = ? ORDER BY points DESC', [season.id]);
  const idx = rows.findIndex((r) => r.jid === userJid);
  return {
    rank: idx >= 0 ? idx + 1 : 0,
    points: idx >= 0 ? Number(rows[idx].points) : 0,
    members: rows.length,
  };
}

function addPoints(rawJid, { points = 0, messages = 0, commands = 0, reason = '' } = {}) {
  if (!config.season.enabled) return { ok: false, reason: 'disabled' };
  const jid = normalizeUserJid(rawJid);
  if (!jid) return { ok: false, reason: 'invalid_user' };
  const season = getActiveSeason();
  if (!season) return { ok: false, reason: 'no_season' };

  const pts = Math.max(0, Number(points) || 0);
  if (!pts && !messages && !commands) return { ok: true, skipped: true };

  getDb().run(
    `INSERT INTO season_points (season_id, jid, points, messages, commands, updated_at)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(season_id, jid) DO UPDATE SET
       points = points + excluded.points,
       messages = messages + excluded.messages,
       commands = commands + excluded.commands,
       updated_at = excluded.updated_at`,
    [season.id, jid, pts, Math.max(0, Number(messages) || 0), Math.max(0, Number(commands) || 0), nowMs()]
  );
  return { ok: true, seasonId: season.id, points: pts, reason };
}

const REWARD_TIERS = () => [
  config.season.rewardTop1,
  config.season.rewardTop2,
  config.season.rewardTop3,
];

function closeSeason({ season = null, actorJid = 'system', notify = true } = {}) {
  const db = getDb();
  const target = season || db.get("SELECT * FROM seasons WHERE status = 'active' ORDER BY id DESC LIMIT 1");
  if (!target || target.status !== 'active') return { ok: false, reason: 'no_active_season' };

  const top = getLeaderboard(config.season.hallOfFameSize, target.id);
  const rewards = REWARD_TIERS();
  const snapshot = { season: target.name, closedAt: nowMs(), top };

  db.transaction(() => {
    top.forEach((row, idx) => {
      const reward = rewards[idx] || 0;
      db.run(
        'INSERT INTO hall_of_fame (season_name, jid, points, rank, reward_coins, created_at) VALUES (?, ?, ?, ?, ?, ?)',
        [target.name, row.jid, Number(row.points) || 0, idx + 1, reward, nowMs()]
      );
      if (reward > 0) addBalance(row.jid, reward);
    });
    db.run("UPDATE seasons SET status = 'closed', ended_at = ?, snapshot_json = ? WHERE id = ?", [
      nowMs(),
      JSON.stringify(snapshot),
      target.id,
    ]);
    return true;
  });

  addAuditLog({
    level: 'info',
    category: 'season',
    actorJid,
    target: target.name,
    action: 'season_closed',
    details: { participants: top.length, rewards },
  });

  const podium = top
    .slice(0, 3)
    .map((row, i) => {
      const reward = rewards[i] || 0;
      return `${i + 1}. ${row.name || row.jid.split('@')[0]} — ${row.points} poin (+${reward} koin)`;
    })
    .join('\n');

  if (notify) {
    notifyOwners(
      [`🏆 MUSIM BERAKHIR: ${target.name}`, podium || 'Tidak ada peserta.', '', 'Musim baru otomatis dimulai ✿'].join('\n')
    ).catch(() => {});
  }

  logger.info('SEASON', `Musim ${target.name} ditutup (${top.length} peserta masuk Hall of Fame)`);
  return { ok: true, season: target.name, top, rewards };
}

/** Pastikan selalu ada musim aktif; tutup musim yang sudah lewat waktunya. */
function ensureCurrentSeason({ notify = true } = {}) {
  if (!config.season.enabled) return { ok: false, reason: 'disabled' };
  const db = getDb();
  const active = db.get("SELECT * FROM seasons WHERE status = 'active' ORDER BY id DESC LIMIT 1");
  let closed = null;
  if (active && Number(active.ended_at) <= nowMs()) {
    closed = closeSeason({ season: active, notify });
  }
  const season = getActiveSeason({ create: true });
  return { ok: true, season, closed };
}

function hallOfFame(limit = 10) {
  return getDb().all(
    `SELECT h.*, COALESCE(u.name,'') AS name FROM hall_of_fame h
     LEFT JOIN users u ON u.jid = h.jid
     ORDER BY h.created_at DESC, h.rank ASC LIMIT ?`,
    [Math.max(1, Number(limit) || 10)]
  );
}

function getSeasonStatus() {
  const season = getActiveSeason();
  if (!season) {
    return { enabled: Boolean(config.season.enabled), active: null, leaderboard: [], hallOfFame: [] };
  }
  const total = getDb().get('SELECT COUNT(*) AS members, COALESCE(SUM(points),0) AS points FROM season_points WHERE season_id = ?', [
    season.id,
  ]);
  return {
    enabled: Boolean(config.season.enabled),
    active: {
      id: season.id,
      name: season.name,
      startedAt: Number(season.started_at),
      endsAt: Number(season.ended_at),
      remainingMs: Math.max(0, Number(season.ended_at) - nowMs()),
      daysLeft: Math.max(0, Math.ceil((Number(season.ended_at) - nowMs()) / 86400000)),
    },
    members: Number(total?.members || 0),
    points: Number(total?.points || 0),
    leaderboard: getLeaderboard(10),
    hallOfFame: hallOfFame(5),
  };
}

function register(helpers = {}) {
  if (typeof helpers.registerHook === 'function') {
    helpers.registerHook('onMessagePreCommand', async ({ senderJid, body, msg }) => {
      if (!config.season.enabled || !senderJid) return;
      const text = String(body || '').trim();
      if (!text || msg?.key?.fromMe) return;
      if (config.season.pointsPerMessage > 0 && !text.startsWith(config.prefix || '.')) {
        addPoints(senderJid, { points: config.season.pointsPerMessage, messages: 1, reason: 'chat' });
      }
    });
    helpers.registerHook('onCommandSuccess', async ({ senderJid }) => {
      if (!config.season.enabled || !senderJid || config.season.pointsPerCommand <= 0) return;
      addPoints(senderJid, { points: config.season.pointsPerCommand, commands: 1, reason: 'command' });
    });
  }

  if (!seasonCron) {
    seasonCron = cron.schedule(
      '5 0 * * *',
      () => {
        try {
          ensureCurrentSeason({ notify: true });
        } catch (err) {
          logger.error('SEASON', `Pemeriksaan musim harian gagal: ${err.message}`);
        }
      },
      { timezone: config.timezone || 'Asia/Jakarta' }
    );
  }

  logger.info('SEASON', `Sistem musim aktif (${config.season.lengthDays} hari per musim)`);
}

function stop() {
  if (seasonCron) {
    seasonCron.stop();
    seasonCron = null;
  }
}

module.exports = {
  register,
  stop,
  getActiveSeason,
  ensureCurrentSeason,
  closeSeason,
  addPoints,
  getLeaderboard,
  getRank,
  hallOfFame,
  getSeasonStatus,
  createSeason,
};
