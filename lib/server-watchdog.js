/**
 * Watchdog server Minecraft.
 *
 * Setiap `watchdog.intervalMs` (default 60 detik) modul ini:
 *   1. membaca resource Pterodactyl (`/resources`) + `list` via RCON saja
 *   2. mendeteksi kondisi: server berhenti eksplisit, API tak merespons, atau RAM tinggi
 *   3. mencatat insiden ke tabel `server_incidents` (riwayat muncul di panel)
 *   4. auto-restart HANYA bila state eksplisit `stopped`/`offline`, setelah
 *      konfirmasi ulang + cooldown + batas per jam, lalu lapor Owner
 *
 * Catatan penting: `/list` tidak pernah dikirim lewat console Pterodactyl
 * kecuali `MC_WATCHDOG_PLAYER_LIST=on`. Fallback console inilah yang dulu
 * membuat log server dipenuhi "CONSOLE issued server command: /list".
 *
 * Semua dependensi eksternal bisa disuntikkan lewat `runWatchdogTick({ deps })`
 * sehingga perilakunya bisa diuji tanpa server sungguhan.
 */
const config = require('../config');
const { getDb, addAuditLog } = require('./database');
const {
  isPteroConfigured,
  isRconConfigured,
  getServerResources,
  executeMinecraftCommand,
  sendPowerSignal,
} = require('./ptero');
const { notifyOwners } = require('./notifier');
const { logger } = require('./logger');

const PLAYER_LIST_REGEX = /There are (\d+) of a max(?: of)? (\d+) players online/i;
// Sebagian server memakai plugin /list kustom (mis. "ᴏɴʟɪɴᴇ • ᴀᴅᴀ 0/20").
const PLAYER_LIST_FALLBACK_REGEX = /(\d+)\s*\/\s*(\d+)/;

const DOWN_STATES = Object.freeze(['stopped', 'offline']);
const RESTART_WINDOW_MS = 60 * 60 * 1000;

const state = {
  timer: null,
  running: false,
  offlineStrikes: 0,
  apiFailureStrikes: 0,
  lastRestartAt: 0,
  lastRestartReason: '',
  restartHistory: [],
  lastListAt: 0,
  lastPlayers: null,
  lastTickAt: 0,
  lastError: '',
  lastErrorDetail: '',
  lastSample: null,
  tickCount: 0,
};

function parsePlayerList(response = '') {
  const text = String(response || '');
  const match = text.match(PLAYER_LIST_REGEX) || text.match(PLAYER_LIST_FALLBACK_REGEX);
  if (!match) return null;
  const online = Number(match[1]);
  const max = Number(match[2]);
  if (!Number.isFinite(online) || !Number.isFinite(max) || max <= 0) return null;
  return { online, max };
}

function memoryPercent(resources) {
  const usage = Number(resources?.resources?.memory_bytes ?? NaN);
  const limit = Number(resources?.resources?.memory_limit_bytes ?? NaN);
  if (!Number.isFinite(usage) || !Number.isFinite(limit) || limit <= 0) return null;
  return Number(((usage / limit) * 100).toFixed(1));
}

function getOpenIncident(kind = '') {
  const db = getDb();
  return kind
    ? db.get('SELECT * FROM server_incidents WHERE resolved_at IS NULL AND kind = ? ORDER BY id DESC LIMIT 1', [kind])
    : db.get('SELECT * FROM server_incidents WHERE resolved_at IS NULL ORDER BY id DESC LIMIT 1');
}

