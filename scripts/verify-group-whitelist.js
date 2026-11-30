#!/usr/bin/env node
/**
 * verify-group-whitelist.js — uji logika whitelist grup tanpa WhatsApp
 *
 * Cakupan:
 *  1. Normalisasi JID (angka polos, @g.us valid, format ngawur ditolak)
 *  2. Tambah / duplikat / daftar / hitung / hapus
 *  3. Toggle mode lewat setEnabled & prioritas setting DB
 *  4. Aturan utama shouldIgnoreGroup (grup non-whitelist, DM, owner, command .grouplist)
 *  5. Seed dari GROUP_WHITELIST (.env) saat tabel masih kosong
 *
 * Jalankan: npm run verify:whitelist
 */
'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');

// Konfigurasi uji: DB sementara + log senyap
const TMP_DIR = path.join(os.tmpdir(), `cipismp-verify-wl-${process.pid}`);
fs.rmSync(TMP_DIR, { recursive: true, force: true });
fs.mkdirSync(TMP_DIR, { recursive: true });
process.env.DB_PATH = path.join(TMP_DIR, 'wl.db');
process.env.LOG_LEVEL = 'error';

const config = require('../config');
config.logLevel = 'error';
config.groupWhitelist = { enabled: false, seed: ['120363000000000111@g.us', '120363000000000222', 'bukan-jid'] };

const db = require('../lib/database');
const wl = require('../lib/group-whitelist');

let pass = 0;
let fail = 0;

function check(name, fn) {
  try {
    fn();
    pass += 1;
    console.log(`\u001b[1;32m  ✓\u001b[0m ${name}`);
  } catch (err) {
    fail += 1;
    console.error(`\u001b[1;31m  ✗\u001b[0m ${name} — ${err.message}`);
  }
}

function eq(actual, expected, label) {
  if (actual !== expected) {
    throw new Error(`${label}: diharapkan ${JSON.stringify(expected)}, dapat ${JSON.stringify(actual)}`);
  }
}

