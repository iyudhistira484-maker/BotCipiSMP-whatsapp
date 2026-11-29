const config = require('../../config');
const { getReferralStats, getTopReferrers } = require('../../lib/referral');
const { renderBox, formatSuccess, formatError, mono, keep } = require('../../lib/smallcaps');
const { formatNumber } = require('../../lib/logger');
const { extractPhoneFromJid } = require('../../lib/database');

module.exports = {
  name: 'ajak',
  alias: ['referral', 'undang', 'ajakteman'],
  category: 'economy',
  description: 'Kode undang teman + bonus Sakura Coin untuk dua pihak',
  cooldown: 4,
  groupOnly: false,
  adminOnly: false,
  ownerOnly: false,
  premiumOnly: false,

  async execute(ctx) {
    const { senderJid, args, prefix } = ctx;
    const p = prefix || config.prefix;
    const cur = config.economy.currencyName;
    const sub = String(args[0] || '').toLowerCase();

    if (!config.referral.enabled) {
      await ctx.reply(formatError('Referral Nonaktif', ['Fitur undang teman sedang dimatikan Owner.']));
      return;
    }

    if (sub === 'top' || sub === 'leaderboard') {
      const top = getTopReferrers(10);
      await ctx.reply(
        renderBox('ᴛᴏᴘ ᴘᴇɴɢᴜɴᴅᴀɴɢ', [
          ...(top.length
            ? top.map((row, i) => {
                const name = row.push_name || extractPhoneFromJid(row.jid) || 'Member';
                return `${i + 1}. ${name} — ${row.total} teman (${formatNumber(row.earned)} ${cur})`;
              })
            : ['Belum ada yang mengundang teman ✿']),
          '',
          `${mono(`${p}ajak`)} — lihat kode undanganmu`,
        ])
      );
      return;
    }

    const stats = getReferralStats(senderJid);
    if (!stats.ok) {
      await ctx.reply(formatError('Kode Gagal Dibuat', ['Terjadi kesalahan saat membuat kode undangan.']));
      return;
    }

    await ctx.reply(
      formatSuccess('Kode Undang Temanmu', [
        `Kode unik      : ${stats.code}`,
        `Teman diundang: ${stats.invited} orang`,
        `Bonus diterima : ${formatNumber(stats.earned)} ${cur}`,
        '',
        `Bagikan kode ke teman baru, mereka mengetik ${mono(`${p}pakai ${stats.code}`)}`,
        `Kamu dapat ${formatNumber(config.referral.inviterBonus)} ${cur}, mereka dapat ${formatNumber(config.referral.invitedBonus)} ${cur} ✿`,
        `Hanya berlaku untuk akun baru (maks ${config.referral.newAccountDays} hari).`,
      ])
    );
  },
};