function recordIncident({ kind, severity = 'warn', message = '', details = {}, actionTaken = '' }) {
  const db = getDb();
  const existing = getOpenIncident(kind);
  if (existing) {
    db.run('UPDATE server_incidents SET message = ?, details_json = ?, severity = ? WHERE id = ?', [
      String(message).slice(0, 300),
      JSON.stringify(details || {}),
      severity,
      existing.id,
    ]);
    return { ...existing, message, severity, updated: true };
  }

  const now = Date.now();
  db.run(
    `INSERT INTO server_incidents (kind, severity, message, details_json, action_taken, detected_at, resolved_at)
     VALUES (?, ?, ?, ?, ?, ?, NULL)`,
    [kind, severity, String(message).slice(0, 300), JSON.stringify(details || {}), actionTaken, now]
  );
  const id = db.get('SELECT last_insert_rowid() AS id')?.id;
  addAuditLog({
    level: severity === 'critical' ? 'error' : 'warn',
    category: 'mc_watchdog',
    actorJid: 'system:watchdog',
    target: kind,
    action: 'incident_open',
    details: { message, ...details },
  });
  return { id, kind, severity, message, details, actionTaken, detected_at: now, created: true };
}

function resolveIncident(id, note = '') {
  if (!id) return { ok: false };
  getDb().run('UPDATE server_incidents SET resolved_at = ?, action_taken = ? WHERE id = ? AND resolved_at IS NULL', [
    Date.now(),
    String(note || 'pulih otomatis').slice(0, 200),
    Number(id),
  ]);
  return { ok: true, id };
}

function listIncidents(limit = 20, { onlyOpen = false } = {}) {
  const safeLimit = Math.max(1, Math.min(100, Number(limit || 20)));
  const where = onlyOpen ? 'WHERE resolved_at IS NULL' : '';
  return getDb()
    .all(`SELECT * FROM server_incidents ${where} ORDER BY detected_at DESC LIMIT ?`, [safeLimit])
    .map((row) => {
      let details = {};
      try {
        details = JSON.parse(row.details_json || '{}');
      } catch {
        details = {};
      }
      return {
        id: row.id,
        kind: row.kind,
        severity: row.severity,
        message: row.message,
        details,
        actionTaken: row.action_taken,
        detectedAt: row.detected_at,
        resolvedAt: row.resolved_at || null,
        durationMs: row.resolved_at ? row.resolved_at - row.detected_at : Date.now() - row.detected_at,
      };
    });
}

/**
 * Ambil satu sampel kondisi server.
 */
async function collectSample(deps = {}) {
  const usePtero = deps.isPteroConfigured || isPteroConfigured;
  const rconReady = deps.isRconConfigured || isRconConfigured;
  const fetchResources = deps.getServerResources || getServerResources;
  const execCommand = deps.executeMinecraftCommand || executeMinecraftCommand;

  const sample = {
    sampledAt: Date.now(),
    configured: Boolean(usePtero()),
    rconConfigured: Boolean(rconReady()),
    state: 'unknown',
    running: false,
    memoryPct: null,
    cpuPct: null,
    players: null,
    listQueried: false,
    error: '',
  };

  if (!sample.configured) {
    sample.error = 'pterodactyl_not_configured';
    return sample;
  }

  try {
    const resources = await fetchResources();
    sample.state = resources?.current_state || resources?.state || 'unknown';
    sample.running = String(sample.state).toLowerCase() === 'running';
    sample.memoryPct = memoryPercent(resources);
    const cpu = Number(resources?.resources?.cpu_absolute ?? NaN);
    sample.cpuPct = Number.isFinite(cpu) ? Number(cpu.toFixed(1)) : null;
  } catch (err) {
    sample.error = 'resources_fetch_failed';
    state.lastErrorDetail = err?.message || 'resources_fetch_failed';
  }

  // Jumlah pemain bersifat opsional. Default (`auto`) hanya lewat RCON, tidak
  // pernah lewat console Pterodactyl, dan dibatasi 1x per `listIntervalMs`.
  const mode = config.watchdog.playerList;
  const wantList = mode === 'on' || (mode === 'auto' && sample.rconConfigured);
  const cached = state.lastPlayers && Date.now() - state.lastListAt < config.watchdog.listIntervalMs;
  if (cached) {
    sample.players = state.lastPlayers;
  } else if (wantList && sample.running) {
    try {
      sample.listQueried = true;
      const listRes = await execCommand('list', {
        preferRconForOutput: true,
        // Mode auto tidak boleh jatuh ke console saat RCON gagal.
        rconOnly: mode !== 'on',
      });
      if (listRes?.ok) {
        const parsed = parsePlayerList(listRes.response || '');
        if (parsed) {
          state.lastPlayers = parsed;
          state.lastListAt = Date.now();
          sample.players = parsed;
        }
      }
    } catch {
      // abaikan: ketiadaan jumlah pemain tidak boleh memicu restart.
    }
  }

  return sample;
}

