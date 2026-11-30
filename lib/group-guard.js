const config = require('../config');
const { scanMessageLinks, inspectUrl } = require('./link-scanner');
const {
  getDb,
  ensureGroup,
  ensureUser,
  registerLidMapping,
  normalizeUserJid,
  extractPhoneFromJid,
  formatMentionTag,
  isOwner,
  addAuditLog,
  getUserAfk,
  clearUserAfk,
} = require('./database');
const { renderWelcomeLeaveCard } = require('./card');
const { unwrapMessageContent } = require('./buttons');
const { renderBox, formatError, boldSans, keep, mono, DIVIDER } = require('./smallcaps');
const { logger, formatUptime } = require('./logger');
const { addWarning } = require('./warn');
const { applyWarnPenalty } = require('./sanctions');

// Penyimpanan memori ringan untuk deteksi anti-spam, cache invite, AFK debounce, & akurasi jumlah member grup
const spamTracker = new Map();
const warnDebounce = new Map();
const afkNotifyDebounce = new Map();
const ownInviteCache = new Map();
const lastGroupCountCache = new Map();

setInterval(() => {
  const now = Date.now();
  for (const [k, v] of spamTracker.entries()) {
    if (now - v.lastSeen > 30000) spamTracker.delete(k);
  }
  for (const [k, ts] of warnDebounce.entries()) {
    if (now - ts > 30000) warnDebounce.delete(k);
  }
  for (const [k, ts] of afkNotifyDebounce.entries()) {
    if (now - ts > 30000) afkNotifyDebounce.delete(k);
  }
  for (const [k, item] of ownInviteCache.entries()) {
    if (item.expiresAt <= now) ownInviteCache.delete(k);
  }
}, 60 * 1000).unref();

const WA_GROUP_INVITE_REGEX = /chat\.whatsapp\.com\/([A-Za-z0-9_-]{16,40})/i;
const GENERIC_LINK_GLOBAL_REGEX =
  /(?:https?:\/\/[^\s]+|www\.[^\s]+|\b(?:chat\.whatsapp\.com|t\.me|telegram\.me|discord\.gg|bit\.ly|tinyurl\.com)\/[^\s]+)/gi;

// Daftar command downloader resmi beserta domain media yang diizinkan melewati Antilink
const DOWNLOADER_COMMAND_TRIGGERS = new Set([
  'tiktok',
  'tt',
  'ttdl',
  'ig',
  'igdl',
  'instagram',
  'reels',
  'yt',
  'ytmp4',
  'ytmp3',
  'youtube',
  'ytdl',
  'dl',
  'download',
  'unduh',
]);

const DOWNLOADER_MEDIA_HOSTS = [
  'tiktok.com',
  'douyin.com',
  'instagram.com',
  'instagr.am',
  'youtube.com',
  'youtu.be',
];

function isDownloaderCommandInvocation(rawText = '') {
  const trimmed = String(rawText || '').trim();
  const activePrefix = config.prefix || '.';
  if (!trimmed.startsWith(activePrefix)) return false;

  const withoutPrefix = trimmed.slice(activePrefix.length).trim();
  if (!withoutPrefix) return false;

  const cmdToken = (withoutPrefix.split(/\s+/)[0] || '').toLowerCase();
  return DOWNLOADER_COMMAND_TRIGGERS.has(cmdToken);
}

function isAllowedDownloaderHost(rawUrl = '') {
  const cleaned = String(rawUrl || '').trim().replace(/[.,!?;:)\]>]+$/, '');
  if (!cleaned) return false;
  try {
    const withProto = /^https?:\/\//i.test(cleaned) ? cleaned : `https://${cleaned}`;
    const parsed = new URL(withProto);
    const host = (parsed.hostname || '').toLowerCase();
    if (!host) return false;
    return DOWNLOADER_MEDIA_HOSTS.some((root) => host === root || host.endsWith(`.${root}`));
  } catch {
    return false;
  }
}

/**
 * Ambil kode invite grup ini sendiri agar tidak terkena false-positive antilink
 */
async function getOwnGroupInviteCode(sock, groupJid, isBotAdmin) {
  if (!isBotAdmin || typeof sock?.groupInviteCode !== 'function') return null;
  const cached = ownInviteCache.get(groupJid);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.code;
  }
  try {
    const code = await sock.groupInviteCode(groupJid);
    ownInviteCache.set(groupJid, {
      code: code || null,
      expiresAt: Date.now() + 10 * 60 * 1000,
    });
    return code || null;
  } catch {
    return null;
  }
}

