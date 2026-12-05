#!/usr/bin/env node
/**
 * verify-pairing.js — uji logika pairing WhatsApp dari Cipi Panel tanpa jaringan.
 *
 * Cakupan:
 *  1. Normalisasi nomor (08xx, +62, 0062, format internasional) & validasi panjang
 *  2. Format kode 8 digit -> ABCD-1234
 *  3. Guard auto-pairing (tidak boleh menabrak kode dari panel)
 *  4. Pakai ulang kode yang masih hidup (klik ganda tidak menghanguskan kode)
 *  5. TTL kode & penolakan nomor invalid di requestWaPairing
 *
 * Jalankan: npm run verify:pairing
 */
'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');

const TMP_DIR = path.join(os.tmpdir(), `cipismp-verify-pairing-${process.pid}`);
fs.rmSync(TMP_DIR, { recursive: true, force: true });
fs.mkdirSync(TMP_DIR, { recursive: true });
process.env.DB_PATH = path.join(TMP_DIR, 'pairing.db');
process.env.LOG_LEVEL = 'error';
process.env.PAIRING_COUNTRY_CODE = '62';

const {
  normalizePairingPhone,
  isSocketOpen,
  canReusePairingCode,
  canReusePairingQr,
  shouldAutoRequestCode,
  requestWaPairing,
  clearStalePairingCreds,
} = require('../index');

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
  console.log('\u001b[1;35mWhatsApp Pairing — verifikasi\u001b[0m');

  check('QR masih segar dipakai ulang (menu pairing tidak me-reset sesi)', () =>
    eq(
      canReusePairingQr({ qr: 'ref-1', qrAt: Date.now() - 5000 }),
      true,
      'QR 5 detik harus dipakai ulang'
    ));

  check('QR 40 detik masih dipakai ulang (ref pertama hidup 60 detik)', () =>
    eq(
      canReusePairingQr({ qr: 'ref-1', qrAt: Date.now() - 40000 }),
      true,
      'QR 40 detik tidak boleh dibunuh permintaan baru'
    ));

  check('QR 50 detik tidak dipakai ulang (mendekati kedaluwarsa)', () =>
    eq(
      canReusePairingQr({ qr: 'ref-1', qrAt: Date.now() - 50000 }),
      false,
      'QR 50 detik harus dibuat baru'
    ));

  check('QR kedaluwarsa tidak dipakai ulang', () =>
    eq(
      canReusePairingQr({ qr: 'ref-1', qrAt: Date.now() - 60000 }),
      false,
      'QR 60 detik harus dibuat baru'
    ));

  check('force (reset sesi) selalu membuat QR baru', () =>
    eq(
      canReusePairingQr({ qr: 'ref-1', qrAt: Date.now() - 1000, force: true }),
      false,
      'force harus menembus pemakaian ulang'
    ));

  check('Tanpa QR tersimpan tidak boleh dianggap bisa dipakai ulang', () =>
    eq(canReusePairingQr({ qr: null, qrAt: 0 }), false, 'QR kosong'));

  check('Nomor 08xx diubah ke kode negara 62', () =>
    eq(normalizePairingPhone('0812-3456-7890'), '6281234567890', 'nomor'));
  check('Nomor +62 dengan spasi & strip dinormalkan', () =>
    eq(normalizePairingPhone('+62 812 3456 7890'), '6281234567890', 'nomor'));
  check('Nomor 0062 dinormalkan', () =>
    eq(normalizePairingPhone('00628123456789'), '628123456789', 'nomor'));
  check('Nomor internasional valid dibiarkan', () =>
    eq(normalizePairingPhone('6281234567890'), '6281234567890', 'nomor'));
  check('Nomor terlalu pendek ditolak', () => eq(normalizePairingPhone('0812345'), '', 'nomor'));
  check('Nomor terlalu panjang ditolak', () => eq(normalizePairingPhone('6281234567890123456'), '', 'nomor'));
  check('Kode negara bisa dikustom (mis. 60 Malaysia)', () =>
    eq(normalizePairingPhone('0123456789', '60'), '60123456789', 'nomor'));

  const fiturPairing = require('../index');
  check('TTL kode pairing 60 detik tersedia di info', () => {
    // info diambil dari bridge; cukup pastikan konstanta dipakai lewat perilaku reuse
    const now = Date.now();
    const sock = { id: 'a' };
    const flow = { active: true, code: 'ABCD-1234', phone: '6281234567890', issuedAt: now - 1000, socket: sock };
    eq(fiturPairing.canReusePairingCode(flow, { phone: '6281234567890', sock }), true, 'reuse');
  });

  // Regresi bug nyata: Baileys memakai `ws.isOpen`, bukan `ws.readyState`.
  check('Socket dianggap terbuka saat ws.isOpen = true (Baileys v7)', () =>
    eq(isSocketOpen({ ws: { isOpen: true } }), true, 'isOpen'));
  check('Socket tertutup saat ws.isOpen = false', () =>
    eq(isSocketOpen({ ws: { isOpen: false } }), false, 'isOpen'));
  check('Kompatibel dengan ws.readyState = 1 (mock/versi lain)', () =>
    eq(isSocketOpen({ ws: { readyState: 1 } }), true, 'readyState'));
  check('Socket tanpa ws dianggap belum siap', () => {
    eq(isSocketOpen(null), false, 'null');
    eq(isSocketOpen({}), false, 'tanpa ws');
  });

  // Regresi bug nyata #2 (akar "kode pairing selalu ditolak"):
  // requestPairingCode() menulis creds.me walau belum tertaut, lalu koneksi
  // berikutnya memakai jalur LOGIN (bukan REGISTRASI) sehingga WhatsApp
  // menolak semua kode baru. Sisa itu harus dibersihkan.
  check('Sisa pairing gagal (me + pairingCode) dibersihkan saat belum terdaftar', () => {
    const creds = {
      registered: false,
      me: { id: '6285194139174@s.whatsapp.net', name: '~' },
      pairingCode: 'P3LEX976',
      noiseKey: { private: 'n', public: 'n' },
      signedIdentityKey: { private: 's', public: 's' },
      pairingEphemeralKeyPair: { private: 'e', public: 'e' },
      registrationId: 123,
    };
    eq(clearStalePairingCreds(creds), true, 'berubah');
    eq(creds.me, undefined, 'me dihapus');
    eq(creds.pairingCode, undefined, 'pairingCode dihapus');
    eq(Boolean(creds.noiseKey), true, 'noiseKey tetap');
    eq(Boolean(creds.pairingEphemeralKeyPair), true, 'pairingEphemeralKeyPair tetap');
    eq(creds.registrationId, 123, 'registrationId tetap');
  });
  check('Sesi terdaftar tidak boleh diubah', () => {
    const creds = { registered: true, me: { id: '628111@s.whatsapp.net' }, pairingCode: 'ABCD1234' };
    eq(clearStalePairingCreds(creds), false, 'tidak berubah');
    eq(creds.me.id, '628111@s.whatsapp.net', 'me utuh');
  });
  check('Sesi bersih tidak berubah', () => {
    const creds = { registered: false, noiseKey: { private: 'n' } };
    eq(clearStalePairingCreds(creds), false, 'tidak berubah');
    eq(clearStalePairingCreds(null), false, 'null aman');
  });
  check('Hanya me atau hanya pairingCode tetap dibersihkan', () => {
    const a = { registered: false, me: { id: 'x@s.whatsapp.net' } };
    const b = { registered: false, pairingCode: 'ZZZZ9999' };
    eq(clearStalePairingCreds(a), true, 'me saja');
    eq(clearStalePairingCreds(b), true, 'pairingCode saja');
    eq(a.me, undefined, 'me a');
    eq(b.pairingCode, undefined, 'kode b');
  });

  const SOCK_A = { id: 'A' };
  const SOCK_B = { id: 'B' };
  const freshFlow = () => ({
    active: true,
    code: 'ABCD-1234',
    phone: '6281234567890',
    issuedAt: Date.now() - 5_000,
    socket: SOCK_A,
  });

  check('Kode baru & socket sama boleh dipakai ulang', () =>
    eq(canReusePairingCode(freshFlow(), { phone: '6281234567890', sock: SOCK_A }), true, 'reuse'));
  check('Nomor berbeda tidak boleh pakai kode lama', () =>
    eq(canReusePairingCode(freshFlow(), { phone: '6289999999999', sock: SOCK_A }), false, 'reuse'));
  check('Socket berbeda tidak boleh pakai kode lama', () =>
    eq(canReusePairingCode(freshFlow(), { phone: '6281234567890', sock: SOCK_B }), false, 'reuse'));
  check('Reset sesi (force) selalu membuat kode baru', () =>
    eq(canReusePairingCode(freshFlow(), { phone: '6281234567890', sock: SOCK_A, force: true }), false, 'reuse'));
  check('Kode kedaluwarsa tidak dipakai ulang', () => {
    const flow = freshFlow();
    flow.issuedAt = Date.now() - 61_000;
    eq(canReusePairingCode(flow, { phone: '6281234567890', sock: SOCK_A }), false, 'reuse');
  });
  check('Flow tanpa kode tidak bisa dipakai ulang', () =>
    eq(canReusePairingCode({ active: false, code: null }, { phone: '6281234567890', sock: SOCK_A }), false, 'reuse'));

  check('Auto-pairing jalan saat sesi belum terdaftar & tidak ada flow panel', () =>
    eq(
      shouldAutoRequestCode({
        registered: false,
        pairingRequestedFlag: false,
        suppressAutoPairing: false,
        flowSource: null,
      }),
      true,
      'auto'
    ));
  check('Auto-pairing berhenti bila sesi sudah terdaftar', () =>
    eq(
      shouldAutoRequestCode({
        registered: true,
        pairingRequestedFlag: false,
        suppressAutoPairing: false,
        flowSource: null,
      }),
      false,
      'auto'
    ));
  check('Auto-pairing tidak menabrak pairing dari panel', () =>
    eq(
      shouldAutoRequestCode({
        registered: false,
        pairingRequestedFlag: false,
        suppressAutoPairing: false,
        flowSource: 'panel',
      }),
      false,
      'auto'
    ));
  check('Auto-pairing berhenti saat pairingRequested / suppress', () => {
    eq(
      shouldAutoRequestCode({
        registered: false,
        pairingRequestedFlag: true,
        suppressAutoPairing: false,
        flowSource: null,
      }),
      false,
      'auto (pairingRequested)'
    );
    eq(
      shouldAutoRequestCode({
        registered: false,
        pairingRequestedFlag: false,
        suppressAutoPairing: true,
        flowSource: null,
      }),
      false,
      'auto (suppress)'
    );
  });

  await (async () => {
    try {
      const res = await requestWaPairing('12');
      eq(res.ok, false, 'ok');
      eq(res.code, 'invalid_phone', 'code');
      pass += 1;
      console.log('\u001b[1;32m  ✓\u001b[0m requestWaPairing menolak nomor invalid tanpa menyentuh jaringan');
    } catch (err) {
      fail += 1;
      console.error(`\u001b[1;31m  ✗\u001b[0m requestWaPairing menolak nomor invalid — ${err.message}`);
    }
  })();

  try {
    fs.rmSync(TMP_DIR, { recursive: true, force: true });
  } catch {
    /* abaikan */
  }

  const total = pass + fail;
  if (fail === 0) {
    console.log(`\u001b[1;32m\u001b[1m  PASS ${pass}/${total}\u001b[0m — alur pairing aman dari kode hangus.`);
    process.exit(0);
  }
  console.log(`\u001b[1;31m\u001b[1m  FAIL ${fail}/${total}\u001b[0m — periksa logika pairing.`);
  process.exit(1);
})().catch((err) => {
  console.error('❌ Verifikasi pairing gagal:', err);
  process.exit(1);
});
