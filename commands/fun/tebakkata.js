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

const SQUARES = games.MARK_EMOJI;

function legend() {
  return `${SQUARES.correct} tepat   ${SQUARES.present} ada di kata   ${SQUARES.absent} tidak ada`;
}

function helpBox(prefix) {
  return renderBox(
    '🟩 ᴛᴇʙᴀᴋ ᴋᴀᴛᴀ (ᴡᴏʀᴅʟᴇ)',
    [
      `✦ Mulai : ${mono(`${prefix}tebakkata`)}`,
      `✦ Tebak : ${mono(`${prefix}tebakkata bunga`)} atau kirim 5 huruf langsung di chat`,
      `✦ Nyerah: ${mono(`${prefix}tebakkata nyerah`)}`,
      `✦ Status: ${mono(`${prefix}tebakkata status`)}`,
      `◦ ${games.WORDLE.maxAttempts} kesempatan, kata bahasa Indonesia 5 huruf.`,
      `◦ Hadiah sampai ${formatNumber(games.WORDLE.baseReward)} ${config.economy.currencyName} + ${games.WORDLE.rewardXp} XP.`,
    ],
    { footer: config.footer }
  );
}

function resultText(res) {
  const board = games.renderWordleBoard(res.attempts);
  if (res.solved) {
    return formatSuccess('Kata Tepat! 🎉', [
      board,
      `✦ Kata     : ${keep(String(res.word).toUpperCase())}`,
      `✦ Hadiah   : +${formatNumber(res.rewardCoins)} ${config.economy.currencyName} & +${res.rewardXp} XP`,
      `◦ Saldo Kini: ${formatNumber(res.newBalance)} ${config.economy.currencyName} ♡`,
    ]);
  }
  if (res.failed) {
    return formatWarning('Kesempatan Habis', [
      board,
      `✦ Katanya : ${keep(String(res.word).toUpperCase())}`,
      `◦ Coba lagi dengan ${mono(`${config.prefix}tebakkata`)}!`,
    ]);
  }
  return renderBox('🟩 ʜᴀsɪʟ ᴛᴇʙᴀᴋᴀɴ', [
    board,
    `✦ Sisa kesempatan: ${res.attemptsLeft}`,
    `◦ ${legend()}`,
  ]);
}

