const config = require('../../config');
const { extractPhoneFromJid } = require('../../lib/database');
const { clearWarnings, listWarnings } = require('../../lib/warn');
const { resolveTargetParticipant } = require('../../lib/group-guard');
const { formatSuccess, formatError, mono } = require('../../lib/smallcaps');

module.exports = {
  name: 'unwarn',
  alias: ['clearwarn', 'hapuswarn'],
  category: 'group',
  description: 'Hapus peringatan member (semua atau berdasarkan ID warn)',
  cooldown: 3,
  groupOnly: true,
  adminOnly: true,
  ownerOnly: false,
  premiumOnly: false,

  async execute(ctx) {
    const { chatJid, senderJid, args, prefix } = ctx;
    const p = prefix || config.prefix;

    if (['all', 'semua'].includes(String(args[0] || '').toLowerCase())) {
      const { getDb } = require('../../lib/database');
      const res = clearWarnings({ groupJid: chatJid, targetJid: null, actorJid: senderJid, id: null });
      const purged = getDb().run('UPDATE warnings SET active = 0 WHERE group_jid = ? AND active = 1', [chatJid]);
      getDb().run('DELETE FROM group_mutes WHERE group_jid = ?', [chatJid]);
      await ctx.reply(
        formatSuccess('Semua Warn Dibersihkan', [
          `${Number(purged?.changes || 0) + Number(res?.cleared || 0)} peringatan dinonaktifkan.`,
          'Semua mute di grup ini juga dicabut.',
        ])
      );
      return;
    }

    const idArg = String(args[0] || '').replace(/[^0-9]/g, '');
    if (idArg && !ctx.mentionedJids?.length && !ctx.quotedSenderJid) {
      const res = clearWarnings({ groupJid: chatJid, id: idArg, actorJid: senderJid });
      if (!res.cleared) {
        await ctx.reply(formatError('Warn Tidak Ditemukan', [`Tidak ada warn dengan ID ${idArg} di grup ini.`]));
        return;
      }
      await ctx.reply(formatSuccess('Warn Dihapus', [`Warn #${idArg} berhasil dinonaktifkan.`]));
      return;
    }

    const targetJid = resolveTargetParticipant(ctx);
    if (!targetJid) {
      const rows = listWarnings({ groupJid: chatJid, limit: 5 });
      await ctx.reply(
        formatError('Target Belum Dipilih', [
          `Tag member atau balas pesannya, contoh ${mono(`${p}unwarn @member`)}`,
          `Atau hapus semua: ${mono(`${p}unwarn all`)}`,
          rows.length ? `ID warn terakhir: ${rows.map((r) => `#${r.id}`).join(', ')}` : '',
        ].filter(Boolean))
      );
      return;
    }

    const res = clearWarnings({ groupJid: chatJid, targetJid, actorJid: senderJid });
    const phone = extractPhoneFromJid(targetJid) || String(targetJid).split('@')[0];
    await ctx.reply(
      formatSuccess('Peringatan Dicabut', [
        `@${phone} : ${res.cleared} warn dihapus, mute (jika ada) dicabut.`,
      ])
    );
  },
};
