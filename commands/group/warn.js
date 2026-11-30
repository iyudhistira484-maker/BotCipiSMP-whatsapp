const config = require('../../config');
const {
  extractPhoneFromJid,
  isOwner,
  normalizeUserJid,
} = require('../../lib/database');
const { addWarning, listWarnings, getWarnSummary } = require('../../lib/warn');
const { applyWarnPenalty } = require('../../lib/sanctions');
const { resolveTargetParticipant } = require('../../lib/group-guard');
const { renderBox, formatSuccess, formatWarning, formatError, mono, keep } = require('../../lib/smallcaps');
const { logger } = require('../../lib/logger');

function formatReason(args) {
  return args
    .filter((a) => !String(a).startsWith('@'))
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 200);
}

module.exports = {
  name: 'warn',
  alias: ['warnlist', 'peringatkan'],
  category: 'group',
  description: 'Beri peringatan bertingkat ke member (auto-mute saat ambang tercapai)',
  cooldown: 3,
  groupOnly: true,
  adminOnly: true,
  ownerOnly: false,
  premiumOnly: false,

  async execute(ctx) {
    const { chatJid, senderJid, args, prefix, sock, msg } = ctx;
    const p = prefix || config.prefix;
    const db = require('../../lib/database').getDb();

    const wantsList = ['list', 'daftar'].includes(String(args[0] || '').toLowerCase());
    const targetJid = wantsList ? null : resolveTargetParticipant(ctx);

    if (!targetJid) {
      const summary = getWarnSummary(chatJid);
      const rows = db.all(
        `SELECT target_jid, COUNT(*) AS total FROM warnings
         WHERE group_jid = ? AND active = 1 GROUP BY target_jid ORDER BY total DESC LIMIT 10`,
        [chatJid]
      );
      const lines = [
        `✦ Member dipantau : ${keep(String(summary.members))}`,
        `✦ Total warn aktif: ${keep(String(summary.total))}`,
        `✦ Sedang di-mute  : ${keep(String(summary.muted))}`,
        '',
        ...(rows.length
          ? rows.map((r) => {
              const phone = extractPhoneFromJid(r.target_jid) || String(r.target_jid).split('@')[0];
              return `◦ ${phone} — ${r.total} warn`;
            })
          : ['Belum ada peringatan aktif di grup ini ✿']),
        '',
        `${mono(`${p}warn @member <alasan>`)} — beri peringatan`,
        `${mono(`${p}unwarn @member`)} — hapus semua peringatan`,
        `Ambang mute: ${config.warn.muteThreshold}x (${config.warn.muteHours} jam)`,
      ];
      await ctx.reply(renderBox('ᴅᴀꜰᴛᴀʀ ᴘᴇʀɪɴɢᴀᴛᴀɴ', lines));
      return;
    }

    if (targetJid === normalizeUserJid(senderJid)) {
      await ctx.reply(formatError('Tidak Bisa Diri Sendiri', ['Masa memberi peringatan ke diri sendiri kak ♡']));
      return;
    }
    if (isOwner(targetJid)) {
      await ctx.reply(formatError('Target Dilindungi', ['Owner bot tidak bisa diberi peringatan ya ♡']));
      return;
    }

    const reason = formatReason(args) || 'Tanpa alasan tertulis';
    const res = addWarning({ groupJid: chatJid, targetJid, actorJid: senderJid, reason });
    const phone = extractPhoneFromJid(targetJid) || String(targetJid).split('@')[0];

    // Ambang kick tercapai → keluarkan lewat eksekutor terpusat.
    // Bila kick gagal (bot belum admin / target admin / owner), otomatis dialihkan ke mute.
    let penalty = null;
    if (res.action === 'kick') {
      penalty = await applyWarnPenalty({
        sock,
        groupJid: chatJid,
        targetJid,
        warnResult: res,
        actorJid: senderJid,
        invalidateCache: ctx.invalidateGroupCache,
      });

      if (penalty.kicked) {
        await sock.sendMessage(chatJid, {
          text: formatWarning('Batas Warn Tercapai', [
            `@${phone} otomatis dikeluarkan setelah ${res.count} peringatan.`,
          ]),
          mentions: [targetJid],
        }, { quoted: msg });
        return;
      }
      logger.warn(
        'CMD:WARN',
        `Kick tidak dijalankan (${penalty.skipped || penalty.error || 'tidak diketahui'}), dialihkan ke mute.`
      );
    }

    const lines = [
      `Peringatan ke : ${res.count}/${config.warn.muteThreshold}`,
      `Alasan        : ${reason}`,
      res.action === 'mute' || penalty?.muted
        ? `Status        : DIBISUKAN ${config.warn.muteHours} jam 🔇 (pesan akan dihapus otomatis)`
        : 'Status        : Peringatan tercatat 📋',
      '',
      `Warn lama otomatis kedaluwarsa dalam ${config.warn.expiryDays} hari.`,
    ];

    await sock.sendMessage(
      chatJid,
      {
        text: formatWarning('Peringatan Baru', lines),
        mentions: [targetJid],
      },
      { quoted: msg }
    );

    if (res.action === 'mute' || penalty?.muted) {
      await ctx.reply(
        formatSuccess('Auto-Mute Aktif', [
          `@${phone} kini dibisukan selama ${config.warn.muteHours} jam.`,
          'Semua pesan mereka di grup akan dihapus bot.',
          penalty?.skipped === 'admin'
            ? 'Catatan: target admin grup, jadi tidak dikeluarkan otomatis.'
            : penalty?.error
              ? 'Catatan: bot gagal mengeluarkan target (pastikan bot Admin grup).'
              : '',
        ].filter(Boolean))
      );
    }
  },
};
