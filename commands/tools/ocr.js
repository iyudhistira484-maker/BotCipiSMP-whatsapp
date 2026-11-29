const config = require('../../config');
const { ocrImage, getAiToolsStatus } = require('../../lib/ai-tools');
const { extractTargetMedia, downloadMediaBuffer } = require('../../lib/sticker');
const { getDailyLimitStatus, consumeDailyLimit } = require('../../lib/limits');
const { renderBox, formatSuccess, formatError, mono } = require('../../lib/smallcaps');

module.exports = {
  name: 'ocr',
  alias: ['bacateks', 'textscan', 'baca'],
  category: 'tools',
  description: 'Baca teks dari gambar (screenshot, struk, kode server) via AI',
  cooldown: 6,
  groupOnly: false,
  adminOnly: false,
  ownerOnly: false,
  premiumOnly: false,

  async execute(ctx) {
    const { sock, msg, senderJid, quotedMessage, contextInfo, prefix } = ctx;
    const p = prefix || config.prefix;
    const status = getAiToolsStatus();

    if (!status.enabled) {
      await ctx.reply(formatError('Fitur Nonaktif', ['AI Tools sedang dimatikan Owner.']));
      return;
    }
    if (!status.hasKey) {
      await ctx.reply(
        formatError('AI Belum Dikonfigurasi', ['Owner belum mengisi `AI_API_KEY` di .env, jadi OCR belum bisa dipakai.'])
      );
      return;
    }
    if (!status.supportsOcr) {
      await ctx.reply(
        formatError('Provider Tidak Mendukung OCR', [
          `Provider saat ini (${status.provider}) belum mendukung analisis gambar.`,
          'Gunakan provider gemini / openai / openrouter.',
        ])
      );
      return;
    }

    const media = extractTargetMedia(msg, quotedMessage, contextInfo);
    if (!media || media.kind !== 'image') {
      await ctx.reply(
        renderBox('ʙᴀᴄᴀ ᴛᴇᴋꜱ ᴅᴀʀɪ ɢᴀᴍʙᴀʀ', [
          `Kirim foto dengan caption ${mono(`${p}ocr`)} atau balas fotonya dengan ${mono(`${p}ocr`)}.`,
          '',
          'Cocok untuk screenshot harga, struk, atau kode server.',
        ])
      );
      return;
    }

    const limitCheck = getDailyLimitStatus(senderJid, 'ai_tools');
    if (!limitCheck.allowed) {
      await ctx.reply(
        formatError('Limit OCR Habis', [`Kuota harian ${limitCheck.max}x sudah terpakai. Reset 00:00 WIB.`])
      );
      return;
    }

    let buffer;
    try {
      buffer = await downloadMediaBuffer(sock, media);
    } catch (err) {
      await ctx.reply(formatError('Gagal Mengunduh Gambar', [err.message || 'Coba kirim ulang fotonya ya ♡']));
      return;
    }

    const res = await ocrImage({ buffer, mime: media.mime });
    if (!res.ok) {
      const messageMap = {
        image_too_large: 'Gambar terlalu besar, coba kompres dulu.',
        unsupported_provider: res.message,
      };
      await ctx.reply(formatError('OCR Gagal', [messageMap[res.reason] || res.message || 'Coba lagi nanti ya ♡']));
      return;
    }

    consumeDailyLimit(senderJid, 'ai_tools', 1);
    await ctx.reply(
      formatSuccess('Teks Terdeteksi', [
        res.text.slice(0, 1500),
        '',
        `Provider: ${res.provider} · sisa limit: ${getDailyLimitStatus(senderJid, 'ai_tools').remaining}`,
      ])
    );
  },
};