(async () => {
  await db.initDatabase();
  const GROUP_A = '120363000000000123@g.us';
  const GROUP_B = '120363000000000456@g.us';
  // Pakai nomor Owner yang benar-benar terdaftar di .env/config agar uji integrasi valid.
  const OWNER_PHONE = (config.ownerNumbers && config.ownerNumbers[0]) || '628111222333';
  const OWNER = `${OWNER_PHONE}@s.whatsapp.net`;

  console.log('\u001b[1;35mWhitelist Grup — verifikasi\u001b[0m');

  // 1. Normalisasi JID
  check('JID @g.us valid diterima apa adanya', () => eq(wl.normalizeGroupJid(GROUP_A), GROUP_A, 'jid'));
  check('Angka polos diubah ke @g.us', () =>
    eq(wl.normalizeGroupJid('120363000000000999'), '120363000000000999@g.us', 'jid'));
  check('Spasi di sekitar JID dipangkas', () =>
    eq(wl.normalizeGroupJid(`  ${GROUP_A}  `), GROUP_A, 'jid'));
  check('Format ngawur ditolak', () => eq(wl.normalizeGroupJid('grup-keren'), null, 'jid'));
  check('JID grup gaya lama (ber-tanda hubung) diterima', () =>
    eq(wl.normalizeGroupJid('6281234567890-1587654321@g.us'), '6281234567890-1587654321@g.us', 'jid'));
  check('JID gaya lama tanpa @g.us tetap dinormalkan', () =>
    eq(wl.normalizeGroupJid('6281234567890-1587654321'), '6281234567890-1587654321@g.us', 'jid'));
  check('JID dengan huruf tetap ditolak', () =>
    eq(wl.normalizeGroupJid('120363abc@g.us'), null, 'jid'));
  check('String kosong ditolak', () => eq(wl.normalizeGroupJid(''), null, 'jid'));

  // 2. Mode awal & tabel
  check('Mode whitelist default nonaktif', () => eq(wl.isEnabled(), false, 'enabled'));
  check('Tabel awal kosong', () => eq(wl.countGroups(), 0, 'count'));

  // 3. Tambah grup
  check('addGroup menambahkan grup baru', () => {
    const res = wl.addGroup(GROUP_A, { name: 'Grup Uji', addedBy: OWNER });
    eq(res.ok, true, 'ok');
    eq(res.added, true, 'added');
  });
  check('Grup baru terdaftar', () => eq(wl.isWhitelisted(GROUP_A), true, 'terdaftar'));
  check('Grup lain tidak terdaftar', () => eq(wl.isWhitelisted(GROUP_B), false, 'terdaftar'));

  check('addGroup duplikat tidak menggandakan', () => {
    const res = wl.addGroup(GROUP_A, { name: 'Nama Baru', addedBy: OWNER });
    eq(res.added, false, 'added');
    eq(wl.countGroups(), 1, 'count');
    eq(wl.getEntry(GROUP_A).name, 'Nama Baru', 'nama diperbarui');
  });

  check('addGroup menolak JID tidak valid', () => {
    const res = wl.addGroup('bukan-jid', {});
    eq(res.ok, false, 'ok');
    eq(res.reason, 'invalid_jid', 'reason');
  });

  check('addGroup menerima angka polos', () => {
    const res = wl.addGroup('120363000000000777', { name: 'Grup Angka' });
    eq(res.ok, true, 'ok');
    eq(wl.isWhitelisted('120363000000000777@g.us'), true, 'terdaftar');
  });

  // 4. Daftar & hitung
  check('listGroups mengembalikan semua entri', () => {
    const rows = wl.listGroups();
    eq(rows.length, 2, 'jumlah');
    eq(rows[0].jid, GROUP_A, 'urutan berdasarkan added_at');
  });
  check('countGroups akurat', () => eq(wl.countGroups(), 2, 'count'));

  // 5. Aturan inti
  check('Mode mati: grup apa pun tidak diabaikan', () =>
    eq(
      wl.shouldIgnoreGroup({ isGroup: true, chatJid: GROUP_B, body: '.menu' }),
      false,
      'ignore'
    ));

  check('Mode hidup: grup terdaftar tetap dilayani', () => {
    wl.setEnabled(true, OWNER);
    eq(wl.isEnabled(), true, 'enabled');
    eq(wl.shouldIgnoreGroup({ isGroup: true, chatJid: GROUP_A, body: '.menu' }), false, 'ignore');
  });

  check('Mode hidup: grup tak terdaftar diabaikan', () =>
    eq(wl.shouldIgnoreGroup({ isGroup: true, chatJid: GROUP_B, body: '.menu' }), true, 'ignore'));

  check('DM tidak pernah diabaikan', () =>
    eq(
      wl.shouldIgnoreGroup({ isGroup: false, chatJid: OWNER, body: '.menu' }),
      false,
      'ignore'
    ));

  check('Owner boleh .grouplist add dari grup tak terdaftar', () =>
    eq(
      wl.shouldIgnoreGroup({
        isGroup: true,
        chatJid: GROUP_B,
        isOwnerSender: true,
        body: '.grouplist add',
      }),
      false,
      'ignore'
    ));

  check('Member biasa tidak boleh .grouplist dari grup tak terdaftar', () =>
    eq(
      wl.shouldIgnoreGroup({
        isGroup: true,
        chatJid: GROUP_B,
        isOwnerSender: false,
        body: '.grouplist add',
      }),
      true,
      'ignore'
    ));

  check('Owner dengan command lain tetap diabaikan di grup tak terdaftar', () =>
    eq(
      wl.shouldIgnoreGroup({
        isGroup: true,
        chatJid: GROUP_B,
        isOwnerSender: true,
        body: '.menu',
      }),
      true,
      'ignore'
    ));

  check('Alias .gwl dikenali sebagai perintah pengelolaan', () =>
    eq(wl.isManagementText('.gwl list'), true, 'deteksi'));

  check('Prefix kustom dihormati', () =>
    eq(wl.isManagementText('#grouplist', '#'), true, 'deteksi'));

  check('Teks biasa bukan perintah pengelolaan', () =>
    eq(wl.isManagementText('halo semua'), false, 'deteksi'));

  // 6. Toggle & hapus
  check('setEnabled(false) mematikan mode', () => {
    wl.setEnabled(false, OWNER);
    eq(wl.isEnabled(), false, 'enabled');
  });
  check('Mode mati: grup tak terdaftar kembali dilayani', () =>
    eq(wl.shouldIgnoreGroup({ isGroup: true, chatJid: GROUP_B, body: '.menu' }), false, 'ignore'));

  check('removeGroup mencabut izin', () => {
    const res = wl.removeGroup(GROUP_A);
    eq(res.removed, true, 'removed');
    eq(wl.isWhitelisted(GROUP_A), false, 'terdaftar');
  });
  check('removeGroup pada grup yang tidak ada tidak error', () => {
    const res = wl.removeGroup(GROUP_A);
    eq(res.ok, true, 'ok');
    eq(res.removed, false, 'removed');
  });

  // 7. Seed dari .env
  check('seedFromConfig mengisi dari konfigurasi & mengabaikan JID rusak', () => {
    const removedAll = wl.listGroups().map((row) => row.jid);
    for (const jid of removedAll) wl.removeGroup(jid);
    eq(wl.countGroups(), 0, 'count sebelum seed');
    const added = wl.seedFromConfig();
    eq(added, 2, 'jumlah ditambahkan');
    eq(wl.isWhitelisted('120363000000000111@g.us'), true, 'seed 1');
    eq(wl.isWhitelisted('120363000000000222@g.us'), true, 'seed 2');
    eq(wl.countGroups(), 2, 'count setelah seed');
  });

  check('seedFromConfig tidak menimpa data yang sudah ada', () => {
    const added = wl.seedFromConfig();
    eq(added, 0, 'tidak menambah');
    eq(wl.countGroups(), 2, 'count tetap');
  });

  check('Seed hanya sekali: daftar dikosongkan Owner tidak diisi ulang saat restart', () => {
    for (const row of wl.listGroups(500)) wl.removeGroup(row.jid);
    eq(wl.countGroups(), 0, 'count setelah dikosongkan');
    eq(wl.seedFromConfig(), 0, 'tidak seed ulang');
    eq(wl.countGroups(), 0, 'tetap kosong');
  });

  // 8. Prioritas GROUP_WHITELIST_ENABLED vs pilihan Owner
  const resetEnabledRow = () => db.getDb().run('DELETE FROM settings WHERE key = ?', [wl.ENABLED_KEY]);
  check('GROUP_WHITELIST_ENABLED=true dihormati selama setting belum disentuh', () => {
    resetEnabledRow();
    config.groupWhitelist.enabled = true;
    eq(wl.isEnabled(), true, 'enabled dari .env');
    eq(
      wl.shouldIgnoreGroup({ isGroup: true, chatJid: GROUP_B, body: '.menu' }),
      true,
      'grup tak terdaftar diabaikan'
    );
  });

  check('Pilihan Owner (.grouplist off) menang atas .env', () => {
    wl.setEnabled(false, OWNER);
    eq(wl.isEnabled(), false, 'enabled');
    eq(
      wl.shouldIgnoreGroup({ isGroup: true, chatJid: GROUP_B, body: '.menu' }),
      false,
      'grup kembali dilayani'
    );
  });

  check('Setting ON dari Owner tetap menang walau .env false', () => {
    config.groupWhitelist.enabled = false;
    wl.setEnabled(true, OWNER);
    eq(wl.isEnabled(), true, 'enabled');
    wl.setEnabled(false, OWNER);
    eq(wl.isEnabled(), false, 'kembali mati');
  });

  // 9. Skala daftar: limit besar harus mengembalikan seluruh baris
  check('listGroups(limit) mengembalikan semua baris saat limit dinaikkan', () => {
    for (let i = 0; i < 60; i += 1) wl.addGroup(`1203630000000${10000 + i}`);
    eq(wl.countGroups(), 60, 'count');
    eq(wl.listGroups(wl.countGroups()).length, 60, 'baris terbaca');
    for (const row of wl.listGroups(500)) wl.removeGroup(row.jid);
  });

  // 10. Integrasi nyata: gate di index.js (bukan hanya logika modul)
  const { handleIncomingMessage, loadCommands } = require('../index');
  loadCommands();

  const makeSock = () => {
    const sent = [];
    const sock = {
      user: { id: '6281112223330:4@s.whatsapp.net', name: 'CipiSMP Bot' },
      sent,
      async sendMessage(jid, content) {
        sent.push({ jid, content });
        return { key: { id: `SENT-${sent.length}` } };
      },
      async groupMetadata() {
        return { id: GROUP_B, subject: 'Grup Uji', participants: [] };
      },
      async onWhatsApp() {
        return [];
      },
      async updateMediaMessage() {
        return null;
      },
      ev: { on() {} },
    };
    return sock;
  };

  const buildMsg = ({ jid, sender, text }) => ({
    key: { remoteJid: jid, participant: jid.endsWith('@g.us') ? sender : undefined, fromMe: false, id: `IN-${Date.now()}` },
    pushName: 'Warga Uji',
    message: { extendedTextMessage: { text } },
  });

  await (async () => {
    try {
      config.groupWhitelist.enabled = false;
      wl.setEnabled(true, OWNER);
      const sock = makeSock();
      await handleIncomingMessage(sock, buildMsg({ jid: GROUP_B, sender: OWNER, text: '.menu' }));
      eq(sock.sent.length, 0, 'tidak ada balasan/reaksi dari grup tak terdaftar');
      pass += 1;
      console.log('\u001b[1;32m  ✓\u001b[0m Integrasi: mode ON + grup tak terdaftar → bot benar-benar bisu');
    } catch (err) {
      fail += 1;
      console.error(`\u001b[1;31m  ✗\u001b[0m Integrasi: mode ON + grup tak terdaftar → bot benar-benar bisu — ${err.message}`);
    }
  })();

  await (async () => {
    try {
      const sock = makeSock();
      await handleIncomingMessage(sock, buildMsg({ jid: OWNER, sender: OWNER, text: '.grouplist' }));
      const texts = sock.sent.filter((m) => m.content && m.content.text);
      eq(texts.length, 1, 'balasan DM owner');
      const body = String(texts[0].content.text || '');
      if (!body.includes('grouplist')) throw new Error('balasan bukan status whitelist');
      pass += 1;
      console.log('\u001b[1;32m  ✓\u001b[0m Integrasi: DM owner tetap dilayani walau mode ON');
    } catch (err) {
      fail += 1;
      console.error(`\u001b[1;31m  ✗\u001b[0m Integrasi: DM owner tetap dilayani walau mode ON — ${err.message}`);
    }
  })();

  await (async () => {
    try {
      const sock = makeSock();
      await handleIncomingMessage(
        sock,
        buildMsg({ jid: GROUP_B, sender: OWNER, text: '.grouplist add' })
      );
      const texts = sock.sent.filter((m) => m.content && m.content.text);
      eq(texts.length, 1, 'owner tetap bisa mengelola');
      eq(wl.isWhitelisted(GROUP_B), true, 'grup langsung terdaftar');
      pass += 1;
      console.log('\u001b[1;32m  ✓\u001b[0m Integrasi: owner .grouplist add dari grup tak terdaftar tetap jalan');
    } catch (err) {
      fail += 1;
      console.error(`\u001b[1;31m  ✗\u001b[0m Integrasi: owner .grouplist add dari grup tak terdaftar tetap jalan — ${err.message}`);
    }
  })();

  wl.setEnabled(false, OWNER);

  db.closeDatabase();
  try {
    fs.rmSync(TMP_DIR, { recursive: true, force: true });
  } catch {
    /* abaikan */
  }

  const total = pass + fail;
  if (fail === 0) {
    console.log(`\u001b[1;32m\u001b[1m  PASS ${pass}/${total}\u001b[0m — whitelist grup bekerja sesuai rancangan.`);
    process.exit(0);
  }
  console.log(`\u001b[1;31m\u001b[1m  FAIL ${fail}/${total}\u001b[0m — periksa kembali logika whitelist.`);
  process.exit(1);
})().catch((err) => {
  console.error('❌ Verifikasi whitelist gagal:', err);
  process.exit(1);
});
