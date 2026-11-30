/**
 * Anti-kasar (antitoxic) terintegrasi sistem Warn.
 *
 * Pesan grup dinormalisasi (huruf kecil + konversi leet + hapus pemisah) lalu
 * dicocokkan dengan `toxic_words`. Pelanggaran menghapus pesan (opsional),
 * mencatat `toxic_hits`, dan menambahkan warn otomatis sehingga member bisa
 * terkena auto-mute dari sistem warn yang sudah ada.
 */
const config = require('../config');
const { getDb, normalizeUserJid, addAuditLog, isOwner } = require('./database');
const { addWarning } = require('./warn');
const { applyWarnPenalty } = require('./sanctions');
const { logger } = require('./logger');

const DEFAULT_WORDS = [
  ['anjing', 'medium'],
  ['anjg', 'medium'],
  ['bangsat', 'high'],
  ['bgst', 'medium'],
  ['babi', 'medium'],
  ['kontol', 'high'],
  ['k0nt0l', 'high'],
  ['memek', 'high'],
  ['mmk', 'medium'],
  ['ngentot', 'high'],
  ['ngentd', 'medium'],
  ['pukimak', 'high'],
  ['jancok', 'high'],
  ['jancuk', 'high'],
  ['asu', 'medium'],
  ['goblok', 'medium'],
  ['tolol', 'medium'],
  ['bego', 'low'],
  ['idiot', 'low'],
  ['kampret', 'low'],
  ['setan', 'low'],
  ['bajingan', 'high'],
  ['keparat', 'medium'],
  ['brengsek', 'medium'],
];

const LEET_MAP = {
  '0': 'o',
  '1': 'i',
  '3': 'e',
  '4': 'a',
  '5': 's',
  '7': 't',
  '8': 'b',
  '9': 'g',
  '@': 'a',
  '$': 's',
  '!': 'i',
  '|': 'i',
  '+': 't',
};

