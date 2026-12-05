const fs = require('fs');
const path = require('path');
const config = require('../../config');
const { isOwner } = require('../../lib/database');
const { renderBox, keep } = require('../../lib/smallcaps');

/** Samarkan nomor: 6393****921 */
function maskPhone(value) {
  const digits = String(value || '').replace(/[^0-9]/g, '');
  if (!digits) return '(kosong)';
  if (digits.length <= 6) return digits;
  return `${digits.slice(0, 4)}****${digits.slice(-3)}`;
}

/**
 * Baca OWNER_NUMBERS langsung dari file .env di disk.
 * Dipakai untuk mendeteksi kasus ".env sudah diubah tapi proses masih memakai
 * nilai lama" (belum di-restart atau env PM2 mengunci nilai sebelumnya).
 */
function ownerNumbersFromEnvFile() {
  try {
    const file = path.join(__dirname, '..', '..', '.env');
    const raw = fs.readFileSync(file, 'utf8');
    const line = raw.split(/\r?\n/).find((l) => /^\s*OWNER_NUMBERS\s*=/.test(l));
    if (!line) return null;
    return line
      .slice(line.indexOf('=') + 1)
      .split(',')
      .map((v) => v.replace(/[^0-9]/g, ''))
      .filter(Boolean);
  } catch {
    return null;
  }
}

module.exports = {
  name: 'cekjid',
  alias: ['whoami', 'idku', 'cekowner'],
  category: 'info',
  description: 'Tampilkan JID & nomor yang terbaca bot, plus status Owner (untuk menelusuri command owner yang ditolak)',
  cooldown: 3,
  groupOnly: false,
  adminOnly: false,
  ownerOnly: false,
  premiumOnly: false,

  async execute(ctx) {
    const { sock, msg, chatJid, senderJid, senderNumber } = ctx;
    const owners = Array.isArray(config.ownerNumbers) ? config.ownerNumbers : [];

    // Nomor yang benar-benar dibandingkan bot dengan OWNER_NUMBERS
    const phoneChecked = senderNumber || senderJid.replace(/[^0-9]/g, '');
    const ownerOk = isOwner(senderJid);
    const isLid = String(senderJid || '').endsWith('@lid');

    const lines = [
      `✦ JID kamu    : ${keep(senderJid || '-')}`,
      `✦ Nomor saya  : ${keep(phoneChecked ? maskPhone(phoneChecked) : '(tidak terbaca)')}`,
      `✦ Status      : ${ownerOk ? 'OWNER ✓' : 'bukan owner'}`,
      `✦ Owner di bot: ${owners.length ? owners.map(maskPhone).join(', ') : '(kosong)'}`,
      `✦ JID bot     : ${keep(sock?.user?.id || '-')}`,
    ];

    if (isLid && !ownerOk) {
      lines.push('◦ JID kamu berbentuk @lid (WhatsApp multi-device) dan belum bisa dipetakan ke nomor.');
      lines.push('◦ Solusi: kirim command sekali dari dalam grup yang ada aku, atau restart bot.');
    } else if (!ownerOk) {
      lines.push('◦ Nomor di atas tidak ada di OWNER_NUMBERS — samakan angkanya (tanpa +, tanpa 0 depan), lalu pm2 restart.');
    }
    const envFileOwners = ownerNumbersFromEnvFile();
    const envFileChanged =
      Array.isArray(envFileOwners) && envFileOwners.join(',') !== owners.join(',');
    if (envFileChanged) {
      lines.push(
        `◦ File .env berisi: ${envFileOwners.length ? envFileOwners.map(maskPhone).join(', ') : '(kosong)'}`
      );
      lines.push('◦ Proses masih memakai nilai lama — jalankan: pm2 restart cipismp-wa-bot --update-env');
    }
    if (!owners.length) {
      lines.push('◦ OWNER_NUMBERS masih kosong di .env — isi lalu jalankan: pm2 restart cipismp-wa-bot');
    }

    await sock.sendMessage(
      chatJid,
      {
        text: renderBox('ᴄᴇᴋ ᴊɪᴅ & ᴏᴡɴᴇʀ', lines, { footer: config.footer }),
      },
      { quoted: msg }
    );
  },
};
