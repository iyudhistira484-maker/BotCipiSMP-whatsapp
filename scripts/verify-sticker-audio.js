#!/usr/bin/env node
/**
 * verify-sticker-audio.js — uji pipeline `.stickeraudio` tanpa WhatsApp & tanpa jaringan.
 *
 * Video uji dibuat sendiri oleh ffmpeg (testsrc + sine tone), lalu diperiksa:
 *  1. deteksi track audio (ada / tidak ada)
 *  2. ekstraksi audio ke Opus dalam OGG + batas durasi
 *  3. video + suara -> stiker WebP animasi DAN voice note sekaligus
 *  4. pesan error ramah untuk video tanpa suara
 *
 * Jalankan: npm run verify:stickeraudio
 */
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');
const { promisify } = require('util');

const execFileAsync = promisify(execFile);

const TMP_DIR = path.join(os.tmpdir(), `cipismp-verify-saudio-${process.pid}`);
fs.rmSync(TMP_DIR, { recursive: true, force: true });
fs.mkdirSync(TMP_DIR, { recursive: true });

process.env.LOG_LEVEL = 'error';
process.env.DB_PATH = path.join(TMP_DIR, 'saudio.db');

const config = require('../config');
const {
  hasAudioTrack,
  extractAudioNote,
  videoToSoundSticker,
  getFfmpegPath,
} = require('../lib/sticker');

let pass = 0;
let fail = 0;

function check(name, fn) {
  try {
    const result = fn();
    if (result && typeof result.then === 'function') {
      return result.then(
        () => {
          pass += 1;
          console.log(`\u001b[1;32m  ✓\u001b[0m ${name}`);
        },
        (err) => {
          fail += 1;
          console.error(`\u001b[1;31m  ✗\u001b[0m ${name} — ${err.message}`);
        }
      );
    }
    pass += 1;
    console.log(`\u001b[1;32m  ✓\u001b[0m ${name}`);
  } catch (err) {
    fail += 1;
    console.error(`\u001b[1;31m  ✗\u001b[0m ${name} — ${err.message}`);
  }
  return Promise.resolve();
}

function eq(actual, expected, label) {
  if (actual !== expected) {
    throw new Error(`${label}: diharapkan ${JSON.stringify(expected)}, dapat ${JSON.stringify(actual)}`);
  }
}

/** Durasi OGG (Opus) dibaca dari granule position halaman terakhir. */
function probeOggSeconds(buffer) {
  let lastGranule = -1;
  for (let i = 0; i < buffer.length - 14; i += 1) {
    if (buffer[i] === 0x4f && buffer[i + 1] === 0x67 && buffer[i + 2] === 0x67 && buffer[i + 3] === 0x53) {
      const granule = Number(buffer.readBigUInt64LE(i + 6));
      if (Number.isFinite(granule) && granule > lastGranule) lastGranule = granule;
    }
  }
  if (lastGranule <= 0) return 0;
  return lastGranule / 48000;
}

async function makeVideo({ seconds, withAudio, fps = 12 }) {
  const out = path.join(TMP_DIR, `src-${withAudio ? 'aud' : 'silent'}-${seconds}s.mp4`);
  const args = ['-y', '-f', 'lavfi', '-i', `testsrc=size=320x240:rate=${fps}:duration=${seconds}`];
  if (withAudio) args.push('-f', 'lavfi', '-i', `sine=frequency=440:duration=${seconds}`);
  args.push('-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-preset', 'ultrafast');
  if (withAudio) args.push('-c:a', 'aac', '-b:a', '96k', '-shortest');
  else args.push('-an');
  args.push(out);
  await execFileAsync(getFfmpegPath(), args, { timeout: 60000 });
  return fs.readFileSync(out);
}

(async () => {
  console.log('\u001b[1;35mSticker Audio — verifikasi pipeline\u001b[0m');

  let withSound;
  let silent;
  try {
    withSound = await makeVideo({ seconds: 3, withAudio: true });
    silent = await makeVideo({ seconds: 2, withAudio: false });
  } catch (err) {
    console.error(`\u001b[1;31m  ✗ ffmpeg tidak bisa membuat video uji — ${err.message}\u001b[0m`);
    fs.rmSync(TMP_DIR, { recursive: true, force: true });
    process.exit(1);
  }

  await check('Video uji bersuara terbaca sebagai punya track audio', async () => {
    eq(await hasAudioTrack(withSound), true, 'deteksi audio');
  });

  await check('Video uji tanpa suara terbaca sebagai tanpa track audio', async () => {
    eq(await hasAudioTrack(silent), false, 'deteksi audio');
  });

  await check('Audio video diekstrak menjadi Opus di dalam container OGG', async () => {
    const ogg = await extractAudioNote(withSound, { maxSeconds: 3 });
    eq(ogg.subarray(0, 4).toString('latin1'), 'OggS', 'header OGG');
    if (ogg.length < 2000) throw new Error(`audio terlalu kecil (${ogg.length} byte)`);
    const secs = probeOggSeconds(ogg);
    if (!(secs > 2 && secs <= 4)) throw new Error(`durasi audio janggal: ${secs.toFixed(2)} detik`);
  });

  await check('Durasi audio dipotong mengikuti maxSeconds', async () => {
    const longVideo = await makeVideo({ seconds: 6, withAudio: true });
    const ogg = await extractAudioNote(longVideo, { maxSeconds: 2 });
    const secs = probeOggSeconds(ogg);
    if (secs > 2.6) throw new Error(`audio tidak terpotong (${secs.toFixed(2)} detik > 2,6)`);
  });

  await check('videoToSoundSticker menghasilkan WebP animasi + voice note sekaligus', async () => {
    const { sticker, audio } = await videoToSoundSticker(withSound, { maxSeconds: 3 });
    eq(sticker.subarray(0, 4).toString('latin1'), 'RIFF', 'header WebP');
    eq(sticker.subarray(8, 12).toString('latin1'), 'WEBP', 'container WebP');
    if (!Buffer.isBuffer(audio) || audio.subarray(0, 4).toString('latin1') !== 'OggS') {
      throw new Error('audio hasil gabungan bukan OGG');
    }
    // Stiker tidak boleh menyimpan audio (WhatsApp menolak WebP dengan audio).
    if (sticker.includes(Buffer.from('OggS'))) throw new Error('WebP stiker tidak boleh berisi audio');
  });

  await check('Video tanpa suara ditolak dengan pesan yang jelas', async () => {
    let message = '';
    try {
      await extractAudioNote(silent, { maxSeconds: 2 });
    } catch (err) {
      message = err.message;
    }
    if (!/tidak punya track suara/i.test(message)) {
      throw new Error(`pesan error tidak sesuai: "${message}"`);
    }
  });

  await check('Batas durasi default mengikuti config.sticker.maxVideoSeconds', async () => {
    eq(Number(config.sticker.maxVideoSeconds), 7, 'maxVideoSeconds');
  });

  fs.rmSync(TMP_DIR, { recursive: true, force: true });

  const total = pass + fail;
  if (fail === 0) {
    console.log(`\u001b[1;32m\u001b[1m  PASS ${pass}/${total}\u001b[0m — stiker bersuara siap dipakai.`);
    process.exit(0);
  }
  console.log(`\u001b[1;31m\u001b[1m  FAIL ${fail}/${total}\u001b[0m — periksa pipeline audio.`);
  process.exit(1);
})();
