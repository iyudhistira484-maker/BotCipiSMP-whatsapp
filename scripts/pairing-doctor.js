#!/usr/bin/env node
/**
 * pairing-doctor.js — diagnosa kenapa pairing WhatsApp gagal di VPS.
 *
 * Cek: versi Node, isi folder session, env pairing, konektivitas ke
 * web.whatsapp.com & GitHub (sumber versi WhatsApp Web), serta versi
 * WhatsApp Web yang dipakai Baileys.
 *
 * Jalankan: npm run doctor:pairing
 */
'use strict';

const fs = require('fs');
const path = require('path');
const https = require('https');

const ROOT = path.join(__dirname, '..');
const SESSION_DIR = path.join(ROOT, 'session');
const KNOWN_WA_WEB_VERSION = [2, 3000, 1056491763];

const C = {
  reset: '\u001b[0m',
  bold: '\u001b[1m',
  dim: '\u001b[2m',
  green: '\u001b[32m',
  red: '\u001b[31m',
  yellow: '\u001b[33m',
  cyan: '\u001b[36m',
};

const lines = [];
let problems = 0;
let warnings = 0;

function head(title) {
  lines.push('', `${C.bold}${C.cyan}${title}${C.reset}`);
}
function ok(msg) {
  lines.push(`  ${C.green}OK${C.reset}   ${msg}`);
}
function warn(msg) {
  warnings += 1;
  lines.push(`  ${C.yellow}WARN${C.reset} ${msg}`);
}
function fail(msg) {
  problems += 1;
  lines.push(`  ${C.red}FAIL${C.reset} ${msg}`);
}
function info(msg) {
  lines.push(`  ${C.dim}...${C.reset}  ${msg}`);
}

function maskPhone(value) {
  const digits = String(value || '').replace(/[^0-9]/g, '');
  if (digits.length <= 6) return digits || '(kosong)';
  return `${digits.slice(0, 4)}***${digits.slice(-2)}`;
}

function probeHttps(url, timeoutMs = 8000) {
  return new Promise((resolve) => {
    const started = Date.now();
    const req = https.request(url, { method: 'GET', timeout: timeoutMs }, (res) => {
      res.resume();
      res.on('end', () => resolve({ ok: true, status: res.statusCode, ms: Date.now() - started }));
    });
    req.on('timeout', () => {
      req.destroy();
      resolve({ ok: false, error: 'timeout', ms: Date.now() - started });
    });
    req.on('error', (err) => resolve({ ok: false, error: err.code || err.message, ms: Date.now() - started }));
    req.end();
  });
}

function readCredsState() {
  const file = path.join(SESSION_DIR, 'creds.json');
  if (!fs.existsSync(file)) return { exists: false };
  try {
    const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
    return {
      exists: true,
      registered: Boolean(raw.registered),
      meId: raw.me?.id || null,
      pairingCode: raw.pairingCode || null,
      hasEphemeralKey: Boolean(raw.pairingEphemeralKeyPair),
      updatedAt: fs.statSync(file).mtime.toISOString(),
    };
  } catch (err) {
    return { exists: true, error: err.message };
  }
}

