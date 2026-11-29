/**
 * Raport mingguan otomatis CipiSMP.
 *
 * Dijalankan setiap Senin 08:00 WIB (bisa diubah lewat WEEKLY_REPORT_CRON):
 *   - rekap member, ekonomi, quest, tiket, Minecraft/whitelist, insiden, backup
 *   - dikirim ke Owner lewat WhatsApp
 *   - snapshot terakhir disimpan di `settings` supaya bisa ditampilkan di panel
 */
const cron = require('node-cron');
const config = require('../config');
const { getDb, getSetting, setSetting } = require('./database');
const { notifyOwners } = require('./notifier');
const { logger } = require('./logger');
const { listBackups } = require('./backup');
const { formatTimestampWib } = require('./owner-manager');

const SETTING_LAST_REPORT = 'weekly_report_last';
const DAY_MS = 24 * 60 * 60 * 1000;

let scheduledTask = null;

function safeNumber(value) {
  const num = Number(value || 0);
  return Number.isFinite(num) ? num : 0;
}

/**
 * Susun data raport 7 hari terakhir.
 */
function buildWeeklyReport({ nowMs = Date.now() } = {}) {
  const db = getDb();
  const end = Number(nowMs);
  const start = end - 7 * DAY_MS;

  const countOne = (sql, params = []) => safeNumber(db.get(sql, params)?.total);

  const usersTotal = countOne('SELECT COUNT(*) AS total FROM users');
  const usersNew = countOne('SELECT COUNT(*) AS total FROM users WHERE created_at >= ?', [start]);
  const usersActive = countOne('SELECT COUNT(*) AS total FROM users WHERE last_seen >= ?', [start]);
  const groupsTotal = countOne('SELECT COUNT(*) AS total FROM groups');
  const bannedTotal = countOne('SELECT COUNT(*) AS total FROM users WHERE is_banned = 1');

  const economyRow =
    db.get('SELECT SUM(balance) AS balance, SUM(bank) AS bank, SUM(gems) AS gems FROM economy') || {};
  const topRich = db.all(
    `SELECT e.jid, e.balance, u.name FROM economy e
     LEFT JOIN users u ON u.jid = e.jid
     ORDER BY e.balance DESC LIMIT 5`
  );

  const questsClaimed = countOne('SELECT COUNT(*) AS total FROM quests WHERE claimed = 1 AND created_at >= ?', [start]);
  const questsCreated = countOne('SELECT COUNT(*) AS total FROM quests WHERE created_at >= ?', [start]);
  const topQuesters = db.all(
    `SELECT q.jid, COUNT(*) AS total, u.name FROM quests q
     LEFT JOIN users u ON u.jid = q.jid
     WHERE q.claimed = 1 AND q.created_at >= ?
     GROUP BY q.jid ORDER BY total DESC LIMIT 5`,
    [start]
  );

  const ticketsOpened = countOne('SELECT COUNT(*) AS total FROM tickets WHERE created_at >= ?', [start]);
  const ticketsClosed = countOne('SELECT COUNT(*) AS total FROM tickets WHERE closed_at >= ?', [start]);
  const ticketsOpen = countOne("SELECT COUNT(*) AS total FROM tickets WHERE status = 'open'");
  const ticketsEscalated = countOne('SELECT COUNT(*) AS total FROM tickets WHERE escalated_at >= ?', [start]);
  const ratingRow =
    db.get('SELECT AVG(rating) AS avg, COUNT(*) AS total FROM tickets WHERE rating IS NOT NULL AND rating_at >= ?', [start]) || {};
  const ratingsList = db.all(
    'SELECT rating, COUNT(*) AS total FROM tickets WHERE rating IS NOT NULL GROUP BY rating ORDER BY rating DESC'
  );

  const linkedAccounts = countOne("SELECT COUNT(*) AS total FROM links WHERE status IN ('linked','verified')");
  const whitelisted = countOne("SELECT COUNT(*) AS total FROM links WHERE whitelist_status = 'added'");
  const incidentsWeek = countOne('SELECT COUNT(*) AS total FROM server_incidents WHERE detected_at >= ?', [start]);
  const incidentsOpen = countOne('SELECT COUNT(*) AS total FROM server_incidents WHERE resolved_at IS NULL');
  const topPlaytime = db.all(
    `SELECT l.mc_username, u.playtime_minutes, u.name FROM links l
     LEFT JOIN users u ON u.jid = l.jid
     WHERE l.status IN ('linked','verified')
     ORDER BY u.playtime_minutes DESC LIMIT 5`
  );

  let backups = [];
  try {
    backups = listBackups();
  } catch {
    backups = [];
  }

  const levelRow = db.get('SELECT MAX(level) AS maxLevel FROM users') || {};

  return {
    generatedAt: end,
    periodStart: start,
    periodEnd: end,
    periodLabel: `${formatTimestampWib(start)} — ${formatTimestampWib(end)}`,
    users: {
      total: usersTotal,
      newThisWeek: usersNew,
      activeThisWeek: usersActive,
      banned: bannedTotal,
      groups: groupsTotal,
    },
    economy: {
      totalBalance: safeNumber(economyRow.balance),
      totalBank: safeNumber(economyRow.bank),
      totalGems: safeNumber(economyRow.gems),
      topRich: topRich.map((row) => ({
        name: row.name || String(row.jid || '').split('@')[0],
        balance: safeNumber(row.balance),
      })),
    },
    quests: {
      created: questsCreated,
      claimed: questsClaimed,
      topQuesters: topQuesters.map((row) => ({
        name: row.name || String(row.jid || '').split('@')[0],
        total: safeNumber(row.total),
      })),
    },
    tickets: {
      opened: ticketsOpened,
      closed: ticketsClosed,
      stillOpen: ticketsOpen,
      escalated: ticketsEscalated,
      avgRating: ratingRow.avg ? Number(Number(ratingRow.avg).toFixed(2)) : null,
      ratedCount: safeNumber(ratingRow.total),
      ratings: ratingsList.map((row) => ({ star: safeNumber(row.rating), total: safeNumber(row.total) })),
    },
    minecraft: {
      linked: linkedAccounts,
      whitelisted,
      incidentsThisWeek: incidentsWeek,
      incidentsOpen,
      topPlaytime: topPlaytime.map((row) => ({
        mcUsername: row.mc_username,
        minutes: safeNumber(row.playtime_minutes),
        name: row.name || '',
      })),
    },
    backups: {
      count: backups.length,
      newestWib: backups[0]?.mtimeMs ? formatTimestampWib(backups[0].mtimeMs) : null,
      newestName: backups[0]?.fileName || null,
    },
    leveling: { maxLevel: safeNumber(levelRow.maxLevel) },
  };
}

