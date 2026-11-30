const config = require('../../config');
const { isOwner, addAuditLog } = require('../../lib/database');
const {
  normalizeGroupJid,
  isEnabled,
  setEnabled,
  addGroup,
  removeGroup,
  isWhitelisted,
  getEntry,
  listGroups,
  countGroups,
} = require('../../lib/group-whitelist');
const {
  renderBox,
  formatSuccess,
  formatWarning,
  formatError,
  keep,
  mono,
} = require('../../lib/smallcaps');

/**
 * .grouplist — kelola grup WhatsApp mana yang boleh memakai bot.
 *
 * Berbeda dengan `.whitelist` (sinkronisasi whitelist Minecraft),
 * command ini mengatur gerbang grup di level bot WhatsApp.
 */
module.exports = {
  name: 'grouplist',
  alias: ['gwl', 'wg', 'grupwhitelist', 'whitelistgrup'],
  category: 'owner',
  description: 'Kelola grup yang boleh memakai bot saat mode whitelist aktif (Khusus Owner)',
  cooldown: 3,
  groupOnly: false,
  adminOnly: false,
  ownerOnly: true,
  premiumOnly: false,

  async execute(ctx) {
    const { senderJid, args, prefix, chatJid, isGroup, groupMeta, reply } = ctx;
    const p = prefix || config.prefix || '.';

    if (!Boolean(ctx.isOwner || isOwner(senderJid))) {
      return reply(formatError('Khusus Owner', ['Pengaturan whitelist grup hanya untuk Owner.']));
    }

    const sub = String(args[0] || '').toLowerCase();
    const rest = args.slice(1);
    const usage = [
      `${mono(`${p}grouplist`)} — status mode`,
      `${mono(`${p}grouplist on`)} / ${mono(`${p}grouplist off`)} — aktif / mati`,
      `${mono(`${p}grouplist add`)} — izinkan grup ini`,
      `${mono(`${p}grouplist add <id>@g.us`)} — izinkan grup lain`,
      `${mono(`${p}grouplist remove [id]`)} — cabut izin`,
      `${mono(`${p}grouplist list`)} — lihat daftar`,
    ];

    const actor = senderJid || 'system';

    // ── status ────────────────────────────────────────────────
    if (!sub || sub === 'status') {
      const aktif = isEnabled();
      const total = countGroups();
      const here = isGroup ? (isWhitelisted(chatJid) ? 'terdaftar ✓' : 'belum terdaftar ✗') : '-';
      return reply(
        renderBox(
          '🛡️ ᴡʜɪᴛᴇʟɪsᴛ ɢʀᴜᴘ',
          [
            `✦ Mode Whitelist : ${aktif ? 'AKTIF' : 'MATI'}`,
            `✦ Grup Terdaftar : ${total}`,
            `✦ Grup Ini       : ${keep(here)}`,
            '',
            aktif
              ? '◦ Hanya grup terdaftar yang dilayani bot.'
              : '◦ Semua grup dilayani (mode public biasa).',
            `◦ Ubah: ${mono(`${p}grouplist on`)} atau ${mono(`${p}grouplist off`)}`,
          ],
          { footer: config.footer }
        )
      );
    }

    // ── on / off ──────────────────────────────────────────────
    if (sub === 'on' || sub === 'enable' || sub === 'aktif' || sub === 'aktifkan') {
      const total = countGroups();
      setEnabled(true, actor);
      addAuditLog({
        category: 'group_whitelist',
        actorJid: senderJid,
        action: 'enable',
        details: { totalGroups: total },
      });
      return reply(
        formatSuccess('Whitelist Grup Aktif', [
          `Hanya ${total} grup terdaftar yang dilayani bot.`,
          'Grup lain diabaikan total (tanpa balasan, XP, maupun antilink).',
          total === 0
            ? `⚠ Daftar masih kosong — tambahkan dulu: ${p}grouplist add`
            : `◦ Cek daftar: ${p}grouplist list`,
        ])
      );
    }

    if (sub === 'off' || sub === 'disable' || sub === 'mati' || sub === 'matikan') {
      setEnabled(false, actor);
      addAuditLog({
        category: 'group_whitelist',
        actorJid: senderJid,
        action: 'disable',
        details: { totalGroups: countGroups() },
      });
      return reply(
        formatWarning('Whitelist Grup Dimatikan', [
          'Bot kembali melayani semua grup.',
          `◦ Daftar grup tetap tersimpan: ${p}grouplist list`,
        ])
      );
    }

    // ── add ───────────────────────────────────────────────────
    if (sub === 'add' || sub === 'tambah' || sub === 'allow' || sub === 'izinkan') {
      const rawTarget = rest[0];
      let target = rawTarget;
      let name = null;

      if (!target) {
        if (!isGroup) {
          return reply(
            formatError('Butuh ID Grup', [
              'Jalankan di dalam grup untuk menambahkan grup itu,',
              `atau: ${p}grouplist add <id>@g.us`,
            ])
          );
        }
        target = chatJid;
        name = groupMeta?.subject || null;
      } else if (/^\d{5,25}$/.test(target.trim())) {
        target = `${target.trim()}@g.us`;
      }

      const jid = normalizeGroupJid(target);
      if (!jid) {
        return reply(
          formatError('ID Grup Tidak Valid', [
            `Contoh benar: ${mono('120363044556677889@g.us')}`,
            'Salin dari tautan undangan grup, bukan nama grup.',
          ])
        );
      }

      const result = addGroup(jid, { name, addedBy: senderJid, note: rest.slice(1).join(' ') || null });
      if (!result.ok) {
        return reply(formatError('Gagal Menambahkan', [`Database belum siap (${result.reason}).`]));
      }
      if (!result.added) {
        return reply(
          formatWarning('Sudah Terdaftar', [
            `Grup ${mono(jid)} sudah ada di whitelist.`,
            `◦ Total: ${countGroups()} grup`,
          ])
        );
      }

      addAuditLog({
        category: 'group_whitelist',
        actorJid: senderJid,
        target: jid,
        action: 'add',
        details: { groupJid: jid, name: name || null },
      });

      return reply(
        formatSuccess('Grup Diizinkan', [
          `Grup : ${mono(jid)}`,
          `Total : ${countGroups()} grup terdaftar`,
          isEnabled()
            ? '◦ Mode whitelist aktif — grup ini sekarang dilayani.'
            : `◦ Mode whitelist masih mati. Aktifkan: ${p}grouplist on`,
        ])
      );
    }

    // ── remove ────────────────────────────────────────────────
    if (sub === 'remove' || sub === 'del' || sub === 'delete' || sub === 'hapus' || sub === 'revoke') {
      const rawTarget = rest[0] || (isGroup ? chatJid : '');
      if (!rawTarget) {
        return reply(
          formatError('Butuh ID Grup', [`Gunakan: ${p}grouplist remove <id>@g.us`])
        );
      }
      const jid = normalizeGroupJid(/^\d{5,25}$/.test(String(rawTarget).trim()) ? `${String(rawTarget).trim()}@g.us` : rawTarget);
      if (!jid) {
        return reply(formatError('ID Grup Tidak Valid', [`Contoh: ${mono('120363044556677889@g.us')}`]));
      }

      const entry = getEntry(jid);
      const removal = removeGroup(jid);
      if (!removal.ok) {
        return reply(formatError('Gagal Mencabut', [`Database belum siap (${removal.reason}).`]));
      }
      if (!removal.removed) {
        return reply(
          formatWarning('Tidak Terdaftar', [`Grup ${mono(jid)} memang tidak ada di whitelist.`])
        );
      }

      addAuditLog({
        category: 'group_whitelist',
        actorJid: senderJid,
        target: jid,
        action: 'remove',
        details: { groupJid: jid, name: entry?.name || null },
      });

      return reply(
        formatSuccess('Izin Grup Dicabut', [
          `Grup : ${mono(jid)}`,
          `Sisa : ${countGroups()} grup terdaftar`,
          isEnabled() ? '◦ Grup ini tidak lagi dilayani bot.' : '◦ Mode whitelist sedang mati.',
        ])
      );
    }

    // ── list ──────────────────────────────────────────────────
    if (sub === 'list' || sub === 'daftar' || sub === 'ls') {
      const total = countGroups();
      const rows = total > 0 ? listGroups(total) : [];
      if (total === 0) {
        return reply(
          renderBox(
            '📋 ᴅᴀꜰᴛᴀʀ ɢʀᴜᴘ ᴅɪɪᴢɪɴᴋᴀɴ',
            [
              '✦ Belum ada grup yang di-whitelist.',
              `◦ Tambah dari dalam grup: ${mono(`${p}grouplist add`)}`,
              `◦ Atau: ${mono(`${p}grouplist add <id>@g.us`)}`,
            ],
            { footer: config.footer }
          )
        );
      }

      const lines = [
        `✦ Mode : ${isEnabled() ? 'AKTIF' : 'MATI'}`,
        `✦ Total : ${total} grup`,
        '',
      ];
      rows.slice(0, 30).forEach((g, idx) => {
        const label = g.name ? `${keep(g.name)} ` : '';
        lines.push(`❖ ${idx + 1}. ${label}${mono(g.jid)}`);
      });
      if (total > 30) lines.push('', `◦ ...dan ${total - 30} grup lainnya.`);
      lines.push('', `◦ Cabut: ${mono(`${p}grouplist remove <id>@g.us`)}`);

      return reply(
        renderBox('📋 ᴅᴀꜰᴛᴀʀ ɢʀᴜᴘ ᴅɪɪᴢɪɴᴋᴀɴ', lines, { footer: config.footer })
      );
    }

    // ── bantuan ───────────────────────────────────────────────
    return reply(
      renderBox('🛡️ ᴡʜɪᴛᴇʟɪsᴛ ɢʀᴜᴘ — ʙᴀɴᴛᴜᴀɴ', usage, { footer: config.footer })
    );
  },
};
