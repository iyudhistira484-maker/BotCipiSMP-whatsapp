/**
 * AI Tools: terjemahan (`.tr`) & OCR gambar (`.ocr`).
 *
 * Mendukung provider yang sama dengan `.ai` (gemini / openai / groq / openrouter).
 * OCR membutuhkan model vision — Gemini memakai `inline_data`, provider
 * kompatibel OpenAI memakai `image_url` data URI.
 */
const config = require('../config');
const { fetchJson } = require('./api');
const { logger } = require('./logger');

const LANG_ALIASES = {
  id: 'Indonesia',
  indo: 'Indonesia',
  en: 'Inggris',
  eng: 'Inggris',
  jp: 'Jepang',
  ja: 'Jepang',
  kr: 'Korea',
  ko: 'Korea',
  cn: 'Mandarin',
  zh: 'Mandarin',
  ar: 'Arab',
  es: 'Spanyol',
  fr: 'Prancis',
  de: 'Jerman',
  ru: 'Rusia',
  jv: 'Jawa',
  su: 'Sunda',
  th: 'Thailand',
  vi: 'Vietnam',
  ms: 'Melayu',
};

function getAiToolsStatus() {
  return {
    enabled: Boolean(config.aiTools.enabled),
    provider: config.ai.provider || 'gemini',
    model: config.ai.model || 'gemini-2.0-flash',
    hasKey: Boolean((config.ai.apiKey || '').trim()),
    // Kuota harian mengikuti tabel limits (dipakai `.tr` & `.ocr`)
    dailyLimit: {
      free: Number(config.limits?.free?.ai_tools || 20),
      premium: Number(config.limits?.premium?.ai_tools || 150),
    },
    supportsOcr: ['gemini', 'openai', 'openrouter'].includes(String(config.ai.provider || 'gemini').toLowerCase()),
  };
}

function normalizeLanguage(raw) {
  const key = String(raw || '').toLowerCase().trim();
  if (!key) return null;
  return LANG_ALIASES[key] || (key.length <= 20 ? key : null);
}

function buildProviderRequest({ prompt, image = null, apiKey: apiKeyOverride = '' }) {
  const provider = String(config.ai.provider || 'gemini').toLowerCase();
  const apiKey = String(apiKeyOverride || config.ai.apiKey || '').trim();
  const model = config.ai.model || 'gemini-2.0-flash';
  const timeoutMs = config.aiTools.timeoutMs;

  if (provider === 'gemini') {
    const base = config.ai.baseUrl || 'https://generativelanguage.googleapis.com/v1beta';
    const parts = [];
    if (image) {
      parts.push({ inline_data: { mime_type: image.mime, data: image.base64 } });
    }
    parts.push({ text: prompt });
    return {
      provider,
      url: `${base}/models/${encodeURIComponent(model)}:generateContent`,
      options: {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
        body: JSON.stringify({
          contents: [{ role: 'user', parts }],
          generationConfig: { temperature: 0.2, maxOutputTokens: 1200 },
        }),
      },
      timeoutMs,
      parse: (data) => (data?.candidates?.[0]?.content?.parts || []).map((p) => p.text || '').join('').trim(),
    };
  }

  const presets = {
    openai: { url: 'https://api.openai.com/v1/chat/completions', defaultModel: 'gpt-4o-mini' },
    groq: { url: 'https://api.groq.com/openai/v1/chat/completions', defaultModel: 'llama-3.3-70b-versatile' },
    openrouter: { url: 'https://openrouter.ai/api/v1/chat/completions', defaultModel: 'openai/gpt-4o-mini' },
  };
  const preset = presets[provider] || presets.openai;
  const endpoint = config.ai.baseUrl ? `${config.ai.baseUrl}/chat/completions` : preset.url;
  const useModel = !config.ai.model || (provider !== 'gemini' && String(config.ai.model).startsWith('gemini')) ? preset.defaultModel : config.ai.model;

  const content = image
    ? [
        { type: 'text', text: prompt },
        { type: 'image_url', image_url: { url: `data:${image.mime};base64,${image.base64}` } },
      ]
    : prompt;

  const headers = { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` };
  if (provider === 'openrouter') {
    headers['HTTP-Referer'] = config.links?.website || 'https://cipismp.my.id';
    headers['X-Title'] = config.botName;
  }

  return {
    provider,
    url: endpoint,
    options: {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model: useModel,
        messages: [{ role: 'user', content }],
        temperature: 0.2,
        max_tokens: 1200,
      }),
    },
    timeoutMs,
    parse: (data) => String(data?.choices?.[0]?.message?.content || '').trim(),
  };
}

async function callAi({ prompt, image = null, fetchImpl = null, apiKey: apiKeyOverride = '' }) {
  if (!config.aiTools.enabled) return { ok: false, reason: 'disabled' };
  const apiKey = String(apiKeyOverride || config.ai.apiKey || '').trim();
  if (!apiKey) {
    return {
      ok: false,
      reason: 'missing_key',
      message: 'AI_API_KEY belum diisi di .env — fitur AI belum bisa dipakai.',
    };
  }

  const request = buildProviderRequest({ prompt, image, apiKey });
  const httpFetch = fetchImpl || ((url, opts, timeout) => fetchJson(url, opts, timeout));
  try {
    const data = await httpFetch(request.url, request.options, request.timeoutMs);
    const text = request.parse(data);
    if (!text) return { ok: false, reason: 'empty_response' };
    return { ok: true, text, provider: request.provider };
  } catch (err) {
    logger.warn('AI-TOOLS', `Permintaan AI gagal: ${err.message}`);
    return { ok: false, reason: 'api_error', message: err.message };
  }
}

async function translateText({ text, targetLang = 'en', fetchImpl = null, apiKey = '' }) {
  const clean = String(text || '').trim().slice(0, 1500);
  if (!clean) return { ok: false, reason: 'empty_text' };
  const lang = normalizeLanguage(targetLang) || 'Inggris';
  const prompt = [
    `Terjemahkan teks berikut ke bahasa ${lang}.`,
    'Balas HANYA dengan hasil terjemahan, tanpa penjelasan atau tanda kutip.',
    'Pertahankan nama, angka, dan istilah Minecraft apa adanya.',
    '',
    clean,
  ].join('\n');

  const res = await callAi({ prompt, fetchImpl, apiKey });
  if (!res.ok) return res;
  return { ...res, targetLang: lang };
}

async function ocrImage({ buffer, mime = 'image/jpeg', fetchImpl = null, apiKey = '' }) {
  if (!Buffer.isBuffer(buffer) || !buffer.length) return { ok: false, reason: 'empty_image' };
  if (buffer.length > config.aiTools.maxOcrBytes) return { ok: false, reason: 'image_too_large' };

  const status = getAiToolsStatus();
  if (!status.supportsOcr) {
    return { ok: false, reason: 'unsupported_provider', message: `Provider ${status.provider} belum mendukung OCR gambar.` };
  }

  const prompt = [
    'Ekstrak seluruh teks yang terlihat pada gambar ini.',
    'Pertahankan urutan baris, angka, dan tanda baca. Jika tidak ada teks, balas "Tidak ada teks terdeteksi".',
  ].join('\n');

  const res = await callAi({
    prompt,
    image: { mime, base64: buffer.toString('base64') },
    fetchImpl,
    apiKey,
  });
  if (!res.ok) return res;
  return { ...res, mime };
}

module.exports = {
  LANG_ALIASES,
  getAiToolsStatus,
  normalizeLanguage,
  buildProviderRequest,
  callAi,
  translateText,
  ocrImage,
};