function formatNumber(value) {
  return Number(value || 0).toLocaleString('id-ID');
}

/**
 * Ubah raport menjadi teks WhatsApp yang ringkas & rapi (tanpa emoji berlebih).
 */
function formatWeeklyReport(report) {
  const lines = [
    '✦ ᴄɪᴘɪsᴍᴘ • ʀᴀᴘᴏʀᴛ ᴍɪɴɢɢᴜᴀɴ',
    `◦ Periode: ${report.periodLabel}`,
    '',
    'ᴍᴇᴍʙᴇʀ',
    `• Total ${formatNumber(report.users.total)} · baru ${formatNumber(report.users.newThisWeek)} · aktif ${formatNumber(report.users.activeThisWeek)}`,
    `• Grup ${formatNumber(report.users.groups)} · banned ${formatNumber(report.users.banned)} · level tertinggi ${formatNumber(report.leveling.maxLevel)}`,
    '',
    'ᴇᴋᴏɴᴏᴍɪ',
    `• Saldo beredar ${formatNumber(report.economy.totalBalance)} · bank ${formatNumber(report.economy.totalBank)} · gems ${formatNumber(report.economy.totalGems)}`,
    report.economy.topRich.length
      ? `• Terkaya: ${report.economy.topRich.map((u) => `${u.name} (${formatNumber(u.balance)})`).join(', ')}`
      : '• Terkaya: belum ada data',
    '',
    'ǫᴜᴇsᴛ',
    `• Dibuat ${formatNumber(report.quests.created)} · diklaim ${formatNumber(report.quests.claimed)}`,
    report.quests.topQuesters.length
      ? `• Paling rajin: ${report.quests.topQuesters.map((u) => `${u.name} (${u.total})`).join(', ')}`
      : '• Paling rajin: belum ada',
    '',
    'ᴛɪᴋᴇᴛ',
    `• Masuk ${formatNumber(report.tickets.opened)} · selesai ${formatNumber(report.tickets.closed)} · masih terbuka ${formatNumber(report.tickets.stillOpen)}`,
    `• Eskalasi SLA ${formatNumber(report.tickets.escalated)} · rating rata-rata ${
      report.tickets.avgRating ? `${report.tickets.avgRating}/5 (${report.tickets.ratedCount} ulasan)` : 'belum ada'
    }`,
    '',
    'ᴍɪɴᴇᴄʀᴀꜰᴛ',
    `• Akun tertaut ${formatNumber(report.minecraft.linked)} · whitelist aktif ${formatNumber(report.minecraft.whitelisted)}`,
    `• Insiden minggu ini ${formatNumber(report.minecraft.incidentsThisWeek)} · belum tuntas ${formatNumber(report.minecraft.incidentsOpen)}`,
    report.minecraft.topPlaytime.length
      ? `• Jam terbanyak: ${report.minecraft.topPlaytime
          .filter((p) => p.minutes > 0)
          .map((p) => `${p.mcUsername} (${Math.round(p.minutes / 60)}j)`)
          .join(', ') || 'belum ada'}`
      : '• Jam terbanyak: belum ada',
    '',
    'ꜱɪꜱᴛᴇᴍ',
    `• Backup ${formatNumber(report.backups.count)} file · terbaru ${report.backups.newestWib || '-'}`,
  ];
  return lines.join('\n');
}

