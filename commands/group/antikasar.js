const config = require('../../config');
const {
  addWord,
  removeWord,
  listWords,
  getStats,
  isEnabledForGroup,
  setFlag,
} = require('../../lib/antitoxic');
const { renderBox, formatSuccess, formatError, mono, keep } = require('../../lib/smallcaps');

module.exports = {
  name: 'antikasar',
  alias: ['antitoxic', 'filterkata'],
  category: 'group',
  description: 'Filter kata kasar otomatis (terintegrasi warn & auto-mute)',
  cooldown: 4,
  groupOnly: true,
  adminOnly: false,
  ownerOnly: false,
  premiumOnly: false,

  async execute(ctx) {
    const { chatJid, senderJid, args, prefix, isOwner } = ctx;
    const p = prefix || config.prefix;
    const sub = String(args[0] || '').toLowerCase();
    const isAdmin = Boolean(ctx.isAdmin || isOwner);
    const enabled = isEnabledForGroup(chatJid);
    const stats = getStats();

    if (!sub || sub === 'status') {
      await ctx.reply(
        renderBox('ꜰɪʟᴛᴇʀ ᴋᴀᴛᴀ ᴋᴀꜱᴀʀ', [
          `✦ Status grup    : ${enabled ? 'AKTIF' : 'NONAKTIF'}`,
          `✦ Kata terdaftar : ${keep(String(stats.words))}`,
          `✦ Pelanggaran 24j: ${keep(String(stats.hits24h))}`,
          `✦ Total dicatat  : ${keep(String(stats.hitsTotal))}`,
          '',
          isAdmin ? `${mono(`${p}antikasar on`)} / ${mono(`${p}antikasar off`)}` : '',
          isAdmin ? `${mono(`${p}antikasar tambah <kata>`)} — tambah kata` : '',
          isAdmin ? `${mono(`${p}antikasar hapus <kata>`)} — hapus kata` : '',
          `${mono(`${p}antikasar daftar`)} — lihat daftar kata`,
          '',
          `Pelanggaran otomatis jadi warn (mute di ${config.warn.muteThreshold}x).`,
        ].filter(Boolean))
      );
      return;
    }

    if (sub === 'on' || sub === 'off') {
      if (!isAdmin) {
        await ctx.reply(formatError('Khusus Admin', ['Hanya admin grup yang bisa mengubah filter ini.']));
        return;
      }
      const value = sub === 'on';
      setFlag(chatJid, 'antitoxic', value);
      await ctx.reply(
        formatSuccess(value ? 'Filter Aktif' : 'Filter Nonaktif', [
          value
            ? 'Pesan berkata kasar akan dihapus & pelakunya mendapat warn otomatis.'
            : 'Filter kata kasar dimatikan khusus untuk grup ini.',
        ])
      );
      return;
    }

    if (sub === 'daftar' || sub === 'list') {
      const words = listWords(60);
      await ctx.reply(
        renderBox('ᴅᴀꜰᴛᴀʀ ᴋᴀᴛᴀ ᴛᴇʀʟᴀʀᴀɴɢ', [
          `Total aktif: ${keep(String(stats.words))}`,
          '',
          words.map((w) => w.word).join(' · ') || 'Belum ada kata.',
          '',
          isAdmin ? `${mono(`${p}antikasar tambah <kata>`)} untuk menambah` : '',
        ].filter(Boolean))
      );
      return;
    }

    if (sub === 'tambah' || sub === 'add') {
      if (!isAdmin) {
        await ctx.reply(formatError('Khusus Admin', ['Hanya admin grup / Owner yang bisa menambah kata.']));
        return;
      }
      const word = args.slice(1).join(' ');
      if (!word) {
        await ctx.reply(formatError('Kata Belum Diisi', [`Contoh: ${mono(`${p}antikasar tambah katakasar`)}`]));
        return;
      }
      const res = addWord(word, { addedBy: senderJid });
      await ctx.reply(
        res.ok
          ? formatSuccess('Kata Ditambahkan', [`"${res.word}" sekarang masuk filter anti-kasar.`])
          : formatError('Gagal Menambahkan', [
              res.reason === 'duplicate' ? 'Kata itu sudah ada di daftar.' : 'Kata terlalu pendek (minimal 2 huruf).',
            ])
      );
      return;
    }

    if (sub === 'hapus' || sub === 'del' || sub === 'delete') {
      if (!isAdmin) {
        await ctx.reply(formatError('Khusus Admin', ['Hanya admin grup / Owner yang bisa menghapus kata.']));
        return;
      }
      const word = args.slice(1).join(' ');
      if (!word) {
        await ctx.reply(formatError('Kata Belum Diisi', [`Contoh: ${mono(`${p}antikasar hapus katakasar`)}`]));
        return;
      }
      const res = removeWord(word);
      await ctx.reply(
        res.ok
          ? formatSuccess('Kata Dihapus', [`"${res.word}" tidak lagi difilter.`])
          : formatError('Kata Tidak Ditemukan', [`"${word}" tidak ada di daftar filter.`])
      );
      return;
    }

    if (sub === 'statistik' || sub === 'stats') {
      await ctx.reply(
        renderBox('ꜱᴛᴀᴛɪꜱᴛɪᴋ ꜰɪʟᴛᴇʀ', [
          `Pelanggaran 24 jam : ${keep(String(stats.hits24h))}`,
          `Total pelanggaran  : ${keep(String(stats.hitsTotal))}`,
          '',
          ...(stats.topWords.length
            ? stats.topWords.map((row, i) => `${i + 1}. ${row.word} — ${row.total}x (7 hari)`)
            : ['Belum ada pelanggaran tercatat ✿']),
        ])
      );
      return;
    }

    await ctx.reply(
      formatError('Subcommand Tidak Dikenal', [
        `Gunakan ${mono(`${p}antikasar on/off`)} atau ${mono(`${p}antikasar daftar`)}.`,
      ])
    );
  },
};
