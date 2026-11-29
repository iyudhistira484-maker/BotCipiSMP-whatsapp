const config = require('../../config');
const games = require('../../lib/games');
const { normalizeUserJid } = require('../../lib/database');
const {
  renderBox,
  formatSuccess,
  formatWarning,
  keep,
  mono,
} = require('../../lib/smallcaps');
const { formatNumber } = require('../../lib/logger');

const MEDALS = ['🥇', '🥈', '🥉'];

function coin(amount) {
  return `${formatNumber(amount)} ${config.economy.currencyName}`;
}

function sisaWaktu(ms) {
  const total = Math.max(0, Math.ceil(Number(ms || 0) / 1000));
  const menit = Math.floor(total / 60);
  const detik = total % 60;
  return menit > 0 ? `${menit} menit ${detik} detik` : `${detik} detik`;
}

function helpBox(prefix) {
  return renderBox(
    '🏆 ᴛᴜʀɴᴀᴍᴇɴ ᴛᴇʙᴀᴋ ᴋᴀᴛᴀ',
    [
      `✦ Buat  : ${mono(`${prefix}turnamen buat 500 15`)} (biaya & menit)`,
      `✦ Ikut  : ${mono(`${prefix}turnamen ikut`)}`,
      `✦ Main  : ${mono(`${prefix}turnamen main`)}`,
      `✦ Tebak : ${mono(`${prefix}turnamen tebak bunga`)}`,
      `✦ Papan : ${mono(`${prefix}turnamen papan`)}`,
      `✦ Tutup : ${mono(`${prefix}turnamen selesai`)} (tuan rumah)`,
      `✦ Batal : ${mono(`${prefix}turnamen batal`)} (tuan rumah, koin kembali)`,
      '◦ Peserta bersaing menyelesaikan kata 5 huruf paling cepat; pot dibagi ke juara 1-3.',
    ],
    { footer: config.footer }
  );
}

