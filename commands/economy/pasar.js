const config = require('../../config');
const {
  createListing,
  listOpenListings,
  buyListing,
  cancelListing,
  getMarketStats,
} = require('../../lib/marketplace');
const { getEconomy } = require('../../lib/economy');
const { extractPhoneFromJid } = require('../../lib/database');
const { renderBox, formatSuccess, formatError, formatWarning, mono, keep } = require('../../lib/smallcaps');
const { formatNumber } = require('../../lib/logger');

function timeLeft(ms) {
  const total = Math.max(0, Math.floor(Number(ms) / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  return h > 0 ? `${h}j ${m}m` : `${m}m`;
}

module.exports = {
  name: 'pasar',
  alias: ['market', 'pasarku', 'marketplace'],
  category: 'economy',
  description: 'Marketplace antar pemain: jual & beli item in-game dengan escrow koin',
  cooldown: 4,
  groupOnly: false,
  adminOnly: false,
  ownerOnly: false,
  premiumOnly: false,

  async execute(ctx) {
    const { senderJid, args, prefix, text } = ctx;
    const p = prefix || config.prefix;
    const cur = config.economy.currencyName;
    const sub = String(args[0] || '').toLowerCase();

    if (!config.market.enabled) {
      await ctx.reply(formatError('Marketplace Nonaktif', ['Fitur pasar sedang dinonaktifkan Owner.']));
      return;
    }

    if (!sub || sub === 'list' || sub === 'daftar') {
      const stats = getMarketStats();
      const rows = listOpenListings({ limit: 8 });
      await ctx.reply(
        renderBox('ᴘᴀꜱᴀʀ ᴘᴇᴍᴀɪɴ ᴄɪᴘɪꜱᴍᴘ', [
          `✦ Listing aktif : ${keep(String(stats.open))}`,
          `✦ Terjual 24 jam: ${keep(String(stats.sold24h))} (${formatNumber(stats.volume24h)} ${cur})`,
          `✦ Kedaluwarsa   : ${stats.expireHours} jam`,
          '',
          ...(rows.length
            ? rows.map(
                (l) =>
                  `◦ #${l.id} ${l.item_name} ×${l.qty} — ${formatNumber(l.price)} ${cur} · ${timeLeft(l.expires_at - Date.now())}`
              )
            : ['Belum ada barang dijual. Jadilah yang pertama ✿']),
          '',
          `${mono(`${p}pasar jual <item> <harga> [qty]`)}`,
          `${mono(`${p}pasar beli <id>`)} — beli dengan escrow`,
          `${mono(`${p}pasar saya`)} — listing milikmu`,
        ])
      );
      return;
    }

    if (sub === 'jual' || sub === 'sell') {
      const raw = String(text || '').replace(/^\S+\s+/, '').trim();
      const match = /^(.+?)\s+(\d+)\s*(\d+)?$/i.exec(raw);
      if (!match) {
        await ctx.reply(
          formatError('Format Belum Tepat', [
            `Contoh: ${mono(`${p}pasar jual Batang Oak 1500 64`)}`,
            'Urutan: nama item → harga total → jumlah (opsional).',
          ])
        );
        return;
      }
      const res = createListing({
        sellerJid: senderJid,
        itemName: match[1],
        price: match[2],
        qty: match[3] || 1,
      });

      if (!res.ok) {
        const reasonMap = {
          invalid_item: 'Nama item minimal 3 huruf ya kak.',
          price_too_low: `Harga minimum ${formatNumber(config.market.minPrice)} ${cur}.`,
          price_too_high: `Harga maksimum ${formatNumber(config.market.maxPrice)} ${cur}.`,
          too_many_active: `Maksimal ${config.market.maxActivePerUser} listing aktif per orang.`,
          disabled: 'Marketplace sedang nonaktif.',
        };
        await ctx.reply(formatError('Listing Gagal Dibuat', [reasonMap[res.reason] || 'Periksa lagi formatnya.']));
        return;
      }

      await ctx.reply(
        formatSuccess('Listing Terpasang', [
          `ID      : #${res.id}`,
          `Item    : ${res.itemName} ×${res.qty}`,
          `Harga   : ${formatNumber(res.price)} ${cur}`,
          `Berlaku : ${config.market.expireHours} jam`,
          '',
          `Pembeli memakai ${mono(`${p}pasar beli ${res.id}`)}`,
        ])
      );
      return;
    }

    if (sub === 'beli' || sub === 'buy') {
      const id = String(args[1] || '').replace(/[^0-9]/g, '');
      if (!id) {
        await ctx.reply(formatError('ID Belum Diisi', [`Contoh: ${mono(`${p}pasar beli 3`)}`]));
        return;
      }
      const res = buyListing({ buyerJid: senderJid, id });
      if (!res.ok) {
        const reasonMap = {
          not_found: 'Listing tidak ditemukan.',
          own_listing: 'Tidak bisa membeli listing milik sendiri ♡',
          not_open: 'Listing ini sudah terjual, dibatalkan, atau kedaluwarsa.',
          expired: 'Listing sudah kedaluwarsa.',
          insufficient_funds: `Saldo kamu kurang. Butuh ${formatNumber(res.price)} ${cur}.`,
          disabled: 'Marketplace nonaktif.',
        };
        await ctx.reply(formatError('Pembelian Gagal', [reasonMap[res.reason] || 'Coba lagi nanti.']));
        return;
      }

      const sellerPhone = extractPhoneFromJid(res.listing.seller_jid) || 'penjual';
      await ctx.reply(
        formatSuccess('Pembelian Berhasil', [
          `Item    : ${res.listing.item_name} ×${res.listing.qty}`,
          `Harga   : ${formatNumber(res.price)} ${cur}`,
          `Penjual : ${sellerPhone}`,
          res.fee > 0 ? `Fee     : ${formatNumber(res.fee)} ${cur}` : '',
          '',
          'Hubungi penjual di server untuk pengambilan item ya ♡',
        ].filter(Boolean))
      );

      await ctx.sock
        .sendMessage(res.listing.seller_jid, {
          text: formatSuccess('Barangmu Terjual', [
            `Item    : ${res.listing.item_name} ×${res.listing.qty}`,
            `Harga   : ${formatNumber(res.price)} ${cur}`,
            `Diterima: ${formatNumber(res.sellerGain)} ${cur}`,
            'Silakan serahkan item ke pembeli di in-game ✿',
          ]),
        })
        .catch(() => {});
      return;
    }

    if (sub === 'batal' || sub === 'cancel' || sub === 'hapus') {
      const id = String(args[1] || '').replace(/[^0-9]/g, '');
      const res = cancelListing({ sellerJid: senderJid, id });
      await ctx.reply(
        res.ok
          ? formatSuccess('Listing Dibatalkan', [`Listing #${id} sudah tidak tampil di pasar.`])
          : formatError('Gagal Membatalkan', [
              res.reason === 'not_owner' ? 'Ini bukan listing milikmu.' : 'Listing tidak ditemukan atau sudah tidak aktif.',
            ])
      );
      return;
    }

    if (sub === 'saya' || sub === 'mine') {
      const rows = listOpenListings({ sellerJid: senderJid, limit: 10 });
      const eco = getEconomy(senderJid);
      await ctx.reply(
        renderBox('ʟɪꜱᴛɪɴɢ ᴋᴜ', [
          `Saldo : ${formatNumber(eco.balance)} ${cur}`,
          '',
          ...(rows.length
            ? rows.map((l) => `◦ #${l.id} ${l.item_name} ×${l.qty} — ${formatNumber(l.price)} ${cur} [${l.status}]`)
            : ['Belum ada listing. Buat dengan ' + `${mono(`${p}pasar jual <item> <harga>`)} ✿`]),
        ])
      );
      return;
    }

    await ctx.reply(
      formatWarning('Subcommand Tidak Dikenal', [
        `Gunakan ${mono(`${p}pasar`)}, ${mono(`${p}pasar jual ...`)}, atau ${mono(`${p}pasar beli <id>`)}.`,
      ])
    );
  },
};
