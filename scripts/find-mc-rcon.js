#!/usr/bin/env node
/**
 * find-mc-rcon.js — cari server Minecraft + setelan RCON-nya di VPS ini
 *
 * Dipakai oleh: bash scripts/env-keys.sh rcon --discover
 *
 * Sumber data (semua best-effort, tidak pernah menulis apa pun):
 *  1. Volume Pterodactyl/Wings  : /var/lib/pterodactyl/volumes/<uuid>/server.properties
 *  2. Container Docker          : docker ps + docker exec (baca /home/container/server.properties)
 *  3. Cek TCP                   : apakah port RCON benar-benar menerima koneksi
 *
 * Exit code selalu 0 agar aman dipanggil dari script lain.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const net = require('net');
const { execFileSync } = require('child_process');

const useColor = process.stdout.isTTY || process.env.FORCE_COLOR === '1';
const paint = (code, text) => (useColor ? `\u001b[${code}m${text}\u001b[0m` : String(text));
// Semua helper langsung mencetak (tidak mengembalikan string)
const bold = (t) => console.log(paint('1;35', t));
const ok = (t) => console.log(paint('1;32', t));
const info = (t) => console.log(paint('1;36', t));
const warn = (t) => console.log(paint('1;33', t));
const dim = (t = '') => console.log(paint('2', t));
const bad = (t) => console.error(paint('1;31', t));

const VOLUMES_DIR = process.env.PTERO_VOLUMES_DIR || '/var/lib/pterodactyl/volumes';
const MC_IMAGE_RE =
  /minecraft|paper|purpur|spigot|bukkit|fabric|forge|quilt|geyser|velocity|yolks:java|itzg/i;
const MC_PORT_RE = /(^|:)(25565|25575)$/m;

function run(cmd, args, timeout = 5000) {
  try {
    return execFileSync(cmd, args, {
      encoding: 'utf8',
      timeout,
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
  } catch {
    return '';
  }
}

function mask(value) {
  const v = String(value || '');
  if (!v) return '(kosong)';
  if (v.length <= 6) return `${v.slice(0, 1)}•••`;
  return `${v.slice(0, 3)}•••${v.slice(-2)} (${v.length} karakter)`;
}

function parseProperties(text) {
  const out = {};
  for (const line of String(text || '').split(/\r?\n/)) {
    if (!line || line.trim().startsWith('#')) continue;
    const idx = line.indexOf('=');
    if (idx <= 0) continue;
    out[line.slice(0, idx).trim()] = line.slice(idx + 1).trim();
  }
  return out;
}

function readProperties(file) {
  try {
    return parseProperties(fs.readFileSync(file, 'utf8'));
  } catch {
    return {};
  }
}

function tcpOpen(host, port, timeoutMs = 1500) {
  return new Promise((resolve) => {
    const socket = new net.Socket();
    let settled = false;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      try {
        socket.destroy();
      } catch {
        /* abaikan */
      }
      resolve(result);
    };
    socket.setTimeout(timeoutMs, () => finish(false));
    socket.once('error', () => finish(false));
    socket.once('connect', () => finish(true));
    socket.connect(Number(port), host);
  });
}

function dockerAvailable() {
  return Boolean(run('docker', ['version', '--format', '{{.Server.Version}}']));
}

/** Kumpulkan kandidat dari volume Wings (server.properties milik Pterodactyl) */
function fromWingsVolumes() {
  const found = [];
  if (!fs.existsSync(VOLUMES_DIR)) return found;
  let entries = [];
  try {
    entries = fs.readdirSync(VOLUMES_DIR);
  } catch {
    return found;
  }
  for (const name of entries) {
    const props = path.join(VOLUMES_DIR, name, 'server.properties');
    if (!fs.existsSync(props)) continue;
    found.push({
      source: 'wings',
      id: name,
      label: name,
      image: '',
      properties: readProperties(props),
      propsPath: props,
      ip: '',
    });
  }
  return found;
}

/** Kumpulkan kandidat dari container Docker */
function fromDocker(dockerOk) {
  const found = [];
  if (!dockerOk) return found;
  const listing = run('docker', ['ps', '--format', '{{.ID}}|{{.Names}}|{{.Image}}']);
  if (!listing) return found;

  for (const row of listing.split('\n')) {
    const [id, name = '', image = ''] = row.split('|');
    if (!id) continue;

    const ports = run('docker', ['port', id]);
    let properties = {};
    // Container Pterodactyl menyimpan file server di /home/container
    const propsText = run('docker', [
      'exec',
      id,
      'sh',
      '-c',
      'cat /home/container/server.properties 2>/dev/null || cat server.properties 2>/dev/null',
    ]);
    if (propsText) properties = parseProperties(propsText);

    const looksLikeMc =
      MC_IMAGE_RE.test(image) ||
      MC_IMAGE_RE.test(name) ||
      Object.keys(properties).length > 0 ||
      MC_PORT_RE.test(ports);
    if (!looksLikeMc) continue;

    const ip = run('docker', [
      'inspect',
      '-f',
      '{{range .NetworkSettings.Networks}}{{.IPAddress}} {{end}}',
      id,
    ])
      .split(/\s+/)
      .find(Boolean) || '';

    found.push({
      source: 'docker',
      id,
      label: name || id.slice(0, 12),
      image,
      properties,
      propsPath: properties && Object.keys(properties).length ? '/home/container/server.properties' : '',
      ip,
      ports,
    });
  }
  return found;
}

