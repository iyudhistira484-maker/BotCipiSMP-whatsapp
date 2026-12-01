/**
 * build-panel-html.js — membuat satu file HTML mandiri dari panel asli.
 *
 * Sumber tunggal markup adalah `panel/public/index.html`. Script ini hanya
 * menyalin file itu lalu menanam (inline) `styles.css`, `charts.js`, dan
 * `app.js` ke dalamnya, sehingga hasilnya bisa dibuka langsung sebagai file
 * (mis. untuk preview statis) tanpa server.
 *
 * Catatan penting:
 * - Script ini TIDAK menulis ulang `index.html`. Versi lama mengganti file itu
 *   dengan template duplikat di dalam script, sehingga setiap view baru
 *   (mis. WhatsApp Pairing) hilang begitu `npm run panel:build` dijalankan.
 * - Keluaran ditulis ke `panel/public/panel-standalone.html` (di-gitignore).
 *
 * Jalankan: npm run panel:build
 */

'use strict';

const fs = require('fs');
const path = require('path');

const pubDir = path.join(__dirname, '..', 'panel', 'public');
const read = (name) => fs.readFileSync(path.join(pubDir, name), 'utf8');

let html = read('index.html');
const css = read('styles.css');
const chartsJs = read('charts.js');
const appJs = read('app.js');

function inlineOnce(source, pattern, replacement, label) {
  if (!pattern.test(source)) {
    throw new Error(`[BUILD] Tag ${label} tidak ditemukan di index.html — periksa markup.`);
  }
  return source.replace(pattern, replacement);
}

// 1. CSS utama -> <style> (vendor xterm.css dibiarkan sebagai link).
html = inlineOnce(
  html,
  /<link rel="stylesheet" href="\/styles\.css[^"]*"\s*\/>/,
  `<style id="cp-design-system">\n${css}\n  </style>`,
  'styles.css'
);

// 2. charts.js & app.js -> <script> inline.
html = inlineOnce(
  html,
  /<script src="\/charts\.js[^"]*"><\/script>/,
  `<script>\n${chartsJs}\n  </script>`,
  'charts.js'
);
html = inlineOnce(
  html,
  /<script src="\/app\.js[^"]*"><\/script>/,
  `<script>\n${appJs}\n  </script>`,
  'app.js'
);

// 3. Tandai bahwa file ini hasil build (bukan sumber utama).
html = html.replace(
  '</head>',
  '  <meta name="cp-build" content="standalone-inline" />\n</head>'
);

const outFile = path.join(pubDir, 'panel-standalone.html');
fs.writeFileSync(outFile, html, 'utf8');
const kb = (Buffer.byteLength(html) / 1024).toFixed(1);
console.log(`[BUILD] ${path.relative(process.cwd(), outFile)} — ${kb} KB (CSS + charts.js + app.js inline)`);
console.log('[BUILD] index.html tidak diubah: itu sumber markup utama.');