function confirmStillDown(deps = {}) {
  const fetchResources = deps.getServerResources || getServerResources;
  return Promise.resolve()
    .then(() => fetchResources())
    .then((resources) => {
      const stateName = String(resources?.current_state || resources?.state || 'unknown').toLowerCase();
      return { down: DOWN_STATES.includes(stateName), state: stateName };
    })
    .catch((err) => ({ down: false, state: 'unknown', error: err?.message || 'confirm_failed' }));
}

function pruneRestartHistory(nowMs) {
  state.restartHistory = state.restartHistory.filter((ts) => nowMs - ts < RESTART_WINDOW_MS);
  return state.restartHistory;
}

/** Reset state internal (dipakai unit test). */
function resetWatchdogState() {
  state.offlineStrikes = 0;
  state.apiFailureStrikes = 0;
  state.lastRestartAt = 0;
  state.lastRestartReason = '';
  state.restartHistory = [];
  state.lastListAt = 0;
  state.lastPlayers = null;
  state.lastErrorDetail = '';
}
/**
 * Satu siklus pemeriksaan. Dikembalikan sebagai objek ringkas untuk diuji.
 */
async function runWatchdogTick({ deps = {}, now = () => Date.now(), notify = true } = {}) {
  if (!config.watchdog.enabled && !deps.force) {
    return { skipped: 'disabled' };
  }

  state.tickCount += 1;
  state.lastTickAt = now();

  const sample = await collectSample(deps);
  state.lastSample = sample;
  state.lastError = sample.error || '';

  const cfg = config.watchdog;
  const events = [];
  let notified = null;
  let restarted = false;

  // 1. Tidak terkonfigurasi -> berhenti tenang (tidak spam insiden)
  if (!sample.configured) {
    return { skipped: 'not_configured', sample };
  }

  // 2. Deteksi kondisi server (konservatif: restart hanya bila state eksplisit)
  const stateName = String(sample.state || '').toLowerCase();
  const explicitDown = DOWN_STATES.includes(stateName);
  const resourcesFailed = sample.error === 'resources_fetch_failed';

  // 2a. API Pterodactyl gagal: status tidak pasti -> cukup peringatan, JANGAN restart.
  if (resourcesFailed) {
    state.apiFailureStrikes += 1;
    if (state.apiFailureStrikes >= cfg.offlineStrikes) {
      const inc = recordIncident({
        kind: 'api_unreachable',
        severity: 'warn',
        message: 'API Pterodactyl tidak merespons; status server belum bisa dipastikan.',
        details: { error: state.lastErrorDetail || 'resources_fetch_failed', strikes: state.apiFailureStrikes },
        actionTaken: 'tidak restart (status tidak pasti)',
      });
      events.push({ kind: 'api_unreachable', incidentId: inc.id, created: Boolean(inc.created) });
    }
  } else {
    if (state.apiFailureStrikes > 0) state.apiFailureStrikes = 0;
    const openApi = getOpenIncident('api_unreachable');
    if (openApi) {
      resolveIncident(openApi.id, 'API Pterodactyl kembali normal');
      events.push({ kind: 'api_recovered', incidentId: openApi.id });
    }
  }

  // 2b. Server berhenti eksplisit (`stopped`/`offline`).
  if (explicitDown) {
    state.offlineStrikes += 1;
    if (state.offlineStrikes >= cfg.offlineStrikes) {
      const inc = recordIncident({
        kind: 'server_down',
        severity: 'critical',
        message: `Server berstatus "${sample.state}" (${state.offlineStrikes}x cek beruntun).`,
        details: { state: sample.state, error: sample.error, strikes: state.offlineStrikes },
      });
      events.push({ kind: 'server_down', incidentId: inc.id, created: Boolean(inc.created) });

      const cooldownOver = now() - state.lastRestartAt > cfg.restartCooldownMs;
      const restartsLastHour = pruneRestartHistory(now()).length;
      const markAction = (note) =>
        getDb().run('UPDATE server_incidents SET action_taken = ? WHERE id = ?', [String(note).slice(0, 200), inc.id]);

      if (!cfg.autoRestart) {
        markAction('auto-restart dimatikan (MC_WATCHDOG_AUTO_RESTART=false)');
        events.push({ kind: 'restart_skipped_disabled', incidentId: inc.id });
      } else if (!cooldownOver) {
        markAction('auto-restart ditunda: masih cooldown');
        events.push({ kind: 'restart_skipped_cooldown', incidentId: inc.id });
      } else if (restartsLastHour >= cfg.maxRestartsPerHour) {
        markAction(`auto-restart ditunda: batas ${cfg.maxRestartsPerHour}/jam tercapai`);
        events.push({ kind: 'restart_skipped_budget', incidentId: inc.id, restartsLastHour });
      } else {
        // Konfirmasi ulang sekali lagi agar blip API tidak memicu restart.
        const confirm = await confirmStillDown(deps);
        if (!confirm.down) {
          markAction(`auto-restart ditunda: konfirmasi ulang state "${confirm.state}"`);
          events.push({
            kind: 'restart_skipped_unconfirmed',
            incidentId: inc.id,
            state: confirm.state,
            error: confirm.error || '',
          });
        } else {
          try {
            const power = await (deps.sendPowerSignal || sendPowerSignal)('restart');
            state.lastRestartAt = now();
            state.lastRestartReason = `state ${confirm.state} setelah ${state.offlineStrikes} cek`;
            state.restartHistory.push(now());
            state.offlineStrikes = 0;
            restarted = true;
            markAction(power?.dryRun ? 'auto-restart (dry-run)' : 'auto-restart dikirim');
            events.push({ kind: 'auto_restart', incidentId: inc.id, dryRun: Boolean(power?.dryRun) });
            addAuditLog({
              level: 'warn',
              category: 'mc_watchdog',
              actorJid: 'system:watchdog',
              target: 'pterodactyl',
              action: 'auto_restart',
              details: { dryRun: Boolean(power?.dryRun), reason: state.lastRestartReason },
            });
          } catch (err) {
            events.push({ kind: 'auto_restart_failed', error: err.message });
          }
        }
      }
    }
  } else if (sample.running) {
    // Server pulih
    state.offlineStrikes = 0;
    const open = getOpenIncident('server_down');
    if (open) {
      resolveIncident(open.id, 'server kembali online');
      events.push({ kind: 'server_recovered', incidentId: open.id });
    }
  } else {
    // `starting`/`stopping`/`unknown`: transisi normal, jangan restart.
    state.offlineStrikes = 0;
  }

  // 3. Deteksi RAM tinggi
  if (sample.running && sample.memoryPct !== null) {
    if (sample.memoryPct >= cfg.memoryAlertPct) {
      const inc = recordIncident({
        kind: 'high_memory',
        severity: 'warn',
        message: `Pemakaian RAM ${sample.memoryPct}% (ambang ${cfg.memoryAlertPct}%).`,
        details: { memoryPct: sample.memoryPct },
      });
      events.push({ kind: 'high_memory', incidentId: inc.id, created: Boolean(inc.created) });
    } else {
      const openMem = getOpenIncident('high_memory');
      if (openMem && sample.memoryPct < cfg.memoryAlertPct - 5) {
        resolveIncident(openMem.id, 'RAM kembali normal');
        events.push({ kind: 'memory_recovered', incidentId: openMem.id });
      }
    }
  }

  // 4. Lapor Owner hanya bila ada kejadian baru (anti-spam)
  const noteworthy = events.filter((ev) => ev.created || ev.kind === 'auto_restart' || ev.kind.endsWith('_recovered'));
  if (notify && cfg.notifyOwner && noteworthy.length > 0) {
    const lines = noteworthy.map((ev) => {
      switch (ev.kind) {
        case 'server_down':
          return `◦ Server DOWN — ${sample.state}`;
        case 'auto_restart':
          return `◦ Auto-restart ${ev.dryRun ? 'disimulasikan (DRY-RUN)' : 'dikirim ke Pterodactyl'}`;
        case 'server_recovered':
          return '◦ Server kembali ONLINE ✓';
        case 'high_memory':
          return `◦ RAM tinggi ${sample.memoryPct}%`;
        case 'memory_recovered':
          return '◦ RAM kembali normal ✓';
        default:
          return `◦ ${ev.kind}`;
      }
    });

    notified = await notifyOwners(
      [`⚠️ ᴡᴀᴛᴄʜᴅᴏɢ ꜱᴇʀᴠᴇʀ ᴍɪɴᴇᴄʀᴀꜰᴛ`, ...lines, `◦ Waktu: ${new Date(now()).toLocaleString('id-ID', { timeZone: config.timezone })}`].join('\n'),
      { tag: 'watchdog' }
    ).catch(() => null);
  }

  return { ok: true, sample, events, restarted, notified };
}

