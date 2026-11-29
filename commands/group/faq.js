const config = require('../../config');
const { addFaq, removeFaq, listFaq, getFaqStats } = require('../../lib/faq');
const { renderBox, formatSuccess, formatError, mono, keep } = require('../../lib/smallcaps');

module.exports = {
  name: 'faq',
  alias: ['setfaq', 'faqbot'],
  category: 'group',
  description: 'Kelola auto-responder FAQ grup (kata kunci → jawaban otomatis)',
  cooldown: 3,
  groupOnly: true,
  adminOnly: false,
  ownerOnly: false,
  premiumOnly: false,

  async execute(ctx) {
    const { chatJid, senderJid, isOwner, args, prefix, text } = ctx;
    const p = prefix || config.prefix;
    const sub = String(args[0] || '').toLowerCase();
    const isAdmin = Boolean(ctx.isAdmin || isOwner);

    if (!sub || sub === 'daftar' || sub === 'list') {
      const entries = listFaq(chatJid);
      const stats = getFaqStats();
      await ctx.reply(
        renderBox('ꜰᴀQ ᴏᴛᴏᴍᴀᴛɪꜱ ɢʀᴜᴘ', [
          `✦ Entri grup/global : ${keep(String(entries.length))}`,
          `✦ Total balasan     : ${keep(String(stats.hits))}`,
          '',
          ...(entries.length
            ? entries.slice(0, 8).map((e) => `◦ #${e.id} ${String(e.keywords).split(',').join(' / ')}`)
            : ['Belum ada FAQ di grup ini ✿']),
          '',
          isAdmin ? `${mono(`${p}faq tambah ip server | play.cipismp.id`)}` : '',
          isAdmin ? `${mono(`${p}faq hapus <id>`)} — hapus entri` : '',
          `Bot menjawab otomatis saat pesan memuat kata kunci di atas.`,
        ].filter(Boolean))
      );
      return;
    }

    if (sub === 'statistik' || sub === 'stats') {
      const stats = getFaqStats();
      await ctx.reply(
        renderBox('ꜱᴛᴀᴛɪꜱᴛɪᴋ ꜰᴀQ', [
          `✦ Entri aktif   : ${keep(String(stats.total))}`,
          `✦ Total dijawab : ${keep(String(stats.hits))}`,
          '',
          ...(stats.top.length
            ? stats.top.map((t) => `◦ #${t.id} ${t.keywords} — ${t.hits}x`)
            : ['Belum ada balasan ✿']),
        ])
      );
      return;
    }

    if (sub === 'tambah' || sub === 'add') {
      if (!isAdmin) {
        await ctx.reply(formatError('Khusus Admin', ['Hanya admin grup yang bisa menambah FAQ ya kak ♡']));
        return;
      }
      const raw = String(text || '').replace(/^\S+\s+/, '');
      const [keywordPart, ...answerParts] = raw.split('|');
      const res = addFaq({
        groupJid: chatJid,
        keywords: keywordPart,
        answer: answerParts.join('|').trim(),
        createdBy: senderJid,
      });
      if (!res.ok) {
        await ctx.reply(
          formatError('Format FAQ Belum Tepat', [
            `Contoh: ${mono(`${p}faq tambah ip server, alamat server | play.cipismp.id`)}`,
            `Kata kunci minimal ${config.faq.minKeywordLength} huruf & jawaban minimal 3 huruf.`,
          ])
        );
        return;
      }
      await ctx.reply(
        formatSuccess('FAQ Ditambahkan', [
          `ID      : #${res.id}`,
          `Kata kunci : ${res.keywords.join(' / ')}`,
          'Bot akan otomatis menjawab saat kata kunci muncul di chat.',
        ])
      );
      return;
    }

    if (sub === 'hapus' || sub === 'delete' || sub === 'del') {
      if (!isAdmin) {
        await ctx.reply(formatError('Khusus Admin', ['Hanya admin grup yang bisa menghapus FAQ.']));
        return;
      }
      const id = String(args[1] || '').replace(/[^0-9]/g, '');
      if (!id) {
        await ctx.reply(formatError('ID Belum Diisi', [`Contoh: ${mono(`${p}faq hapus 3`)}`]));
        return;
      }
      const res = removeFaq(id);
      await ctx.reply(
        res.ok
          ? formatSuccess('FAQ Dihapus', [`Entri #${id} telah dihapus dari auto-responder.`])
          : formatError('FAQ Tidak Ditemukan', [`Tidak ada FAQ dengan ID ${id}.`])
      );
      return;
    }

    await ctx.reply(
      formatError('Subcommand Tidak Dikenal', [
        `Gunakan ${mono(`${p}faq`)} untuk daftar, ${mono(`${p}faq tambah ...`)} untuk menambah.`,
      ])
    );
  },
};