function normalizeText(raw) {
  const lower = String(raw || '').toLowerCase();
  let out = '';
  for (const ch of lower) {
    out += LEET_MAP[ch] !== undefined ? LEET_MAP[ch] : ch;
  }
  return out
    .replace(/[^a-z\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function compactText(raw) {
  return normalizeText(raw).replace(/\s+/g, '');
}

function ensureSeedWords() {
  const db = getDb();
  const row = db.get('SELECT COUNT(*) AS total FROM toxic_words');
  if (Number(row?.total || 0) > 0) return { seeded: 0 };
  let seeded = 0;
  db.transaction(() => {
    for (const [word, severity] of DEFAULT_WORDS) {
      db.run(
        'INSERT OR IGNORE INTO toxic_words (word, severity, added_by, enabled, created_at) VALUES (?, ?, ?, 1, ?)',
        [normalizeText(word).replace(/\s+/g, ''), severity, 'system', Date.now()]
      );
      seeded += 1;
    }
    return seeded;
  });
  return { seeded };
}

function getFlag(groupJid, flag) {
  const row = getDb().get('SELECT value FROM group_flags WHERE group_jid = ? AND flag = ?', [groupJid, flag]);
  return row ? Number(row.value) : null;
}

function setFlag(groupJid, flag, value) {
  getDb().run(
    `INSERT INTO group_flags (group_jid, flag, value, updated_at) VALUES (?, ?, ?, ?)
     ON CONFLICT(group_jid, flag) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    [groupJid, flag, value ? 1 : 0, Date.now()]
  );
  return { ok: true, groupJid, flag, value: value ? 1 : 0 };
}

function isEnabledForGroup(groupJid) {
  if (!config.antitoxic.enabled) return false;
  const flag = getFlag(groupJid, 'antitoxic');
  if (flag === null) return config.antitoxic.defaultGroupEnabled;
  return flag === 1;
}

function addWord(word, { severity = 'medium', addedBy = '' } = {}) {
  const clean = normalizeText(word).replace(/\s+/g, '');
  if (clean.length < 2) return { ok: false, reason: 'too_short' };
  try {
    getDb().run(
      'INSERT INTO toxic_words (word, severity, added_by, enabled, created_at) VALUES (?, ?, ?, 1, ?)',
      [clean, severity, normalizeUserJid(addedBy), Date.now()]
    );
  } catch {
    return { ok: false, reason: 'duplicate' };
  }
  return { ok: true, word: clean, severity };
}

function removeWord(word) {
  const clean = normalizeText(word).replace(/\s+/g, '');
  const res = getDb().run('DELETE FROM toxic_words WHERE word = ?', [clean]);
  return { ok: Number(res?.changes || 0) > 0, word: clean };
}

function listWords(limit = 100) {
  return getDb().all('SELECT * FROM toxic_words WHERE enabled = 1 ORDER BY word ASC LIMIT ?', [
    Math.max(1, Number(limit) || 100),
  ]);
}

/** Cari kata kasar di dalam teks. Mengembalikan daftar kata yang cocok. */
function findMatches(rawText) {
  const text = normalizeText(rawText);
  if (!text || text.length < 2) return [];
  const compact = text.replace(/\s+/g, '');
  const words = listWords(500);
  const hits = new Set();

  for (const row of words) {
    const word = String(row.word || '');
    if (!word) continue;
    const boundary = new RegExp(`(^|\\s)${word}(\\s|$)`, 'i');
    if (boundary.test(text) || (word.length >= 4 && compact.includes(word))) {
      hits.add(word);
    }
  }
  return [...hits];
}

function recordHit({ groupJid, jid, words, snippet, action }) {
  getDb().run(
    'INSERT INTO toxic_hits (group_jid, jid, word, snippet, action, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    [groupJid, normalizeUserJid(jid), words.join(','), String(snippet || '').slice(0, config.antitoxic.maxSnippet), action, Date.now()]
  );
}

/**
 * Pindai satu pesan. Tidak menghapus pesan sendiri — pemanggil (hook) yang
 * mengeksekusi penghapusan, agar modul ini mudah diuji.
 */
function scanMessage({ groupJid, jid, body, isAdmin = false, actorIsOwner = false }) {
  if (!isEnabledForGroup(groupJid)) return { violated: false, reason: 'disabled' };
  if (isAdmin || actorIsOwner || isOwner(jid)) return { violated: false, reason: 'privileged' };

  const words = findMatches(body);
  if (!words.length) return { violated: false, reason: 'clean' };

  let warnResult = null;
  let action = 'warn_only';
  if (config.antitoxic.warnPerViolation) {
    warnResult = addWarning({
      groupJid,
      targetJid: jid,
      actorJid: 'system:antitoxic',
      reason: `Kata kasar: ${words.join(', ')}`,
    });
    action = warnResult.action === 'mute' ? 'warn_mute' : 'warn';
  }

  recordHit({ groupJid, jid, words, snippet: body, action });
  addAuditLog({
    level: 'warn',
    category: 'moderation',
    actorJid: 'system:antitoxic',
    target: normalizeUserJid(jid),
    action: 'toxic_message',
    details: { groupJid, words },
  });

  return {
    violated: true,
    words,
    action,
    warn: warnResult,
    shouldDelete: Boolean(config.antitoxic.deleteMessage),
  };
}

function getStats() {
  const db = getDb();
  const words = db.get('SELECT COUNT(*) AS total FROM toxic_words WHERE enabled = 1');
  const hits = db.get('SELECT COUNT(*) AS total FROM toxic_hits');
  const today = db.get('SELECT COUNT(*) AS total FROM toxic_hits WHERE created_at >= ?', [Date.now() - 86400000]);
  const top = db.all(
    `SELECT word, COUNT(*) AS total FROM toxic_hits WHERE created_at >= ? GROUP BY word ORDER BY total DESC LIMIT 5`,
    [Date.now() - 7 * 86400000]
  );
  const recent = db.all(
    `SELECT h.*, COALESCE(u.name,'') AS name FROM toxic_hits h LEFT JOIN users u ON u.jid = h.jid
     ORDER BY h.created_at DESC LIMIT 10`
  );
  return {
    enabled: Boolean(config.antitoxic.enabled),
    words: Number(words?.total || 0),
    hitsTotal: Number(hits?.total || 0),
    hits24h: Number(today?.total || 0),
    topWords: top,
    recent,
  };
}

function register(helpers = {}) {
  ensureSeedWords();

  if (typeof helpers.registerHook === 'function') {
    helpers.registerHook('onMessagePreCommand', async (ctx) => {
      try {
        if (!ctx?.isGroup || !ctx.senderJid || ctx.msg?.key?.fromMe) return;
        if (!isEnabledForGroup(ctx.chatJid)) return;
        const body = String(ctx.body || '').trim();
        if (body.length < 3) return;
        if ([config.prefix, '!', '#', '/'].filter(Boolean).some((p) => body.startsWith(p))) return;

        let adminFlags = null;
        try {
          adminFlags = await helpers.getGroupAdminFlags(ctx.sock, ctx.chatJid, ctx.senderJid);
        } catch {
          adminFlags = null;
        }

        const result = scanMessage({
          groupJid: ctx.chatJid,
          jid: ctx.senderJid,
          body,
          isAdmin: Boolean(adminFlags?.isAdmin),
        });
        if (!result.violated) return;

        if (result.shouldDelete) {
          try {
            await ctx.sock.sendMessage(ctx.chatJid, { delete: ctx.msg.key });
          } catch (err) {
            logger.warn('ANTITOXIC', `Gagal menghapus pesan kasar: ${err.message}`);
          }
        }

        // Ambang kick tercapai → keluarkan member (dengan pengaman owner/admin & fallback mute).
        let penalty = null;
        if (result.warn?.action === 'kick') {
          penalty = await applyWarnPenalty({
            sock: ctx.sock,
            groupJid: ctx.chatJid,
            targetJid: ctx.senderJid,
            warnResult: result.warn,
            actorJid: 'system:antitoxic',
          });
        }

        const warnLine = result.warn
          ? penalty?.kicked
            ? `Batas peringatan tercapai (${result.warn.count}x) — kamu dikeluarkan dari grup.`
            : `Peringatan: ${result.warn.count}/${config.warn.muteThreshold}${
                result.action === 'warn_mute' || penalty?.muted ? ' — kamu dibisukan sementara' : ''
              }`
          : 'Pesan berisi kata tidak pantas.';
        await ctx.sock
          .sendMessage(
            ctx.chatJid,
            {
              text: `⚠️ *Filter Kata Kasar*\n${warnLine}\nMari jaga chat tetap ramah ya ♡`,
              mentions: [ctx.senderJid],
            },
            { quoted: ctx.msg }
          )
          .catch(() => {});

        return { stopProcessing: true };
      } catch (err) {
        logger.warn('ANTITOXIC', `Hook anti-kasar gagal: ${err.message}`);
        return undefined;
      }
    });
  }

  logger.info('MODERATION', 'Filter anti-kasar aktif (terintegrasi warn & auto-mute)');
}

module.exports = {
  register,
  normalizeText,
  findMatches,
  scanMessage,
  getStats,
  addWord,
  removeWord,
  listWords,
  setFlag,
  getFlag,
  isEnabledForGroup,
  ensureSeedWords,
  DEFAULT_WORDS,
};