function startWatchdog() {
  if (state.timer || !config.watchdog.enabled) return false;
  state.running = true;
  state.timer = setInterval(() => {
    runWatchdogTick().catch((err) => logger.warn('WATCHDOG', `Tick gagal: ${err.message}`));
  }, config.watchdog.intervalMs);
  if (typeof state.timer.unref === 'function') state.timer.unref();
  logger.info('WATCHDOG', `Pemantau server MC aktif (cek tiap ${Math.round(config.watchdog.intervalMs / 1000)}s, auto-restart ${config.watchdog.autoRestart ? 'ON' : 'OFF'})`);
  return true;
}

function stopWatchdog() {
  if (state.timer) {
    clearInterval(state.timer);
    state.timer = null;
  }
  state.running = false;
}

function register() {
  startWatchdog();
}

function getWatchdogStatus() {
  return {
    enabled: config.watchdog.enabled,
    running: state.running,
    intervalMs: config.watchdog.intervalMs,
    autoRestart: config.watchdog.autoRestart,
    memoryAlertPct: config.watchdog.memoryAlertPct,
    offlineStrikesRequired: config.watchdog.offlineStrikes,
    maxRestartsPerHour: config.watchdog.maxRestartsPerHour,
    playerListMode: config.watchdog.playerList,
    listIntervalMs: config.watchdog.listIntervalMs,
    tickCount: state.tickCount,
    lastTickAt: state.lastTickAt,
    lastRestartAt: state.lastRestartAt || null,
    lastRestartReason: state.lastRestartReason || '',
    restartsLastHour: pruneRestartHistory(Date.now()).length,
    offlineStrikes: state.offlineStrikes,
    apiFailureStrikes: state.apiFailureStrikes,
    lastError: state.lastError,
    lastErrorDetail: state.lastErrorDetail,
    lastSample: state.lastSample,
    openIncidents: listIncidents(5, { onlyOpen: true }),
  };
}

module.exports = {
  DOWN_STATES,
  parsePlayerList,
  memoryPercent,
  collectSample,
  confirmStillDown,
  resetWatchdogState,
  runWatchdogTick,
  recordIncident,
  resolveIncident,
  listIncidents,
  startWatchdog,
  stopWatchdog,
  register,
  getWatchdogStatus,
};
