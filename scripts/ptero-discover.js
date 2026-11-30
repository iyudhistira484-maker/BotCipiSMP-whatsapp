#!/usr/bin/env node
/**
 * ptero-discover.js — baca data server langsung dari Pterodactyl Client API
 *
 * Dipakai oleh: bash scripts/env-keys.sh rcon --from-panel
 *
 * Yang dilakukan:
 *  1. Cek Client API Key (ptlc_) benar-benar diterima panel.
 *  2. Ambil detail server + alokasi port (IP node).
 *  3. Unduh /server.properties lewat Files API, lalu tampilkan setelan RCON.
 *  4. Beri perintah siap-salin untuk mengisi RCON_HOST/PORT/PASSWORD.
 *
 * Tidak pernah menulis file apa pun.
 */
'use strict';

const path = require('path');

const ROOT = path.join(__dirname, '..');
process.chdir(ROOT);

const config = require(path.join(ROOT, 'config'));
const ptero = require(path.join(ROOT, 'lib', 'ptero'));

const useColor = process.stdout.isTTY || process.env.FORCE_COLOR === '1';
const paint = (code, text) => (useColor ? `\u001b[${code}m${text}\u001b[0m` : String(text));
const bold = (t) => console.log(paint('1;35', t));
const ok = (t) => console.log(paint('1;32', t));
const info = (t) => console.log(paint('1;36', t));
const warn = (t) => console.log(paint('1;33', t));
const dim = (t = '') => console.log(paint('2', t));
const bad = (t) => console.error(paint('1;31', t));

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

