/**
 * Eksekutor sanksi warn — satu tempat untuk semua jalur moderasi.
 *
 * Kenapa modul ini ada:
 *   `addWarning()` hanya MENGEMBALIKAN keputusan (`action: 'kick' | 'mute' | 'none'`).
 *   Eksekusi nyata (keluarkan member) sebelumnya hanya dilakukan di command `.warn`,
 *   sehingga jalur lain — mis. filter kata kasar (antitoxic) — bisa melaporkan
 *   "batas warn tercapai" tanpa benar-benar mengeluarkan member.
 *
 * Aturan keamanan yang dijaga di sini:
 *   1. Owner bot tidak pernah dikeluarkan, walau ambang warn tercapai.
 *   2. Admin/superadmin grup tidak dikeluarkan otomatis → dialihkan ke mute.
 *   3. Bila kick gagal (bot belum admin, error jaringan, dsb.) → fallback MUTE,
 *      supaya member tetap kena hukuman dan tidak "lolos" tanpa efek.
 *   4. Semua keputusan dicatat ke audit log (member_auto_kicked / auto_kick_failed).
 */
const { isOwner, normalizeUserJid, extractPhoneFromJid, addAuditLog } = require('./database');
const { muteMember } = require('./warn');
const { logger } = require('./logger');

const ADMIN_ROLES = new Set(['admin', 'superadmin']);

function participantIds(participant) {
  const ids = new Set();
  const push = (raw) => {
    const norm = normalizeUserJid(String(raw || ''));
    if (norm) ids.add(norm);
    const phone = extractPhoneFromJid(String(raw || ''));
    if (phone) ids.add(phone);
  };
  if (typeof participant === 'string') push(participant);
  else if (participant) {
    push(participant.id);
    push(participant.jid);
    push(participant.lid);
    push(participant.phoneNumber);
  }
  return ids;
}

/**
 * Apakah target adalah admin grup? Aman terhadap perbedaan format JID/LID.
 * Bila metadata tidak tersedia, dianggap BUKAN admin (kick tetap dicoba dan
 * kegagalannya ditangani sebagai fallback mute).
 */
async function isTargetGroupAdmin(sock, groupJid, targetJid) {
  if (typeof sock?.groupMetadata !== 'function') return false;
  let meta;
  try {
    meta = await sock.groupMetadata(groupJid);
  } catch {
    return false;
  }
  const targetIds = participantIds(targetJid);
  const phone = extractPhoneFromJid(String(targetJid || ''));
  if (phone) targetIds.add(phone);

  for (const participant of meta?.participants || []) {
    if (!ADMIN_ROLES.has(String(participant?.admin || '').toLowerCase())) continue;
    const ids = participantIds(participant);
    for (const id of ids) {
      if (targetIds.has(id)) return true;
    }
  }
  return false;
}

/**
 * Jalankan konsekuensi dari hasil `addWarning()`.
 * @returns {Promise<{action:string, kicked:boolean, muted:boolean, skipped?:string, error?:string}>}
 */
async function applyWarnPenalty({
  sock,
  groupJid,
  targetJid,
  warnResult = null,
  actorJid = 'system:warn',
  invalidateCache = null,
  fallbackHours = null,
}) {
  const action = String(warnResult?.action || 'none');
  const result = { action, kicked: false, muted: false };
  if (action !== 'kick') return result;

  const target = normalizeUserJid(String(targetJid || ''));
  if (!target) return result;

  const fallbackMute = (reason, skipped) => {
    try {
      muteMember({
        groupJid,
        targetJid: target,
        hours: fallbackHours || undefined,
        reason,
        actorJid,
      });
      result.muted = true;
    } catch (err) {
      logger.error('SANCTION', `Fallback mute gagal: ${err.message}`);
    }
    if (skipped) result.skipped = skipped;
    return result;
  };

  // 1. Owner selalu aman.
  if (isOwner(target)) {
    addAuditLog({
      level: 'warn',
      category: 'moderation',
      actorJid,
      target,
      action: 'auto_kick_skipped_owner',
      details: { groupJid, count: warnResult?.count || null },
    });
    return fallbackMute('Auto-kick dilewati: target adalah Owner', 'owner');
  }

  // 2. Admin grup tidak dikeluarkan otomatis (bisa tidak sengaja menghancurkan grup).
  if (await isTargetGroupAdmin(sock, groupJid, target)) {
    addAuditLog({
      level: 'warn',
      category: 'moderation',
      actorJid,
      target,
      action: 'auto_kick_skipped_admin',
      details: { groupJid, count: warnResult?.count || null },
    });
    return fallbackMute('Auto-kick dilewati: target adalah admin grup', 'admin');
  }

  // 3. Eksekusi kick.
  if (typeof sock?.groupParticipantsUpdate !== 'function') {
    return fallbackMute('Auto-kick gagal: soket WhatsApp tidak mendukung', 'no_socket');
  }

  try {
    await sock.groupParticipantsUpdate(groupJid, [target], 'remove');
    result.kicked = true;
    if (typeof invalidateCache === 'function') {
      try {
        invalidateCache(groupJid);
      } catch {
        /* cache opsional */
      }
    }
    addAuditLog({
      level: 'warn',
      category: 'moderation',
      actorJid,
      target,
      action: 'member_auto_kicked',
      details: { groupJid, count: warnResult?.count || null, threshold: warnResult?.count || null },
    });
    try {
      const phone = extractPhoneFromJid(target) || target.split('@')[0];
      logger.warn('SANCTION', `Member ${phone} dikeluarkan otomatis (${warnResult?.count}x warn).`);
    } catch {
      /* abaikan */
    }
    return result;
  } catch (err) {
    // 4. Gagal kick (bot bukan admin / error jaringan) → jangan biarkan tanpa hukuman.
    const message = err?.message || String(err);
    logger.error('SANCTION', `Auto-kick gagal, dialihkan ke mute: ${message}`);
    addAuditLog({
      level: 'error',
      category: 'moderation',
      actorJid,
      target,
      action: 'auto_kick_failed_fallback_mute',
      details: { groupJid, error: message, count: warnResult?.count || null },
    });
    const fallback = fallbackMute(`Auto-kick gagal (${message})`, 'kick_failed');
    fallback.error = message;
    return fallback;
  }
}

module.exports = {
  applyWarnPenalty,
  isTargetGroupAdmin,
};
