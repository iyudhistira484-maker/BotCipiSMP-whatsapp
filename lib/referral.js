/**
 * Referral / undang teman.
 *
 * Setiap member punya kode unik 6 karakter. Teman baru yang menukar kode
 * (`.pakai <kode>`) membuat kedua pihak menerima bonus koin. Satu akun hanya
 * bisa diklaim sekali & hanya untuk akun yang masih baru (default 7 hari).
 */
const crypto = require('crypto');
const config = require('../config');
const { getDb, normalizeUserJid, ensureUser, addAuditLog } = require('./database');
const { addBalance } = require('./economy');

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function codeFor(jid) {
  const digest = crypto.createHash('sha256').update(`cipi-ref-v1:${jid}`).digest();
  let out = '';
  for (let i = 0; i < 6; i += 1) out += ALPHABET[digest[i] % ALPHABET.length];
  return out;
}

function getOrCreateCode(jid) {
  const userJid = normalizeUserJid(jid);
  if (!userJid) return { ok: false, reason: 'invalid_user' };
  const db = getDb();
  let row = db.get('SELECT * FROM referral_codes WHERE jid = ?', [userJid]);
  if (!row) {
    let code = codeFor(userJid);
    let salt = 0;
    while (db.get('SELECT jid FROM referral_codes WHERE code = ? AND jid <> ?', [code, userJid])) {
      salt += 1;
      code = codeFor(`${userJid}:${salt}`);
    }
    db.run('INSERT INTO referral_codes (jid, code, uses, created_at) VALUES (?, ?, 0, ?)', [
      userJid,
      code,
      Date.now(),
    ]);
    row = db.get('SELECT * FROM referral_codes WHERE jid = ?', [userJid]);
  }
  return { ok: true, code: row.code, uses: Number(row.uses || 0) };
}

function claimReferral({ code, invitedJid, pushName = '' }) {
  if (!config.referral.enabled) return { ok: false, reason: 'disabled' };
  const clean = String(code || '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
  const userJid = normalizeUserJid(invitedJid);
  if (!clean || !userJid) return { ok: false, reason: 'invalid_input' };

  const db = getDb();
  const owner = db.get('SELECT * FROM referral_codes WHERE code = ?', [clean]);
  if (!owner) return { ok: false, reason: 'code_not_found' };
  if (owner.jid === userJid) return { ok: false, reason: 'self_referral' };
  if (db.get('SELECT 1 AS ok FROM referrals WHERE invited_jid = ?', [userJid])) {
    return { ok: false, reason: 'already_referred' };
  }

  ensureUser(userJid, pushName);
  const userRow = db.get('SELECT created_at FROM users WHERE jid = ?', [userJid]);
  const ageMs = Date.now() - Number(userRow?.created_at || 0);
  const maxAgeMs = config.referral.newAccountDays * 24 * 3600 * 1000;
  if (ageMs > maxAgeMs) return { ok: false, reason: 'account_too_old' };

  const bonusInviter = config.referral.inviterBonus;
  const bonusInvited = config.referral.invitedBonus;

  db.transaction(() => {
    db.run(
      'INSERT INTO referrals (code, inviter_jid, invited_jid, bonus_inviter, bonus_invited, created_at) VALUES (?, ?, ?, ?, ?, ?)',
      [clean, owner.jid, userJid, bonusInviter, bonusInvited, Date.now()]
    );
    db.run('UPDATE referral_codes SET uses = uses + 1 WHERE jid = ?', [owner.jid]);
    if (bonusInviter > 0) addBalance(owner.jid, bonusInviter);
    if (bonusInvited > 0) addBalance(userJid, bonusInvited);
    return true;
  });

  addAuditLog({
    level: 'info',
    category: 'economy',
    actorJid: userJid,
    target: owner.jid,
    action: 'referral_claimed',
    details: { code: clean, bonusInviter, bonusInvited },
  });

  return { ok: true, inviterJid: owner.jid, bonusInviter, bonusInvited };
}

function getReferralStats(jid) {
  const userJid = normalizeUserJid(jid);
  const db = getDb();
  const code = getOrCreateCode(userJid);
  const row = db.get(
    `SELECT COUNT(*) AS total, COALESCE(SUM(bonus_inviter),0) AS earned
     FROM referrals WHERE inviter_jid = ?`,
    [userJid]
  );
  return {
    ok: code.ok,
    code: code.code,
    invited: Number(row?.total || 0),
    earned: Number(row?.earned || 0),
  };
}

function getTopReferrers(limit = 10) {
  return getDb().all(
    `SELECT r.inviter_jid AS jid, COUNT(*) AS total, COALESCE(SUM(r.bonus_inviter),0) AS earned,
            COALESCE(u.name, '') AS push_name
     FROM referrals r LEFT JOIN users u ON u.jid = r.inviter_jid
     GROUP BY r.inviter_jid ORDER BY total DESC, earned DESC LIMIT ?`,
    [Math.max(1, Number(limit) || 10)]
  );
}

module.exports = {
  getOrCreateCode,
  claimReferral,
  getReferralStats,
  getTopReferrers,
};
