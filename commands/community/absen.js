const config = require('../../config');
const {
  openEvent,
  closeEvent,
  getActiveEvents,
  getEventSummary,
  getEventRecords,
  listEvents,
} = require('../../lib/attendance');
const { formatNumber } = require('../../lib/logger');
const { renderBox, formatSuccess, formatError, mono, keep } = require('../../lib/smallcaps');

function minutesLeft(closesAt) {
  return Math.max(0, Math.ceil((Number(closesAt) - Date.now()) / 60000));
}

module.exports = {
  name: 'absen',
  alias: ['attendance', 'absensi', 'checkin'],
  category: 'community',
  description: 'Buka absensi event MC — pemain check-in lewat kode di chat in-game',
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
    const isAdmin = Boolean(ctx.isAdmin || isOwner);

    if (!config.attendance.enabled) {
      await ctx.reply(formatError('Absensi Nonaktif', ['Fitur absensi event sedang dimatikan Owner.']));
      return;
    }

    if (!sub || sub === 'status' || sub === 'list' || sub === 'daftar') {
      const active = getActiveEvents();
      const history = listEvents(5);
      await ctx.reply(
        renderBox('ᴀʙꜱᴇɴꜱɪ ᴇᴠᴇɴᴛ ᴍᴄ', [
          `✦ Event terbuka : ${keep(String(active.length))}`,
          '',
          ...(active.length
            ? active.map((ev) => {
                const sum = getEventSummary(ev.id);
                return `◦ ${ev.code} — ${ev.title} · ${sum.participants} hadir · sisa ${minutesLeft(ev.closes_at)}m`;
              })
            : ['Tidak ada event yang sedang dibuka ✿']),
          '',
          'Riwayat terakhir:',
          ...(history.length
            ? history.map((ev) => `◦ ${ev.code} ${ev.title} — ${ev.participants} peserta [${ev.status}]`)
            : ['Belum ada riwayat absensi.']),
          '',
          isAdmin ? `${mono(`${p}absen buka <judul> [menit]`)} — buka absensi` : '',
          isAdmin ? `${mono(`${p}absen tutup <kode>`)} — tutup lebih awal` : '',
          `${mono(`${p}absen cek <kode>`)} — rekap peserta`,
          '',
          `Pemain cukup mengetik kode ${mono('EV-XXXXXX')} di chat Minecraft.`,
        ].filter(Boolean))
      );
      return;
    }

    if (sub === 'buka' || sub === 'open') {
      if (!isAdmin) {
        await ctx.reply(formatError('Khusus Admin', ['Hanya admin grup / Owner yang bisa membuka absensi.']));
        return;
      }
      const rest = args.slice(1);
      const minutesArg = rest[rest.length - 1];
      const hasMinutes = /^\d{1,3}$/.test(String(minutesArg || ''));
      const minutes = hasMinutes ? Number(minutesArg) : config.attendance.defaultMinutes;
      const title = (hasMinutes ? rest.slice(0, -1) : rest).join(' ').trim() || 'Event CipiSMP';

      const res = openEvent({ title, minutes, openedBy: senderJid });
      if (!res.ok) {
        await ctx.reply(
          formatError('Gagal Membuka Absensi', [
            res.reason === 'too_many_open'
              ? `Maksimal ${config.attendance.maxOpenEvents} event terbuka bersamaan.`
              : 'Judul event minimal 3 huruf ya kak.',
          ])
        );
        return;
      }

      await ctx.reply(
        formatSuccess('Absensi Dibuka', [
          `Judul   : ${res.title}`,
          `Kode    : ${res.code}`,
          `Durasi  : ${res.minutes} menit`,
          `Hadiah  : ${formatNumber(config.attendance.rewardCoins)} ${cur} + ${config.attendance.rewardXp} XP (akun tertaut)`,
          '',
          'Umumkan kode ini di server. Pemain mengetik kode di chat MC untuk check-in ✿',
        ])
      );
      return;
    }

    if (sub === 'tutup' || sub === 'close') {
      if (!isAdmin) {
        await ctx.reply(formatError('Khusus Admin', ['Hanya admin grup / Owner yang bisa menutup absensi.']));
        return;
      }
      const code = args[1];
      const res = code ? closeEvent({ code, actorJid: senderJid }) : closeEvent({ id: getActiveEvents()[0]?.id, actorJid: senderJid });
      if (!res.ok) {
        await ctx.reply(formatError('Gagal Menutup', ['Event tidak ditemukan atau sudah ditutup.']));
        return;
      }
      await ctx.reply(
        formatSuccess('Absensi Ditutup', [
          `Event   : ${res.event.title} (${res.event.code})`,
          `Peserta : ${res.event.participants} hadir`,
          `Tertaut : ${res.event.linked} akun WhatsApp`,
        ])
      );
      return;
    }

    if (sub === 'cek' || sub === 'rekap' || sub === 'info') {
      const code = args[1];
      if (!code) {
        await ctx.reply(formatError('Kode Belum Diisi', [`Contoh: ${mono(`${p}absen cek EV-ABC123`)}`]));
        return;
      }
      const rows = getEventRecords(
        (getActiveEvents().find((e) => e.code === String(code).toUpperCase()) || {}).id || 0
      );
      if (!rows.length) {
        const ev = listEvents(20).find((e) => e.code === String(code).toUpperCase());
        if (!ev) {
          await ctx.reply(formatError('Event Tidak Ditemukan', ['Periksa kembali kode eventnya.']));
          return;
        }
        const evRows = getEventRecords(ev.id, 100);
        await ctx.reply(
          renderBox(`ʀᴇᴋᴀᴘ ${ev.code}`, [
            `Judul   : ${ev.title}`,
            `Peserta : ${ev.participants}`,
            '',
            ...(evRows.length
              ? evRows.map((r, i) => `${i + 1}. ${r.mc_username}${r.jid ? ' ✓' : ''}`)
              : ['Belum ada peserta.']),
          ])
        );
        return;
      }
      await ctx.reply(renderBox(`ʀᴇᴋᴀᴘ ${code}`, rows.map((r, i) => `${i + 1}. ${r.mc_username}${r.jid ? ' ✓' : ''}`)));
      return;
    }

    await ctx.reply(
      formatError('Subcommand Tidak Dikenal', [
        `Gunakan ${mono(`${p}absen`)} untuk status atau ${mono(`${p}absen buka <judul> [menit]`)}.`,
      ])
    );
  },
};
