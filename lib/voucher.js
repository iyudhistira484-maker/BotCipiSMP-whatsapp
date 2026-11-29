/**
 * Voucher / kode promo Sakura Coin.
 *
 * Owner membuat kode berkuota (`CP-XXXXXX`), member menukarnya dengan `.redeem`.
 * Semua klaim tercatat di `voucher_claims` sehingga satu akun hanya bisa klaim
 * satu kali per kode, dan kuota kode berkurang otomatis.
 */
const crypto = require('crypto');
const config = require('../config');
const { getDb, normalizeUserJid, addAuditLog } = require('./database');
const { addBalance, getEconomy } = require('./economy');

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function generateCode(prefix = config.voucher.codePrefix) {
  const bytes = crypto.randomBytes(6);
  let body = '';
  for (let i = 0; i < 6; i += 1) body += ALPHABET[bytes[i] % ALPHABET.length];
  return `${prefix}-${body}`;
}

function normalizeCode(raw) {
  return String(raw || '')
    .toUpperCase()
    .replace(/[^A-Z0-9-]/g, '');
}

function createVoucher({ coins, quota = config.voucher.defaultQuota, hours = 0, note = '', createdBy = '', code = '' }) {
  const amount = Math.floor(Number(coins) || 0);
  if (amount <= 0) return { ok: false, reason: 'invalid_coins' };
  if (amount > config.voucher.maxCoins) return { ok: false, reason: 'coins_too_high' };
  const maxQuota = Math.floor(Number(quota) || 0);
  if (maxQuota <= 0) return { ok: false, reason: 'invalid_quota' };

  const db = getDb();
  let finalCode = normalizeCode(code) || generateCode();
  if (db.get('SELECT code FROM vouchers WHERE code = ?', [finalCode])) {
    if (code) return { ok: false, reason: 'duplicate_code' };
    finalCode = generateCode();
  }

  const expiresAt = hours > 0 ? Date.now() + Number(hours) * 3600 * 1000 : null;
  db.run(
    'INSERT INTO vouchers (code, coins, quota, claimed, note, created_by, expires_at, created_at) VALUES (?, ?, ?, 0, ?, ?, ?, ?)',
    [finalCode, amount, maxQuota, String(note || '').slice(0, 160), normalizeUserJid(createdBy), expiresAt, Date.now()]
  );

  addAuditLog({
    level: 'info',
    category: 'economy',
    actorJid: normalizeUserJid(createdBy),
    target: finalCode,
    action: 'voucher_created',
    details: { coins: amount, quota: maxQuota, hours },
  });

  return { ok: true, code: finalCode, coins: amount, quota: maxQuota, expiresAt };
}

function listVouchers(limit = 20) {
  return getDb().all(
    `SELECT v.*,
       (SELECT COUNT(*) FROM voucher_claims c WHERE c.code = v.code) AS claims
     FROM vouchers v ORDER BY created_at DESC LIMIT ?`,
    [Math.max(1, Number(limit) || 20)]
  );
}

function deleteVoucher(code) {
  const clean = normalizeCode(code);
  const res = getDb().run('DELETE FROM vouchers WHERE code = ?', [clean]);
  return { ok: Number(res?.changes || 0) > 0 };
}

function redeemVoucher({ code, jid }) {
  if (!config.voucher.enabled) return { ok: false, reason: 'disabled' };
  const clean = normalizeCode(code);
  const userJid = normalizeUserJid(jid);
  if (!clean || !userJid) return { ok: false, reason: 'invalid_input' };

  const db = getDb();
  const voucher = db.get('SELECT * FROM vouchers WHERE code = ?', [clean]);
  if (!voucher) return { ok: false, reason: 'not_found' };
  if (voucher.expires_at && Number(voucher.expires_at) <= Date.now()) return { ok: false, reason: 'expired' };
  if (Number(voucher.claimed) >= Number(voucher.quota)) return { ok: false, reason: 'quota_full' };
  if (db.get('SELECT 1 AS ok FROM voucher_claims WHERE code = ? AND jid = ?', [clean, userJid])) {
    return { ok: false, reason: 'already_claimed' };
  }

  const coins = Number(voucher.coins || 0);
  const claimedAt = Date.now();
  const result = db.transaction(() => {
    db.run('INSERT INTO voucher_claims (code, jid, coins, claimed_at) VALUES (?, ?, ?, ?)', [
      clean,
      userJid,
      coins,
      claimedAt,
    ]);
    db.run('UPDATE vouchers SET claimed = claimed + 1 WHERE code = ?', [clean]);
    return addBalance(userJid, coins);
  });

  addAuditLog({
    level: 'info',
    category: 'economy',
    actorJid: userJid,
    target: clean,
    action: 'voucher_redeemed',
    details: { coins },
  });

  return { ok: true, coins, newBalance: Number(result ?? 0), code: clean };
}

function getVoucherStats() {
  const db = getDb();
  const row = db.get(
    `SELECT COUNT(*) AS total,
            COALESCE(SUM(quota),0) AS quota,
            COALESCE(SUM(claimed),0) AS claimed
     FROM vouchers`
  );
  const coins = db.get('SELECT COALESCE(SUM(coins),0) AS total FROM voucher_claims');
  return {
    total: Number(row?.total || 0),
    quota: Number(row?.quota || 0),
    claimed: Number(row?.claimed || 0),
    coinsDistributed: Number(coins?.total || 0),
    enabled: Boolean(config.voucher.enabled),
  };
}

module.exports = {
  createVoucher,
  redeemVoucher,
  listVouchers,
  deleteVoucher,
  getVoucherStats,
  generateCode,
  normalizeCode,
};
