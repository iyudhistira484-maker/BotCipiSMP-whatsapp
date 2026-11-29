/**
 * Absensi event Minecraft.
 *
 * Admin membuka event (`.absen buka Mabar Sabtu 30`), bot menerbitkan kode
 * `EV-XXXXXX`. Pemain mengetik kode itu di chat in-game → tercatat hadir dan
 * langsung menerima koin/XP (bila akun Minecraft sudah ditautkan ke WhatsApp).
 */
const crypto = require('crypto');
const config = require('../config');
const { getDb, normalizeUserJid, addAuditLog, addXp } = require('./database');
const { addBalance } = require('./economy');
const { logger } = require('./logger');

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
let closeTimer = null;

function nowMs() {
  return Date.now();
}

function generateCode() {
  const bytes = crypto.randomBytes(6);
  let body = '';
  for (let i = 0; i < 6; i += 1) body += CODE_ALPHABET[bytes[i] % CODE_ALPHABET.length];
  return `EV-${body}`;
}

function normalizeCode(raw) {
  return String(raw || '')
    .toUpperCase()
    .replace(/[^A-Z0-9-]/g, '');
}

function normalizeMcName(raw) {
  return String(raw || '')
    .replace(/^[.~]/, '')
    .trim()
    .slice(0, 32);
}

function autoCloseExpired() {
  const res = getDb().run(
    "UPDATE attendance_events SET status = 'closed', closed_at = ? WHERE status = 'open' AND closes_at <= ?",
    [nowMs(), nowMs()]
  );
  return { closed: Number(res?.changes || 0) };
}

function getActiveEvents() {
  autoCloseExpired();
  return getDb().all("SELECT * FROM attendance_events WHERE status = 'open' ORDER BY opened_at DESC");
}

function openEvent({ title, minutes = config.attendance.defaultMinutes, rewardCoins = config.attendance.rewardCoins, rewardXp = config.attendance.rewardXp, openedBy = '' }) {
  if (!config.attendance.enabled) return { ok: false, reason: 'disabled' };
  const cleanTitle = String(title || '').replace(/[\r\n\t]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80);
  if (cleanTitle.length < 3) return { ok: false, reason: 'invalid_title' };

  autoCloseExpired();
  const openCount = getDb().get("SELECT COUNT(*) AS total FROM attendance_events WHERE status = 'open'");
  if (Number(openCount?.total || 0) >= config.attendance.maxOpenEvents) {
    return { ok: false, reason: 'too_many_open' };
  }

  const minutesNum = Math.max(1, Math.min(720, Number(minutes) || config.attendance.defaultMinutes));
  const openedAt = nowMs();
  const closesAt = openedAt + minutesNum * 60000;

  let code = generateCode();
  while (getDb().get('SELECT id FROM attendance_events WHERE code = ?', [code])) code = generateCode();

  const info = getDb().run(
    `INSERT INTO attendance_events (code, title, reward_coins, reward_xp, opened_by, opened_at, closes_at, status)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'open')`,
    [code, cleanTitle, Math.max(0, Number(rewardCoins) || 0), Math.max(0, Number(rewardXp) || 0), normalizeUserJid(openedBy), openedAt, closesAt]
  );

  addAuditLog({
    level: 'info',
    category: 'event',
    actorJid: normalizeUserJid(openedBy),
    target: code,
    action: 'attendance_opened',
    details: { title: cleanTitle, minutes: minutesNum },
  });

  return { ok: true, id: Number(info.lastInsertRowid || 0), code, title: cleanTitle, closesAt, minutes: minutesNum };
}

function findEventByCode(rawCode) {
  return getDb().get('SELECT * FROM attendance_events WHERE code = ?', [normalizeCode(rawCode)]);
}

function getEventSummary(eventId) {
  const db = getDb();
  const event = db.get('SELECT * FROM attendance_events WHERE id = ?', [Number(eventId) || 0]);
  if (!event) return null;
  const total = db.get('SELECT COUNT(*) AS total FROM attendance_records WHERE event_id = ?', [event.id]);
  const linked = db.get(
    'SELECT COUNT(*) AS total FROM attendance_records WHERE event_id = ? AND jid IS NOT NULL',
    [event.id]
  );
  return { ...event, participants: Number(total?.total || 0), linked: Number(linked?.total || 0) };
}