(async () => {
  head('1. Lingkungan');
  info(`Node ${process.version} · ${process.platform} · ${ROOT}`);
  const env = (name) => String(process.env[name] || '').trim();
  info(`WA_WEB_VERSION: ${env('WA_WEB_VERSION') || '(kosong, ambil otomatis)'}`);
  info(`PAIRING_COUNTRY_CODE: ${env('PAIRING_COUNTRY_CODE') || '62 (default)'}`);
  info(`PAIRING_NUMBER: ${env('PAIRING_NUMBER') ? maskPhone(env('PAIRING_NUMBER')) : '(kosong)'}`);
  if (env('PAIRING_NUMBER')) {
    warn('PAIRING_NUMBER diisi — bot akan minta kode 8 digit otomatis saat start dan ini BISA membatalkan QR. Kosongkan kalau mau pakai QR.');
  }

  head('2. Folder session');
  if (!fs.existsSync(SESSION_DIR)) {
    info('folder session belum ada (normal untuk instalasi baru)');
  } else {
    const files = fs.readdirSync(SESSION_DIR);
    info(`${files.length} file: ${files.slice(0, 6).join(', ')}${files.length > 6 ? ', ...' : ''}`);
    const creds = readCredsState();
    if (creds.error) {
      fail(`creds.json tidak bisa dibaca: ${creds.error}`);
    } else if (creds.exists) {
      info(`registered: ${creds.registered} · me: ${creds.meId || '-'} · pairingCode: ${creds.pairingCode || '-'}`);
      info(`pairingEphemeralKeyPair: ${creds.hasEphemeralKey ? 'ada' : 'TIDAK ADA'} · diubah ${creds.updatedAt}`);
      if (!creds.hasEphemeralKey) {
        fail('creds.json tanpa pairingEphemeralKeyPair — pairing code tidak akan pernah valid.');
        lines.push('        Perbaikan: arsipkan folder session lalu pairing ulang dari panel/RESET SESI.');
      }
      if (creds.pairingCode && !creds.registered) {
        warn('creds masih menyimpan pairingCode lama — QR tidak akan muncul sampai session diarsipkan/reset.');
      }
      if (creds.meId && !creds.registered) {
        fail(
          'creds menyimpan `me` padahal belum terdaftar — ini membuat Baileys memakai jalur LOGIN, bukan REGISTRASI, sehingga kode pairing SELALU ditolak WhatsApp.'
        );
        lines.push('        Perbaikan: restart bot versi ini (sisa me/pairingCode dibersihkan otomatis saat konek),');
        lines.push('        atau jalankan: rm -f session/creds.json lalu pairing ulang.');
      }
    }
  }

  head('3. Konektivitas keluar (wajib untuk pairing)');
  const web = await probeHttps('https://web.whatsapp.com/');
  if (web.ok && web.status < 400) ok(`web.whatsapp.com (${web.status}, ${web.ms} ms)`);
  else fail(`web.whatsapp.com tidak bisa diakses (${web.error || web.status}) — pairing pasti gagal, buka port 443.`);

  const ghRaw = await probeHttps('https://raw.githubusercontent.com/WhiskeySockets/Baileys/master/src/Defaults/index.ts');
  if (ghRaw.ok && ghRaw.status === 200) ok(`raw.githubusercontent.com (${ghRaw.status}, ${ghRaw.ms} ms)`);
  else warn(`raw.githubusercontent.com gagal (${ghRaw.error || ghRaw.status}) — versi WA Web jatuh ke versi known-good; set WA_WEB_VERSION manual.`);

  head('4. Versi WhatsApp Web');
  let baileys = null;
  try {
    baileys = await import('@whiskeysockets/baileys');
  } catch (err) {
    fail(`Gagal memuat @whiskeysockets/baileys: ${err.message}`);
  }
  if (baileys) {
    const bundled = baileys.DEFAULT_CONNECTION_CONFIG?.version;
    info(`Bawaan paket Baileys: ${Array.isArray(bundled) ? bundled.join('.') : '(tidak diketahui)'}`);
    info(`Known-good di bot ini: ${KNOWN_WA_WEB_VERSION.join('.')}`);
    try {
      const v = await Promise.race([
        baileys.fetchLatestBaileysVersion(),
        new Promise((_, reject) => setTimeout(() => reject(new Error('timeout 10s')), 10000)),
      ]);
      if (v?.version && v.isLatest !== false) {
        ok(`Versi terbaru berhasil diambil: ${v.version.join('.')}`);
        if (Array.isArray(bundled) && v.version.join('.') !== bundled.join('.')) {
          warn('Versi bawaan paket berbeda dari versi terbaru — bot memakai versi terbaru saat fetch berhasil.');
        }
      } else {
        const reason = v?.error?.message ? ` (${v.error.message})` : '';
        warn(`fetchLatestBaileysVersion gagal${reason} — bot memakai known-good ${KNOWN_WA_WEB_VERSION.join('.')}.`);
      }
    } catch (err) {
      warn(`fetchLatestBaileysVersion gagal (${err.message}) — bot memakai ${KNOWN_WA_WEB_VERSION.join('.')}; bisa dipaksa dengan WA_WEB_VERSION.`);
    }
  }

  head('5. Proses & panel');
  info('Pastikan hanya 1 proses bot: pm2 list   (dua instance = connection replaced 440)');
  info('Pairing butuh panel yang berjalan di proses bot (pm2 cipismp-wa-bot), bukan npm run panel.');

  console.log(lines.join('\n'));
  console.log('');
  if (problems > 0) {
    console.log(`${C.red}${C.bold}${problems} masalah kritis, ${warnings} peringatan.${C.reset} Perbaiki bagian FAIL dulu.`);
    process.exit(1);
  }
  if (warnings > 0) {
    console.log(`${C.yellow}${C.bold}Tidak ada masalah kritis, ${warnings} peringatan.${C.reset} Coba pairing lewat panel (QR lebih disarankan).`);
    process.exit(0);
  }
  console.log(`${C.green}${C.bold}Semua cek lulus.${C.reset} Kalau masih gagal, kirim output ini + 60 baris pm2 logs.`);
})().catch((err) => {
  console.error('Doctor gagal dijalankan:', err);
  process.exit(1);
});
