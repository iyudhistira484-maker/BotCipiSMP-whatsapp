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
