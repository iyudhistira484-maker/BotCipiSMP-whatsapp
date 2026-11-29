const config = require('../../config');
const games = require('../../lib/games');
const {
  renderBox,
  formatSuccess,
  formatWarning,
  keep,
  mono,
} = require('../../lib/smallcaps');
const { formatNumber } = require('../../lib/logger');

const ACCEPT_WORDS = ['terima', 'accept', 'ya', 'gas', 'siap'];
const DECLINE_WORDS = ['tolak', 'decline', 'tidak', 'gak', 'no'];
const CANCEL_WORDS = ['batal', 'cancel', 'batalkan'];
const HELP_WORDS = ['bantuan', 'help', 'cara', 'panduan'];

function coin(amount) {
  return `${formatNumber(amount)} ${config.economy.currencyName}`;
}

function helpBox(prefix) {
  return renderBox(
    '⚔️ ᴅᴜᴇʟ ᴘᴠᴘ ᴄɪᴘɪsᴍᴘ',
    [
      `✦ Tantang : ${mono(`${prefix}duel @teman ${games.DUEL.minBet}`)}`,
      `✦ Terima  : ${mono(`${prefix}duel terima`)} (oleh yang ditantang)`,
      `✦ Tolak   : ${mono(`${prefix}duel tolak`)}`,
      `✦ Batalkan: ${mono(`${prefix}duel batal`)} (sebelum diterima)`,
      `✦ Taruhan : ${coin(games.DUEL.minBet)} – ${coin(games.DUEL.maxBet)}`,
      `◦ Koin kedua pemain di-escrow dulu; pemenang menjawab soal matematika tercepat mengambil seluruh pot.`,
    ],
    { footer: config.footer }
  );
}

function warningFor(res, prefix) {
  switch (res.reason) {
    case 'no_duel':
      return formatWarning('Belum Ada Duel', [
        `✦ Tantang lawan dulu: ${mono(`${prefix}duel @teman 500`)}`,
      ]);
    case 'already_active':
      return formatWarning('Duel Sudah Berjalan', [
        `✦ Soal aktif: ${keep(res.duel?.question || '-')}`,
        '◦ Jawab langsung di chat dengan angka ya!',
      ]);
    case 'not_opponent':
      return formatWarning('Bukan Duelmu', [
        `✦ Duel ini antara ${keep(res.duel?.challengerName || '-')} dan ${keep(res.duel?.opponentName || '-')}.`,
      ]);
    case 'expired':
      return formatWarning('Tawaran Duel Kedaluwarsa', [
        '✦ Koin tidak dipotong karena duel belum dimulai.',
        `◦ Buat tantangan baru dengan ${mono(`${prefix}duel @teman 500`)}.`,
      ]);
    case 'insufficient_balance': {
      const who = res.who === 'opponent' ? 'Saldo lawan' : 'Saldomu';
      return formatWarning('Koin Tidak Cukup', [
        `✦ ${who} : ${coin(res.balance)} dari ${coin(res.bet)}`,
        `◦ Klaim ${mono(`${prefix}daily`)} atau ${mono(`${prefix}kerja`)} dulu yuk!`,
      ]);
    }
    case 'bet_too_low':
      return formatWarning('Taruhan Terlalu Kecil', [
        `✦ Minimal ${coin(res.minBet)} per pemain.`,
      ]);
    case 'bet_too_high':
      return formatWarning('Taruhan Terlalu Besar', [
        `✦ Maksimal ${coin(res.maxBet)} per pemain.`,
      ]);
    case 'chat_busy':
    case 'player_busy':
      return formatWarning('Masih Ada Duel Berjalan', [
        `✦ Selesaikan dulu duel ${keep(res.duel?.challengerName || '-')} vs ${keep(res.duel?.opponentName || '-')}.`,
        `◦ Sisa waktu: ${Math.max(0, Math.ceil(((res.duel?.expiresAt || 0) - Date.now()) / 1000))} detik.`,
      ]);
    case 'invalid_opponent':
      return formatWarning('Lawan Tidak Valid', [
        `✦ Tag temanmu: ${mono(`${prefix}duel @teman 500`)}`,
        '◦ Tidak bisa berduel dengan diri sendiri.',
      ]);
    case 'race_lost':
      return formatWarning('Duel Sudah Berubah', [
        '◦ Ada aksi lain yang mendahului. Coba lagi.',
      ]);
    default:
      return formatWarning('Duel Gagal', [`◦ Alasan: ${keep(res.reason || 'unknown')}`]);
  }
}