module.exports = {
  name: 'tebakkata',
  alias: ['wordle', 'tebak5'],
  category: 'fun',
  description: 'Tebak Kata 5 huruf gaya Wordle (6 kesempatan) berhadiah koin & XP',
  cooldown: 3,
  groupOnly: false,
  adminOnly: false,
  ownerOnly: false,
  premiumOnly: false,

  async execute(ctx) {
    const { args, chatJid, senderJid, pushName, prefix, reply } = ctx;
    const sub = String(args[0] || '').toLowerCase().trim();

    if (sub === 'bantuan' || sub === 'help' || sub === 'cara') {
      return reply(helpBox(prefix));
    }

    if (sub === 'nyerah' || sub === 'surrender' || sub === 'batal') {
      const res = games.forfeitWordle({ chatJid, playerJid: senderJid });
      if (!res.ok) {
        const reason = res.reason === 'not_your_game'
          ? 'Sesi ini milik pemain lain. Selesaikan dulu permainannya.'
          : `Mulai dulu dengan ${mono(`${prefix}tebakkata`)}.`;
        return reply(formatWarning('Tidak Ada Permainan Untukmu', [reason]));
      }
      return reply(
        formatWarning('Permainan Diakhiri', [
          games.renderWordleBoard(res.attempts),
          `✦ Katanya : ${keep(String(res.word).toUpperCase())}`,
          `◦ Mulai kata baru dengan ${mono(`${prefix}tebakkata`)}.`,
        ])
      );
    }

    if (sub === 'status' || sub === 'papan') {
      const active = games.findActiveWordle(chatJid);
      if (!active) {
        return reply(
          formatWarning('Belum Ada Permainan', [
            `✦ Mulai dengan ${mono(`${prefix}tebakkata`)}.`,
          ])
        );
      }
      const mapped = games.renderWordleBoard(
        (() => {
          try {
            return JSON.parse(active.attempts_json || '[]');
          } catch {
            return [];
          }
        })()
      );
      const sisa = games.WORDLE.maxAttempts - (() => {
        try {
          return JSON.parse(active.attempts_json || '[]').length;
        } catch {
          return 0;
        }
      })();
      return reply(
        renderBox('🟩 sᴛᴀᴛᴜs ᴛᴇʙᴀᴋ ᴋᴀᴛᴀ', [
          `✦ Pemain : ${keep(active.player_name || 'Pemain')}`,
          mapped,
          `✦ Sisa kesempatan: ${Math.max(0, sisa)}`,
          `◦ ${legend()}`,
        ])
      );
    }

    const directGuess = sub.replace(/[^a-z]/g, '');
    if (directGuess.length === games.WORDLE.wordLength) {
      const res = games.guessWordle({ chatJid, playerJid: senderJid, guess: directGuess });
      if (!res.ok) {
        if (res.reason === 'no_game') {
          return reply(
            formatWarning('Belum Ada Permainan', [
              `✦ Mulai dulu dengan ${mono(`${prefix}tebakkata`)}.`,
            ])
          );
        }
        if (res.reason === 'not_your_game') {
          return reply(
            formatWarning('Sesi Milik Pemain Lain', [
              `✦ ${keep(res.game?.playerName || 'Pemain lain')} sedang bermain di chat ini.`,
              '◦ Tunggu sampai selesai atau habis waktunya.',
            ])
          );
        }
        if (res.reason === 'expired') {
          return reply(
            formatWarning('Waktu Habis', [
              `✦ Katanya : ${keep(String(res.word).toUpperCase())}`,
              `◦ Mulai kata baru dengan ${mono(`${prefix}tebakkata`)}.`,
            ])
          );
        }
        if (res.reason === 'invalid_guess') {
          return reply(
            formatWarning('Tebakan Harus 5 Huruf', [
              `✦ Contoh: ${mono(`${prefix}tebakkata bunga`)}`,
            ])
          );
        }
        return reply(formatWarning('Tebakan Gagal', [`◦ Alasan: ${keep(res.reason || '-')}`]));
      }
      return reply(resultText(res));
    }

    const started = games.startWordle({ chatJid, playerJid: senderJid, playerName: pushName });
    if (!started.ok) {
      if (started.reason === 'chat_busy') {
        return reply(
          formatWarning('Masih Ada Permainan Aktif', [
            `✦ ${keep(started.game?.playerName || 'Pemain lain')} sedang bermain (${started.game?.attemptsLeft} kesempatan tersisa).`,
            `◦ Jawab dengan ${mono(`${prefix}tebakkata <kata>`)} atau kirim 5 huruf langsung di chat.`,
            `◦ Atau ketik ${mono(`${prefix}tebakkata nyerah`)} bila kamu pemainnya.`,
          ])
        );
      }
      if (started.reason === 'tournament_active') {
        return reply(
          formatWarning('Turnamen Sedang Berjalan', [
            `✦ Ikuti lewat ${mono(`${prefix}turnamen main`)} untuk mendapat katamu sendiri.`,
          ])
        );
      }
      return reply(formatWarning('Tidak Bisa Memulai', [`◦ Alasan: ${keep(started.reason || '-')}`]));
    }

    return reply(
      renderBox('🟩 ᴛᴇʙᴀᴋ ᴋᴀᴛᴀ ᴅɪᴍᴜʟᴀɪ', [
        `✦ Pemain : ${keep(pushName || 'Petualang')}`,
        `✦ ${games.WORDLE.maxAttempts} kesempatan, ${games.WORDLE.wordLength} huruf per tebakan.`,
        `◦ Kirim ${mono(`${prefix}tebakkata bunga`)} atau langsung 5 huruf di chat.`,
        `◦ ${legend()}`,
        `◦ Waktu: ${Math.round(games.WORDLE.timeoutMs / 60000)} menit.`,
      ])
    );
  },
};
