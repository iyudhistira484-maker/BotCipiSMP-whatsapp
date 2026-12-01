const config = require('../../config');
const {
  extractTargetMedia,
  downloadMediaBuffer,
  videoToSoundSticker,
} = require('../../lib/sticker');
const { sendSoundSticker } = require('../../lib/wa-sound-sticker');
const { renderBox, formatError, mono, keep } = require('../../lib/smallcaps');
const { logger } = require('../../lib/logger');

/**
 * .stickeraudio — video bersuara menjadi SATU stiker bersuara.
 *
 * Stiker dikirim sebagai sound sticker WhatsApp: stiker animasi WebP dengan
 * audio Opus di dalam pesan yang sama (`stickerMessage.audioMessage`), jadi
 * muncul ikon speaker di pojok stiker dan ketukannya memutar suara asli video.
 *
 * Kalau upload/encode gagal (mis. server menolak atau socket tanpa upload),
 * bot otomatis mundur ke mode dua pesan: stiker + voice note yang di-reply.
 */
module.exports = {
  name: 'stickeraudio',
  alias: ['saudio', 'stikersuara', 'stickersuara', 'sa'],
  category: 'tools',
  description: 'Ubah video bersuara menjadi stiker bersuara (ikon speaker, suara asli video)',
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
          `Hasilnya stiker bergambar dengan ikon speaker di pojok — ketuk untuk memutar suaranya.`,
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
    const wantSplit = args.some((a) => ['pisah', 'split', 'ptt'].includes(a.toLowerCase()));
    const maxSeconds = Number(config.sticker?.maxVideoSeconds || 7);

    let packName = config.sticker.packName || config.botName;
    let author = config.sticker.author || pushName || config.ownerName;

    const cleanMetaText = text
      .replace(/\b(crop|full|pisah|split|ptt)\b/gi, '')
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
      const { sticker, audio, seconds } = await videoToSoundSticker(mediaBuf, {
        crop: wantCrop,
        packName,
        author,
        maxSeconds,
      });

      let mode = 'sound-sticker';
      if (wantSplit) {
        mode = 'split';
      } else {
        try {
          await sendSoundSticker(sock, chatJid, {
            sticker,
            audio,
            seconds,
            quoted: msg,
          });
        } catch (err) {
          logger.warn(
            'CMD:STICKERAUDIO',
            `Stiker bersuara satu pesan gagal (${err.message}), memakai mode stiker + voice note`
          );
          mode = 'split';
        }
      }

      if (mode === 'split') {
        const sentSticker = await sock.sendMessage(chatJid, { sticker }, { quoted: msg });
        const audioPayload = {
          audio,
          mimetype: 'audio/ogg; codecs=opus',
          ptt: true,
          seconds,
        };
        try {
          await sock.sendMessage(chatJid, audioPayload, { quoted: sentSticker || msg });
        } catch (audioErr) {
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
      }

      if (tooLong) {
        await ctx.reply(
          renderBox('ꜱᴛɪᴋᴇʀ ꜱᴜᴀʀᴀ ᴅɪᴋɪʀɪᴍ', [
            `✦ Video dipotong ke ${keep(`${seconds} detik pertama`)}`,
            mode === 'sound-sticker'
              ? '✦ Ketuk ikon speaker di pojok stiker untuk memutar suaranya ♡'
              : '✦ Ketuk voice note di bawah stiker untuk memutar suaranya ♡',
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
                `Pastikan videonya ada suaranya, atau pakai ${mono(`${p}sticker`)} untuk stiker biasa.`,
              ]
            : [
                'Maaf kak, video gagal diubah menjadi stiker suara ♡',
                `Detail: ${keep(err.message)}`,
                `Coba video lain yang lebih pendek (maks ${maxSeconds} detik), atau ${mono(`${p}sa pisah`)} untuk mode stiker + voice note.`,
              ]
        )
      );
    }
  },
};