function tcpOpen(host, port, timeoutMs = 2500) {
  const net = require('net');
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

function friendlyError(err) {
  const msg = String((err && err.message) || err);
  if (/IP address/i.test(msg)) {
    warn('Key dibatasi Allowed IPs dan IP VPS ini tidak termasuk (403).');
    dim('  Kosongkan Allowed IPs pada key, atau tambahkan IP VPS: curl -4 ifconfig.me');
    return;
  }
  if (/\b403\b|forbidden|unauthorized/i.test(msg) && !/unauthenticated/i.test(msg)) {
    warn('Key dikenali, tapi akun ini tidak punya akses ke server tersebut (403).');
    dim('  Cek Server ID, atau minta owner menambahkan akunmu sebagai subuser server.');
    return;
  }
  if (/Unauthenticated|\b401\b/i.test(msg)) {
    warn('Key tidak dikenali panel ini (401).');
    dim('  Biasanya karena key sudah dihapus, panel di-reinstall, atau key dibuat di panel lain.');
    dim('  Buat key baru DI PANEL INI: foto profil → Account → API Credentials → Create API Key');
    dim('  Pastikan diawali ptlc_ (Client key), bukan ptla_ (Application key).');
    dim('  Lalu: bash scripts/env-keys.sh ptero --key ptlc_xxxx --server <server-id> --test');
    return;
  }
  if (/ENOTFOUND|EAI_AGAIN|fetch failed|ECONNREFUSED/i.test(msg)) {
    warn(`Panel tidak bisa dihubungi (${msg.slice(0, 120)}).`);
    dim('  Cek PTERO_PANEL_URL (harus https://... tanpa garis miring di akhir) & koneksi VPS.');
    return;
  }
  if (/404/i.test(msg)) {
    warn('Server ID tidak ditemukan di panel.');
    dim('  Ambil 8 karakter dari URL panel: .../server/3f1c9a7b');
    return;
  }
  warn(msg.slice(0, 240));
}

async function getServerAttributes() {
  // include=allocations memberi daftar port + IP node
  try {
    const res = await ptero.pteroRequest('?include=allocations', { method: 'GET' });
    const attrs = res?.data?.attributes;
    if (attrs) return attrs;
  } catch {
    /* beberapa panel menolak include; coba tanpa include */
  }
  const res = await ptero.pteroRequest('', { method: 'GET' });
  return res?.data?.attributes || null;
}

async function readServerProperties() {
  const res = await ptero.pteroRequest('/files/download?file=%2Fserver.properties', { method: 'GET' });
  const url = res?.data?.attributes?.url;
  if (!url) throw new Error('Files API tidak memberi tautan unduhan server.properties');
  const fetchImpl = typeof fetch === 'function' ? fetch : null;
  if (!fetchImpl) throw new Error('Node.js versi ini tidak punya fetch() — butuh Node 18+');
  const fileRes = await fetchImpl(url);
  if (!fileRes.ok) throw new Error(`Gagal mengunduh server.properties (HTTP ${fileRes.status})`);
  return fileRes.text();
}

(async () => {
  bold('Baca data server dari Pterodactyl Client API');

  if (!ptero.isPteroConfigured()) {
    warn('Pterodactyl belum dikonfigurasi di .env.');
    dim('  bash scripts/env-keys.sh ptero --key ptlc_xxxx --server <server-id> --test');
    process.exit(1);
  }

  dim(`  Panel      : ${config.pterodactyl.panelUrl}`);
  dim(`  Server ID  : ${config.pterodactyl.serverId}`);
  dim(`  Client key : ${mask(config.pterodactyl.clientApiKey)}`);

  let attrs = null;
  try {
    attrs = await getServerAttributes();
  } catch (err) {
    friendlyError(err);
    process.exit(1);
  }

  if (!attrs) {
    warn('Server tidak mengembalikan data apa pun.');
    process.exit(1);
  }

  console.log('');
  ok('✓ Client API Key DITERIMA panel');
  info(`• Nama server : ${attrs.name || '-'}`);
  info(`• Node        : ${attrs.node || attrs.relationships?.node?.attributes?.name || '-'}`);
  const state = attrs.status || attrs.current_state || attrs.state || 'unknown';
  info(`• Status      : ${String(state).toLowerCase()}`);
  dim('  Artinya .bcall / .console / .link / chat in-game bisa jalan lewat API — RCON tidak wajib.');

  // Alokasi port (IP node + port default)
  const allocations = attrs.relationships?.allocations?.data || [];
  let nodeIp = '';
  let defaultPort = '';
  if (allocations.length) {
    console.log('');
    info('• Alokasi port:');
    for (const alloc of allocations) {
      const a = alloc.attributes || {};
      const ip = a.ip_alias || a.ip || '-';
      const isDefault = a.is_default || String(a.notes || '').toLowerCase().includes('default');
      defaultPort = String(a.port || '');
      if (isDefault || !nodeIp) nodeIp = ip;
      dim(`  ${ip}:${a.port}${isDefault ? ' (utama)' : ''}`);
    }
  }

  // server.properties lewat Files API
  let props = null;
  try {
    props = parseProperties(await readServerProperties());
  } catch (err) {
    console.log('');
    warn(`Tidak bisa membaca /server.properties: ${String(err.message || err).slice(0, 160)}`);
    dim('  Bisa jadi file belum ada (server belum pernah start) atau nama filenya lain.');
  }

  if (props) {
    const enableRcon = String(props['enable-rcon'] || '').toLowerCase();
    const rconPort = String(props['rcon.port'] || '25575');
    const rconPass = props['rcon.password'] || '';
    console.log('');
    info('• Setelan di server.properties:');
    dim(`  server-port   : ${props['server-port'] || '-'}`);
    dim(`  enable-rcon   : ${enableRcon || '(tidak ada)'}`);
    dim(`  rcon.port     : ${rconPort}`);
    dim(`  rcon.password : ${mask(rconPass)}`);

    if (enableRcon !== 'true') {
      console.log('');
      warn('RCON dimatikan di server. Kalau tetap ingin RCON sebagai cadangan:');
      dim('  Tambahkan di server.properties → enable-rcon=true, rcon.port=25575, rcon.password=...');
      dim('  Lalu restart server MC (bukan cuma bot).');
      process.exit(0);
    }

    if (!rconPass) {
      console.log('');
      warn('rcon.password kosong — isi dulu di server.properties, lalu restart server MC.');
      process.exit(0);
    }

    const host = nodeIp || '127.0.0.1';
    const reachable = await tcpOpen(host, rconPort);
    console.log('');
    if (reachable) {
      ok(`✓ RCON menerima koneksi di ${host}:${rconPort}`);
    } else {
      warn(`✗ RCON tidak terbuka di ${host}:${rconPort}`);
      dim('  Di Pterodactyl, port RCON harus dialokasikan dulu: panel → server → Network → Add Allocation.');
      dim(`  Setelah dialokasikan, sesuaikan rcon.port=${rconPort} (atau pakai port alokasi baru) & restart server.`);
    }
    console.log('');
    info('Isi .env (ganti <password> dengan isi rcon.password):');
    dim(
      `  bash scripts/env-keys.sh rcon --host ${host} --port ${rconPort} --password '<password>' --test`
    );
  }

  console.log('');
  dim('Catatan: jalur utama tetap Pterodactyl API yang kini sudah valid — RCON hanya cadangan.');
  process.exit(0);
})().catch((err) => {
  friendlyError(err);
  process.exit(1);
});
