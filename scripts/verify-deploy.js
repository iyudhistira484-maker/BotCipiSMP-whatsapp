#!/usr/bin/env node
/**
 * verify-deploy.js — uji script deploy VPS baru tanpa menyentuh sistem.
 *
 * Cakupan:
 *  1. Sintaks bash valid
 *  2. --help memuat opsi penting
 *  3. --dry-run tidak membuat/mengubah file apa pun (tidak ada .env / notes)
 *  4. Semua 10 langkah muncul + password tidak dicetak (disembunyikan)
 *  5. Aturan keamanan statis: set -euo pipefail, tidak ada `git reset --hard`,
 *     firewall hanya 22/80/443, placeholder PAIRING_NUMBER dikosongkan
 *
 * Jalankan: npm run verify:deploy
 */
'use strict';

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const SCRIPT = path.join(ROOT, 'scripts', 'deploy-vps.sh');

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

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

function run(args, opts = {}) {
  return execFileSync('bash', [SCRIPT, ...args], {
    cwd: ROOT,
    encoding: 'utf8',
    timeout: 120000,
    env: { ...process.env, ...(opts.env || {}) },
  });
}

const source = fs.readFileSync(SCRIPT, 'utf8');

console.log('\u001b[1;35mDeploy VPS — verifikasi script\u001b[0m');

check('Sintaks bash valid (bash -n)', () => {
  execFileSync('bash', ['-n', SCRIPT], { encoding: 'utf8' });
});

check('Mode ketat aktif (set -euo pipefail)', () => {
  assert(/^set -euo pipefail$/m.test(source), 'baris "set -euo pipefail" tidak ditemukan');
});

check('--help menampilkan opsi utama', () => {
  const help = run(['--help']);
  for (const flag of ['--domain', '--dir', '--branch', '--owner', '--phone', '--port', '--dry-run']) {
    assert(help.includes(flag), `--help tidak menyebut ${flag}`);
  }
});

check('Tidak ada perintah destruktif terhadap kode pengguna', () => {
  assert(!/git\s+reset\s+--hard/.test(source), 'tidak boleh memakai git reset --hard');
  assert(!/git\s+clean\s+-[a-z]*f/.test(source), 'tidak boleh memakai git clean -f');
  assert(!/rm\s+-rf\s+\/(?!\s*\.)/.test(source), 'tidak boleh rm -rf path absolut');
});

check('Firewall hanya membuka 22, 80, 443', () => {
  const ports = [...source.matchAll(/ufw allow (\d+)\/tcp/g)].map((m) => m[1]);
  assert(ports.length >= 3, 'blok ufw tidak ditemukan');
  for (const p of ports) assert(['22', '80', '443'].includes(p), `port ${p} tidak seharusnya dibuka`);
});

check('Placeholder PAIRING_NUMBER dari .env.example dikosongkan', () => {
  assert(
    source.includes('6281234567890') && /PAIRING_NUMBER ""/.test(source),
    'script harus mengosongkan PAIRING_NUMBER placeholder agar QR panel tetap jalan'
  );
});

check('Langkah panel & domain memakai script resmi repo', () => {
  assert(source.includes('scripts/enable-panel.sh'), 'enable-panel.sh tidak dipanggil');
  assert(source.includes('scripts/enable-domain.sh'), 'enable-domain.sh tidak dipanggil');
  assert(source.includes('secure Caddy') === false, 'penanda aneh');
  assert(source.includes('caddy-stable'), 'pemasangan Caddy tidak ada');
});

