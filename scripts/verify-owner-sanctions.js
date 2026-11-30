#!/usr/bin/env node
/**
 * Verifikasi Akses Owner & Sanksi Pelanggaran
 * ═══════════════════════════════════════════════════════════════
 * Script ini menjawab dua pertanyaan dengan bukti, bukan asumsi:
 *   1. Command mana saja yang KHUSUS OWNER, dan apakah proteksinya benar
 *      (flag `ownerOnly` + gerbang di index.js + shortcut `$` + menu publik)?
 *   2. Pelanggaran apa saja yang dihukum bot, dan apa hukumannya
 *      (warn → auto-mute → kick, antitoxic, antilink, antispam)?
 *
 * Semua pengujian sanksi dijalankan pada database SEMENTARA di /tmp,
 * jadi tidak menyentuh database bot yang asli.
 *
 * Pakai: node scripts/verify-owner-sanctions.js
 * Exit code 0 = semua pemeriksaan PASS, 1 = ada yang gagal.
 */
const fs = require('fs');
const path = require('path');
const assert = require('assert');

const TMP_ROOT = '/tmp/cipismp-verify-owner';
fs.rmSync(TMP_ROOT, { recursive: true, force: true });
fs.mkdirSync(TMP_ROOT, { recursive: true });

process.env.SESSION_DIR = path.join(TMP_ROOT, 'session');
process.env.DB_PATH = path.join(TMP_ROOT, 'verify.db');
process.env.BACKUP_DIR = path.join(TMP_ROOT, 'backups');
process.env.OWNER_NUMBERS = '6281234567890';
process.env.CIPI_DISABLE_YTDLP = '1';
process.env.LOG_DIR = path.join(TMP_ROOT, 'logs');
process.env.LOG_LEVEL = process.env.LOG_LEVEL || 'warn'; // biar laporan bersih (tanpa log migrasi)

const C = {
  reset: '\x1b[0m',
  bold: '\x1b[1m',
  dim: '\x1b[2m',
  green: '\x1b[1;32m',
  red: '\x1b[1;31m',
  yellow: '\x1b[1;33m',
  cyan: '\x1b[1;36m',
  magenta: '\x1b[1;35m',
};

const results = [];
async function check(name, fn) {
  try {
    const detail = await fn();
    results.push({ ok: true, name, detail });
    console.log(`${C.green}  ✓${C.reset} ${name}${detail ? `${C.dim} — ${detail}${C.reset}` : ''}`);
  } catch (err) {
    results.push({ ok: false, name, detail: err.message });
    console.log(`${C.red}  ✗${C.reset} ${name}\n      ${C.red}${err.message}${C.reset}`);
  }
}
function section(title) {
  console.log(`\n${C.magenta}══ ${title} ══${C.reset}`);
}

/* ── Muat konfigurasi & database sementara ─────────────────────────── */
const config = require('../config');
config.logLevel = 'error'; // laporan cukup ringkas: log DB/info disembunyikan
const {
  initDatabase,
  closeDatabase,
  getDb,
  isOwner,
  getPremiumStatus,
} = require('../lib/database');

/**
 * Muat metadata command tanpa menyalakan bot WhatsApp.
 * Meniru loader index.js: lewati file berawalan `_` atau `.`.
 */
function loadCommandMeta() {
  const rootDir = config.paths.commandsDir;
  const out = [];
  const broken = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.name.startsWith('.') || entry.name.startsWith('_')) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
        continue;
      }
      if (!entry.isFile() || !entry.name.endsWith('.js')) continue;
      try {
        const cmd = require(full);
        if (!cmd || !cmd.name || typeof cmd.execute !== 'function') {
          broken.push({ file: path.relative(rootDir, full), reason: 'tanpa name/execute' });
          continue;
        }
        out.push({
          name: String(cmd.name).toLowerCase(),
          alias: (Array.isArray(cmd.alias) ? cmd.alias : []).map((a) => String(a).toLowerCase()),
          folder: path.basename(path.dirname(full)),
          file: path.relative(rootDir, full),
          ownerOnly: Boolean(cmd.ownerOnly),
          adminOnly: Boolean(cmd.adminOnly),
          premiumOnly: Boolean(cmd.premiumOnly),
          groupOnly: Boolean(cmd.groupOnly),
          category: String(cmd.category || path.basename(path.dirname(full))).toLowerCase(),
        });
      } catch (err) {
        broken.push({ file: path.relative(rootDir, full), reason: err.message });
      }
    }
  };
  walk(rootDir);
  return { commands: out, broken };
}

