const config = require('../../config');
const { redeemVoucher } = require('../../lib/voucher');
const { formatSuccess, formatError, mono } = require('../../lib/smallcaps');
const { formatNumber } = require('../../lib/logger');

const REASON_TEXT = {
  disabled: 'Fitur voucher sedang dinonaktifkan Owner.',
  invalid_input: 'Kode voucher tidak valid.',
  not_found: 'Kode voucher tidak ditemukan. Periksa huruf/angkanya ya ♡',
  expired: 'Voucher ini sudah kedaluwarsa.',
  quota_full: 'Kuota voucher ini sudah habis.',
  already_claimed: 'Kamu sudah pernah menukar voucher ini.',
};

module.exports = {
  name: 'redeem',
  alias: ['tukarkode', 'klaimvoucher'],
  category: 'economy',
  description: 'Tukar kode voucher menjadi Sakura Coin',
  cooldown: 5,
  groupOnly: false,
  adminOnly: false,
  ownerOnly: false,
  premiumOnly: false,

  async execute(ctx) {
    const { senderJid, args, prefix } = ctx;
    const p = prefix || config.prefix;
    const code = args[0];
    const cur = config.economy.currencyName;

    if (!code) {
      await ctx.reply(
        formatError('Kode Belum Diisi', [`Contoh: ${mono(`${p}redeem CP-ABCDEF`)}`])
      );
      return;
    }

    const res = redeemVoucher({ code, jid: senderJid });
    if (!res.ok) {
      await ctx.reply(formatError('Voucher Gagal Ditukar', [REASON_TEXT[res.reason] || 'Terjadi kesalahan, coba lagi nanti.']));
      return;
    }

    await ctx.reply(
      formatSuccess('Voucher Berhasil Ditukar', [
        `Kode          : ${res.code}`,
        `Hadiah        : +${formatNumber(res.coins)} ${cur}`,
        `Saldo sekarang: ${formatNumber(res.newBalance)} ${cur}`,
      ])
    );
  },
};