function checkIn({ code, mcUsername, jid = null }) {
  if (!config.attendance.enabled) return { ok: false, reason: 'disabled' };
  autoCloseExpired();
  const event = findEventByCode(code);
  if (!event) return { ok: false, reason: 'event_not_found' };
  if (event.status !== 'open') return { ok: false, reason: 'event_closed' };

  const player = normalizeMcName(mcUsername);
  if (!player) return { ok: false, reason: 'invalid_player' };

  const db = getDb();
  const linkedJid = jid ? normalizeUserJid(jid) : null;
  const duplicate = db.get('SELECT id FROM attendance_records WHERE event_id = ? AND mc_username = ?', [event.id, player]);
  if (duplicate) return { ok: false, reason: 'already_checked_in', player };

  db.transaction(() => {
    db.run('INSERT INTO attendance_records (event_id, mc_username, jid, checked_at) VALUES (?, ?, ?, ?)', [
      event.id,
      player,
      linkedJid,
      nowMs(),
    ]);
    if (linkedJid && Number(event.reward_coins) > 0) addBalance(linkedJid, Number(event.reward_coins));
    return true;
  });

  if (linkedJid && Number(event.reward_xp) > 0) {
    try {
      addXp(linkedJid, Number(event.reward_xp));
    } catch (err) {
      logger.warn('ATTENDANCE', `Gagal menambah XP absensi: ${err.message}`);
    }
  }

  addAuditLog({
    level: 'info',
    category: 'event',
    actorJid: linkedJid || `mc:${player}`,
    target: event.code,
    action: 'attendance_checkin',
    details: { player, linked: Boolean(linkedJid) },
  });

  const summary = getEventSummary(event.id);
  return {
    ok: true,
    event: { code: event.code, title: event.title },
    player,
    linked: Boolean(linkedJid),
    rewardCoins: linkedJid ? Number(event.reward_coins) : 0,
    participants: summary.participants,
  };
}

function closeEvent({ code = null, id = null, actorJid = 'system' }) {
  const event = id
    ? getDb().get('SELECT * FROM attendance_events WHERE id = ?', [Number(id)])
    : findEventByCode(code);
  if (!event) return { ok: false, reason: 'event_not_found' };
  if (event.status !== 'open') return { ok: false, reason: 'already_closed' };

  getDb().run("UPDATE attendance_events SET status = 'closed', closed_at = ? WHERE id = ?", [nowMs(), event.id]);
  const summary = getEventSummary(event.id);

  addAuditLog({
    level: 'info',
    category: 'event',
    actorJid: normalizeUserJid(actorJid),
    target: event.code,
    action: 'attendance_closed',
    details: { participants: summary.participants },
  });

  return { ok: true, event: summary };
}

function listEvents(limit = 10) {
  autoCloseExpired();
  const rows = getDb().all('SELECT * FROM attendance_events ORDER BY opened_at DESC LIMIT ?', [Math.max(1, Number(limit) || 10)]);
  return rows.map((row) => getEventSummary(row.id));
}

function getEventRecords(eventId, limit = 50) {
  return getDb().all(
    `SELECT a.*, COALESCE(u.name,'') AS name FROM attendance_records a
     LEFT JOIN users u ON u.jid = a.jid WHERE a.event_id = ? ORDER BY a.checked_at ASC LIMIT ?`,
    [Number(eventId) || 0, Math.max(1, Number(limit) || 50)]
  );
}

function getStats() {
  const db = getDb();
  const total = db.get('SELECT COUNT(*) AS total FROM attendance_events');
  const open = db.get('SELECT COUNT(*) AS total FROM attendance_events WHERE status = ?', ['open']);
  const checkins = db.get('SELECT COUNT(*) AS total FROM attendance_records');
  return {
    enabled: Boolean(config.attendance.enabled),
    events: Number(total?.total || 0),
    openEvents: Number(open?.total || 0),
    checkins: Number(checkins?.total || 0),
    active: getActiveEvents(),
  };
}

/** Dipanggil saat chat Minecraft memuat kode event `EV-XXXXXX`. */
function handleMinecraftMessage({ player, message }) {
  const match = /\b(EV-[A-Z0-9]{6})\b/i.exec(String(message || ''));
  if (!match) return { ok: false, reason: 'no_code' };
  const playerName = normalizeMcName(player);
  if (!playerName) return { ok: false, reason: 'invalid_player' };

  const linkRow = getDb().get(
    "SELECT jid FROM links WHERE LOWER(mc_normalized) = LOWER(?) AND status IN ('linked','verified') LIMIT 1",
    [playerName.replace(/^\./, '')]
  );

  return checkIn({ code: match[1], mcUsername: playerName, jid: linkRow?.jid || null });
}

function register() {
  if (closeTimer) return;
  closeTimer = setInterval(() => {
    try {
      const res = autoCloseExpired();
      if (res.closed) logger.info('ATTENDANCE', `${res.closed} event absensi ditutup otomatis`);
    } catch (err) {
      logger.warn('ATTENDANCE', `Auto-close absensi gagal: ${err.message}`);
    }
  }, 60000);
  if (typeof closeTimer.unref === 'function') closeTimer.unref();
  logger.info('ATTENDANCE', 'Modul absensi event Minecraft aktif');
}

function stop() {
  if (closeTimer) {
    clearInterval(closeTimer);
    closeTimer = null;
  }
}

module.exports = {
  register,
  stop,
  openEvent,
  closeEvent,
  checkIn,
  handleMinecraftMessage,
  getActiveEvents,
  getEventSummary,
  getEventRecords,
  listEvents,
  findEventByCode,
  getStats,
  autoCloseExpired,
  normalizeCode,
};
