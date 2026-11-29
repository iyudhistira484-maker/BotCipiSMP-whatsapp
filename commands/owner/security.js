const config = require('../../config');
const { runSecurityAudit } = require('../../lib/security-audit');
const { renderBox, formatError, mono, keep } = require('../../lib/smallcaps');

const MARKS = { pass: '[OK]', warn: '[!]', fail: '[X]' };

module.exports = {
  name: 'security',
  alias: ['auditkeamanan', 'securitycheck', 'sec'],
  category: 'owner',
  description: 'Audit postur keamanan bot & panel (skor, temuan, saran perbaikan)',
  cooldown: 10,
  groupOnly: false,
  adminOnly: false,
  ownerOnly: true,
  premiumOnly: false,

  async execute(ctx) {
    const { prefix } = ctx;
    const p = prefix || config.prefix;

    let result;
    try {
      result = runSecurityAudit();
    } catch (err) {
      await ctx.reply(formatError('Audit Gagal', [keep(err.message)]));
      return;
    }

    const lines = [
      `Skor: ${result.score}/100 (Grade ${result.grade})`,
      `Lolos ${result.totals.pass} · Peringatan ${result.totals.warn} · Gagal ${result.totals.fail}`,
      '',
      ...result.checks.map((item) => `${MARKS[item.status]} ${item.label}: ${item.detail}`),
    ];

    if (result.suggestions.length) {
      lines.push('', 'Saran perbaikan:');
      for (const tip of result.suggestions.slice(0, 6)) lines.push(`• ${tip}`);
    }

    lines.push('');
    lines.push(`Rantai audit: ${result.integrity.entries} entri (${result.integrity.unchainedLogs} belum disegel)`);
    lines.push(`Backup terenkripsi: ${result.backupCrypto.enabled ? 'aktif' : 'nonaktif'} · Lockdown: ${result.lockdown.active ? 'AKTIF' : 'normal'}`);
    lines.push(`Jalankan ${mono(`${p}audit`)} untuk memverifikasi rantai audit.`);

    await ctx.reply(renderBox('ᴀᴜᴅɪᴛ ᴋᴇᴀᴍᴀɴᴀɴ', lines));
  },
};