/** Nama command yang berbahaya bila dipakai non-owner (harus ownerOnly). */
const SENSITIVE_NAMES = [
  'eval', 'sh', 'restart', 'restartbot', 'stop', 'start', 'ban', 'unban', 'banlist',
  'addprem', 'delprem', 'listprem', 'bc', 'bcall', 'bcdc', 'bcmc', 'maintenance',
  'whitelist', 'vps', 'console', 'self', 'backup', 'backupdb', 'voucher', 'lockdown',
  'security', 'audit', 'public', 'jadwal', 'batal', 'logs', 'bridge', 'ya',
];

(async () => {
  await initDatabase();

  const { commands, broken } = loadCommandMeta();
  const byName = new Map(commands.map((c) => [c.name, c]));
  const ownerCmds = commands.filter((c) => c.ownerOnly);
  const indexSource = fs.readFileSync(path.join(__dirname, '..', 'index.js'), 'utf8');

  console.log(`${C.bold}╭─ Verifikasi Akses Owner & Sanksi Pelanggaran ─╮${C.reset}`);
  console.log(`│ Command termuat : ${commands.length}`);
  console.log(`│ Khusus owner    : ${ownerCmds.length}`);
  console.log(`│ Ambang warn     : ${config.warn.muteThreshold}x → mute ${config.warn.muteHours} jam`);
  console.log(`│ Ambang kick     : ${config.warn.kickThreshold > 0 ? `${config.warn.kickThreshold}x warn` : 'nonaktif (0)'}`);
  console.log(`╰──────────────────────────────────────────────╯`);

  /* ══ BAGIAN 1 — INVENTARIS & PROTEKSI OWNER ═══════════════════════ */
  section('1. Command khusus owner — proteksi');

  await check('Tidak ada file command yang gagal dimuat', () => {
    assert.equal(broken.length, 0, `gagal dimuat: ${broken.map((b) => `${b.file} (${b.reason})`).join('; ')}`);
    return `${commands.length} command valid`;
  });

  await check('Semua command di folder commands/owner/ wajib ownerOnly: true', () => {
    const folderOwner = commands.filter((c) => c.folder === 'owner');
    assert(folderOwner.length > 0, 'folder commands/owner kosong — mencurigakan');
    const bocor = folderOwner.filter((c) => !c.ownerOnly);
    assert.equal(bocor.length, 0, `BOCOR: ${bocor.map((c) => c.name).join(', ')}`);
    return `${folderOwner.length} command owner terlindungi`;
  });

  await check('Command sensitif (shell/eval/ban/premium/broadcast/VPS) wajib ownerOnly', () => {
    const ada = SENSITIVE_NAMES.map((n) => byName.get(n)).filter(Boolean);
    assert(ada.length >= 20, `hanya ${ada.length} command sensitif ditemukan — struktur berubah?`);
    const bocor = ada.filter((c) => !c.ownerOnly);
    assert.equal(bocor.length, 0, `BOCOR: ${bocor.map((c) => c.name).join(', ')}`);
    return `${ada.length} command sensitif terverifikasi owner-only`;
  });

  await check('Tidak ada nama command yang dobel antar folder', () => {
    const seen = new Map();
    const dup = [];
    for (const c of commands) {
      if (seen.has(c.name)) dup.push(`${c.name} (${seen.get(c.name)} & ${c.file})`);
      seen.set(c.name, c.file);
    }
    assert.equal(dup.length, 0, `dobel: ${dup.join(', ')}`);
    return `${seen.size} nama unik`;
  });

  await check('Tidak ada alias command owner yang menabrak command publik', () => {
    const publicNames = new Set(commands.filter((c) => !c.ownerOnly).map((c) => c.name));
    const bentrok = [];
    for (const c of ownerCmds) {
      for (const a of c.alias) if (publicNames.has(a)) bentrok.push(`${c.name} → alias ${a} (milik command publik)`);
    }
    assert.equal(bentrok.length, 0, `bentrok: ${bentrok.join(', ')}`);
    return 'tidak ada shadowing';
  });

  await check('Command owner tidak ditandai adminOnly (owner lolos tanpa jadi admin grup)', () => {
    const aneh = ownerCmds.filter((c) => c.adminOnly);
    assert.equal(aneh.length, 0, `perlu ditinjau: ${aneh.map((c) => c.name).join(', ')}`);
    return 'konsisten (gate owner dicek sebelum adminOnly)';
  });

  /* ══ BAGIAN 2 — PENEGAKAN AKSES DI RUNTIME ════════════════════════ */
  section('2. Penegakan akses (index.js + identitas owner)');

  await check('Gerbang ownerOnly ada di index.js', () => {
    assert(/cmd\.ownerOnly\s*&&\s*!senderIsOwner/.test(indexSource), 'gerbang ownerOnly tidak ditemukan');
    return "if (cmd.ownerOnly && !senderIsOwner) → formatError('Khusus Owner')";
  });

  await check('Gerbang owner dieksekusi SEBELUM handler command', () => {
    const gateIdx = indexSource.search(/cmd\.ownerOnly\s*&&\s*!senderIsOwner/);
    const execIdx = indexSource.search(/await\s+cmd\.execute\s*\(/);
    assert(gateIdx > 0 && execIdx > 0, 'gerbang atau pemanggilan handler tidak ditemukan');
    assert(gateIdx < execIdx, 'gerbang owner berada SETELAH handler dijalankan — bahaya');
    return `gerbang@${gateIdx} < handler@${execIdx}`;
  });

  await check('Shortcut `$ perintah` (shell) hanya untuk owner', () => {
    assert(/senderIsOwner\s*&&\s*\/\^\\\$\\s\+\\S\//.test(indexSource), 'pola gerbang $ shell tidak ditemukan');
    assert(/invokedTrigger\s*=\s*'sh'/.test(indexSource), "shortcut $ tidak dipetakan ke 'sh'");
    return 'non-owner mengetik "$ ..." diabaikan (bukan prefix command)';
  });

  await check('Mode lockdown & maintenance memblokir non-owner', () => {
    assert(/guardCommand\(/.test(indexSource), 'guard lockdown tidak dipanggil');
    assert(/isMaintenance\s*&&\s*!senderIsOwner/.test(indexSource), 'gerbang maintenance tidak ditemukan');
    return 'lockdown.guardCommand + maintenance keduanya memeriksa isOwner';
  });

  await check('Ban user diabaikan untuk owner', () => {
    assert(/userRow\?\.is_banned\s*&&\s*!senderIsOwner/.test(indexSource), 'gerbang ban tidak ditemukan');
    return 'owner tidak bisa terkunci oleh ban';
  });

  await check('isOwner: mengenali owner dalam 3 format, menolak orang lain', () => {
    assert.strictEqual(isOwner('6281234567890@s.whatsapp.net'), true, 'format JID gagal');
    assert.strictEqual(isOwner('+62 812-3456-7890'), true, 'format nomor internasional gagal');
    assert.strictEqual(isOwner('6281234567890'), true, 'format nomor polos gagal');
    assert.strictEqual(isOwner('6289999999999@s.whatsapp.net'), false, 'nomor asing diterima sebagai owner');
    assert.strictEqual(isOwner(''), false, 'string kosong diterima');
    return `ownerNumbers = ${config.ownerNumbers.join(', ')}`;
  });

  await check('Owner otomatis berstatus premium tier owner', () => {
    const st = getPremiumStatus('6281234567890@s.whatsapp.net');
    assert.strictEqual(st.isOwner, true);
    assert.strictEqual(st.tier, 'owner');
    const other = getPremiumStatus('6289999999999@s.whatsapp.net');
    assert.strictEqual(other.isOwner, false);
    return 'tier owner eksklusif, non-owner default non-premium';
  });

  /* ══ BAGIAN 3 — SANKSI PELANGGARAN (UJI NYATA DI DB SEMENTARA) ════ */
  section('3. Pelanggaran & hukuman (dijalankan nyata di DB sementara)');

  const warnMod = require('../lib/warn');
  const antitoxic = require('../lib/antitoxic');
  const { detectDisallowedLink, detectSpamBurst, punishSpamViolation } = require('../lib/group-guard');
  const { ensureUser } = require('../lib/database');

  const gWarn = '120363000090001@g.us';
  const offender = '628900000001@s.whatsapp.net';
  ensureUser(offender, 'Pelanggar Uji');

  await check('Warn 1–2: tercatat, belum ada hukuman', () => {
    const w1 = warnMod.addWarning({ groupJid: gWarn, targetJid: offender, actorJid: config.ownerNumbers[0], reason: 'uji 1' });
    const w2 = warnMod.addWarning({ groupJid: gWarn, targetJid: offender, actorJid: config.ownerNumbers[0], reason: 'uji 2' });
    assert.strictEqual(w1.count, 1);
    assert.ok(['none'].includes(w1.action) || config.warn.muteThreshold <= 1, `action warn-1 tak terduga: ${w1.action}`);
    assert.strictEqual(w2.action, 'none', `warn ke-2 sudah menghukum padahal ambang ${config.warn.muteThreshold}`);
    return `count=${w2.count}/${config.warn.muteThreshold}, action=${w2.action}`;
  });

  await check(`Warn ke-${config.warn.muteThreshold}: otomatis MUTE (${config.warn.muteHours} jam)`, () => {
    let last = null;
    while (warnMod.getActiveWarningCount(gWarn, offender) < config.warn.muteThreshold) {
      last = warnMod.addWarning({ groupJid: gWarn, targetJid: offender, actorJid: config.ownerNumbers[0], reason: 'uji ambang' });
    }
    assert(last, 'gagal mencapai ambang warn');
    assert.strictEqual(last.action, 'mute', `action = ${last.action}, seharusnya mute`);
    assert(last.mutedUntil > Date.now(), 'mutedUntil tidak di masa depan');
    assert(warnMod.isMuted(gWarn, offender), 'isMuted false setelah ambang tercapai');
    const st = warnMod.getMuteState(gWarn, offender);
    assert(st.remainingMs > 0 && st.remainingMs <= config.warn.muteHours * 3600 * 1000 + 1000, 'durasi mute melebihi config');
    return `count=${last.count}, mute s/d ${new Date(last.mutedUntil).toLocaleString('id-ID')}`;
  });

  await check('Cabut warn (.unwarn) ikut melepas mute', () => {
    const cleared = warnMod.clearWarnings({ groupJid: gWarn, targetJid: offender });
    assert(cleared.cleared >= config.warn.muteThreshold, `hanya ${cleared.cleared} warn tercabut`);
    assert(!warnMod.isMuted(gWarn, offender), 'masih ter-mute setelah warn dicabut');
    return `${cleared.cleared} warn dicabut, mute dilepas`;
  });

  await check('Warn kedaluwarsa dipangkas (retensi)', () => {
    const gOld = '120363000090002@g.us';
    const tOld = '628900000002@s.whatsapp.net';
    getDb().run(
      'INSERT INTO warnings (group_jid, target_jid, actor_jid, reason, active, created_at) VALUES (?,?,?,?,1,?)',
      [gOld, tOld, 'system', 'warn lama', Date.now() - (config.warn.expiryDays + 5) * 24 * 3600 * 1000]
    );
    assert.strictEqual(warnMod.getActiveWarningCount(gOld, tOld), 1);
    const purged = warnMod.purgeExpired({ warnDays: config.warn.expiryDays });
    assert(purged.expiredWarnings >= 1, 'warn kedaluwarsa tidak dipangkas');
    assert.strictEqual(warnMod.getActiveWarningCount(gOld, tOld), 0, 'warn lama masih aktif');
    return `${purged.expiredWarnings} warn kedaluwarsa (> ${config.warn.expiryDays} hari) dinonaktifkan`;
  });

  await check('Ambang KICK: saat WARN_KICK_THRESHOLD aktif, action = kick', () => {
    const gKick = '120363000090003@g.us';
    const tKick = '628900000003@s.whatsapp.net';
    const original = config.warn.kickThreshold;
    try {
      config.warn.kickThreshold = 2;
      warnMod.addWarning({ groupJid: gKick, targetJid: tKick, actorJid: config.ownerNumbers[0], reason: 'k1' });
      const res = warnMod.addWarning({ groupJid: gKick, targetJid: tKick, actorJid: config.ownerNumbers[0], reason: 'k2' });
      assert.strictEqual(res.action, 'kick', `action = ${res.action}, seharusnya kick`);
      return 'action kick dikembalikan oleh addWarning (eksekusi diuji pada 3 pemeriksaan berikutnya)';
    } finally {
      config.warn.kickThreshold = original;
      warnMod.clearWarnings({ groupJid: gKick, targetJid: tKick });
    }
  });

  const { applyWarnPenalty } = require('../lib/sanctions');

  await check('Eksekusi KICK nyata: member benar-benar dikeluarkan (remove) + audit log', async () => {
    const g = '120363000090011@g.us';
    const t = '628900000011@s.whatsapp.net';
    ensureUser(t, 'Anggota Uji Kick');
    const calls = [];
    const sock = {
      groupParticipantsUpdate: async (jid, targets, action) => { calls.push({ jid, targets, action }); },
      groupMetadata: async () => ({ participants: [{ id: t, admin: null }] }),
    };
    const res = await applyWarnPenalty({
      sock,
      groupJid: g,
      targetJid: t,
      warnResult: { action: 'kick', count: 5 },
      actorJid: config.ownerNumbers[0],
    });
    assert.strictEqual(res.kicked, true, 'kick tidak dieksekusi');
    assert.strictEqual(calls.length, 1, `groupParticipantsUpdate dipanggil ${calls.length}x`);
    assert.strictEqual(calls[0].action, 'remove', `aksi = ${calls[0].action}`);
    assert.strictEqual(calls[0].targets[0], t, 'target kick salah');
    const log = getDb().get("SELECT COUNT(*) AS c FROM logs WHERE action = 'member_auto_kicked'");
    assert(Number(log.c) >= 1, 'audit member_auto_kicked tidak tercatat');
    return 'remove dipanggil 1x, audit member_auto_kicked tercatat';
  });

  await check('Kick GAGAL (bot belum admin) → fallback MUTE, member tidak lolos', async () => {
    const g = '120363000090012@g.us';
    const t = '628900000012@s.whatsapp.net';
    ensureUser(t, 'Anggota Uji Gagal Kick');
    const sock = {
      groupParticipantsUpdate: async () => { throw new Error('not-authorized'); },
      groupMetadata: async () => ({ participants: [] }),
    };
    const res = await applyWarnPenalty({
      sock,
      groupJid: g,
      targetJid: t,
      warnResult: { action: 'kick', count: 5 },
      actorJid: config.ownerNumbers[0],
    });
    assert.strictEqual(res.kicked, false);
    assert.strictEqual(res.muted, true, 'fallback mute tidak dijalankan');
    assert(warnMod.isMuted(g, t), 'member tidak ter-mute setelah kick gagal');
    const log = getDb().get("SELECT COUNT(*) AS c FROM logs WHERE action = 'auto_kick_failed_fallback_mute'");
    assert(Number(log.c) >= 1, 'audit fallback mute tidak tercatat');
    warnMod.clearWarnings({ groupJid: g, targetJid: t });
    return 'gagal kick → mute otomatis + audit auto_kick_failed_fallback_mute';
  });

  await check('Pengaman: Owner & admin grup TIDAK PERNAH dikick otomatis', async () => {
    const g = '120363000090013@g.us';
    const calls = [];
    const ownerTarget = '6281234567890@s.whatsapp.net';
    const adminTarget = '628900000013@s.whatsapp.net';
    ensureUser(adminTarget, 'Admin Uji');

    const sock = {
      groupParticipantsUpdate: async (jid, targets, action) => { calls.push({ targets, action }); },
      groupMetadata: async () => ({ participants: [{ id: adminTarget, admin: 'admin' }] }),
    };

    const ownerRes = await applyWarnPenalty({
      sock, groupJid: g, targetJid: ownerTarget,
      warnResult: { action: 'kick', count: 99 }, actorJid: 'system:test',
    });
    assert.strictEqual(ownerRes.kicked, false, 'owner dikick!');
    assert.strictEqual(ownerRes.skipped, 'owner');
    assert.strictEqual(calls.length, 0, 'soket tetap dipanggil untuk target owner');

    const adminRes = await applyWarnPenalty({
      sock, groupJid: g, targetJid: adminTarget,
      warnResult: { action: 'kick', count: 99 }, actorJid: 'system:test',
    });
    assert.strictEqual(adminRes.kicked, false, 'admin grup dikick!');
    assert.strictEqual(adminRes.skipped, 'admin');
    assert.strictEqual(calls.length, 0, 'soket dipanggil untuk target admin');
    assert.strictEqual(adminRes.muted, true, 'admin grup harus tetap kena mute, bukan dibiarkan');
    warnMod.clearWarnings({ groupJid: g, targetJid: adminTarget });
    return 'owner & admin grup aman (dialihkan ke mute)';
  });

  await check('Antitoxic: kata kasar → hapus pesan + warn (admin/owner kebal)', () => {
    const gToxic = '120363000090004@g.us';
    const word = 'verifikasikasar';
    antitoxic.setFlag(gToxic, 'antitoxic', true);
    antitoxic.addWord(word, { severity: 'medium', addedBy: config.ownerNumbers[0] });
    assert(antitoxic.findMatches(`dasar ${word} kamu`).includes(word), 'kata uji tidak terdeteksi');

    const victim = '628900000004@s.whatsapp.net';
    ensureUser(victim, 'Korban Uji');
    const res = antitoxic.scanMessage({ groupJid: gToxic, jid: victim, body: `dasar ${word} kamu` });
    assert.strictEqual(res.violated, true, 'pelanggaran tidak terdeteksi');
    assert.strictEqual(res.shouldDelete, Boolean(config.antitoxic.deleteMessage), 'kebijakan hapus pesan tidak sesuai config');
    if (config.antitoxic.warnPerViolation) {
      assert(res.warn && res.warn.count >= 1, 'warn otomatis tidak dibuat');
    }
    assert.strictEqual(warnMod.getActiveWarningCount(gToxic, victim) >= 1, config.antitoxic.warnPerViolation);

    const adminRes = antitoxic.scanMessage({ groupJid: gToxic, jid: victim, body: `dasar ${word}`, isAdmin: true });
    assert.strictEqual(adminRes.violated, false, 'admin grup ikut dihukum');
    const ownerRes = antitoxic.scanMessage({ groupJid: gToxic, jid: '6281234567890@s.whatsapp.net', body: `dasar ${word}` });
    assert.strictEqual(ownerRes.violated, false, 'owner ikut dihukum');
    warnMod.clearWarnings({ groupJid: gToxic, targetJid: victim });
    return `warn otomatis=${Boolean(config.antitoxic.warnPerViolation)}, hapus pesan=${Boolean(config.antitoxic.deleteMessage)}, admin/owner kebal`;
  });

  await check('Antilink: tautan luar ditolak, tautan resmi komunitas diizinkan', async () => {
    const gLink = '120363000090005@g.us';
    const blocked = await detectDisallowedLink(null, gLink, 'coba join https://situs-tidak-dikenal.example/x', false, { scamScan: false });
    assert(blocked && blocked.type, 'tautan luar tidak terdeteksi');
    const officialUrl = config.links.website || config.links.discord;
    const allowed = await detectDisallowedLink(null, gLink, `cek ${officialUrl}`, false, { scamScan: false });
    assert.strictEqual(allowed, null, 'tautan resmi komunitas malah diblokir');
    return `tautan luar → ${blocked.type}; tautan resmi (${officialUrl}) lolos`;
  });

  await check('Anti-SPAM: hapus pesan + masuk sistem warn → MUTE di ambang', async () => {
    const g = '120363000090021@g.us';
    const t = '628900000021@s.whatsapp.net';
    ensureUser(t, 'Spammer Uji');
    let deleted = 0;
    const notices = [];
    const sock = {
      sendMessage: async (jid, payload) => {
        if (payload.delete) deleted += 1;
        else notices.push(String(payload.text || ''));
      },
    };

    const r1 = await punishSpamViolation({
      sock, msg: { key: { id: 'm1' } }, chatJid: g, senderJid: t,
      reason: 'burst_flood', isBotAdmin: true, debounce: false,
    });
    assert.strictEqual(r1.deleted, true, 'pesan spam tidak dihapus');
    assert.strictEqual(r1.warned, true, 'pelanggaran spam tidak dicatat sebagai warn');
    assert.strictEqual(r1.count, 1, `hitungan warn awal = ${r1.count}`);

    for (let i = 2; i < config.warn.muteThreshold; i += 1) {
      await punishSpamViolation({
        sock, msg: { key: { id: `m${i}` } }, chatJid: g, senderJid: t,
        reason: 'burst_flood', isBotAdmin: true, debounce: false,
      });
    }
    const last = await punishSpamViolation({
      sock, msg: { key: { id: 'mlast' } }, chatJid: g, senderJid: t,
      reason: 'duplicate_flood', isBotAdmin: true, debounce: false,
    });
    assert.strictEqual(last.count, config.warn.muteThreshold, `warn = ${last.count}, seharusnya ${config.warn.muteThreshold}`);
    assert.strictEqual(last.action, 'mute', `action = ${last.action}, seharusnya mute`);
    assert(warnMod.isMuted(g, t), 'spammer tidak ter-mute setelah ambang tercapai');
    assert(notices.some((n) => /dibisukan/i.test(n)), 'notifikasi mute tidak dikirim');
    assert.strictEqual(deleted, config.warn.muteThreshold, `pesan dihapus ${deleted}x`);
    warnMod.clearWarnings({ groupJid: g, targetJid: t });
    return `${deleted} pesan dihapus, warn ${last.count}/${config.warn.muteThreshold} → mute, notifikasi terkirim`;
  });

  await check('Anti-SPAM: debounce — 2 spam dalam jeda hanya 1 warn', async () => {
    const g = '120363000090022@g.us';
    const t = '628900000022@s.whatsapp.net';
    ensureUser(t, 'Spammer Debounce');
    let deleted = 0;
    const sock = { sendMessage: async (jid, payload) => { if (payload.delete) deleted += 1; } };
    const first = await punishSpamViolation({
      sock, msg: { key: { id: 'd1' } }, chatJid: g, senderJid: t,
      reason: 'burst_flood', isBotAdmin: true,
    });
    const second = await punishSpamViolation({
      sock, msg: { key: { id: 'd2' } }, chatJid: g, senderJid: t,
      reason: 'burst_flood', isBotAdmin: true,
    });
    assert.strictEqual(first.warned, true);
    assert.strictEqual(second.warned, false, 'warn ditambah lagi dalam jendela jeda');
    assert.strictEqual(second.debounced, true, 'penanda debounce tidak diset');
    assert.strictEqual(second.count, 1, `warn = ${second.count}, seharusnya tetap 1`);
    assert.strictEqual(deleted, 2, 'pesan kedua tetap harus dihapus walau warn di-debounce');
    warnMod.clearWarnings({ groupJid: g, targetJid: t });
    return '1 warn untuk 2 pesan, keduanya tetap dihapus';
  });

  await check('Anti-SPAM: ANTISPAM_WARN=false → hapus pesan tanpa menambah warn', async () => {
    const g = '120363000090023@g.us';
    const t = '628900000023@s.whatsapp.net';
    ensureUser(t, 'Spammer Tanpa Warn');
    const original = config.moderation.antispamWarn;
    let deleted = 0;
    const sock = { sendMessage: async (jid, payload) => { if (payload.delete) deleted += 1; } };
    try {
      config.moderation.antispamWarn = false;
      const res = await punishSpamViolation({
        sock, msg: { key: { id: 'x1' } }, chatJid: g, senderJid: t,
        reason: 'burst_flood', isBotAdmin: true, debounce: false,
      });
      assert.strictEqual(res.deleted, true);
      assert.strictEqual(res.warned, false, 'warn tetap ditambah padahal ANTISPAM_WARN=false');
      assert.strictEqual(warnMod.getActiveWarningCount(g, t), 0);
      return 'mode hapus-saja berfungsi (tanpa mute/kick)';
    } finally {
      config.moderation.antispamWarn = original;
      warnMod.clearWarnings({ groupJid: g, targetJid: t });
    }
  });

  await check('Antispam: banjir pesan & pesan identik beruntun terdeteksi', () => {
    const gSpam = '120363000090006@g.us';
    const spammer = '628900000006@s.whatsapp.net';
    let burst = null;
    for (let i = 0; i < config.moderation.spamMaxMessages + 2 && !burst; i += 1) {
      burst = detectSpamBurst(gSpam, spammer, `pesan banjir nomor ${i}`);
    }
    assert.strictEqual(burst, 'burst_flood', `hasil banjir = ${burst}`);

    const dupGroup = '120363000090007@g.us';
    const dupper = '628900000007@s.whatsapp.net';
    let dup = null;
    for (let i = 0; i < config.moderation.spamDuplicateMax + 2 && !dup; i += 1) {
      dup = detectSpamBurst(dupGroup, dupper, 'pesan panjang yang sama terus menerus');
    }
    assert.strictEqual(dup, 'duplicate_flood', `hasil duplikat = ${dup}`);
    return `${config.moderation.spamMaxMessages} pesan/${config.moderation.spamWindowMs / 1000}s → burst_flood; ${config.moderation.spamDuplicateMax}x identik → duplicate_flood`;
  });

  /* ══ RINGKASAN ═══════════════════════════════════════════════════ */
  const passed = results.filter((r) => r.ok).length;
  const failed = results.length - passed;

  section('Inventaris command khusus owner');
  const rows = ownerCmds.slice().sort((a, b) => a.name.localeCompare(b.name));
  const pad = (s, n) => String(s).padEnd(n);
  const aliasText = (c) => (c.alias.length ? c.alias.join(', ') : '—');
  const wName = Math.max(9, ...rows.map((c) => c.name.length + 1)) + 2;
  const wAlias = Math.min(34, Math.max(6, ...rows.map((c) => aliasText(c).length))) + 2;
  console.log(`${C.dim}   ${pad('command', wName)}${pad('alias', wAlias)}${pad('folder', 8)}grup?${C.reset}`);
  for (const c of rows) {
    console.log(`   ${pad('.' + c.name, wName)}${pad(aliasText(c), wAlias)}${pad(c.folder, 8)}${c.groupOnly ? 'ya' : 'tidak'}`);
  }
  console.log(`${C.dim}   total ${rows.length} command khusus owner dari ${commands.length} command terdaftar${C.reset}`);

  section('Matriks pelanggaran → hukuman (dibaca dari konfigurasi aktif)');
  const matrix = [
    [`Kata kasar (antikasar)`, `hapus pesan=${config.antitoxic.deleteMessage ? 'ya' : 'tidak'}, warn otomatis=${config.antitoxic.warnPerViolation ? 'ya' : 'tidak'}`],
    [`Warn ${config.warn.muteThreshold}x`, `mute ${config.warn.muteHours} jam (otomatis)`],
    [config.warn.kickThreshold > 0 ? `Warn ${config.warn.kickThreshold}x` : 'Warn (ambang kick)', config.warn.kickThreshold > 0 ? 'KICK otomatis (bot harus Admin); gagal → mute; owner/admin grup aman' : 'kick otomatis NONAKTIF (WARN_KICK_THRESHOLD=0) → hanya mute'],
    [`Warn kedaluwarsa`, `dinonaktifkan setelah ${config.warn.expiryDays} hari`],
    [`Tautan luar / invite grup lain`, 'ditolak + hapus pesan + warn (admin grup dikecualikan)'],
    [`Banjir pesan > ${config.moderation.spamMaxMessages}/${config.moderation.spamWindowMs / 1000}s atau ${config.moderation.spamDuplicateMax}x identik`, 'deteksi burst_flood / duplicate_flood → hapus + warn'],
    [`Lonjakan member join > ${config.raidGuard.threshold}/${config.raidGuard.windowSec}s`, `anti-raid: notifikasi=${config.raidGuard.notifyOwner ? 'ya' : 'tidak'}, kick otomatis=${config.raidGuard.autoKick ? 'ya' : 'tidak'}`],
    ['Ban user', 'semua command ditolak (owner dikecualikan)'],
    ['Lockdown darurat', 'hanya owner yang bisa memakai command'],
    ['Mode maintenance', 'non-owner ditolak dengan alasan'],
  ];
  const w1 = Math.max(...matrix.map(([a]) => a.length));
  for (const [a, b] of matrix) console.log(`   ${pad(a, w1)}  →  ${b}`);

  section('Hasil');
  if (failed === 0) {
    console.log(`${C.green}${C.bold}  PASS ${passed}/${results.length}${C.reset} — proteksi owner & sanksi pelanggaran sesuai kode.`);
  } else {
    console.log(`${C.red}${C.bold}  GAGAL ${failed}/${results.length}${C.reset} pemeriksaan:`);
    for (const r of results.filter((x) => !x.ok)) console.log(`${C.red}   ✗ ${r.name}${C.reset}\n     ${r.detail}`);
  }
  console.log(`${C.dim}  Database uji: ${process.env.DB_PATH} (dihapus otomatis)${C.reset}\n`);

  closeDatabase();
  fs.rmSync(TMP_ROOT, { recursive: true, force: true });
  process.exit(failed === 0 ? 0 : 1);
})().catch((err) => {
  console.error(`${C.red}Verifikasi gagal dijalankan: ${err.stack || err.message}${C.reset}`);
  process.exit(1);
});
