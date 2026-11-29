const config = require('../../config');
const { claimReferral } = require('../../lib/referral');
const { formatSuccess, formatError, mono } = require('../../lib/smallcaps');
const { formatNumber } = require('../../lib/logger');

const REASON_TEXT = {
  disabled: 'Fitur referral sedang dinonaktifkan.',
  invalid_input: 'Kode undangan tidak valid.',
  code_not_found: 'Kode undangan tidak ditemukan.',
  self_referral: 'Kamu tidak bisa memakai kode milik sendiri ♡',
  already_referred: 'Akun ini sudah pernah memakai kode undangan.',
  account_too_old: `Kode undangan hanya untuk akun baru (maks ${config.referral.newAccountDays} hari).`,
};

module.exports = {
  name: 'pakai',
  alias: ['klaimundang', 'refclaim', 'pakaiundang'],
  category: 'economy',
  description: 'Tukar kode undangan teman untuk bonus koin pemula',
  cooldown: 6,
  groupOnly: false,
  adminOnly: false,
  ownerOnly: false,
  premiumOnly: false,

  async execute(ctx) {
    const { senderJid, pushName, args, prefix } = ctx;
    const p = prefix || config.prefix;
    const cur = config.economy.currencyName;
    const code = args[0];

    if (!code) {
      await ctx.reply(formatError('Kode Belum Diisi', [`Contoh: ${mono(`${p}pakai ABC123`)}`]));
      return;
    }

    const res = claimReferral({ code, invitedJid: senderJid, pushName });
    if (!res.ok) {
      await ctx.reply(formatError('Kode Tidak Bisa Dipakai', [REASON_TEXT[res.reason] || 'Terjadi kesalahan.']));
      return;
    }

    await ctx.reply(
      formatSuccess('Kode Undangan Berhasil', [
        `Bonus kamu    : +${formatNumber(res.bonusInvited)} ${cur}`,
        `Bonus pengundang: +${formatNumber(res.bonusInviter)} ${cur}`,
        'Selamat bermain di CipiSMP! Jangan lupa klaim harian ✿',
      ])
    );
  },
};
