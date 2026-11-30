#!/usr/bin/env node
/**
 * Verifikasi Downloader TikTok & Instagram — kualitas HD + API key sendiri
 * ═══════════════════════════════════════════════════════════════════════
 * Offline (tanpa internet, tanpa memanggil API mana pun):
 *   1. Membuktikan pemilih media memilih varian **HD** (hdplay / nowatermark_hd /
 *      resolusi tertinggi), bukan SD/watermark.
 *   2. Membuktikan mode `DOWNLOAD_QUALITY=sd` benar-benar mengambil varian SD.
 *   3. Membuktikan URL provider kustom (TIKTOK_API_URL / IG_API_URL) dibentuk
 *      benar, termasuk penyisipan `{url}` / `{key}` dan penyamaran key di laporan.
 *   4. Menampilkan urutan provider yang akan dipakai & status key (disamarkan).
 *
 * Pakai: node scripts/verify-downloader.js
 * Exit code 0 = semua PASS, 1 = ada yang gagal.
 */
const assert = require('assert');

process.env.CIPI_DISABLE_YTDLP = '1';
process.env.LOG_LEVEL = 'error';

const config = require('../config');
const {
  pickBestMedia,
  pickBestFromList,
  buildMediaRequestUrl,
  maskApiKey,
  getDownloaderPlan,
} = require('../lib/api');

const C = {
  reset: '\x1b[0m',
  bold: '\x1b[1m',
  dim: '\x1b[2m',
  green: '\x1b[1;32m',
  red: '\x1b[1;31m',
  magenta: '\x1b[1;35m',
  cyan: '\x1b[1;36m',
};

const results = [];
function check(name, fn) {
  try {
    const detail = fn();
    results.push({ ok: true, name });
    console.log(`${C.green}  ✓${C.reset} ${name}${detail ? `${C.dim} — ${detail}${C.reset}` : ''}`);
  } catch (err) {
    results.push({ ok: false, name, detail: err.message });
    console.log(`${C.red}  ✗${C.reset} ${name}\n      ${C.red}${err.message}${C.reset}`);
  }
}
function section(title) {
  console.log(`\n${C.magenta}══ ${title} ══${C.reset}`);
}

const setQuality = (hd) => {
  config.downloader.preferHd = hd;
};

console.log(`${C.bold}╭─ Verifikasi Downloader (TikTok & Instagram) ─╮${C.reset}`);
console.log(`│ Kualitas     : ${config.downloader.preferHd ? `HD (maks ${config.downloader.maxHeightHd}p)` : 'SD'}`);
console.log(`│ Batas ukuran : ${Math.round(config.downloader.maxDownloadBytes / (1024 * 1024))} MB`);
console.log(`│ API key TT   : ${maskApiKey(config.downloader.tiktokApiKey)}`);
console.log(`│ API key IG   : ${maskApiKey(config.downloader.instagramApiKey)}`);
console.log(`╰──────────────────────────────────────────────╯`);

section('1. Pemilihan kualitas HD');

check('TikWM: hdplay (HD) dipilih, bukan play (SD)', () => {
  setQuality(true);
  const payload = {
    code: 0,
    data: {
      title: 'Video Uji',
      play: 'https://cdn.tikwm.test/video-sd.mp4',
      hdplay: 'https://cdn.tikwm.test/video-hd.mp4',
      wmplay: 'https://cdn.tikwm.test/video-wm.mp4',
    },
  };
  const picked = pickBestMedia(payload);
  assert(picked, 'tidak ada media terpilih');
  assert.strictEqual(picked.mediaUrl, 'https://cdn.tikwm.test/video-hd.mp4', `dipilih: ${picked.mediaUrl}`);
  assert.strictEqual(picked.quality, 'HD');
  return 'video-hd.mp4 (HD)';
});

check('Vreden: nowatermark_hd dipilih, bukan nowatermark biasa', () => {
  setQuality(true);
  const payload = {
    result: {
      title: 'Vreden Uji',
      data: [
        { type: 'nowatermark', url: 'https://cdn.vreden.test/nowm.mp4' },
        { type: 'nowatermark_hd', url: 'https://cdn.vreden.test/nowm-hd.mp4' },
      ],
    },
  };
  const picked = pickBestMedia(payload);
  assert(picked && /nowm-hd\.mp4$/.test(picked.mediaUrl), `dipilih: ${picked && picked.mediaUrl}`);
  return 'nowm-hd.mp4 (HD, tanpa watermark)';
});

check('Instagram: resolusi tertinggi dipilih dari beberapa kandidat', () => {
  setQuality(true);
  const picked = pickBestFromList(
    [
      { url: 'https://cdn.ig.test/reel-480.mp4', type: 'video', height: 480 },
      { url: 'https://cdn.ig.test/reel-1080.mp4', type: 'video', height: 1080 },
      { url: 'https://cdn.ig.test/thumb.jpg', type: 'image', height: 320 },
    ],
    { preferHd: true }
  );
  assert(picked && /reel-1080\.mp4$/.test(picked.mediaUrl), `dipilih: ${picked && picked.mediaUrl}`);
  assert.strictEqual(picked.type, 'video');
  return 'reel-1080.mp4 (1080p), thumbnail diabaikan';
});

