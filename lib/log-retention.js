/**
 * Retensi audit log — menjaga tabel `logs` & `audit_chain` tidak tumbuh tanpa batas.
 *
 * Menghapus entri tertua secara berpasangan (log + rantai) sehingga rantai audit
 * tetap bisa diverifikasi: hash entri terakhir yang dipangkas disimpan sebagai
 * "anchor" (`security.audit_anchor`) dan dipakai verifyChain() sebagai titik awal.
 */
const cron = require('node-cron');
const config = require('../config');
const { getDb, getSetting, setSetting } = require('./database');
const { logger } = require('./logger');

const ANCHOR_KEY = 'security.audit_anchor';
const CHUNK = 2000;

let retentionTask = null;

function getChainAnchor() {
  try {
    const raw = getSetting(ANCHOR_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

function setChainAnchor(anchor) {
  try {
    setSetting(ANCHOR_KEY, JSON.stringify(anchor));
    return true;
  } catch {
    return false;
  }
}

/**
 * Pangkas log lama + entri rantai yang pasangannya ikut dihapus.
 * @param {{ days?: number, minKeep?: number, dryRun?: boolean, chunk?: number }} opts
 */
function pruneLogs(opts = {}) {
  const db = getDb();
  const days = Number(opts.days ?? config.logRetention.days);
  const minKeep = Math.max(0, Number(opts.minKeep ?? config.logRetention.minKeep) || 0);
  const dryRun = Boolean(opts.dryRun);
  const chunk = Math.max(100, Number(opts.chunk) || CHUNK);

  if (!Number.isFinite(days) || days <= 0) {
    return { ok: true, skipped: true, reason: 'disabled', days: 0 };
  }

  const cutoff = Date.now() - days * 86400000;
  const totalLogs = Number(db.get('SELECT COUNT(*) AS c FROM logs')?.c || 0);
  const totalChain = Number(db.get('SELECT COUNT(*) AS c FROM audit_chain')?.c || 0);
  const logBudget = Math.max(0, totalLogs - minKeep);
  const chainBudget = Math.max(0, totalChain - minKeep);

  const logCandidates =
    logBudget > 0
      ? db.all('SELECT id FROM logs WHERE created_at < ? ORDER BY id ASC LIMIT ?', [cutoff, logBudget])
      : [];
  const chainCandidates =
    chainBudget > 0
      ? db.all(
          `SELECT c.id AS chain_id, c.hash
             FROM audit_chain c
             LEFT JOIN logs l ON l.id = c.log_id
            WHERE (l.id IS NULL OR l.created_at < ?)
            ORDER BY c.id ASC
            LIMIT ?`,
          [cutoff, chainBudget]
        )
      : [];

  const summary = {
    ok: true,
    dryRun,
    days,
    minKeep,
    cutoff,
    totalLogs,
    totalChain,
    removableLogs: logCandidates.length,
    removableChain: chainCandidates.length,
  };

  if (dryRun || (logCandidates.length === 0 && chainCandidates.length === 0)) {
    return { ...summary, removedLogs: 0, removedChain: 0, anchor: getChainAnchor() };
  }

  let removedLogs = 0;
  let removedChain = 0;
  let lastHash = null;
  let lastLogId = 0;

  for (let i = 0; i < chainCandidates.length; i += chunk) {
    const part = chainCandidates.slice(i, i + chunk);
    const ids = part.map((row) => row.chain_id);
    const placeholders = ids.map(() => '?').join(',');
    const res = db.run(`DELETE FROM audit_chain WHERE id IN (${placeholders})`, ids);
    removedChain += Number(res?.changes || ids.length);
    lastHash = part[part.length - 1].hash;
  }

  for (let i = 0; i < logCandidates.length; i += chunk) {
    const part = logCandidates.slice(i, i + chunk);
    const ids = part.map((row) => row.id);
    const placeholders = ids.map(() => '?').join(',');
    // Jangan hapus log yang masih dirujuk rantai audit.
    const res = db.run(
      `DELETE FROM logs
        WHERE id IN (${placeholders})
          AND NOT EXISTS (SELECT 1 FROM audit_chain c WHERE c.log_id = logs.id)`,
      ids
    );
    removedLogs += Number(res?.changes || 0);
    lastLogId = ids[ids.length - 1];
  }

  let anchor = getChainAnchor();
  if (lastHash) {
    anchor = {
      hash: String(lastHash),
      at: Date.now(),
      removedChain: Number(anchor?.removedChain || 0) + removedChain,
      removedLogs: Number(anchor?.removedLogs || 0) + removedLogs,
      untilLogId: lastLogId || Number(anchor?.untilLogId || 0),
    };
    setChainAnchor(anchor);
  }

  try {
    db.exec('PRAGMA wal_checkpoint(TRUNCATE);');
  } catch {
    // aman diabaikan (sql.js / DB sibuk)
  }

  logger.info(
    'LOG-RETENTION',
    `Pangkas log > ${days} hari: ${removedLogs} log & ${removedChain} entri rantai dihapus (anchor ${lastHash ? lastHash.slice(0, 12) : '-'}...)`
  );

  return {
    ...summary,
    dryRun: false,
    removedLogs,
    removedChain,
    remainingLogs: Math.max(0, totalLogs - removedLogs),
    remainingChain: Math.max(0, totalChain - removedChain),
    anchor,
  };
}

function startLogRetentionScheduler() {
  if (retentionTask) return retentionTask;
  if (!(Number(config.logRetention.days) > 0)) {
    logger.info('LOG-RETENTION', 'Retensi log nonaktif (LOG_RETENTION_DAYS=0)');
    return null;
  }
  retentionTask = cron.schedule(
    '10 3 * * *',
    () => {
      try {
        pruneLogs({});
      } catch (err) {
        logger.error('LOG-RETENTION', 'Gagal memangkas log lama', err);
      }
    },
    { timezone: config.timezone || 'Asia/Jakarta' }
  );
  logger.info(
    'LOG-RETENTION',
    `Retensi log aktif: simpan ${config.logRetention.days} hari (minimal ${config.logRetention.minKeep} entri)`
  );
  return retentionTask;
}

function stopLogRetentionScheduler() {
  if (retentionTask) {
    retentionTask.stop();
    retentionTask = null;
  }
}

module.exports = {
  ANCHOR_KEY,
  getChainAnchor,
  setChainAnchor,
  pruneLogs,
  startLogRetentionScheduler,
  stopLogRetentionScheduler,
};
