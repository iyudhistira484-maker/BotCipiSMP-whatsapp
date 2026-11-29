const config = require('../../config');
const {
  AUDIENCES,
  createScheduledBroadcast,
  listScheduledBroadcasts,
  cancelScheduledBroadcast,
  getScheduledStats,
} = require('../../lib/broadcast-schedule');
const { parseDurationMs, parseEventScheduleInput } = require('../../lib/scheduler');
const { getWibParts, formatNumber } = require('../../lib/logger');
const { renderBox, formatSuccess, formatError, mono, smallcaps } = require('../../lib/smallcaps');

function formatWib(ts) {
  const parts = getWibParts(new Date(Number(ts)));
  const dd = String(parts.day).padStart(2, '0');
  const mm = String(parts.month).padStart(2, '0');
  const hh = String(parts.hour).padStart(2, '0');
  const mi = String(parts.minute).padStart(2, '0');
  return `${parts.year}-${dd}-${mm} ${hh}:${mi} WIB`;
}

function parseTimeSpec(spec) {
  const text = String(spec || '').trim();
  if (!text) return { ok: false, reason: 'Waktu kosong' };

  const duration = parseDurationMs(text);
  if (duration) {
    return { ok: true, runAt: Date.now() + duration, label: `dalam ${text}` };
  }

  const parsed = parseEventScheduleInput(text);
  if (!parsed.valid) return { ok: false, reason: parsed.reason };
  if (parsed.isRecurring) return { ok: false, reason: 'Broadcast terjadwal hanya mendukung sekali jalan' };
  return { ok: true, runAt: parsed.runAt, label: parsed.humanLabel };
}

module.exports = {
  name: 'jadwal',
  alias: ['jadwalbc', 'bcschedule', 'schedule'],
  category: 'owner',
  description: 'Broadcast terjadwal & tersegmentasi ke member/grup tertentu',
  cooldown: 3,
  groupOnly: false,
  adminOnly: false,
  ownerOnly: true,
  premiumOnly: false,

  async execute(ctx) {
    const { senderJid, args, prefix } = ctx;
    const p = prefix || config.prefix;
    const stats = getScheduledStats();
    const sub = String(args[0] || '').toLowerCase();

    if (!stats.enabled) {
      await ctx.reply(formatError('Fitur Nonaktif', ['Broadcast terjadwal dimatikan lewat BC_SCHEDULE_ENABLED=false.']));
      return;
    }

    if (sub === 'batal') {
      const id = Number(args[1]);
      if (!Number.isFinite(id) || id <= 0) {
        await ctx.reply(formatError('ID Tidak Valid', [`Contoh: ${mono(`${p}jadwal batal 3`)}`]));
        return;
      }
      const res = cancelScheduledBroadcast(id, senderJid);
      if (!res.ok) {
        const reasonMap = {
          not_found: 'Broadcast dengan ID itu tidak ditemukan.',
          not_pending: 'Broadcast tersebut sudah terkirim / dibatalkan sebelumnya.',
        };
        await ctx.reply(formatError('Gagal Membatalkan', [reasonMap[res.reason] || res.reason]));
        return;
      }
      await ctx.reply(formatSuccess('Broadcast Dibatalkan', [`ID #${id} tidak akan dikirim.`]));
      return;
    }

    const raw = args.join(' ').trim();
    if (!raw) {
      const list = listScheduledBroadcasts(10);
      const lines = [
        `Status: ${stats.scheduled} menunggu · ${stats.sent} terkirim · ${stats.failed} gagal`,
        '',
        'Segmen tersedia:',
        ...Object.entries(AUDIENCES).map(([key, label]) => `• ${mono(key)} — ${label}`),
        '',
        `Format: ${mono(`${p}jadwal <waktu> <segmen> | <pesan>`)}`,
        `Contoh: ${mono(`${p}jadwal besok 19:30 all | Event mabar malam ini!`)}`,
        `Durasi cepat: ${mono(`${p}jadwal 2j vip | Terima kasih sudah jadi VIP`)}`,
      ];
      if (list.length) {
        lines.push('', 'Jadwal terakhir:');
        for (const row of list.slice(0, 5)) {
          lines.push(`• #${row.id} ${formatWib(row.scheduled_at)} → ${row.audience} (${row.status})`);
        }
      }
      await ctx.reply(renderBox('ʙʀᴏᴀᴅᴄᴀꜱᴛ ᴛᴇʀᴊᴀᴅᴡᴀʟ', lines));
      return;
    }

    const [head, ...restParts] = raw.split('|');
    if (!restParts.length) {
      await ctx.reply(
        formatError('Format Salah', ['Pisahkan pesan dengan tanda | ', `Contoh: ${mono(`${p}jadwal 2j all | Halo semua!`)}`])
      );
      return;
    }
    const message = restParts.join('|').trim();
    const tokens = head.trim().split(/\s+/);
    const audienceKey = String(tokens[tokens.length - 1] || '').toLowerCase();
    const audience = AUDIENCES[audienceKey] ? audienceKey : 'all';
    const timeTokens = AUDIENCES[audienceKey] ? tokens.slice(0, -1) : tokens;

    const time = parseTimeSpec(timeTokens.join(' '));
    if (!time.ok) {
      await ctx.reply(formatError('Waktu Tidak Valid', [time.reason, `Contoh: ${mono(`${p}jadwal 2j all | Halo!`)}`]));
      return;
    }

    const res = createScheduledBroadcast({
      message,
      audience,
      scheduledAt: time.runAt,
      createdBy: senderJid,
    });
    if (!res.ok) {
      const reasonMap = {
        invalid_message: 'Pesan minimal 5 karakter dan maksimal sesuai batas broadcast.',
        invalid_audience: 'Segmen tidak dikenal.',
        time_too_soon: 'Jadwal minimal 1 menit dari sekarang.',
        time_too_far: `Jadwal maksimal ${config.scheduledBroadcast.maxDaysAhead} hari ke depan.`,
        too_many_pending: 'Terlalu banyak broadcast menunggu, kirim atau batalkan dulu.',
        disabled: 'Fitur dimatikan.',
      };
      await ctx.reply(formatError('Gagal Menjadwalkan', [reasonMap[res.reason] || res.reason]));
      return;
    }

    await ctx.reply(
      formatSuccess('Broadcast Dijadwalkan', [
        `ID: #${res.id}`,
        `Waktu: ${formatWib(res.scheduledAt)} (${time.label})`,
        `Segmen: ${smallcaps(AUDIENCES[res.audience])}`,
        `Pesan: ${res.message.slice(0, 120)}${res.message.length > 120 ? '…' : ''}`,
        `Estimasi penerima: ${formatNumber(require('../../lib/broadcast-schedule').resolveAudience(res.audience).length)}`,
        '',
        `Batalkan dengan ${mono(`${p}jadwal batal ${res.id}`)}`,
      ])
    );
  },
};