module.exports = {
  name: 'duel',
  alias: ['tantang', 'aduduel'],
  category: 'fun',
  description: 'Duel 1 lawan 1 dengan taruhan koin (escrow aman) — jawab soal matematika tercepat',
  cooldown: 4,
  groupOnly: false,
  adminOnly: false,
  ownerOnly: false,
  premiumOnly: false,

  async execute(ctx) {
    const {
      args,
      chatJid,
      senderJid,
      pushName,
      prefix,
      reply,
      mentionedJids,
      quotedSenderJid,
    } = ctx;
    const sub = String(args[0] || '').toLowerCase().trim();

    if (!args.length || HELP_WORDS.includes(sub)) {
      return reply(helpBox(prefix));
    }

    if (ACCEPT_WORDS.includes(sub)) {
      const res = games.acceptDuel({ chatJid, actorJid: senderJid });
      if (!res.ok) return reply(warningFor(res, prefix));
      const duel = res.duel;
      return reply(
        formatSuccess('Duel Dimulai! ⚔️', [
          `✦ ${keep(duel.challengerName)} vs ${keep(duel.opponentName)}`,
          `✦ Pot : ${coin(duel.pot)} (sudah di-escrow)`,
          `✦ Soal: ${keep(`${duel.question} = ?`)}`,
          `◦ Jawab langsung di chat dengan angka (tanpa prefix) dalam ${Math.round(games.DUEL.activeMs / 1000)} detik!`,
        ]),
        { mentions: [duel.challengerJid, duel.opponentJid] }
      );
    }

    if (DECLINE_WORDS.includes(sub)) {
      const res = games.declineDuel({ chatJid, actorJid: senderJid });
      if (!res.ok) {
        if (res.reason === 'not_opponent') {
          return reply(
            formatWarning('Bukan Tantangan Untukmu', [
              `✦ Tantangan ini untuk ${keep(res.duel?.opponentName || 'pemain lain')}.`,
            ])
          );
        }
        return reply(warningFor(res, prefix));
      }
      return reply(
        formatSuccess('Tantangan Ditolak', [
          `✦ ${keep(res.duel.challengerName)} vs ${keep(res.duel.opponentName)} dibatalkan oleh lawan.`,
          '◦ Tidak ada koin yang dipotong.',
        ])
      );
    }

    if (CANCEL_WORDS.includes(sub)) {
      const res = games.cancelDuel({ chatJid, actorJid: senderJid });
      if (!res.ok) {
        if (res.reason === 'not_challenger') {
          return reply(
            formatWarning('Hanya Penantang Bisa Membatalkan', [
              '◦ Lawan cukup menolak dengan ' + mono(`${prefix}duel tolak`) + '.',
            ])
          );
        }
        return reply(warningFor(res, prefix));
      }
      return reply(
        formatSuccess('Tantangan Dibatalkan', [
          '✦ Tantangan duel dibatalkan sebelum diterima.',
          '◦ Tidak ada koin yang dipotong.',
        ])
      );
    }

    if (sub === 'status' || sub === 'cek') {
      const open = games.findOpenDuelInChat(chatJid);
      if (!open) {
        return reply(
          formatWarning('Tidak Ada Duel Aktif', [
            `✦ Mulai dengan ${mono(`${prefix}duel @teman 500`)}`,
          ])
        );
      }
      const mapped = {
        challengerName: open.challenger_name,
        opponentName: open.opponent_name,
        bet: Number(open.bet),
        pot: Number(open.pot),
        question: open.question,
        expiresAt: Number(open.expires_at || 0),
        status: open.status,
      };
      return reply(
        renderBox('⚔️ sᴛᴀᴛᴜs ᴅᴜᴇʟ', [
          `✦ ${keep(mapped.challengerName)} vs ${keep(mapped.opponentName)}`,
          `✦ Taruhan : ${coin(mapped.bet)}`,
          `✦ Pot     : ${coin(mapped.pot)}`,
          mapped.status === 'active' ? `✦ Soal    : ${keep(mapped.question)}` : '✦ Status  : menunggu jawaban lawan',
          `◦ Sisa waktu: ${Math.max(0, Math.ceil((mapped.expiresAt - Date.now()) / 1000))} detik`,
        ])
      );
    }

    // Buat tantangan baru
    const target =
      (Array.isArray(mentionedJids) ? mentionedJids : []).find((jid) => jid && jid !== senderJid) ||
      (quotedSenderJid && quotedSenderJid !== senderJid ? quotedSenderJid : null);
    if (!target) {
      return reply(
        formatWarning('Sebutkan Lawanmu', [
          `✦ Contoh: ${mono(`${prefix}duel @teman 500`)}`,
          '◦ Bisa juga dengan me-reply pesan teman.',
        ])
      );
    }

    const numericArgs = args.map((a) => String(a).replace(/[^0-9]/g, '')).filter(Boolean);
    const bet = numericArgs.length ? Number(numericArgs[numericArgs.length - 1]) : 0;
    if (!bet) {
      return reply(
        formatWarning('Taruhan Belum Diisi', [
          `✦ Minimal ${coin(games.DUEL.minBet)}.`,
          `✦ Contoh: ${mono(`${prefix}duel @teman 500`)}`,
        ])
      );
    }

    const res = games.createDuel({
      chatJid,
      challengerJid: senderJid,
      challengerName: pushName || pushname,
      opponentJid: target,
      opponentName: '',
      bet,
    });
    if (!res.ok) return reply(warningFor(res, prefix));

    return reply(
      formatSuccess('Tantangan Duel Terkirim ⚔️', [
        `✦ Penantang : ${keep(res.duel.challengerName)}`,
        `✦ Lawan     : ${keep(res.duel.opponentName)}`,
        `✦ Taruhan   : ${coin(res.duel.bet)} per pemain (pot ${coin(res.duel.bet * 2)})`,
        `◦ Lawan punya 2 menit untuk ${mono(`${prefix}duel terima`)}. Koin baru dipotong saat duel diterima.`,
      ]),
      { mentions: [res.duel.opponentJid] }
    );
  },
};
