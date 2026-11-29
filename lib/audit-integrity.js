/**
 * Audit Chain — audit log tamper-evident.
 *
 * Setiap entri `logs` disegel dengan hash SHA-256 yang mengikat hash entri
 * sebelumnya (lihat `addAuditLog`). Modul ini memverifikasi rantai tersebut
 * sehingga penghapusan / perubahan audit log bisa dideteksi.
 */
const crypto = require('crypto');
const { getDb, AUDIT_CHAIN_GENESIS, setSetting, getSetting } = require('./database');

const DEFAULT_WINDOW = 500;
const ANCHOR_KEY = 'security.audit_anchor';

/** Hash entri terakhir yang dipangkas retensi log (null bila belum pernah). */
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

function nowMs() {
  return Date.now();
}

function payloadOf(row) {
  return [
    row.log_id,
    row.log_created_at,
    row.actor_jid,
    row.target,
    row.action,
    row.details_json,
  ].join('|');
}

function verifyChain({ limit = 0 } = {}) {
  const db = getDb();
  const totalRow = db.get('SELECT COUNT(*) AS total FROM audit_chain');
  const total = Number(totalRow?.total || 0);
  const windowSize = Number(limit) > 0 ? Math.min(Number(limit), total) : total;
  if (windowSize === 0) {
    return {
      ok: true,
      total: 0,
      checked: 0,
      verified: 0,
      partial: false,
      head: AUDIT_CHAIN_GENESIS,
      brokenAt: null,
      reason: null,
      unchainedLogs: 0,
      verifiedAt: nowMs(),
    };
  }

  const rows = db.all(
    `SELECT c.id AS chain_id, c.log_id, c.prev_hash, c.hash,
            l.created_at AS log_created_at, l.actor_jid, l.target, l.action, l.details_json
       FROM audit_chain c
       LEFT JOIN logs l ON l.id = c.log_id
      ORDER BY c.id DESC
      LIMIT ?`,
    [windowSize]
  ).reverse();

  // Rantai boleh dipangkas oleh retensi log: verifikasi penuh dimulai dari
  // anchor (hash entri terakhir yang dihapus), bukan dari GENESIS.
  const anchor = getChainAnchor();
  let prevHash;
  let anchorUsed = false;
  if (windowSize < total) {
    prevHash = String(rows[0].prev_hash);
  } else if (anchor && anchor.hash && String(rows[0].prev_hash) === String(anchor.hash)) {
    // Pemangkasan normal menghapus awalan rantai, sehingga entri pertama yang
    // tersisa merujuk tepat ke hash anchor.
    prevHash = String(anchor.hash);
    anchorUsed = true;
  } else {
    // Anchor tidak berada di batas rantai (mis. jam mundur / data lama masuk
    // belakangan): verifikasi dari GENESIS. Pemalsuan tetap terdeteksi karena
    // hash entri tidak akan cocok bila prev_hash diubah.
    prevHash = AUDIT_CHAIN_GENESIS;
  }
  let verified = 0;
  let broken = null;

  for (const row of rows) {
    if (row.log_created_at === null || row.log_created_at === undefined) {
      broken = { chainId: row.chain_id, logId: row.log_id, reason: 'log_missing' };
      break;
    }
    if (String(row.prev_hash) !== prevHash) {
      broken = { chainId: row.chain_id, logId: row.log_id, reason: 'prev_hash_mismatch' };
      break;
    }
    const expected = crypto
      .createHash('sha256')
      .update(`${prevHash}|${payloadOf(row)}`)
      .digest('hex');
    if (expected !== String(row.hash)) {
      broken = { chainId: row.chain_id, logId: row.log_id, reason: 'hash_mismatch' };
      break;
    }
    prevHash = String(row.hash);
    verified += 1;
  }

  const chainedRow = db.get('SELECT COUNT(*) AS total FROM audit_chain');
  const chained = Number(chainedRow?.total || 0);
  const logsRow = db.get('SELECT COUNT(*) AS total FROM logs');
  const unchained = Math.max(0, Number(logsRow?.total || 0) - chained);
  const lastRow = db.get('SELECT hash FROM audit_chain ORDER BY id DESC LIMIT 1');

  const result = {
    ok: !broken,
    total,
    checked: rows.length,
    verified,
    partial: windowSize < total,
    head: lastRow ? String(lastRow.hash) : AUDIT_CHAIN_GENESIS,
    anchor: anchor && anchor.hash ? { hash: String(anchor.hash), at: anchor.at, removedLogs: anchor.removedLogs } : null,
    anchorUsed,
    brokenAt: broken,
    reason: broken ? broken.reason : null,
    unchainedLogs: unchained,
    verifiedAt: nowMs(),
  };

  try {
    setSetting('security.integrity', JSON.stringify(result));
  } catch {
    // settings opsional — abaikan bila DB sedang sibuk
  }
  return result;
}

function getIntegrityStatus() {
  const db = getDb();
  const totalRow = db.get('SELECT COUNT(*) AS total FROM audit_chain');
  const total = Number(totalRow?.total || 0);
  const last = db.get('SELECT hash, created_at FROM audit_chain ORDER BY id DESC LIMIT 1');
  const logsRow = db.get('SELECT COUNT(*) AS total FROM logs');
  return {
    entries: total,
    head: last ? String(last.hash) : AUDIT_CHAIN_GENESIS,
    lastChainedAt: last ? Number(last.created_at) : null,
    logs: Number(logsRow?.total || 0),
    anchor: getChainAnchor(),
    unchainedLogs: Math.max(0, Number(logsRow?.total || 0) - total),
  };
}

function getRecentEntries(limit = 10) {
  return getDb()
    .all(
      `SELECT c.id, c.log_id, c.hash, c.prev_hash, c.created_at,
              l.level, l.category, l.action, l.actor_jid, l.target
         FROM audit_chain c LEFT JOIN logs l ON l.id = c.log_id
        ORDER BY c.id DESC LIMIT ?`,
      [Math.max(1, Number(limit) || 10)]
    )
    .map((row) => ({
      id: Number(row.id),
      logId: Number(row.log_id),
      hash: row.hash,
      prevHash: row.prev_hash,
      createdAt: Number(row.created_at),
      level: row.level,
      category: row.category,
      action: row.action,
      actor: row.actor_jid,
      target: row.target,
    }));
}

module.exports = {
  DEFAULT_WINDOW,
  verifyChain,
  getIntegrityStatus,
  getRecentEntries,
};
