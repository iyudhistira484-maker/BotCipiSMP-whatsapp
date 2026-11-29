const config = require('../../config');
const lockdown = require('../../lib/lockdown');
const { getWibParts } = require('../../lib/logger');
const { renderBox, formatSuccess, formatError, mono } = require('../../lib/smallcaps');

function formatWib(ts) {
  if (!ts) return '-';
  const p = getWibParts(new Date(Number(ts)));
  const dd = String(p.day).padStart(2, '0');
  const mm = String(p.month).padStart(2, '0');
  const hh = String(p.hour).padStart(2, '0');
  const mi = String(p.minute).padStart(2, '0');
  return `${p.year}-${dd}-${mm} ${hh}:${mi} WIB`;
}

module.exports = {
  name: 'lockdown',
  alias: ['kunci', 'freeze', 'bekukan'],
  category: 'owner',
  description: 'Bekukan bot secara instan: hanya Owner yang bisa memakai command',
  cooldown: 3,
  groupOnly: false,
  adminOnly: false,
  ownerOnly: true,
  premiumOnly: false,

  async execute(ctx) {
    const { senderJid, args, prefix } = ctx;
    const p = prefix || config.prefix;
    const sub = String(args[0] || '').toLowerCase();
    const status = lockdown.getStatus();

    if (sub === 'off' || sub === 'mati' || sub === 'buka') {
      if (!status.active) {
        await ctx.reply(formatError('Lockdown Tidak Aktif', ['Bot sudah melayani seluruh member.']));
        return;
      }
      lockdown.disable({ actor: senderJid });
      await ctx.reply(
        formatSuccess('Lockdown Dimatikan', [
          'Seluruh member kembali bisa memakai command.',
          `Aktif sejak: ${formatWib(status.since)}`,
        ])
      );
      return;
    }

    if (sub === 'on' || sub === 'aktif' || sub === 'mulai') {
      const minutes = Number(args[1]);
      const reason = args.slice(Number.isFinite(minutes) && minutes > 0 ? 2 : 1).join(' ').trim();
      const result = lockdown.enable({
        actor: senderJid,
        reason: reason || 'Lockdown darurat oleh Owner',
        minutes: Number.isFinite(minutes) && minutes > 0 ? minutes : config.security.lockdownDefaultMinutes,
      });
      await ctx.reply(
        formatSuccess('LOCKDOWN AKTIF', [
          `Alasan  : ${result.reason}`,
          `Berakhir: ${formatWib(result.until)}`,
          '',
          'Seluruh command non-Owner diblokir, mutasi panel dibekukan,',
          'dan broadcast terjadwal ditahan sampai lockdown dimatikan.',
          `Matikan dengan ${mono(`${p}lockdown off`)}.`,
        ])
      );
      return;
    }

    await ctx.reply(
      renderBox('ꜱᴛᴀᴛᴜꜱ ʟᴏᴄᴋᴅᴏᴡɴ', [
        `Status  : ${status.active ? 'AKTIF' : 'NORMAL'}`,
        status.active ? `Alasan  : ${status.reason}` : 'Bot melayani seluruh member.',
        status.active ? `Mulai   : ${formatWib(status.since)}` : '',
        status.active ? `Berakhir: ${formatWib(status.until)}` : '',
        '',
        `Aktifkan : ${mono(`${p}lockdown on [menit] [alasan]`)}`,
        `Matikan  : ${mono(`${p}lockdown off`)}`,
      ].filter(Boolean))
    );
  },
};
