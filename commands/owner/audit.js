const config = require('../../config');
const auditIntegrity = require('../../lib/audit-integrity');
const { getWibParts } = require('../../lib/logger');
const { renderBox, formatSuccess, formatError, mono, keep } = require('../../lib/smallcaps');

function formatWib(ts) {
  if (!ts) return '-';
  const p = getWibParts(new Date(Number(ts)));
  const dd = String(p.day).padStart(2, '0');
  const mm = String(p.month).padStart(2, '0');
  const hh = String(p.hour).padStart(2, '0');
  const mi = String(p.minute).padStart(2, '0');
  return `${p.year}-${dd}-${mm} ${hh}:${mi}`;
}

module.exports = {
  name: 'audit',
  alias: ['auditlog', 'rantai', 'chain'],
  category: 'owner',
  description: 'Verifikasi rantai hash audit log (deteksi tamper) & entri terakhir',
  cooldown: 5,
  groupOnly: false,
  adminOnly: false,
  ownerOnly: true,
  premiumOnly: false,

  async execute(ctx) {
    const { args, prefix } = ctx;
    const p = prefix || config.prefix;
    const sub = String(args[0] || '').toLowerCase();

    if (sub === 'verify' || sub === 'cek' || sub === 'verifikasi') {
      const limit = Math.max(1, Math.min(20000, Number(args[1]) || 2000));
      const result = auditIntegrity.verifyChain({ limit });
      if (result.ok) {
        await ctx.reply(
          formatSuccess('Rantai Audit Utuh', [
            `Entri diperiksa : ${result.verified}/${result.checked}`,
            `Total tersegel  : ${result.total}`,
            result.partial ? 'Mode: sebagian (window terakhir)' : 'Mode: seluruh rantai',
            `Head hash      : ${keep(result.head.slice(0, 24))}...`,
          ])
        );
        return;
      }
      await ctx.reply(
        formatError('Rantai Audit RUSAK', [
          `Terputus di log #${result.brokenAt?.logId} (chain #${result.brokenAt?.chainId})`,
          `Alasan: ${result.reason}`,
          'Audit log kemungkinan diubah/dihapus. Periksa akses DB & backup segera.',
        ])
      );
      return;
    }

    const status = auditIntegrity.getIntegrityStatus();
    const entries = auditIntegrity.getRecentEntries(8);
    const lines = [
      `Entri tersegel : ${status.entries}`,
      `Total log DB   : ${status.logs} (${status.unchainedLogs} belum disegel)`,
      `Head hash      : ${keep(status.head.slice(0, 20))}...`,
      `Segel terakhir : ${formatWib(status.lastChainedAt)}`,
      '',
      'Entri terakhir:',
      ...entries.map(
        (e) =>
          `• #${e.logId} ${formatWib(e.createdAt)} ${e.action || '-'} (${e.category || '-'}) oleh ${e.actor || '-'}`
      ),
      '',
      `Verifikasi: ${mono(`${p}audit verify 2000`)}`,
    ];

    await ctx.reply(renderBox('ʀᴀɴᴛᴀɪ ᴀᴜᴅɪᴛ', lines));
  },
};