function describe(candidate, index) {
  const p = candidate.properties || {};
  const enabled = String(p['enable-rcon'] || '').toLowerCase() === 'true';
  const rconPort = Number(p['rcon.port'] || 25575);
  const password = p['rcon.password'] || '';
  const gamePort = p['server-port'] || '';
  const host = candidate.ip || '127.0.0.1';

  info(`• Kandidat #${index + 1}: ${candidate.label}`);
  if (candidate.image) dim(`  Image         : ${candidate.image}`);
  dim(`  Sumber data   : ${candidate.source === 'wings' ? candidate.propsPath : 'docker exec ' + candidate.id.slice(0, 12)}`);
  if (gamePort) dim(`  server-port   : ${gamePort}`);
  dim(`  enable-rcon   : ${p['enable-rcon'] === undefined ? 'tidak ada di server.properties' : p['enable-rcon']}`);
  dim(`  rcon.port     : ${p['rcon.port'] === undefined ? '(default 25575)' : p['rcon.port']}`);
  dim(`  rcon.password : ${mask(password)}`);
  if (candidate.ip) dim(`  IP container  : ${candidate.ip}`);
  if (candidate.ports) {
    const relevant = candidate.ports
      .split('\n')
      .filter((l) => /(25565|25575)/.test(l))
      .join(' ');
    if (relevant) dim(`  Port host     : ${relevant}`);
  }
  return { enabled, host, rconPort, password, gamePort };
}

(async () => {
  bold('Cari server Minecraft & setelan RCON di VPS ini');

  const dockerOk = dockerAvailable();
  const candidates = [...fromWingsVolumes(), ...fromDocker(dockerOk)];

  if (candidates.length === 0) {
    warn('Tidak menemukan server Minecraft di VPS ini.');
    dim(`  Volume Wings : ${fs.existsSync(VOLUMES_DIR) ? VOLUMES_DIR + ' (tidak ada server.properties)' : VOLUMES_DIR + ' tidak ada'}`);
    const containerCount = dockerOk ? run('docker', ['ps', '-q']).split('\n').filter(Boolean).length : 0;
    dim(
      `  Docker       : ${
        dockerOk
          ? `aktif — ${containerCount} container berjalan, tidak ada yang terlihat seperti server MC`
          : 'tidak terpasang / tidak bisa diakses'
      }`
    );

    const wingsActive = run('systemctl', ['is-active', 'wings']);
    if (wingsActive) dim(`  Wings        : ${wingsActive}`);
    console.log('');
    warn('Artinya server MC kemungkinan ada di node Pterodactyl lain. Pilihan:');
    dim('  1) Paling praktis: perbaiki Client API Key (jalur utama, tanpa RCON)');
    dim('     bash scripts/env-keys.sh ptero --key ptlc_xxxx --server <id> --test');
    dim('  2) Kalau tetap ingin RCON: di panel, buka server → Network, tambahkan alokasi port');
    dim('     (mis. 25575), lalu set rcon.port=25575 & rcon.password di server.properties,');
    dim('     restart server, lalu:');
    dim('     bash scripts/env-keys.sh rcon --host <IP node> --port 25575 --password \'<pass>\' --test');
    process.exit(0);
  }

  for (let i = 0; i < candidates.length; i += 1) {
    const detail = describe(candidates[i], i);

    if (!detail.enabled) {
      warn('  RCON belum aktif di server ini (enable-rcon bukan true).');
      dim('  Tambahkan/edit di server.properties lalu restart server MC:');
      dim('    enable-rcon=true');
      dim(`    rcon.port=${detail.rconPort}`);
      dim('    rcon.password=passwordrahasia');
      console.log('');
      continue;
    }

    if (!detail.password) {
      warn('  rcon.password kosong — RCON tidak bisa dipakai sebelum diisi.');
      console.log('');
      continue;
    }

    const reachable = await tcpOpen(detail.host, detail.rconPort);
    if (reachable) {
      ok(`  ✓ RCON menerima koneksi di ${detail.host}:${detail.rconPort}`);
    } else {
      warn(`  ✗ RCON tidak merespons di ${detail.host}:${detail.rconPort}`);
      dim('    Cek firewall host, atau alokasikan port RCON di panel Pterodactyl.');
    }

    console.log('');
    info('  Saran (ganti <password> dengan isi rcon.password):');
    dim(
      `  bash scripts/env-keys.sh rcon --host ${detail.host} --port ${detail.rconPort} --password '<password>' --test`
    );
    console.log('');
  }

  dim('Catatan: IP container bisa berubah setelah restart. Untuk permanen, alokasikan port RCON di panel.');
  process.exit(0);
})().catch((err) => {
  bad(`Gagal memindai: ${err && err.message ? err.message : err}`);
  process.exit(0);
});
