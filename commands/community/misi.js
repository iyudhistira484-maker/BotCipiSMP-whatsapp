const config = require('../../config');
const { getGoalSummary, getTopContributors } = require('../../lib/community-goals');
const { formatNumber } = require('../../lib/logger');
const { renderBox, formatError, mono, smallcaps } = require('../../lib/smallcaps');

function progressBar(percent, width = 12) {
  const filled = Math.max(0, Math.min(width, Math.round((percent / 100) * width)));
  return `${'█'.repeat(filled)}${'░'.repeat(width - filled)}`;
}

module.exports = {
  name: 'misi',
  alias: ['goals', 'misikomunitas', 'target'],
  category: 'community',
  description: 'Lihat progres misi komunitas mingguan (pesan, command, tautan MC)',
  cooldown: 4,
  groupOnly: false,
  adminOnly: false,
  ownerOnly: false,
  premiumOnly: false,

  async execute(ctx) {
    const { prefix } = ctx;
    const p = prefix || config.prefix;
    const summary = getGoalSummary();

    if (!summary.enabled) {
      await ctx.reply(formatError('Fitur Nonaktif', ['Misi komunitas dimatikan Owner.']));
      return;
    }
    if (!summary.goals.length) {
      await ctx.reply(formatError('Belum Ada Misi', ['Misi minggu ini belum dibuat, coba lagi beberapa saat.']));
      return;
    }

    const lines = [
      `Minggu: ${summary.weekKey} · ${summary.completed}/${summary.total} misi tercapai`,
      '',
    ];

    for (const goal of summary.goals) {
      const statusMark = goal.status === 'completed' ? '[TERCAPAI]' : `[${goal.percent}%]`;
      lines.push(`${smallcaps(goal.title)} ${statusMark}`);
      lines.push(`${progressBar(goal.percent)} ${formatNumber(goal.progress)}/${formatNumber(goal.target)}`);
      lines.push(`Hadiah: ${formatNumber(goal.rewardCoins)} koin · ${goal.contributors} kontributor`);
      if (goal.contributors > 0) {
        const top = getTopContributors(goal.id, 3)
          .map((c, i) => `${i + 1}. ${c.name || c.jid.split('@')[0]} (${c.amount})`)
          .join(' · ');
        lines.push(`Top: ${top}`);
      }
      lines.push('');
    }

    lines.push('Misi berjalan otomatis dari aktivitas harian kalian.');
    lines.push(`Reward dibagikan merata saat target tercapai. Cek ${mono(`${p}misi`)} kapan saja.`);

    await ctx.reply(renderBox('ᴍɪꜱɪ ᴋᴏᴍᴜɴɪᴛᴀꜱ', lines));
  },
};
