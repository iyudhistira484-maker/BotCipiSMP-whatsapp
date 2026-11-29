const config = require('../../config');
const { getSeasonStatus, getRank, closeSeason, ensureCurrentSeason } = require('../../lib/season');
const { extractPhoneFromJid } = require('../../lib/database');
const { renderBox, formatSuccess, formatError, mono, keep } = require('../../lib/smallcaps');
const { formatNumber } = require('../../lib/logger');

module.exports = {
  name: 'musim',
  alias: ['season', 'seasonpass'],
  category: 'economy',
  description: 'Papan poin musim, sisa hari, dan Hall of Fame',
  cooldown: 4,
  groupOnly: false,
  adminOnly: false,
  ownerOnly: false,
  premiumOnly: false,

  async execute(ctx) {
    const { senderJid, args, prefix, isOwner } = ctx;
    const p = prefix || config.prefix;
    const cur = config.economy.currencyName;
    const sub = String(args[0] || '').toLowerCase();

    if (!config.season.enabled) {
      await ctx.reply(formatError('Musim Nonaktif', ['Sistem musim sedang dinonaktifkan Owner.']));
      return;
    }

    if (sub === 'tutup' || sub === 'close') {
      if (!isOwner) {
        await ctx.reply(formatError('Khusus Owner', ['Hanya Owner yang bisa menutup musim lebih awal.']));
        return;
      }
      const res = closeSeason({ actorJid: senderJid, notify: true });
      if (!res.ok) {
        await ctx.reply(formatError('Gagal Menutup Musim', ['Tidak ada musim aktif saat ini.']));
        return;
      }
      await ctx.reply(
        formatSuccess('Musim Ditutup', [
          `Musim : ${res.season}`,
          `Peserta masuk Hall of Fame: ${res.top.length}`,
          'Musim baru otomatis dibuat ✿',
        ])
      );
      ensureCurrentSeason({ notify: false });
      return;
    }

    const status = getSeasonStatus();
    if (!status.active) {
      await ctx.reply(formatError('Belum Ada Musim', ['Musim baru akan dibuat otomatis oleh bot.']));
      return;
    }

    if (sub === 'hof' || sub === 'halloffame') {
      const rows = status.hallOfFame || [];
      await ctx.reply(
        renderBox('ʜᴀʟʟ ᴏꜰ ꜰᴀᴍᴇ', [
          ...(rows.length
            ? rows.map((h) => `${h.rank}. ${h.name || extractPhoneFromJid(h.jid) || 'Member'} — ${h.points} poin (${h.season_name})`)
            : ['Belum ada musim yang selesai ✿']),
          '',
          `${mono(`${p}musim`)} — papan musim aktif`,
        ])
      );
      return;
    }

    const rank = getRank(senderJid);
    const board = status.leaderboard || [];
    const lines = [
      `✦ Musim       : ${status.active.name}`,
      `✦ Sisa waktu  : ${status.active.daysLeft} hari`,
      `✦ Peserta     : ${keep(String(status.members))}`,
      `✦ Posisimu    : ${rank.rank ? `#${rank.rank} (${rank.points} poin)` : 'belum ada poin'}`,
      '',
      ...(board.length
        ? board.slice(0, 10).map((row, i) => {
            const name = row.name || extractPhoneFromJid(row.jid) || 'Member';
            const medal = ['🥇', '🥈', '🥉'][i] || `${i + 1}.`;
            return `${medal} ${name} — ${row.points} poin`;
          })
        : ['Belum ada poin musim ini. Yuk aktif di grup ✿']),
      '',
      `Poin: pesan +${config.season.pointsPerMessage}, command +${config.season.pointsPerCommand}, tautan MC +${config.season.pointsPerMinecraftLink}`,
      `Hadiah juara 1/2/3: ${formatNumber(config.season.rewardTop1)} / ${formatNumber(config.season.rewardTop2)} / ${formatNumber(config.season.rewardTop3)} ${cur}`,
      `${mono(`${p}musim hof`)} — Hall of Fame`,
    ];
    await ctx.reply(renderBox('ᴘᴀᴘᴀɴ ᴍᴜꜱɪᴍ', lines));
  },
};
