/**
 * Misi Komunitas mingguan — target bersama seluruh member.
 *
 * Tiga target dibuat otomatis setiap minggu (ISO week WIB): jumlah pesan,
 * command, dan tautan Minecraft baru. Saat target tercapai, seluruh kontributor
 * menerima bagian koin dan Owner mendapat notifikasi.
 */
const config = require('../config');
const { getDb, normalizeUserJid, addAuditLog } = require('./database');
const { addBalance } = require('./economy');
const { notifyOwners } = require('./notifier');
const { logger } = require('./logger');

const GOAL_DEFS = [
  { code: 'chat', title: 'Obrolan Komunitas', unit: 'pesan' },
  { code: 'command', title: 'Pemakaian Command', unit: 'command' },
  { code: 'mc_link', title: 'Akun Minecraft Baru', unit: 'tautan' },
];

function nowMs() {
  return Date.now();
}

/** Kunci minggu ISO (WIB): contoh 2026-W48 */
function getWeekKey(date = new Date()) {
  const wibDate = new Date(date.getTime() + 7 * 3600 * 1000);
  const day = wibDate.getUTCDay() || 7;
  wibDate.setUTCDate(wibDate.getUTCDate() + 4 - day);
  const yearStart = new Date(Date.UTC(wibDate.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil(((wibDate - yearStart) / 86400000 + 1) / 7);
  return `${wibDate.getUTCFullYear()}-W${String(weekNo).padStart(2, '0')}`;
}

function getGoalTarget(code) {
  return Number(config.communityGoals.targets?.[code] || 0);
}

function getGoalReward(code) {
  return Number(config.communityGoals.rewards?.[code] || 0);
}

/** Pastikan 3 misi minggu ini tersedia. */
function ensureWeeklyGoals({ weekKey = getWeekKey() } = {}) {
  if (!config.communityGoals.enabled) return { ok: false, reason: 'disabled', created: 0 };
  const db = getDb();
  let created = 0;
  db.transaction(() => {
    for (const def of GOAL_DEFS) {
      const exists = db.get('SELECT id FROM community_goals WHERE week_key = ? AND code = ?', [weekKey, def.code]);
      if (exists) continue;
      db.run(
        `INSERT INTO community_goals (week_key, code, title, target, progress, reward_coins, status, created_at)
         VALUES (?, ?, ?, ?, 0, ?, 'active', ?)`,
        [weekKey, def.code, def.title, getGoalTarget(def.code), getGoalReward(def.code), nowMs()]
      );
      created += 1;
    }
    return true;
  });
  return { ok: true, weekKey, created };
}

function listGoals({ weekKey = getWeekKey() } = {}) {
  ensureWeeklyGoals({ weekKey });
  const db = getDb();
  return db
    .all('SELECT * FROM community_goals WHERE week_key = ? ORDER BY id ASC', [weekKey])
    .map((row) => {
      const contributors = db.get('SELECT COUNT(*) AS total FROM community_goal_contributors WHERE goal_id = ?', [row.id]);
      return {
        id: row.id,
        code: row.code,
        title: row.title,
        target: Number(row.target),
        progress: Number(row.progress),
        rewardCoins: Number(row.reward_coins),
        status: row.status,
        weekKey: row.week_key,
        contributors: Number(contributors?.total || 0),
        percent: Number(row.target) > 0 ? Math.min(100, Math.round((Number(row.progress) / Number(row.target)) * 100)) : 0,
      };
    });
}

function getGoalSummary() {
  const goals = listGoals();
  return {
    enabled: Boolean(config.communityGoals.enabled),
    weekKey: getWeekKey(),
    goals,
    completed: goals.filter((g) => g.status === 'completed').length,
    total: goals.length,
  };
}

function distributeRewards(goal) {
  const db = getDb();
  const contributors = db.all(
    'SELECT jid, amount FROM community_goal_contributors WHERE goal_id = ? ORDER BY amount DESC, jid ASC',
    [goal.id]
  );
  if (!contributors.length) return { rewarded: 0, perUser: 0, totalPaid: 0, skipped: 0 };

  const pool = Math.max(0, Number(goal.reward_coins || 0));
  if (pool <= 0) return { rewarded: 0, perUser: 0, totalPaid: 0, skipped: contributors.length };

  // Hadiah TIDAK boleh melebihi pool: hanya kontributor teratas yang dibayar
  // bila jumlah kontributor terlalu banyak untuk hadiah minimal.
  const minReward = Math.max(1, Number(config.communityGoals.minContributorReward) || 0);
  const maxPaid = Math.max(1, Math.floor(pool / minReward));
  const paid = contributors.slice(0, Math.min(contributors.length, maxPaid));
  const perUser = Math.max(1, Math.floor(pool / paid.length));

  db.transaction(() => {
    for (const c of paid) addBalance(c.jid, perUser);
    return true;
  });

  return {
    rewarded: paid.length,
    perUser,
    totalPaid: perUser * paid.length,
    skipped: contributors.length - paid.length,
    pool,
  };
}

/**
 * Tambah progres misi. Bila target tercapai: status completed + reward dibagikan.
 */
function recordProgress(code, rawJid, amount = 1) {
  if (!config.communityGoals.enabled) return { ok: false, reason: 'disabled' };
  const jid = normalizeUserJid(rawJid);
  if (!jid) return { ok: false, reason: 'invalid_user' };
  const weekKey = getWeekKey();
  ensureWeeklyGoals({ weekKey });

  const db = getDb();
  const goal = db.get('SELECT * FROM community_goals WHERE week_key = ? AND code = ?', [weekKey, String(code)]);
  if (!goal) return { ok: false, reason: 'goal_not_found' };
  if (goal.status === 'completed') return { ok: true, completed: true, skipped: true };

  const inc = Math.max(1, Math.floor(Number(amount) || 1));
  const nextProgress = Number(goal.progress) + inc;
  let completedNow = false;

  db.transaction(() => {
    db.run('UPDATE community_goals SET progress = progress + ? WHERE id = ?', [inc, goal.id]);
    db.run(
      `INSERT INTO community_goal_contributors (goal_id, jid, amount, updated_at) VALUES (?, ?, ?, ?)
       ON CONFLICT(goal_id, jid) DO UPDATE SET amount = amount + excluded.amount, updated_at = excluded.updated_at`,
      [goal.id, jid, inc, nowMs()]
    );
    if (nextProgress >= Number(goal.target) && goal.status !== 'completed') {
      db.run("UPDATE community_goals SET status = 'completed', completed_at = ? WHERE id = ?", [nowMs(), goal.id]);
      completedNow = true;
    }
    return true;
  });

  if (completedNow) {
    const fresh = db.get('SELECT * FROM community_goals WHERE id = ?', [goal.id]);
    const rewards = distributeRewards(fresh);
    addAuditLog({
      level: 'info',
      category: 'community_goal',
      actorJid: 'system',
      target: `goal#${goal.id}`,
      action: 'community_goal_completed',
      details: { code: goal.code, rewards },
    });
    notifyOwners(
      [
        `🎯 MISI KOMUNITAS TERCAPAI: ${goal.title}`,
        `Target : ${goal.target} → tercapai`,
        `Hadiah : ${rewards.perUser} koin untuk ${rewards.rewarded} kontributor (total ${rewards.totalPaid}/${goal.reward_coins} koin)`,
        rewards.skipped ? `Kontributor di luar kuota hadiah: ${rewards.skipped}` : '',
      ]
        .filter(Boolean)
        .join('\n')
    ).catch(() => {});
    logger.info('GOALS', `Misi ${goal.code} tercapai (${rewards.rewarded} kontributor diberi hadiah)`);
  }

  return {
    ok: true,
    completed: completedNow,
    progress: Math.min(nextProgress, Number(goal.target)),
    target: Number(goal.target),
    goalId: goal.id,
    code: goal.code,
  };
}

function getTopContributors(goalId, limit = 5) {
  return getDb().all(
    `SELECT c.jid, c.amount, COALESCE(u.name,'') AS name FROM community_goal_contributors c
     LEFT JOIN users u ON u.jid = c.jid WHERE c.goal_id = ? ORDER BY c.amount DESC LIMIT ?`,
    [Number(goalId) || 0, Math.max(1, Number(limit) || 5)]
  );
}

function register(helpers = {}) {
  if (!config.communityGoals.enabled) return;
  ensureWeeklyGoals();

  if (typeof helpers.registerHook === 'function') {
    helpers.registerHook('onMessagePreCommand', async ({ senderJid, body, msg }) => {
      const text = String(body || '').trim();
      if (!text || msg?.key?.fromMe) return;
      if (text.startsWith(config.prefix || '.')) return;
      recordProgress('chat', senderJid, 1);
    });
    helpers.registerHook('onCommandSuccess', async ({ senderJid }) => {
      if (senderJid) recordProgress('command', senderJid, 1);
    });
  }

  logger.info('GOALS', `Misi komunitas mingguan aktif (${getWeekKey()})`);
}

module.exports = {
  register,
  GOAL_DEFS,
  getWeekKey,
  ensureWeeklyGoals,
  listGoals,
  getGoalSummary,
  recordProgress,
  distributeRewards,
  getTopContributors,
};
