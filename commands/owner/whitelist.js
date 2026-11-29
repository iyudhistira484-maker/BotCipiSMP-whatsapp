const config = require('../../config');
const { getDb, isOwner, addAuditLog } = require('../../lib/database');
const {
  syncWhitelistForJid,
  removeWhitelistForJid,
  getWhitelistState,
} = require('../../lib/mc-whitelist');
const {
  renderBox,
  formatSuccess,
  formatWarning,
  formatError,
  keep,
  mono,
} = require('../../lib/smallcaps');

module.exports = {
  name: 'whitelist',
  alias: ['wl', 'autowl'],
  category: 'owner',
  description: 'Sinkronkan whitelist Minecraft untuk semua akun tertaut (Khusus Owner)',
  cooldown: 5,
  groupOnly: false,
  adminOnly: false,
  ownerOnly: true,
  premiumOnly: false,

  async execute(ctx) {
    const { senderJid, args, prefix } = ctx;
    const p = prefix || config.prefix || '.';

    if (!Boolean(ctx.isOwner || isOwner(senderJid))) {
      return ctx.reply(formatError('Khusus Owner', ['Sinkronisasi whitelist hanya untuk Owner.']));
    }

    const sub = String(args[0] || '').toLowerCase();
    const db = getDb();

    if (!sub || sub === 'status') {
      const rows = db.all(
        "SELECT status, whitelist_status AS wl, COUNT(*) AS total FROM links WHERE status IN ('linked','verified') GROUP BY status, wl"
      );
      const total = rows.reduce((acc, row) => acc + Number(row.total || 0), 0);
      const added = rows
        .filter((row) => row.wl === 'added')
        .reduce((acc, row) => acc + Number(row.total || 0), 0);
      const failed = rows
        .filter((row) => row.wl === 'failed')
        .reduce((acc, row) => acc + Number(row.total || 0), 0);

      return ctx.reply(
        renderBox(
          'ᴡʜɪᴛᴇʟɪꜱᴛ ꜱᴇʀᴠᴇʀ',
          [
            `✦ Akun tertaut : ${keep(String(total))}`,
            `✦ Sudah di-WL  : ${keep(String(added))}`,
            `✦ Gagal        : ${keep(String(failed))}`,
            '',
            `${mono(`${p}whitelist sync`)} — tambahkan semua yang belum masuk`,
            `${mono(`${p}whitelist cek <nomor/nama>`)} — lihat status satu akun`,
          ],
          { footer: config.footer }
        )
      );
    }

    if (sub === 'sync') {
      const pending = db.all(
        `SELECT jid, mc_username FROM links
         WHERE status IN ('linked','verified') AND whitelist_status <> 'added'
         ORDER BY updated_at DESC LIMIT 50`
      );

      if (pending.length === 0) {
        return ctx.reply(formatSuccess('Whitelist Sudah Sinkron', ['Semua akun tertaut sudah ada di whitelist server.']));
      }

      let ok = 0;
      const failedList = [];
      for (const row of pending) {
        const res = await syncWhitelistForJid(row.jid);
        if (res.ok) ok += 1;
        else failedList.push(`${row.mc_username}: ${res.error || res.status}`);
      }

      addAuditLog({
        category: 'mc_whitelist',
        actorJid: senderJid,
        target: 'bulk_sync',
        action: 'whitelist_bulk_sync',
        details: { total: pending.length, ok, failed: failedList.length },
      });

      return ctx.reply(
        (failedList.length === 0 ? formatSuccess : formatWarning)('Sinkronisasi Whitelist', [
          `✦ Berhasil : ${keep(String(ok))}/${keep(String(pending.length))}`,
          ...(failedList.length > 0 ? ['', '◦ Gagal:', ...failedList.slice(0, 5).map((line) => `  – ${keep(line)}`)] : []),
        ])
      );
    }

    if (sub === 'cek') {
      const target = String(args.slice(1).join(' ') || '').trim();
      if (!target) {
        return ctx.reply(formatError('Target Kosong', [`Contoh: ${mono(`${p}whitelist cek 6281234567890`)}`]));
      }
      const digits = target.replace(/[^0-9]/g, '');
      const row = digits
        ? db.get('SELECT jid FROM links WHERE jid LIKE ? LIMIT 1', [`${digits}%`])
        : db.get('SELECT jid FROM links WHERE LOWER(mc_username) = ? LIMIT 1', [target.toLowerCase()]);
      if (!row) return ctx.reply(formatError('Tidak Ditemukan', ['Tidak ada akun tertaut dengan kata kunci itu.']));

      const state = getWhitelistState(row.jid);
      return ctx.reply(
        renderBox('ꜱᴛᴀᴛᴜꜱ ᴡʜɪᴛᴇʟɪꜱᴛ', [
          `✦ Akun MC  : ${keep(state.mcUsername || '-')}`,
          `✦ Edisi    : ${state.isBedrock ? 'Bedrock / Geyser' : 'Java'}`,
          `✦ Whitelist: ${keep(state.status || 'pending')} ${state.note ? `(${keep(state.note)})` : ''}`,
          '',
          `${mono(`${p}whitelist sync`)} untuk menambahkan yang tertunda`,
        ], { footer: config.footer })
      );
    }

    if (sub === 'hapus') {
      const target = String(args[1] || '').trim().replace(/[^0-9]/g, '');
      if (!target) return ctx.reply(formatError('Nomor Kosong', [`Contoh: ${mono(`${p}whitelist hapus 6281234567890`)}`]));
      const row = db.get('SELECT jid FROM links WHERE jid LIKE ? LIMIT 1', [`${target}%`]);
      if (!row) return ctx.reply(formatError('Tidak Ditemukan', ['Nomor itu belum tertaut ke akun Minecraft.']));
      const res = await removeWhitelistForJid(row.jid);
      return ctx.reply(
        res.ok
          ? formatSuccess('Whitelist Dicabut', ['Akun tersebut sudah dikeluarkan dari whitelist server.'])
          : formatError('Gagal Mencabut', [res.error || 'Server tidak merespons.'])
      );
    }

    return ctx.reply(
      formatWarning('Subcommand Tidak Dikenal', [
        `Gunakan ${mono(`${p}whitelist status`)}, ${mono(`${p}whitelist sync`)}, ${mono(`${p}whitelist cek <nomor>`)}.`,
      ])
    );
  },
};
