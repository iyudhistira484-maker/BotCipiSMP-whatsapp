const config = require('../../config');
const { createVoucher, listVouchers, deleteVoucher, getVoucherStats } = require('../../lib/voucher');
const { renderBox, formatSuccess, formatError, mono, keep } = require('../../lib/smallcaps');
const { formatNumber } = require('../../lib/logger');

module.exports = {
  name: 'voucher',
  alias: ['vcr', 'promo'],
  category: 'owner',
  description: 'Buat & kelola voucher Sakura Coin (khusus Owner)',
  cooldown: 4,
  groupOnly: false,
  adminOnly: false,
  ownerOnly: true,
  premiumOnly: false,

  async execute(ctx) {
    const { senderJid, args, prefix } = ctx;
    const p = prefix || config.prefix;
    const sub = String(args[0] || '').toLowerCase();
    const cur = config.economy.currencyName;

    if (!sub || sub === 'daftar' || sub === 'list') {
      const stats = getVoucherStats();
      const rows = listVouchers(10);
      await ctx.reply(
        renderBox('ᴠᴏᴜᴄʜᴇʀ ꜱᴀᴋᴜʀᴀ ᴄᴏɪɴ', [
          `✦ Kode aktif    : ${keep(String(stats.total))}`,
          `✦ Klaim        : ${keep(String(stats.claimed))}/${keep(String(stats.quota))}`,
          `✦ Koin dibagikan: ${formatNumber(stats.coinsDistributed)} ${cur}`,
          '',
          ...(rows.length
            ? rows.map(
                (v) =>
                  `◦ ${v.code} — ${formatNumber(v.coins)} ${cur} · ${v.claimed}/${v.quota}` +
                  `${v.expires_at ? ' · expires ' + new Date(v.expires_at).toLocaleDateString('id-ID') : ''}`
              )
            : ['Belum ada voucher. Buat dengan perintah di bawah ✿']),
          '',
          `${mono(`${p}voucher buat <koin> <kuota> [jam] [catatan]`)}`,
          `${mono(`${p}voucher hapus <kode>`)} — hapus kode`,
        ])
      );
      return;
    }

    if (sub === 'buat' || sub === 'create' || sub === 'new') {
      const coins = Number(String(args[1] || '').replace(/[^0-9]/g, ''));
      const quota = Number(String(args[2] || '').replace(/[^0-9]/g, '')) || config.voucher.defaultQuota;
      const hours = Number(String(args[3] || '').replace(/[^0-9]/g, '')) || 0;
      const note = args.slice(4).join(' ').slice(0, 120);

      const res = createVoucher({ coins, quota, hours, note, createdBy: senderJid });
      if (!res.ok) {
        const reasonMap = {
          invalid_coins: 'Jumlah koin wajib lebih dari 0.',
          coins_too_high: `Maksimal ${formatNumber(config.voucher.maxCoins)} koin per voucher.`,
          invalid_quota: 'Kuota wajib lebih dari 0.',
          duplicate_code: 'Kode sudah dipakai.',
        };
        await ctx.reply(formatError('Gagal Membuat Voucher', [reasonMap[res.reason] || 'Periksa lagi formatnya ya.']));
        return;
      }

      await ctx.reply(
        formatSuccess('Voucher Dibuat', [
          `Kode    : ${res.code}`,
          `Nilai   : ${formatNumber(res.coins)} ${cur}`,
          `Kuota   : ${res.quota} klaim`,
          res.expiresAt ? `Berlaku : sampai ${new Date(res.expiresAt).toLocaleString('id-ID')}` : 'Berlaku : tanpa batas waktu',
          note ? `Catatan : ${note}` : '',
          '',
          `Bagikan ke member, mereka menukar dengan ${mono(`${p}redeem ${res.code}`)}`,
        ].filter(Boolean))
      );
      return;
    }

    if (sub === 'hapus' || sub === 'delete' || sub === 'del') {
      const code = args[1];
      if (!code) {
        await ctx.reply(formatError('Kode Belum Diisi', [`Contoh: ${mono(`${p}voucher hapus CP-ABCDEF`)}`]));
        return;
      }
      const res = deleteVoucher(code);
      await ctx.reply(
        res.ok
          ? formatSuccess('Voucher Dihapus', [`Kode ${String(code).toUpperCase()} tidak bisa diklaim lagi.`])
          : formatError('Voucher Tidak Ditemukan', ['Periksa kembali kodenya ya.'])
      );
      return;
    }

    await ctx.reply(
      formatError('Subcommand Tidak Dikenal', [
        `Gunakan ${mono(`${p}voucher`)} · ${mono(`${p}voucher buat <koin> <kuota>`)} · ${mono(`${p}voucher hapus <kode>`)}`,
      ])
    );
  },
};