/**
 * Cek apakah teks mengandung tautan terlarang di grup yang mengaktifkan antilink.
 * Memeriksa SELURUH URL dalam pesan: mengizinkan link TikTok/IG/YouTube saat member
 * memakai command downloader (.tt/.ig/.yt/.dl), tetapi tetap menangkap penyelundupan link lain!
 */
async function detectDisallowedLink(sock, groupJid, text, isBotAdmin, opts = {}) {
  if (!text) return null;
  const matches = String(text).match(GENERIC_LINK_GLOBAL_REGEX);
  if (!matches || matches.length === 0) return null;

  const allowDownloaderCmd = opts.allowDownloaderCmd !== false;
  const isDlCmd = allowDownloaderCmd && isDownloaderCommandInvocation(text);

  // Izinkan tautan resmi komunitas yang diatur di config.js
  const officialUrls = [
    config.links.discord,
    config.links.waGroup,
    config.links.website,
    config.minecraft.host,
  ]
    .filter(Boolean)
    .map((u) => u.toLowerCase());

  for (const foundUrl of matches) {
    const lower = foundUrl.toLowerCase();

    const isOfficial = officialUrls.some(
      (official) => official && lower.includes(official.replace(/^https?:\/\//, ''))
    );
    if (isOfficial) continue;

    // Jika pesan adalah command downloader (.tt/.ig/.yt/.dl) dengan URL platform resmi, izinkan!
    if (isDlCmd && isAllowedDownloaderHost(foundUrl)) {
      continue;
    }

    // Izinkan link invite grup itu sendiri bila bot adalah admin
    const waMatch = WA_GROUP_INVITE_REGEX.exec(foundUrl);
    if (waMatch) {
      const ownCode = await getOwnGroupInviteCode(sock, groupJid, isBotAdmin);
      if (ownCode && waMatch[1] === ownCode) {
        continue;
      }
      return { type: 'wa_invite', url: foundUrl };
    }

    // Pemindai tautan penipuan (shortlink/judi/phishing/IP literal/punycode)
    if (opts.scamScan !== false && config.antiscam.enabled) {
      const verdict = inspectUrl(foundUrl);
      if (verdict.verdict === 'block') {
        return { type: 'scam_link', url: foundUrl, reason: verdict.reason, code: verdict.code };
      }
      if (verdict.verdict === 'resolve' && config.antiscam.resolveShortlinks) {
        const scan = await scanMessageLinks(foundUrl, { resolve: true }).catch(() => null);
        if (scan?.blocked) {
          return { type: 'scam_link', url: foundUrl, finalUrl: scan.finalUrl, reason: scan.reason, code: scan.code };
        }
      }
    }

    return { type: 'external_link', url: foundUrl };
  }

  return null;
}

/**
 * Terapkan sanksi anti-spam (dipakai handleGroupGuard, juga diuji otomatis).
 *
 * Kenapa dipisah: sebelumnya anti-spam hanya menghapus pesan + kirim teks,
 * TIDAK masuk sistem warn — jadi pelaku spam tidak pernah kena mute/kick,
 * berbeda dengan antilink & filter kata kasar.
 *
 * Perilaku sekarang:
 *   1. Pesan spam langsung dihapus (bila bot Admin grup).
 *   2. Pelanggaran dicatat sebagai warn (dengan debounce agar 30 pesan beruntun
 *      tidak menghasilkan 30 warn sekaligus), sehingga ambang mute/kick berlaku.
 *   3. Saat ambang kick tercapai → eksekusi lewat lib/sanctions.js
 *      (owner/admin grup tetap aman, gagal kick → mute).
 *
 * @returns {Promise<{deleted:boolean, warned:boolean, count:number, action:string, muted:boolean, kicked:boolean, debounced:boolean}>}
 */
async function punishSpamViolation({
  sock,
  msg,
  chatJid,
  senderJid,
  senderNumber = '',
  reason = 'burst_flood',
  isBotAdmin = false,
  debounce = true,
}) {
  const result = {
    deleted: false,
    warned: false,
    count: 0,
    action: 'none',
    muted: false,
    kicked: false,
    debounced: false,
  };

  // 1. Hapus pesan spam.
  if (isBotAdmin) {
    try {
      await sock.sendMessage(chatJid, { delete: msg.key });
      result.deleted = true;
    } catch (err) {
      logger.warn('ANTISPAM', `Gagal menghapus pesan spam: ${err.message}`);
    }
  }

  const warnKey = `spam:${chatJid}:${senderJid}`;
  const now = Date.now();
  const cooldownMs = Number(config.moderation?.warnCooldownMs || 15000);
  const lastWarnAt = Number(warnDebounce.get(warnKey) || 0);
  const inCooldown = debounce && now - lastWarnAt < cooldownMs;

  if (inCooldown) {
    // Masih dalam jendela jeda: pesan tetap dihapus, tapi warn tidak ditambah.
    result.debounced = true;
    result.count = Number(getActiveWarnCountSafe(chatJid, senderJid));
    return result;
  }
  warnDebounce.set(warnKey, now);

  // 2. Catat warn (bisa dimatikan lewat ANTISPAM_WARN=false) lalu jalankan konsekuensinya.
  if (config.moderation?.antispamWarn !== false) {
    const reasonText =
      reason === 'duplicate_flood' ? 'Spam: pesan identik berulang' : 'Spam: banjir pesan beruntun';
    const warnResult = addWarning({
      groupJid: chatJid,
      targetJid: senderJid,
      actorJid: 'system:antispam',
      reason: `${reasonText} (${reason})`,
    });
    result.warned = true;
    result.count = Number(warnResult?.count || 0);
    result.action = String(warnResult?.action || 'none');

    if (warnResult?.action === 'kick') {
      const penalty = await applyWarnPenalty({
        sock,
        groupJid: chatJid,
        targetJid: senderJid,
        warnResult,
        actorJid: 'system:antispam',
      });
      result.kicked = Boolean(penalty?.kicked);
      result.muted = Boolean(penalty?.muted);
    }
  } else {
    result.count = Number(getActiveWarnCountSafe(chatJid, senderJid));
  }

  // 3. Beri tahu member dengan status hukuman yang jujur.
  const tag = senderJid
    ? formatMentionTag(senderJid)
    : senderNumber
      ? `@${senderNumber}`
      : 'kak';
  const lines = [];
  if (result.kicked) {
    lines.push(`${tag} dikeluarkan dari grup karena spam berulang (${result.count}x peringatan).`);
  } else if (result.action === 'mute' || result.muted) {
    lines.push(`${tag} dibisukan ${config.warn.muteHours} jam karena spam berulang.`);
    lines.push(`Peringatan: ${result.count}/${config.warn.muteThreshold}`);
  } else if (result.warned) {
    lines.push(`Pelan-pelan ngetiknya ya ${tag}! Jangan spam supaya grup tetap nyaman.`);
    lines.push(`Peringatan: ${result.count}/${config.warn.muteThreshold}`);
  } else {
    lines.push(`Pelan-pelan ngetiknya ya ${tag}! Jangan spam supaya grup tetap nyaman.`);
  }
  if (!isBotAdmin) lines.push('Catatan: jadikan bot Admin agar pesan spam bisa dihapus otomatis.');

  try {
    await sock.sendMessage(chatJid, {
      text: formatError('Anti-Spam Aktif', lines.filter(Boolean)),
      mentions: senderJid ? [senderJid] : [],
    });
  } catch (err) {
    logger.warn('ANTISPAM', `Gagal mengirim peringatan anti-spam: ${err.message}`);
  }

  addAuditLog({
    level: 'warn',
    category: 'moderation',
    actorJid: 'system:antispam',
    target: normalizeUserJid(String(senderJid || '')),
    action: 'antispam_triggered',
    details: {
      groupJid: chatJid,
      reason,
      deleted: result.deleted,
      warnings: result.count,
      action: result.action,
      kicked: result.kicked,
      muted: result.muted,
    },
  });

  return result;
}

/** Hitung warn aktif tanpa melempar error bila DB bermasalah. */
function getActiveWarnCountSafe(groupJid, targetJid) {
  try {
    const row = getDb().get(
      'SELECT COUNT(*) AS total FROM warnings WHERE group_jid = ? AND target_jid = ? AND active = 1',
      [groupJid, normalizeUserJid(String(targetJid || ''))]
    );
    return Number(row?.total || 0);
  } catch {
    return 0;
  }
}

/**
 * Deteksi banjir pesan / spam beruntun oleh satu member di grup
 */
function detectSpamBurst(groupJid, senderJid, body) {
  const trimmed = String(body || '').trim();
  const activePrefix = config.prefix || '.';

  // Jangan hitung penggunaan command bot atau pesan kosong/stiker biasa sebagai banjir teks
  // (command sudah dijaga oleh sistem cooldown & rate-limit per fitur)
  if (!trimmed || trimmed.startsWith(activePrefix)) {
    return null;
  }

  const now = Date.now();
  const windowMs = Number(config.moderation?.spamWindowMs || 6000);
  const maxMessages = Number(config.moderation?.spamMaxMessages || 10);
  const dupMax = Number(config.moderation?.spamDuplicateMax || 5);

  const key = `${groupJid}:${senderJid}`;
  const state = spamTracker.get(key) || {
    timestamps: [],
    lastText: '',
    dupCount: 0,
    lastSeen: now,
  };

  state.timestamps = state.timestamps.filter((t) => now - t < windowMs);
  state.timestamps.push(now);

  const normalizedText = trimmed.toLowerCase();
  if (normalizedText && normalizedText === state.lastText && now - state.lastSeen < 10000) {
    state.dupCount += 1;
  } else {
    state.lastText = normalizedText;
    state.dupCount = 1;
  }
  state.lastSeen = now;
  spamTracker.set(key, state);

  if (state.timestamps.length > maxMessages) {
    return 'burst_flood';
  }
  // Abaikan balasan singkat wajar ("ok", "ya", "iya", "wkwk", "haha") agar tidak dianggap spam
  if (normalizedText.length >= 6 && state.dupCount >= dupMax) {
    return 'duplicate_flood';
  }
  return null;
}

const AFK_CMD_TRIGGERS = new Set(['afk', 'izin', 'istirahat']);

function isRealChatActivity(msg, body = '') {
  if (String(body || '').trim()) return true;
  const inner = unwrapMessageContent(msg?.message);
  if (!inner) return false;
  return Boolean(
    inner.imageMessage ||
      inner.videoMessage ||
      inner.stickerMessage ||
      inner.audioMessage ||
      inner.documentMessage
  );
}

function isInvokingAfkCommand(body = '') {
  const trimmed = String(body || '').trim();
  const activePrefix = config.prefix || '.';
  if (!trimmed.startsWith(activePrefix)) return false;
  const cmd = (trimmed.slice(activePrefix.length).trim().split(/\s+/)[0] || '').toLowerCase();
  return AFK_CMD_TRIGGERS.has(cmd);
}

async function handleGroupAfkActivity({
  sock,
  msg,
  chatJid,
  senderJid,
  pushName,
  body,
  mentionedJids = [],
  quotedSenderJid = null,
}) {
  if (!isRealChatActivity(msg, body)) return;

  const trimmed = String(body || '').trim();
  // Jangan anggap balasan otomatis bot pada nomor Owner sebagai chat kembali dari AFK
  if (msg?.key?.fromMe && /^(?:💤|👋|🌸|✅|⚠️|❌|╭─)/.test(trimmed)) {
    return;
  }

  const normSender = normalizeUserJid(senderJid);
  if (!normSender) return;

  // 1. Jika pengirim sebelumnya sedang AFK dan mengirim pesan baru (selain command .afk), cabut AFK otomatis!
  if (!isInvokingAfkCommand(trimmed)) {
    const myAfk = getUserAfk(normSender);
    if (myAfk) {
      clearUserAfk(normSender);
      const elapsedStr = formatUptime(Math.max(1000, Date.now() - myAfk.since));
      const senderTag = formatMentionTag(normSender, pushName || myAfk.name);
      try {
        await sock.sendMessage(
          chatJid,
          {
            text: `👋 Selamat datang kembali ${senderTag}! Status AFK dicabut setelah *${elapsedStr}*.`,
            mentions: [normSender],
          },
          { quoted: msg }
        );
      } catch (err) {
        logger.warn('AFK', `Gagal mengirim sambutan kembali AFK: ${err.message}`);
      }
    }
  }

  // 2. Cek apakah pesan ini me-mention atau me-reply member lain yang sedang AFK
  const candidateTargets = new Set();
  if (quotedSenderJid) {
    const normQuoted = normalizeUserJid(quotedSenderJid);
    if (normQuoted && normQuoted !== normSender) candidateTargets.add(normQuoted);
  }
  if (Array.isArray(mentionedJids)) {
    for (const m of mentionedJids) {
      const normM = normalizeUserJid(m);
      if (normM && normM !== normSender) candidateTargets.add(normM);
    }
  }

  if (candidateTargets.size === 0) return;

  const now = Date.now();
  const afkEntries = [];
  const notifyMentions = [];

  for (const targetJid of candidateTargets) {
    const afkInfo = getUserAfk(targetJid);
    if (!afkInfo) continue;

    const debounceKey = `${chatJid}:${targetJid}`;
    const lastNotified = afkNotifyDebounce.get(debounceKey) || 0;
    if (now - lastNotified < 15000) continue;

    afkNotifyDebounce.set(debounceKey, now);
    afkEntries.push(afkInfo);
    notifyMentions.push(targetJid);
  }

  if (afkEntries.length === 0) return;

  const lines = [`💤 *${boldSans('SEDANG AFK')}*`, DIVIDER];
  for (const item of afkEntries) {
    const tag = formatMentionTag(item.jid, item.name);
    const dur = formatUptime(Math.max(1000, now - item.since));
    lines.push(`• ${tag} sedang AFK sejak *${dur}* lalu.`);
    lines.push(`  Alasan : ${item.reason}`);
  }

  try {
    await sock.sendMessage(
      chatJid,
      {
        text: lines.join('\n'),
        mentions: notifyMentions,
      },
      { quoted: msg }
    );
  } catch (err) {
    logger.warn('AFK', `Gagal mengirim notifikasi member AFK: ${err.message}`);
  }
}

/**
 * Buat handler pre-command untuk fitur Mute Grup, Antilink, Anti-Spam, dan Status AFK Grup
 */
function createGroupPreCommandHandler({ getGroupAdminFlags }) {
  return async function handleGroupModeration({
    sock,
    msg,
    chatJid,
    senderJid,
    senderNumber,
    pushName,
    body,
    isGroup,
    mentionedJids,
    quotedSenderJid,
  }) {
    if (!isGroup || !chatJid) return null;

    const groupRow = ensureGroup(chatJid);
    if (!groupRow) return null;

    const isMuted = Boolean(groupRow.mute);
    const hasAntilink = Boolean(groupRow.antilink);
    const hasAntispam = Boolean(groupRow.antispam);
    const senderIsOwner = isOwner(senderJid);

    if ((isMuted || hasAntilink || hasAntispam) && !senderIsOwner) {
      const { isAdmin, isBotAdmin } = await getGroupAdminFlags(sock, chatJid, senderJid);
      if (!isAdmin) {
        // 1. Cek Antilink (tetap izinkan command downloader .tt/.ig/.yt/.dl selama grup tidak di-mute)
        if (hasAntilink && body) {
          const linkViolation = await detectDisallowedLink(sock, chatJid, body, isBotAdmin, {
            allowDownloaderCmd: !isMuted,
          });
          if (linkViolation) {
            if (isBotAdmin) {
              try {
                await sock.sendMessage(chatJid, { delete: msg.key });
              } catch (err) {
                logger.warn('ANTILINK', `Gagal menghapus pesan tautan: ${err.message}`);
              }
            }

            const db = getDb();
            db.run('UPDATE users SET warnings = warnings + 1, updated_at = ? WHERE jid = ?', [
              Date.now(),
              senderJid,
            ]);
            const updatedUser = db.get('SELECT warnings FROM users WHERE jid = ?', [senderJid]);
            const warnCount = Number(updatedUser?.warnings || 1);

            const tag = senderJid ? formatMentionTag(senderJid) : senderNumber ? `@${senderNumber}` : 'kak';
            await sock.sendMessage(chatJid, {
              text:
                linkViolation.type === 'scam_link'
                  ? formatError('Tautan Penipuan Diblokir', [
                      `${tag}, tautan itu terdeteksi berbahaya dan sudah dihapus.`,
                      `Alasan: ${linkViolation.reason || 'terindikasi penipuan/judi'}`,
                      `Peringatan kamu saat ini: ${warnCount}x`,
                      !isBotAdmin ? 'Catatan: jadikan bot Admin agar pesan tautan bisa dihapus otomatis.' : '',
                    ].filter(Boolean))
                  : formatError('Antilink Grup Aktif', [
                      `Eits ${tag}, dilarang mengirim tautan luar di grup ini ya!`,
                      `Peringatan kamu saat ini: ${warnCount}x`,
                      !isBotAdmin ? 'Catatan: jadikan bot Admin agar pesan tautan bisa dihapus otomatis.' : '',
                    ].filter(Boolean)),
              mentions: [senderJid],
            });

            addAuditLog({
              level: 'warn',
              category: 'moderation',
              actorJid: senderJid,
              target: chatJid,
              action: 'antilink_triggered',
              details: { linkType: linkViolation.type, warnings: warnCount },
            });

            return { stopProcessing: true };
          }
        }

        // 2. Cek Anti-Spam — pelanggaran masuk sistem warn (mute/kick berlaku)
        if (hasAntispam) {
          const spamReason = detectSpamBurst(chatJid, senderJid, body);
          if (spamReason) {
            await punishSpamViolation({
              sock,
              msg,
              chatJid,
              senderJid,
              senderNumber,
              reason: spamReason,
              isBotAdmin,
            });
            return { stopProcessing: true };
          }
        }

        // 3. Cek Mute Bot di Grup (member biasa tidak bisa memicu command saat grup di-mute)
        if (isMuted && String(body || '').trim().startsWith(config.prefix || '.')) {
          return { stopProcessing: true };
        }
      }
    }

    // 4. Sistem AFK Grup Otomatis (berlaku untuk Owner, Admin, maupun Member selama grup tidak di-mute)
    if (!isMuted || senderIsOwner) {
      await handleGroupAfkActivity({
        sock,
        msg,
        chatJid,
        senderJid,
        pushName,
        body,
        mentionedJids,
        quotedSenderJid,
      });
    }

    return null;
  };
}

/**
 * Hitung jumlah anggota grup secara akurat saat event masuk/keluar:
 * 1. Deduplikasi peserta ganda (@lid + @s.whatsapp.net milik orang yang sama di Baileys v7).
 * 2. Koreksi eksplisit: hapus member yang baru keluar walau groupMetadata WA masih stale,
 *    dan tambahkan member yang baru masuk bila belum tercatat di metadata.
 * 3. Penjaga monotonik singkat agar habis masuk (100) lalu keluar pasti turun jadi (99), tidak pernah naik ke 101.
 */
function computeAccurateGroupMemberCount({
  groupJid,
  groupMeta,
  mode = 'welcome',
  targetJid = '',
  rawParticipant = null,
}) {
  const normTarget = normalizeUserJid(targetJid);
  const targetPhone = extractPhoneFromJid(normTarget);
  const targetAliases = new Set(
    [
      normTarget,
      targetJid,
      typeof rawParticipant === 'string' ? rawParticipant : '',
      rawParticipant?.id || '',
      rawParticipant?.jid || '',
      rawParticipant?.lid || '',
      rawParticipant?.phoneNumber || '',
    ]
      .map((x) => String(x || '').trim().toLowerCase())
      .filter(Boolean)
  );

  if (rawParticipant && typeof rawParticipant === 'object') {
    const lid = rawParticipant.lid || (String(rawParticipant.id || '').endsWith('@lid') ? rawParticipant.id : '');
    const pn = rawParticipant.phoneNumber || rawParticipant.jid || '';
    if (lid && pn) registerLidMapping(lid, pn);
  }

  const participants = Array.isArray(groupMeta?.participants) ? groupMeta.participants : null;
  const prevState = groupJid ? lastGroupCountCache.get(groupJid) : null;
  const recentPrev =
    prevState && Date.now() - prevState.updatedAt < 10 * 60 * 1000 ? prevState.count : null;

  if (!participants || participants.length === 0) {
    let fallback = recentPrev || Number(groupMeta?.size || 1);
    if (recentPrev) {
      fallback = mode === 'leave' ? Math.max(1, recentPrev - 1) : recentPrev + 1;
    }
    if (groupJid) {
      lastGroupCountCache.set(groupJid, { count: fallback, updatedAt: Date.now() });
    }
    return Math.max(1, fallback);
  }

  // Petakan setiap anggota unik berdasarkan nomor telepon / JID kanonik
  const memberBuckets = new Map();

  for (const p of participants) {
    if (!p) continue;
    const rawObj = typeof p === 'string' ? { id: p } : p;
    const lidCandidate =
      rawObj.lid || (String(rawObj.id || '').endsWith('@lid') ? rawObj.id : '');
    const pnCandidate =
      rawObj.phoneNumber ||
      (String(rawObj.jid || '').endsWith('@s.whatsapp.net') ? rawObj.jid : '') ||
      (String(rawObj.id || '').endsWith('@s.whatsapp.net') ? rawObj.id : '');

    if (lidCandidate && pnCandidate) {
      registerLidMapping(lidCandidate, pnCandidate);
    }

    const norm = normalizeUserJid(pnCandidate || rawObj.id || lidCandidate || '');
    if (!norm) continue;
    const phone = extractPhoneFromJid(norm);
    const canonKey = phone ? `pn:${phone}` : `jid:${norm}`;

    const aliases = memberBuckets.get(canonKey) || new Set();
    for (const val of [norm, rawObj.id, rawObj.jid, rawObj.lid, rawObj.phoneNumber]) {
      if (val) aliases.add(String(val).trim().toLowerCase());
    }
    if (phone) aliases.add(`pn:${phone}`);
    memberBuckets.set(canonKey, aliases);
  }

  const targetCanonKey = targetPhone ? `pn:${targetPhone}` : normTarget ? `jid:${normTarget}` : '';

  if (mode === 'leave') {
    // Hapus semua entri yang cocok dengan member yang baru keluar (termasuk jika metadata WA terlambat update)
    if (targetCanonKey) memberBuckets.delete(targetCanonKey);
    for (const [key, aliases] of memberBuckets.entries()) {
      if (targetPhone && aliases.has(`pn:${targetPhone}`)) {
        memberBuckets.delete(key);
        continue;
      }
      for (const tAlias of targetAliases) {
        if (aliases.has(tAlias)) {
          memberBuckets.delete(key);
          break;
        }
      }
    }
  } else if (mode === 'welcome' && targetCanonKey && !memberBuckets.has(targetCanonKey)) {
    memberBuckets.set(targetCanonKey, new Set(targetAliases));
  }

  let count = memberBuckets.size;

  // Penjaga konsistensi: bila baru saja tercatat 100 saat masuk lalu member keluar namun WA masih mengembalikan >=100
  // (misal karena @lid baru yang belum sempat terpetakan), pastikan turun menjadi 99!
  if (recentPrev !== null) {
    if (mode === 'leave' && count >= recentPrev) {
      count = Math.max(1, recentPrev - 1);
    } else if (mode === 'welcome' && count <= recentPrev && !prevState?.sameTarget?.has(targetCanonKey)) {
      count = recentPrev + 1;
    }
  }

  count = Math.max(1, count);
  if (groupJid) {
    const trackedTargets = new Set([targetCanonKey].filter(Boolean));
    lastGroupCountCache.set(groupJid, {
      count,
      updatedAt: Date.now(),
      sameTarget: mode === 'welcome' ? trackedTargets : new Set(),
    });
  }
  return count;
}

/**
 * Kirim kartu & pesan Welcome / Leave ke grup
 */
async function sendWelcomeOrLeaveCard(sock, {
  groupJid,
  participantJid,
  rawParticipant = null,
  mode = 'welcome',
  groupMeta = null,
}) {
  const groupRow = ensureGroup(groupJid, groupMeta?.subject || '');
  if (!groupRow) return;

  const targetJid = normalizeUserJid(participantJid);
  const phone = extractPhoneFromJid(targetJid);
  const dbUser = ensureUser(targetJid);
  const displayName =
    dbUser?.name && dbUser.name !== 'Sahabat Cipi'
      ? dbUser.name
      : phone
      ? `+${phone}`
      : 'Petualang Baru';

  const groupName = groupMeta?.subject || groupRow.name || 'Grup CipiSMP';
  const memberCount = computeAccurateGroupMemberCount({
    groupJid,
    groupMeta,
    mode,
    targetJid,
    rawParticipant,
  });

  // Ambil foto profil member (atau grup sebagai cadangan kedua, lalu default-avatar lokal)
  let avatarUrl = null;
  if (typeof sock?.profilePictureUrl === 'function') {
    try {
      avatarUrl = await Promise.race([
        sock.profilePictureUrl(targetJid, 'image'),
        new Promise((resolve) => setTimeout(() => resolve(null), 3500)),
      ]);
    } catch {
      avatarUrl = null;
    }
  }

  const rawTemplate =
    mode === 'leave'
      ? groupRow.leave_text || 'Sampai jumpa @user, semoga kembali lagi ya!'
      : groupRow.welcome_text || 'Selamat datang @user di @group! Semoga betah ya!';

  const mentionTag = formatMentionTag(targetJid, displayName);
  const expandedText = rawTemplate
    .replace(/@user/gi, mentionTag)
    .replace(/@group/gi, keep(groupName))
    .replace(/@count/gi, String(memberCount));

  const caption = renderBox(
    mode === 'leave' ? '👋 sᴀᴍᴘᴀɪ ᴊᴜᴍᴘᴀ' : '🎉 sᴇʟᴀᴍᴀᴛ ᴅᴀᴛᴀɴɢ',
    [
      `✨ ${expandedText}`,
      `✦ Grup    : ${keep(groupName)}`,
      `✦ Anggota : ${memberCount} member`,
      mode === 'welcome' ? `◦ Ketik ${mono(`${config.prefix}menu`)} untuk melihat fitur seru di grup ini!` : '',
    ].filter(Boolean),
    { footer: config.footer }
  );

  let cardBuffer = null;
  try {
    cardBuffer = await renderWelcomeLeaveCard({
      mode,
      userName: displayName,
      userPhone: phone,
      groupName,
      memberCount,
      avatarUrl,
    });
  } catch (err) {
    logger.error('WELCOME', 'Gagal merender kartu welcome/leave, memakai fallback teks', err);
  }

  if (cardBuffer) {
    await sock.sendMessage(groupJid, {
      image: cardBuffer,
      caption,
      mentions: [targetJid],
    });
  } else {
    await sock.sendMessage(groupJid, {
      text: caption,
      mentions: [targetJid],
    });
  }
}

/**
 * Handler event group-participants.update dari Baileys
 */
function createGroupParticipantsHandler({ getCachedGroupMetadata }) {
  return async function onGroupParticipantsUpdate(sock, event) {
    if (!event || !event.id || !Array.isArray(event.participants)) return;
    const { id: groupJid, action, participants } = event;
    if (action !== 'add' && action !== 'remove') return;

    const groupRow = ensureGroup(groupJid);
    if (!groupRow || !groupRow.welcome_enabled) return;

    const botJid = normalizeUserJid(sock?.user?.id || '');
    const meta = await getCachedGroupMetadata(sock, groupJid);

    for (const rawParticipant of participants) {
      const pJid = normalizeUserJid(
        typeof rawParticipant === 'string'
          ? rawParticipant
          : rawParticipant?.phoneNumber || rawParticipant?.id || ''
      );
      if (!pJid || pJid === botJid) continue;

      try {
        await sendWelcomeOrLeaveCard(sock, {
          groupJid,
          participantJid: pJid,
          rawParticipant,
          mode: action === 'add' ? 'welcome' : 'leave',
          groupMeta: meta,
        });
      } catch (err) {
        logger.error('WELCOME', `Gagal mengirim pesan ${action} di ${groupJid}`, err);
      }
    }
  };
}

/**
 * Helper bersama untuk menentukan target member dari @mention, balasan pesan, atau nomor telepon
 */
function resolveTargetParticipant(ctx) {
  if (ctx.mentionedJids && ctx.mentionedJids.length > 0) {
    return normalizeUserJid(ctx.mentionedJids[0]);
  }
  if (ctx.quotedSenderJid) {
    return normalizeUserJid(ctx.quotedSenderJid);
  }
  if (ctx.args && ctx.args[0]) {
    const digits = String(ctx.args[0]).replace(/[^0-9]/g, '');
    if (digits.length >= 8) {
      return `${digits}@s.whatsapp.net`;
    }
  }
  return null;
}

function register(helpers) {
  helpers.registerHook('onMessagePreCommand', createGroupPreCommandHandler(helpers));
  helpers.registerHook('onGroupParticipantsUpdate', createGroupParticipantsHandler(helpers));
  logger.info('GROUP', 'Modul moderasi grup (Welcome/Leave, Antilink, Anti-Spam, Mute) aktif');
}

module.exports = {
  detectDisallowedLink,
  detectSpamBurst,
  punishSpamViolation,
  computeAccurateGroupMemberCount,
  sendWelcomeOrLeaveCard,
  resolveTargetParticipant,
  register,
};
