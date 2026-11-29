/**
 * Auto-responder FAQ berbasis kata kunci.
 *
 * Entri disimpan per grup (`group_jid = '*'` berarti berlaku global) dan
 * dicocokkan dengan normalisasi teks (huruf kecil, tanpa tanda baca). Balasan
 * dibatasi 1x per user per grup dalam `config.faq.cooldownMs` agar tidak spam.
 */
const config = require('../config');
const { getDb, normalizeUserJid, addAuditLog } = require('./database');

const lastReply = new Map(); // `${groupJid}:${jid}` -> ts

function normalizeText(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function parseKeywords(rawKeywords) {
  return String(rawKeywords || '')
    .split(/[,|]/)
    .map((k) => normalizeText(k))
    .filter((k) => k.length >= config.faq.minKeywordLength);
}

function addFaq({ groupJid = '*', keywords, answer, createdBy = '' }) {
  const parsed = parseKeywords(keywords);
  const cleanAnswer = String(answer || '').trim();
  if (!parsed.length) return { ok: false, reason: 'keywords_too_short' };
  if (cleanAnswer.length < 3) return { ok: false, reason: 'answer_too_short' };

  const info = getDb().run(
    'INSERT INTO faq_entries (group_jid, keywords, answer, created_by, hits, enabled, created_at) VALUES (?, ?, ?, ?, 0, 1, ?)',
    [groupJid || '*', parsed.join(','), cleanAnswer.slice(0, 800), normalizeUserJid(createdBy), Date.now()]
  );
  addAuditLog({
    level: 'info',
    category: 'faq',
    actorJid: normalizeUserJid(createdBy),
    target: groupJid,
    action: 'faq_added',
    details: { keywords: parsed },
  });
  return { ok: true, id: Number(info?.lastInsertRowid || 0), keywords: parsed };
}

function removeFaq(id) {
  const res = getDb().run('DELETE FROM faq_entries WHERE id = ?', [Number(id)]);
  return { ok: Number(res?.changes || 0) > 0 };
}

function listFaq(groupJid) {
  return getDb().all(
    `SELECT * FROM faq_entries WHERE enabled = 1 AND (group_jid = ? OR group_jid = '*') ORDER BY id ASC`,
    [groupJid || '*']
  );
}

function getFaqStats() {
  const db = getDb();
  const row = db.get('SELECT COUNT(*) AS total, COALESCE(SUM(hits),0) AS hits FROM faq_entries WHERE enabled = 1');
  const top = db.all('SELECT id, keywords, hits FROM faq_entries WHERE enabled = 1 ORDER BY hits DESC LIMIT 5');
  return { total: Number(row?.total || 0), hits: Number(row?.hits || 0), top };
}

/**
 * Cari jawaban FAQ yang cocok untuk sebuah pesan.
 * Skor: keyword lebih panjang & lebih banyak yang cocok = lebih tinggi.
 */
function findAnswer({ groupJid, text }) {
  if (!config.faq.enabled) return null;
  const haystack = normalizeText(text);
  if (!haystack || haystack.length < 3) return null;

  const entries = listFaq(groupJid);
  let best = null;
  for (const entry of entries) {
    const keywords = parseKeywords(entry.keywords);
    let score = 0;
    let hitCount = 0;
    for (const kw of keywords) {
      if (kw && haystack.includes(kw)) {
        score += kw.length;
        hitCount += 1;
      }
    }
    if (hitCount === 0) continue;
    score += hitCount * 5;
    if (!best || score > best.score) best = { entry, score };
  }
  if (!best) return null;

  getDb().run('UPDATE faq_entries SET hits = hits + 1 WHERE id = ?', [best.entry.id]);
  return { id: best.entry.id, answer: best.entry.answer, keywords: best.entry.keywords };
}

function isOnCooldown(groupJid, jid) {
  const key = `${groupJid}:${normalizeUserJid(jid)}`;
  const last = lastReply.get(key) || 0;
  const remaining = config.faq.cooldownMs - (Date.now() - last);
  if (remaining > 0) return { onCooldown: true, remainingMs: remaining };
  lastReply.set(key, Date.now());
  return { onCooldown: false, remainingMs: 0 };
}

function register(helpers = {}) {
  if (typeof helpers.registerHook !== 'function') return;
  helpers.registerHook('onMessagePreCommand', async (ctx) => {
    try {
      if (!config.faq.enabled) return;
      if (!ctx.isGroup) return;
      const body = String(ctx.body || '').trim();
      if (!body) return;
      // Jangan pernah membajak pesan command milik bot
      const prefixes = [config.prefix, '!', '#', '/'].filter(Boolean);
      if (prefixes.some((p) => body.startsWith(p))) return;

      const match = findAnswer({ groupJid: ctx.chatJid, text: body });
      if (!match) return;

      const cd = isOnCooldown(ctx.chatJid, ctx.senderJid);
      if (cd.onCooldown) return;

      await ctx.sock.sendMessage(ctx.chatJid, { text: match.answer }, { quoted: ctx.msg });
      return { stopProcessing: true };
    } catch (err) {
      return undefined;
    }
  });
}

module.exports = {
  register,
  addFaq,
  removeFaq,
  listFaq,
  getFaqStats,
  findAnswer,
  isOnCooldown,
  parseKeywords,
  normalizeText,
};