function statusText(status, prefix) {
  if (!status.active) {
    const last = status.last;
    const lines = [];
    if (last) {
      lines.push(`✦ Turnamen terakhir: ${keep(`#${last.id}`)} (${keep(last.status)})`);
      if (Array.isArray(last.prizes) && last.prizes.length) {
        for (let i = 0; i < last.prizes.length && i < 3; i += 1) {
          const p = last.prizes[i];
          lines.push(`${MEDALS[i]} ${keep(p.name)} — ${coin(p.amount)}`);
        }
      } else if (last.reason === 'not_enough_players') {
        lines.push('◦ Dibatalkan karena peserta kurang dari 2, biaya dikembalikan.');
      }
    }
    lines.push(`✦ Mulai turnamen baru: ${mono(`${prefix}turnamen buat 500 15`)}`);
    return formatWarning('Tidak Ada Turnamen Berjalan', lines);
  }

  const t = status.tournament;
  const lines = [
    `✦ Tuan Rumah : ${keep(t.hostName)}`,
    `✦ Biaya Masuk: ${t.entryFee > 0 ? coin(t.entryFee) : 'gratis'}`,
    `✦ Pot Hadiah : ${coin(t.pot)}`,
    `✦ Peserta    : ${status.entries.length}`,
    `✦ Sisa Waktu : ${sisaWaktu(status.remainingMs)}`,
  ];
  if (status.entries.length) {
    const ranked = status.ranked.slice(0, 5);
    ranked.forEach((e, idx) => {
      const tanda = e.solved ? '✅' : e.hasWord ? `${e.attemptsUsed}/${games.TOURNAMENT.maxAttempts}` : 'belum main';
      lines.push(`${MEDALS[idx] || '•'} ${keep(e.name)} — ${tanda}`);
    });
  } else {
    lines.push('◦ Belum ada peserta.');
  }
  lines.push(`◦ Ikut: ${mono(`${prefix}turnamen ikut`)} lalu ${mono(`${prefix}turnamen main`)}.`);
  return renderBox('🏆 ᴛᴜʀɴᴀᴍᴇɴ ʙᴇʀʟᴀɴɢsᴜɴɢ', lines);
}

function settleText(res, prefix) {
  if (!res.ok) {
    return formatWarning('Turnamen Tidak Bisa Ditutup', [
      `◦ Alasan: ${keep(res.reason || '-')}`,
    ]);
  }
  if (res.cancelled) {
    return formatWarning('Turnamen Dibatalkan', [
      '✦ Peserta kurang dari 2 orang.',
      `◦ Biaya masuk ${res.refundedEach > 0 ? coin(res.refundedEach) : 'gratis'} dikembalikan ke tiap peserta.`,
      `◦ Mulai lagi dengan ${mono(`${prefix}turnamen buat 500 15`)}.`,
    ]);
  }
  const lines = [`✦ Total pot: ${coin(res.pot)}`, `✦ Peserta: ${res.ranked.length}`];
  res.winners.forEach((w, idx) => {
    lines.push(`${MEDALS[idx] || '•'} ${keep(w.name)} — ${coin(w.amount)}${w.solved ? ' (selesai)' : ''}`);
  });
  lines.push(`◦ Turnamen ditutup. Buat lagi dengan ${mono(`${prefix}turnamen buat 500 15`)}.`);
  return formatSuccess('🏆 ᴛᴜʀɴᴀᴍᴇɴ sᴇʟᴇsᴀɪ', lines);
}

module.exports = {
  name: 'turnamen',
  alias: ['tournament', 'tornamen'],
  category: 'fun',
  description: 'Turnamen tebak kata berbayar: peserta menyelesaikan kata 5 huruf, pot dibagi ke juara',
  cooldown: 5,
  groupOnly: false,
  adminOnly: false,
  ownerOnly: false,
  premiumOnly: false,

  async execute(ctx) {
    const { args, chatJid, senderJid, pushName, prefix, reply, isOwner } = ctx;
    const sub = String(args[0] || '').toLowerCase().trim();

    if (['bantuan', 'help', 'cara'].includes(sub)) {
      return reply(helpBox(prefix));
    }

    if (['buat', 'create', 'buka'].includes(sub)) {
      const fee = Math.max(0, Math.floor(Number(String(args[1] || '0').replace(/[^0-9]/g, '')) || 0));
      const minutes = Math.floor(Number(String(args[2] || '').replace(/[^0-9]/g, '')) || games.TOURNAMENT.defaultMinutes);
      const res = games.createTournament({
        chatJid,
        hostJid: senderJid,
        hostName: pushName,
        entryFee: fee,
        minutes,
      });
      if (!res.ok) {
        if (res.reason === 'already_open') {
          return reply(
            formatWarning('Sudah Ada Turnamen', [
              `✦ Sisa waktu: ${sisaWaktu(games.getTournamentStatus(chatJid).remainingMs)}`,
              `◦ Tutup dulu dengan ${mono(`${prefix}turnamen selesai`)}.`,
            ])
          );
        }
        if (res.reason === 'fee_too_high') {
          return reply(formatWarning('Biaya Terlalu Besar', [
            `✦ Maksimal ${coin(res.maxFee)}.`,
          ]));
        }
        if (res.reason === 'fee_too_low') {
          return reply(formatWarning('Biaya Terlalu Kecil', [
            `✦ Minimal ${coin(res.minFee)} (atau 0 untuk gratis).`,
          ]));
        }
        if (res.reason === 'insufficient_balance') {
          return reply(formatWarning('Koin Tidak Cukup', [
            `✦ Biaya masuk ${coin(res.bet)}, saldo ${coin(res.balance)}.`,
          ]));
        }
        if (res.reason === 'wordle_active') {
          return reply(formatWarning('Masih Ada Permainan Lain', [
            `✦ Selesaikan dulu permainan ${mono(`${prefix}tebakkata`)} di chat ini.`,
          ]));
        }
        return reply(formatWarning('Turnamen Gagal Dibuat', [`◦ Alasan: ${keep(res.reason || '-')}`]));
      }
      return reply(
        formatSuccess('Turnamen Dibuka! 🏆', [
          `✦ Tuan rumah : ${keep(res.tournament.hostName)}`,
          `✦ Biaya masuk: ${res.tournament.entryFee > 0 ? coin(res.tournament.entryFee) : 'gratis'}`,
          `✦ Waktu      : ${sisaWaktu(res.tournament.endsAt - Date.now())}`,
          `◦ Ikuti dengan ${mono(`${prefix}turnamen ikut`)}, lalu ${mono(`${prefix}turnamen main`)}.`,
          `◦ Pot dibagi ke 3 juara teratas (60% / 30% / 10%).`,
        ])
      );
    }

    if (['ikut', 'join', 'daftar'].includes(sub)) {
      const res = games.joinTournament({ chatJid, playerJid: senderJid, playerName: pushName });
      if (!res.ok) {
        if (res.reason === 'no_tournament') {
          return reply(
            formatWarning('Belum Ada Turnamen', [
              `✦ Buat dulu: ${mono(`${prefix}turnamen buat 500 15`)}`,
            ])
          );
        }
        if (res.reason === 'already_joined') {
          return reply(
            formatWarning('Sudah Terdaftar', [
              `✦ Kamu sudah ikut. Mulai katamu dengan ${mono(`${prefix}turnamen main`)}.`,
            ])
          );
        }
        if (res.reason === 'insufficient_balance') {
          return reply(formatWarning('Koin Tidak Cukup', [
            `✦ Biaya masuk ${coin(res.bet)}, saldo ${coin(res.balance)}.`,
          ]));
        }
        return reply(formatWarning('Gagal Mendaftar', [`◦ Alasan: ${keep(res.reason || '-')}`]));
      }
      return reply(
        formatSuccess('Berhasil Terdaftar 🏆', [
          `✦ Peserta : ${keep(res.entry.name)}`,
          `✦ Pot kini: ${coin(res.tournament.pot)}`,
          `◦ Ambil katamu dengan ${mono(`${prefix}turnamen main`)}.`,
        ])
      );
    }

    if (['main', 'mulai', 'kata'].includes(sub)) {
      const res = games.startTournamentWord({ chatJid, playerJid: senderJid });
      if (!res.ok) {
        if (res.reason === 'not_joined') {
          return reply(formatWarning('Belum Terdaftar', [
            `✦ Ikut dulu dengan ${mono(`${prefix}turnamen ikut`)}.`,
          ]));
        }
        if (res.reason === 'already_started') {
          return reply(formatWarning('Katamu Sudah Dibagikan', [
            `✦ Tebak dengan ${mono(`${prefix}turnamen tebak <kata>`)}.`,
            `◦ Sisa kesempatan: ${res.entry.attemptsLeft}.`,
          ]));
        }
        if (res.reason === 'no_tournament') {
          return reply(formatWarning('Belum Ada Turnamen', [
            `✦ Buat dulu: ${mono(`${prefix}turnamen buat 500 15`)}`,
          ]));
        }
        return reply(formatWarning('Tidak Bisa Mulai', [`◦ Alasan: ${keep(res.reason || '-')}`]));
      }
      return reply(
        renderBox('🟩 ᴋᴀᴛᴀᴍᴜ sɪᴀᴘ', [
          `✦ Kata rahasia 5 huruf sudah dibagikan (tidak ditampilkan di chat).`,
          `✦ Kesempatan: ${games.TOURNAMENT.maxAttempts}`,
          `◦ Tebak: ${mono(`${prefix}turnamen tebak bunga`)}`,
          `◦ 🟩 tepat   🟨 ada di kata   ⬛ tidak ada`,
        ])
      );
    }

    if (['tebak', 'guess'].includes(sub)) {
      const guess = String(args[1] || '').toLowerCase().replace(/[^a-z]/g, '');
      if (guess.length !== games.WORDLE.wordLength) {
        return reply(
          formatWarning('Tebakan Harus 5 Huruf', [
            `✦ Contoh: ${mono(`${prefix}turnamen tebak bunga`)}`,
          ])
        );
      }
      const res = games.guessTournamentWord({ chatJid, playerJid: senderJid, guess });
      if (!res.ok) {
        const map = {
          no_tournament: 'Belum ada turnamen aktif.',
          not_joined: `Ikut dulu dengan ${mono(`${prefix}turnamen ikut`)}.`,
          not_started: `Ambil katamu dulu dengan ${mono(`${prefix}turnamen main`)}.`,
          already_solved: 'Kamu sudah menyelesaikan katamu. Tunggu peserta lain.',
          no_attempts_left: 'Kesempatanmu sudah habis.',
        };
        return reply(
          formatWarning('Tebakan Tidak Diproses', [map[res.reason] || `◦ Alasan: ${keep(res.reason || '-')}`])
        );
      }
      const board = games.renderWordleBoard(res.attempts);
      if (res.solved) {
        return reply(
          formatSuccess('Kata Tepat! 🎉', [
            board,
            `✦ Kata    : ${keep(String(res.word).toUpperCase())}`,
            `✦ Selesai dalam ${res.attempts.length} tebakan.`,
            '◦ Pot dibagikan otomatis saat turnamen ditutup.',
          ])
        );
      }
      if (res.failed) {
        return reply(
          formatWarning('Kesempatan Habis', [
            board,
            `✦ Katanya : ${keep(String(res.word).toUpperCase())}`,
            '◦ Tunggu peserta lain menyelesaikan kata mereka.',
          ])
        );
      }
      return renderBox('🟩 ʜᴀsɪʟ ᴛᴇʙᴀᴋᴀɴ', [
        board,
        `✦ Sisa kesempatan: ${res.attemptsLeft}`,
        `◦ Papan: ${mono(`${prefix}turnamen papan`)}`,
      ]);
    }

    if (['selesai', 'finish', 'tutup'].includes(sub)) {
      const status = games.getTournamentStatus(chatJid);
      if (!status.active) {
        return reply(
          formatWarning('Tidak Ada Turnamen', [
            `✦ Mulai: ${mono(`${prefix}turnamen buat 500 15`)}`,
          ])
        );
      }
      const isHost = normalizeUserJid(senderJid) === status.tournament.hostJid;
      if (!isHost && !isOwner) {
        return reply(
          formatWarning('Hanya Tuan Rumah', [
            `✦ ${keep(status.tournament.hostName)} yang bisa menutup turnamen ini.`,
          ])
        );
      }
      const res = games.settleTournament(status.tournament.id, { reason: 'manual' });
      return reply(settleText(res, prefix));
    }

    if (['batal', 'cancel'].includes(sub)) {
      const res = games.cancelTournament({ chatJid, actorJid: senderJid });
      if (!res.ok) {
        if (res.reason === 'not_host') {
          return reply(formatWarning('Hanya Tuan Rumah', [
            '◦ Minta tuan rumah membatalkan, atau tunggu waktu habis.',
          ]));
        }
        return reply(formatWarning('Tidak Bisa Dibatalkan', [
          `◦ Alasan: ${keep(res.reason || '-')}`,
        ]));
      }
      return reply(
        formatWarning('Turnamen Dibatalkan', [
          `✦ ${res.participants} peserta dikembalikan ${coin(res.refundedEach)} masing-masing.`,
        ])
      );
    }

    const status = games.getTournamentStatus(chatJid);
    return reply(statusText(status, prefix));
  },
};