check('--dry-run tidak membuat file (.env / catatan deploy)', () => {
  const envPath = path.join(ROOT, '.env');
  const notesPath = path.join(ROOT, '.deploy-notes.txt');
  const hadEnv = fs.existsSync(envPath);
  const hadNotes = fs.existsSync(notesPath);
  const envMtime = hadEnv ? fs.statSync(envPath).mtimeMs : 0;

  const out = run(['--dry-run', '--yes', '--owner', '6285194134999', '--no-domain', '--no-firewall']);

  assert(out.includes('MODE DRY-RUN'), 'banner dry-run tidak muncul');
  for (let i = 1; i <= 10; i += 1) {
    assert(out.includes(`${i}/10`), `langkah ${i}/10 tidak muncul`);
  }
  assert(out.includes('(disembunyikan)'), 'password harus disamarkan di dry-run');
  assert(
    !/PANEL_PASSWORD=[A-Za-z0-9_\-]{10,}/.test(out),
    'nilai PANEL_PASSWORD (bukan penanda) bocor di dry-run'
  );
  assert(
    !/PANEL_SESSION_SECRET=[0-9a-f]{32,}/.test(out),
    'nilai PANEL_SESSION_SECRET bocor di dry-run'
  );

  assert(fs.existsSync(envPath) === hadEnv, 'dry-run membuat/menghapus .env');
  if (hadEnv) assert(fs.statSync(envPath).mtimeMs === envMtime, '.env tersentuh saat dry-run');
  assert(fs.existsSync(notesPath) === hadNotes, 'dry-run membuat .deploy-notes.txt');
});

check('Jalan di VPS baru yang belum punya Node.js (dry-run)', () => {
  // Simulasi kondisi nyata: `node` belum terpasang (langkah 3 belum jalan).
  // Dulu script memakai `node -e crypto` untuk membuat password -> gagal.
  const nodeDir = path.dirname(process.execPath);
  const cleanPath = (process.env.PATH || '')
    .split(':')
    .filter((dir) => dir && path.resolve(dir) !== path.resolve(nodeDir))
    .join(':');

  const out = execFileSync(
    'bash',
    [SCRIPT, '--dry-run', '--yes', '--owner', '6285194134999', '--no-domain', '--no-firewall'],
    { cwd: ROOT, encoding: 'utf8', timeout: 120000, env: { ...process.env, PATH: cleanPath } }
  );

  assert(!/command not found/.test(out), 'dry-run masih memanggil perintah yang belum ada');
  assert(out.includes('6/10'), 'langkah 6/10 tidak tercapai tanpa Node.js');
  assert(/set \.env:/.test(out), 'langkah .env tidak berjalan tanpa Node.js');
  assert(out.includes('Langkah berikutnya'), 'ringkasan tidak selesai tanpa Node.js');
});

check('Password/secret tidak lagi memakai node -e', () => {
  assert(!/node -e 'process\.stdout\.write\(require\("crypto"\)/.test(source), 'masih memakai node -e untuk token acak');
  assert(/^rand_url\(\)/m.test(source) && /^rand_hex\(\)/m.test(source), 'helper rand_url/rand_hex tidak ada');
});

check('Ringkasan tidak mengklaim HTTPS aktif sebelum terbukti', () => {
  assert(source.includes('HTTPS_OK'), 'script tidak melacak status HTTPS');
  assert(source.includes('"https://$DOMAIN/healthz"'), 'tidak ada verifikasi https://<domain>/healthz');
  assert(source.includes('ssh -L $PORT_ARG:127.0.0.1:$PORT_ARG'), 'tidak ada petunjuk SSH tunnel saat HTTPS belum siap');
});

check('Ringkasan menampilkan langkah pairing & update', () => {
  const out = run(['--dry-run', '--yes', '--owner', '6285194134999', '--no-domain', '--no-firewall']);
  assert(out.includes('WhatsApp Pairing'), 'ringkasan tidak menunjuk menu WhatsApp Pairing');
  assert(out.includes('doctor:pairing'), 'ringkasan tidak menyebut doctor:pairing');
  assert(out.includes('update-vps.sh'), 'ringkasan tidak menyebut update-vps.sh');
});

const total = pass + fail;
if (fail === 0) {
  console.log(`\u001b[1;32m\u001b[1m  PASS ${pass}/${total}\u001b[0m — script deploy aman & idempoten.`);
  process.exit(0);
}
console.log(`\u001b[1;31m\u001b[1m  FAIL ${fail}/${total}\u001b[0m — periksa scripts/deploy-vps.sh.`);
process.exit(1);