check('Carousel foto IG: diurutkan dari resolusi terbesar', () => {
  setQuality(true);
  const picked = pickBestFromList(
    [
      { url: 'https://cdn.ig.test/1-640.jpg', type: 'image', height: 640 },
      { url: 'https://cdn.ig.test/2-1080.jpg', type: 'image', height: 1080 },
    ],
    { preferHd: true }
  );
  assert(picked && picked.type === 'images', 'bukan hasil images');
  assert(/2-1080\.jpg$/.test(picked.images[0]), `urutan: ${picked.images.join(', ')}`);
  return `${picked.images.length} foto, terbesar lebih dulu`;
});

check('Mode SD (DOWNLOAD_QUALITY=sd) mengambil varian lebih kecil', () => {
  setQuality(false);
  const payload = {
    data: {
      play: 'https://cdn.tikwm.test/video-sd.mp4',
      hdplay: 'https://cdn.tikwm.test/video-hd.mp4',
    },
  };
  const picked = pickBestMedia(payload);
  assert(picked && /video-sd\.mp4$/.test(picked.mediaUrl), `dipilih: ${picked && picked.mediaUrl}`);
  setQuality(true);
  return 'video-sd.mp4 saat mode SD';
});

section('2. API key / endpoint kustom');

check('URL provider dibentuk benar (parameter url + apikey)', () => {
  const built = buildMediaRequestUrl(
    'https://api.contoh.test/dl',
    'https://www.tiktok.com/@user/video/123',
    'KEY-RAHASIA-123'
  );
  assert(built.startsWith('https://api.contoh.test/dl?url='), built);
  assert(built.includes(encodeURIComponent('https://www.tiktok.com/@user/video/123')), 'url tidak ter-encode');
  assert(built.includes('apikey=KEY-RAHASIA-123'), 'apikey tidak disertakan');
  return built.replace('KEY-RAHASIA-123', 'KEY-•••');
});

check('Placeholder {url} dan {key} tersubstitusi tanpa duplikasi', () => {
  const built = buildMediaRequestUrl(
    'https://api.contoh.test/dl?u={url}&token={key}',
    'https://www.instagram.com/reel/abc/',
    'IGKEY99'
  );
  assert(built.includes('token=IGKEY99'), built);
  assert(!built.includes('{url}') && !built.includes('{key}'), 'placeholder tidak diganti');
  assert(!/[?&]url=/.test(built), 'parameter url dobel');
  return 'placeholder terganti, tanpa parameter ganda';
});

check('API key disamarkan di laporan (tidak membocorkan key penuh)', () => {
  const masked = maskApiKey('SUPER-SECRET-API-KEY-12345');
  assert(!masked.includes('SECRET'), `bocor: ${masked}`);
  assert(masked.includes('SUPE'), masked);
  const empty = maskApiKey('');
  assert(/belum diisi/i.test(empty));
  return `${masked} / kosong → ${empty}`;
});

check('Provider kustom masuk urutan pertama saat TIKTOK/IG_API_URL diisi', () => {
  const original = { ...config.downloader };
  try {
    config.downloader.tiktokApiUrl = 'https://api.contoh.test/tt?url={url}&key={key}';
    config.downloader.tiktokApiKey = 'TT-KEY-123456';
    config.downloader.instagramApiUrl = 'https://api.contoh.test/ig';
    config.downloader.instagramApiKey = 'IG-KEY-123456';
    const ttPlan = getDownloaderPlan('tiktok');
    const igPlan = getDownloaderPlan('instagram');
    assert(/API Key TikTok/.test(ttPlan.order[0]), `urutan TT: ${ttPlan.order.join(' > ')}`);
    assert(/API Key Instagram/.test(igPlan.order[0]), `urutan IG: ${igPlan.order.join(' > ')}`);
    assert(!JSON.stringify(ttPlan.keys).includes('TT-KEY-123456'), 'key TT bocor di plan');
    assert(!JSON.stringify(igPlan.keys).includes('IG-KEY-123456'), 'key IG bocor di plan');
    return 'custom → Cobalt → provider publik';
  } finally {
    Object.assign(config.downloader, original);
  }
});

section('3. Rencana unduhan aktif');

for (const platform of ['tiktok', 'instagram']) {
  const plan = getDownloaderPlan(platform);
  console.log(`${C.cyan}  ${platform.toUpperCase()}${C.reset} — kualitas ${plan.quality} · batas file ${plan.maxDownloadMb} MB`);
  console.log(`${C.dim}    urutan: ${plan.order.join(' → ')}${C.reset}`);
  console.log(`${C.dim}    key   : TT ${plan.keys.tiktokApiKey} | IG ${plan.keys.instagramApiKey} | Cobalt ${plan.keys.cobaltEndpoint}${C.reset}`);
}

const passed = results.filter((r) => r.ok).length;
const failed = results.length - passed;
section('Hasil');
if (failed === 0) {
  console.log(`${C.green}${C.bold}  PASS ${passed}/${results.length}${C.reset} — pemilihan HD & API key kustom sesuai harapan.`);
} else {
  console.log(`${C.red}${C.bold}  GAGAL ${failed}/${results.length}${C.reset}:`);
  results.filter((r) => !r.ok).forEach((r) => console.log(`${C.red}   ✗ ${r.name}${C.reset}\n     ${r.detail}`));
}

if (!config.downloader.tiktokApiUrl && !config.downloader.instagramApiUrl) {
  console.log(
    `${C.dim}\n  Catatan: TIKTOK_API_URL / IG_API_URL belum diisi di .env — bot memakai provider publik\n  (TikWM/Cobalt/Vreden/…) dengan prioritas HD. Isi bila ingin API key sendiri dipakai lebih dulu.${C.reset}`
  );
}
console.log('');

process.exit(failed === 0 ? 0 : 1);
