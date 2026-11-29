const config = require('../../config');
const { translateText, normalizeLanguage, getAiToolsStatus } = require('../../lib/ai-tools');
const { getDailyLimitStatus, consumeDailyLimit } = require('../../lib/limits');
const { renderBox, formatSuccess, formatError, mono } = require('../../lib/smallcaps');

const LANG_HINTS = 'id, en, jp, kr, cn, ar, es, fr, de, ru, jv, su, th, vi, ms';

module.exports = {
  name: 'tr',
  alias: ['translate', 'terjemah', 'artikan'],
  category: 'tools',
  description: 'Terjemahkan teks / pesan yang dibalas ke bahasa lain via AI',
  cooldown: 5,
  groupOnly: false,
  adminOnly: false,
  ownerOnly: false,
  premiumOnly: false,

  async execute(ctx) {
    const { senderJid, args, quotedMessage, prefix } = ctx;
    const p = prefix || config.prefix;
    const status = getAiToolsStatus();

    if (!status.enabled) {
      await ctx.reply(formatError('Fitur Nonaktif', ['AI Tools sedang dimatikan Owner.']));
      return;
    }
    if (!status.hasKey) {
      await ctx.reply(
        formatError('AI Belum Dikonfigurasi', [
          'Owner belum mengisi `AI_API_KEY` di .env, jadi fitur terjemahan belum bisa dipakai.',
        ])
      );
      return;
    }

    const quotedText =
      quotedMessage?.conversation ||
      quotedMessage?.extendedTextMessage?.text ||
      quotedMessage?.imageMessage?.caption ||
      '';
    const first = String(args[0] || '');
    const looksLikeLang = Boolean(normalizeLanguage(first)) && first.length <= 5;
    const targetLang = looksLikeLang ? first : 'en';
    const inlineText = (looksLikeLang ? args.slice(1).join(' ') : args.join(' ')).trim();
    const text = (quotedText || inlineText).trim();

    if (!text) {
      await ctx.reply(
        renderBox('ᴛᴇʀᴊᴇᴍᴀʜ ᴛᴇᴋꜱ', [
          `Balas pesan lalu ketik ${mono(`${p}tr <bahasa>`)}`,
          `Atau: ${mono(`${p}tr en halo dunia`)}`,
          '',
          `Bahasa didukung: ${LANG_HINTS}`,
          `Sisa limit hari ini: ${getDailyLimitStatus(senderJid, 'ai_tools').isUnlimited ? '∞' : getDailyLimitStatus(senderJid, 'ai_tools').remaining}`,
        ])
      );
      return;
    }

    const limitCheck = getDailyLimitStatus(senderJid, 'ai_tools');
    if (!limitCheck.allowed) {
      await ctx.reply(
        formatError('Limit Terjemahan Habis', [
          `Kuota harian ${limitCheck.max}x sudah terpakai semua.`,
          'Reset otomatis pukul 00:00 WIB, atau upgrade Sakura VIP untuk kuota lebih besar.',
        ])
      );
      return;
    }

    const res = await translateText({ text, targetLang });
    if (!res.ok) {
      await ctx.reply(formatError('Gagal Menerjemahkan', [res.message || 'Coba lagi beberapa saat ya ♡']));
      return;
    }

    consumeDailyLimit(senderJid, 'ai_tools', 1);
    await ctx.reply(
      formatSuccess(`Terjemahan (${res.targetLang})`, [
        res.text.slice(0, 1200),
        '',
        `Provider: ${res.provider} · sisa limit: ${getDailyLimitStatus(senderJid, 'ai_tools').remaining}`,
      ])
    );
  },
};
