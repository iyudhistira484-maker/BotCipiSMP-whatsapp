const config = require('../../config');
const {
  extractTargetMedia,
  downloadMediaBuffer,
  videoToSoundSticker,
} = require('../../lib/sticker');
const { renderBox, formatError, mono, keep } = require('../../lib/smallcaps');
const { logger } = require('../../lib/logger');

/**
 * .stickeraudio — video bersuara menjadi stiker animasi + voice note aslinya.
 *
 * Catatan format: WhatsApp versi baru punya "sound sticker" (stiker + audio
 * dalam satu gelembung), tetapi protobuf resmi yang dipakai Baileys belum punya
 * field audio pada StickerMessage, jadi bot mengirim dua bagian:
 *   1. stiker animasi WebP (tanpa suara, seperti .sticker)
 *   2. voice note Opus berisi suara asli video, di-reply ke stiker tersebut
 * Hasilnya di chat terlihat sebagai stiker yang punya suara.
 */
module.exports = {
  name: 'stickeraudio',
  alias: ['saudio', 'stikersuara', 'stickersuara', 'sa'],
  category: 'tools',
  description: 'Ubah video bersuara menjadi stiker animasi + voice note suara aslinya',
  cooldown: 8,
  groupOnly: false,
  adminOnly: false,
  ownerOnly: false,
  premiumOnly: false,

  async execute(ctx) {
    const { sock, msg, chatJid, pushName, args, text, quotedMessage, contextInfo } = ctx;
    const p = config.prefix;

    const media = extractTargetMedia(msg, quotedMessage, contextInfo);
    if (!media) {
      await ctx.reply(
        formatError('Media Belum Ada', [
          `Kirim video bersuara dengan caption ${mono(`${p}stickeraudio`)}`,
          `atau balas video/GIF bersuara dengan ${mono(`${p}sa`)} ya kak ♡`,
          `Untuk stiker tanpa suara, pakai ${mono(`${p}sticker`)}.`,
        ])
      );
      return;
    }

    if (media.kind !== 'video') {
      await ctx.reply(
        formatError('Butuh Video Bersuara', [
          `Yang kamu kirim: ${keep(media.kind === 'sticker' ? 'stiker' : media.kind)}`,
          `${mono(`${p}stickeraudio`)} hanya bekerja dari video/GIF yang punya suara.`,
          `Untuk foto atau stiker biasa, pakai ${mono(`${p}sticker`)} ya ♡`,
        ])
      );
      return;
    }

    const wantCrop = args.some((a) => ['crop', 'full'].includes(a.toLowerCase()));
    const maxSeconds = Number(config.sticker?.maxVideoSeconds || 7);

    let packName = config.sticker.packName || config.botName;
    let author = config.sticker.author || pushName || config.ownerName;

    const cleanMetaText = text
      .replace(/\b(crop|full)\b/gi, '')
      .trim();
    if (cleanMetaText.includes('|')) {
      const [customPack, customAuthor] = cleanMetaText.split('|').map((s) => s.trim());
      if (customPack) packName = customPack.slice(0, 40);
      if (customAuthor) author = customAuthor.slice(0, 40);
    } else if (cleanMetaText) {
      packName = cleanMetaText.slice(0, 40);
    }

    try {
      const mediaBuf = await downloadMediaBuffer(sock, media);

      // Video panjang: ambil bagian awal saja, sama seperti .sticker.
      const tooLong = media.seconds > maxSeconds + 1;
      const { sticker, audio } = await videoToSoundSticker(mediaBuf, {
        crop: wantCrop,
        packName,
        author,
        maxSeconds,
      });

      // 1) Stiker animasi.
      const sentSticker = await sock.sendMessage(
        chatJid,
        { sticker },
        { quoted: msg }
      );

      // 2) Voice note suara asli, di-reply ke stiker supaya terlihat menyatu.
      const audioPayload = {
        audio,
        mimetype: 'audio/ogg; codecs=opus',
        ptt: true,
        seconds: maxSeconds,
      };
      try {
        await sock.sendMessage(chatJid, audioPayload, {
          quoted: sentSticker || msg,
        });
      } catch (audioErr) {
        // Sebagian server menolak ptt:true — kirim sebagai audio biasa.
        logger.warn(
          'CMD:STICKERAUDIO',
          `Voice note gagal (${audioErr.message}), mengirim sebagai audio biasa`
        );
        await sock.sendMessage(
          chatJid,
          { audio, mimetype: 'audio/ogg; codecs=opus', ptt: false },
          { quoted: sentSticker || msg }
        );
      }

      // Info ringkas (hanya sekali, tidak mengganggu): jelaskan cara memutar.
      if (tooLong) {
        await ctx.reply(
          renderBox('ꜱᴛɪᴋᴇʀ ꜱᴜᴀʀᴀ ᴅɪᴋɪʀɪᴍ', [
            `✦ Video dipotong ke ${keep(`${maxSeconds} detik pertama`)}`,
            '✦ Ketuk ikon putar di voice note untuk mendengar suaranya ♡',
          ])
        );
      }
    } catch (err) {
      logger.error('CMD:STICKERAUDIO', 'Gagal membuat stiker suara', err);
      const noAudio = /tidak punya track suara/i.test(err.message || '');
      await ctx.reply(
        formatError(
          noAudio ? 'Video Tanpa Suara' : 'Gagal Membuat Stiker Suara',
          noAudio
            ? [
                'Video yang kamu kirim tidak punya track audio nih kak ♡',
                `Pastikan videonya ada suaranya, atau pakai ${mono(`${config.prefix}sticker`)} untuk stiker biasa.`,
              ]
            : [
                'Maaf kak, video gagal diubah menjadi stiker suara ♡',
                `Detail: ${keep(err.message)}`,
                `Coba video lain yang lebih pendek (maks ${maxSeconds} detik) atau ${mono(`${config.prefix}sticker`)}.`,
              ]
        )
      );
    }
  },
};
