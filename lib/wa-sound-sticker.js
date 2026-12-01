/**
 * wa-sound-sticker.js — kirim "sound sticker" WhatsApp: stiker + audio dalam
 * SATU pesan (ikon speaker di pojok stiker), bukan voice note terpisah.
 *
 * Cara kerja resmi WhatsApp (diverifikasi dari build WhatsApp Web yang punya
 * fitur `sound_stickers_creation_enabled`):
 *   - stiker WebP diunggah seperti biasa -> stickerMessage
 *   - audio Opus diunggah seperti media biasa -> audioMessage
 *   - audioMessage ditempel ke DALAM stickerMessage:
 *       stickerMessage.audioMessage = audioMessage
 *     (field 26 pada proto Message.StickerMessage, wire tag 210)
 *
 * Baileys 7.0.0-rc14 yang kita pakai belum punya field itu di WAProto-nya,
 * sehingga encode() akan membuang `audioMessage`. Karena itu encode milik
 * StickerMessage ditambal sekali di runtime: field 26 ditulis manual persis
 * seperti yang dihasilkan generator protobuf WhatsApp. Penerima yang belum
 * dapat fitur ini tetap melihat stiker biasa (field tak dikenal diabaikan).
 */
'use strict';

const { baileysLogger, logger } = require('./logger');

let patched = false;

/** Wire tag field 26 (audioMessage) di dalam Message.StickerMessage. */
const STICKER_AUDIO_TAG = 210;

/**
 * Tambal proto.Message.StickerMessage.encode agar menulis audioMessage.
 * Idempoten & aman: hanya menambah bytes kalau `audioMessage` diisi.
 * @returns {boolean} true bila proto mendukung (atau sudah ditambal)
 */
function patchStickerAudioProto(proto) {
  const StickerMessage = proto?.Message?.StickerMessage;
  if (!StickerMessage || !proto?.Message?.AudioMessage) return false;
  if (StickerMessage.__cipiAudioPatch) {
    patched = true;
    return true;
  }

  const originalEncode = StickerMessage.encode;
  StickerMessage.encode = function encode(message, writer) {
    const result = originalEncode.call(this, message, writer);
    if (message && message.audioMessage) {
      proto.Message.AudioMessage.encode(
        message.audioMessage,
        result.uint32(STICKER_AUDIO_TAG).fork()
      ).ldelim();
    }
    return result;
  };
  StickerMessage.__cipiAudioPatch = true;
  patched = true;
  logger.debug('WA:SOUND-STICKER', 'proto StickerMessage.audioMessage (field 26) aktif');
  return true;
}

/**
 * Unggah stiker + audio menjadi satu stickerMessage.
 * Dipisah dari socket supaya bisa diuji dengan fungsi unggah tiruan.
 */
async function buildSoundStickerMessage(baileys, { sticker, audio, seconds, jid, upload }) {
  if (typeof upload !== 'function') {
    throw new Error('Fungsi unggah media belum siap.');
  }
  patchStickerAudioProto(baileys.proto);

  const uploadOptions = {
    upload,
    logger: baileysLogger,
    jid,
    mediaUploadTimeoutMs: 120000,
  };

  const [stickerMedia, audioMedia] = await Promise.all([
    baileys.prepareWAMessageMedia(
      { sticker, isAnimated: true, mimetype: 'image/webp' },
      uploadOptions
    ),
    baileys.prepareWAMessageMedia(
      {
        audio,
        mimetype: 'audio/ogg; codecs=opus',
        ptt: false,
        seconds: Number(seconds) || undefined,
      },
      uploadOptions
    ),
  ]);

  const stickerMessage = stickerMedia?.stickerMessage || stickerMedia?.message?.stickerMessage;
  const audioMessage = audioMedia?.audioMessage || audioMedia?.message?.audioMessage;
  if (!stickerMessage) throw new Error('Media stiker gagal disiapkan WhatsApp.');
  if (!audioMessage) throw new Error('Audio stiker gagal disiapkan WhatsApp.');

  stickerMessage.stickerSentTs = stickerMessage.stickerSentTs || Date.now();
  stickerMessage.audioMessage = audioMessage;
  return stickerMessage;
}

/**
 * Kirim stiker bersuara sebagai satu pesan.
 * @returns {Promise<object>} WAMessage yang dikirim
 */
async function sendSoundSticker(sock, jid, { sticker, audio, seconds, quoted }) {
  if (!sock || typeof sock.relayMessage !== 'function') {
    throw new Error('Socket WhatsApp belum siap mengirim stiker bersuara.');
  }
  if (typeof sock.waUploadToServer !== 'function') {
    throw new Error('Socket WhatsApp tidak punya fungsi unggah media.');
  }

  const baileys = await import('@whiskeysockets/baileys');
  const stickerMessage = await buildSoundStickerMessage(baileys, {
    sticker,
    audio,
    seconds,
    jid,
    upload: sock.waUploadToServer,
  });

  const messageId = baileys.generateMessageIDV2
    ? baileys.generateMessageIDV2(sock.user?.id)
    : `3EB0${Date.now().toString(16).toUpperCase()}`;

  const fullMessage = baileys.generateWAMessageFromContent(
    jid,
    { stickerMessage },
    { quoted, messageId, timestamp: new Date() }
  );

  await sock.relayMessage(jid, fullMessage.message, { messageId: fullMessage.key.id });
  return fullMessage;
}

module.exports = {
  STICKER_AUDIO_TAG,
  patchStickerAudioProto,
  buildSoundStickerMessage,
  sendSoundSticker,
};
