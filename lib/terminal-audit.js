/**
 * Jejak audit untuk seluruh akses terminal VPS.
 *
 * Sumber tercatat:
 *   - `.sh` / `$` dari WhatsApp          (source: 'whatsapp')
 *   - Panel > VPS Terminal (HTTP exec)   (source: 'panel')
 *   - Panel > PTY interaktif per baris   (source: 'panel-pty' / 'wa-pty')
 *   - Perintah berbahaya yang diblokir   (blocked: true)
 *
 * Semua entri masuk ke tabel `logs` dengan kategori 'terminal', sehingga bisa
 * dilihat dari panel (view Audit) maupun `.logs`.
 */
const { addAuditLog, getDb } = require('./database');
const { redactSecrets } = require('./owner-manager');

const MAX_COMMAND_CHARS = 300;
const pendingLines = new Map();

function cleanForLog(command = '') {
  const safe = redactSecrets(String(command || '').replace(/[\r\n]+/g, ' ⏎ ').trim());
  return safe.slice(0, MAX_COMMAND_CHARS);
}

/**
 * Catat satu eksekusi perintah non-interaktif.
 */
function logTerminalExec({
  actorJid = 'owner',
  source = 'whatsapp',
  command = '',
  exitCode = null,
  durationMs = null,
  blocked = false,
  error = '',
} = {}) {
  const cleanCommand = cleanForLog(command);
  if (!cleanCommand) return null;

  const entry = {
    source,
    command: cleanCommand,
    exitCode: exitCode === null || exitCode === undefined ? null : Number(exitCode),
    durationMs: durationMs === null || durationMs === undefined ? null : Number(durationMs),
    blocked: Boolean(blocked),
    error: error ? String(error).slice(0, 200) : '',
  };

  addAuditLog({
    level: blocked ? 'warn' : 'info',
    category: 'terminal',
    actorJid: String(actorJid || 'owner'),
    target: source,
    action: blocked ? 'terminal_blocked' : 'terminal_exec',
    details: entry,
  });

  return entry;
}

/**
 * Akumulasi ketikan pada PTY interaktif, lalu catat satu entri setiap kali
 * user menekan Enter (CR) — supaya log tidak banjir per karakter.
 */
function notePtyInput({ sessionKey = 'pty', actorJid = 'owner', source = 'panel-pty', data = '' } = {}) {
  const chunk = String(data || '');
  if (!chunk) return null;

  const key = `${source}:${sessionKey}`;
  const state = pendingLines.get(key) || { buffer: '', actorJid, source };

  for (const char of chunk) {
    if (char === '\r' || char === '\n') {
      const line = state.buffer.trim();
      state.buffer = '';
      if (!line) continue;
      // Abaikan gerakan kursor / escape sequence
      if (/^\x1b|^\[[0-9;]*[A-Za-z]$/.test(line)) continue;
      logTerminalExec({
        actorJid: state.actorJid,
        source: state.source,
        command: line,
        exitCode: null,
        durationMs: null,
      });
      continue;
    }
    if (char === '\x7f' || char === '\b') {
      state.buffer = state.buffer.slice(0, -1);
      continue;
    }
    if (char === '\x03' || char === '\x04') {
      state.buffer = '';
      continue;
    }
    if (char >= ' ' || char === '\t') {
      state.buffer += char;
      if (state.buffer.length > MAX_COMMAND_CHARS) {
        state.buffer = state.buffer.slice(-MAX_COMMAND_CHARS);
      }
    }
  }

  state.actorJid = actorJid;
  pendingLines.set(key, state);
  return state.buffer;
}

function resetPtyBuffer(sessionKey = 'pty', source = 'panel-pty') {
  pendingLines.delete(`${source}:${sessionKey}`);
}

/**
 * Riwayat audit terminal terbaru (dipakai panel & test).
 */
function listTerminalAudit(limit = 50) {
  const safeLimit = Math.max(1, Math.min(200, Number(limit || 50)));
  const rows = getDb().all(
    "SELECT * FROM logs WHERE category = 'terminal' ORDER BY id DESC LIMIT ?",
    [safeLimit]
  );

  return rows.map((row) => {
    let details = {};
    try {
      details = JSON.parse(row.details_json || '{}');
    } catch {
      details = {};
    }
    return {
      id: row.id,
      level: row.level,
      action: row.action,
      actorJid: row.actor_jid,
      source: details.source || row.target || 'unknown',
      command: details.command || '',
      exitCode: details.exitCode,
      durationMs: details.durationMs,
      blocked: Boolean(details.blocked),
      error: details.error || '',
      createdAt: row.created_at,
    };
  });
}

function countTerminalAudit() {
  const row = getDb().get("SELECT COUNT(*) AS total FROM logs WHERE category = 'terminal'");
  return Number(row?.total || 0);
}

module.exports = {
  logTerminalExec,
  notePtyInput,
  resetPtyBuffer,
  listTerminalAudit,
  countTerminalAudit,
};
