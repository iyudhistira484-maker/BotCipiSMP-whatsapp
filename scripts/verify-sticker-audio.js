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

  // ─── Sound sticker: audio di dalam stickerMessage (satu gelembung) ───
  const baileys = await import('@whiskeysockets/baileys');
  const {
    STICKER_AUDIO_TAG,
    patchStickerAudioProto,
    buildSoundStickerMessage,
  } = require('../lib/wa-sound-sticker');

  await check('Proto StickerMessage ditambal sekali saja (idempoten)', () => {
    eq(patchStickerAudioProto(baileys.proto), true, 'patch pertama');
    eq(patchStickerAudioProto(baileys.proto), true, 'patch kedua');
    eq(baileys.proto.Message.StickerMessage.__cipiAudioPatch, true, 'penanda patch');
    eq(STICKER_AUDIO_TAG, 210, 'wire tag field 26');
  });

  const fakeUpload = async () => ({
    mediaUrl: 'https://mmg.whatsapp.net/v/t62.7118-24/mock.enc',
    directPath: '/v/t62.7118-24/mock.enc',
  });

  await check('buildSoundStickerMessage menempelkan audioMessage ke stickerMessage', async () => {
    const { sticker, audio } = await videoToSoundSticker(withSound, { maxSeconds: 2 });
    const stickerMessage = await buildSoundStickerMessage(baileys, {
      sticker,
      audio,
      seconds: 2,
      jid: '6281234567890@s.whatsapp.net',
      upload: fakeUpload,
    });

    if (!stickerMessage.url) throw new Error('stickerMessage tanpa url hasil unggah');
    if (!stickerMessage.audioMessage) throw new Error('audioMessage tidak ditempel di stiker');
    eq(stickerMessage.audioMessage.mimetype, 'audio/ogg; codecs=opus', 'mimetype audio');
    eq(Number(stickerMessage.audioMessage.seconds), 2, 'durasi audio');
    if (!stickerMessage.audioMessage.mediaKey) throw new Error('audioMessage tanpa mediaKey');
    if (!stickerMessage.audioMessage.fileEncSha256) throw new Error('audioMessage tanpa fileEncSha256');
    if (Number(stickerMessage.audioMessage.fileLength) <= 0) throw new Error('audioMessage tanpa fileLength');
  });

  await check('Hasil encode memuat field 26 (audio) di dalam stickerMessage', async () => {
    const { sticker, audio } = await videoToSoundSticker(withSound, { maxSeconds: 2 });
    const stickerMessage = await buildSoundStickerMessage(baileys, {
      sticker, audio, seconds: 2, jid: '6281234567890@s.whatsapp.net', upload: fakeUpload,
    });
    const encoded = baileys.proto.Message.encode({ stickerMessage }).finish();
    const hex = Buffer.from(encoded).toString('hex');
    // tag 210 = 0xD2 0x01 (varint field 26, wire type 2)
    if (!hex.includes('d201')) throw new Error('field 26 tidak tertulis di payload');

    // decode memakai skema lama (tanpa patch decode) harus tetap aman
    const decoded = baileys.proto.Message.decode(encoded);
    eq(Boolean(decoded.stickerMessage), true, 'stickerMessage terbaca');
    if (!decoded.stickerMessage.url) throw new Error('field stiker hilang setelah decode');
  });

  await check('Tanpa fungsi unggah, stiker bersuara ditolak dengan jelas', async () => {
    let message = '';
    try {
      await buildSoundStickerMessage(baileys, {
        sticker: Buffer.from('RIFF'), audio: Buffer.from('OggS'), jid: 'x@s.whatsapp.net',
      });
    } catch (err) {
      message = err.message;
    }
    if (!/unggah media/i.test(message)) throw new Error(`pesan error tidak sesuai: "${message}"`);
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