function storeLastReport(report, text) {
  const payload = {
    generatedAt: report.generatedAt,
    periodLabel: report.periodLabel,
    text,
    summary: {
      newUsers: report.users.newThisWeek,
      activeUsers: report.users.activeThisWeek,
      ticketsOpen: report.tickets.stillOpen,
      incidentsOpen: report.minecraft.incidentsOpen,
      avgRating: report.tickets.avgRating,
    },
  };
  setSetting(SETTING_LAST_REPORT, JSON.stringify(payload));
  return payload;
}

async function sendWeeklyReport({ nowMs = Date.now(), notify = true } = {}) {
  const report = buildWeeklyReport({ nowMs });
  const text = formatWeeklyReport(report);
  const stored = storeLastReport(report, text);
  const delivery = notify ? await notifyOwners(text, { tag: 'weekly_report' }).catch(() => null) : null;
  logger.info('REPORT', `Raport mingguan dibuat (${report.periodLabel})${delivery?.sent ? `, terkirim ke ${delivery.sent} owner` : ''}.`);
  return { ok: true, report, text, stored, delivery };
}

function getLastWeeklyReport() {
  const raw = getSetting(SETTING_LAST_REPORT, '');
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function register() {
  if (!config.report.enabled || scheduledTask) return false;
  scheduledTask = cron.schedule(
    config.report.weeklyCron,
    () => {
      sendWeeklyReport().catch((err) => logger.warn('REPORT', `Raport mingguan gagal: ${err.message}`));
    },
    { timezone: config.timezone || 'Asia/Jakarta' }
  );
  logger.info('REPORT', `Raport mingguan aktif (${config.report.weeklyCron} ${config.timezone})`);
  return true;
}

function stop() {
  if (scheduledTask) {
    scheduledTask.stop();
    scheduledTask = null;
  }
}

module.exports = {
  buildWeeklyReport,
  formatWeeklyReport,
  sendWeeklyReport,
  getLastWeeklyReport,
  storeLastReport,
  register,
  stop,
};
