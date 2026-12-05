const crypto = require('crypto');
const fs = require('fs');
const QRCode = require('qrcode');
const http = require('http');
const path = require('path');
const config = require('../config');
const {
  getDb,
  getDriverName,
  ensureUser,
  normalizeUserJid,
  extractPhoneFromJid,
  addAuditLog,
} = require('./database');
const { addBalance, deductBalance } = require('./economy');
const { listBackups, createBackup, restoreBackup } = require('./backup');
const panel2fa = require('./panel-2fa');
const terminalAudit = require('./terminal-audit');
const watchdog = require('./server-watchdog');
const weeklyReport = require('./weekly-report');
const commandStats = require('./command-stats');
const cloudBackup = require('./cloud-backup');
const raidGuard = require('./raid-guard');
const publicStatus = require('./public-status');
const { runDoctor } = require('./doctor');
const marketplace = require('./marketplace');
const seasonMod = require('./season');
const attendanceMod = require('./attendance');
const antitoxic = require('./antitoxic');
const panelStaff = require('./panel-staff');
const broadcastSchedule = require('./broadcast-schedule');
const communityGoals = require('./community-goals');
const aiTools = require('./ai-tools');
const panelGuard = require('./panel-guard');
const lockdown = require('./lockdown');
const auditIntegrity = require('./audit-integrity');
const securityAudit = require('./security-audit');
const backupCrypto = require('./backup-crypto');
const logRetention = require('./log-retention');
const PKG_INFO = require('../package.json');
const { fetchMinecraftServerStatus } = require('./api');
const {
  isPteroConfigured,
  isRconConfigured,
  validateWhitelistedConsoleCommand,
  executeMinecraftCommand,
  getServerResources,
  sendPowerSignal,
  createPteroServerBackup,
} = require('./ptero');
const { isDiscordWebhookConfigured, isDiscordBotConfigured } = require('./discord');
const { sanitizeBroadcastInput, executeConfirmedBroadcast } = require('./broadcast');
const {
  listActiveGiveaways,
  listScheduledEvents,
  closeSupportTicket,
} = require('./scheduler');
const {
  formatTimestampWib,
  banUser,
  unbanUser,
  getBotOperationalState,
  setBotAccessMode,
  setMaintenanceState,
  grantPremium,
  revokePremium,
  getSystemDiagnostics,
  getRecentAuditLogs,
  triggerGracefulBotRestart,
} = require('./owner-manager');
const {
  logger,
  getConsoleBuffer,
  subscribeConsoleLogs,
  pushConsoleEntry,
} = require('./logger');
const {
  startTelemetry,
  stopTelemetry,
  getLatestSample,
  getTelemetryHistory,
  subscribeTelemetry,
  measureStorage,
  getStaticHostInfo,
} = require('./telemetry');
const {
  getSessionState: getVpsSessionState,
  resetSessionState: resetVpsSessionState,
  abortSessionCommand: abortVpsSessionCommand,
  executeVpsCommand,
  killVpsProcess,
  getVpsSystemSnapshot,
} = require('./vps-control');
const {
  attachPtyWebSocketServer,
  openSsePtyStream,
  writeHttpPtyInput,
  resizeHttpPtySession,
  closeAllPtySessions,
} = require('./vps-pty');

const PUBLIC_DIR = path.resolve(__dirname, '../panel/public');

const SQLITE_TABLES = [
  'users',
  'groups',
  'economy',
  'inventory',
  'gacha',
  'pets',
  'tickets',
  'giveaways',
  'events',
  'links',
  'settings',
  'premium',
  'daily_limits',
  'logs',
];

let panelServer = null;
let serverBindInfo = { host: '0.0.0.0', port: 3000 };
const sseClients = new Set();

let qrCache = { at: 0, dataUrl: '' };

let runtimeBridge = {
  getSock: () => null,
  getWaState: () => ({ status: 'standalone', botJid: null, pairingCode: null }),
  getPairingInfo: null,
  getPairingQr: null,
  startQrPairing: null,
  requestPairing: null,
  connectWa: null,
  disconnectWa: null,
  reloadCommands: null,
  getCommandsInfo: () => ({ commandsCount: 0, aliasesCount: 0 }),
  getCommandsCatalog: () => [],
};

const activeSessionSecret =
  config.panel.sessionSecret || crypto.randomBytes(32).toString('hex');
const generatedStartupPin = crypto.randomBytes(4).toString('hex').toUpperCase();

function getEffectivePanelPassword() {
  return config.panel.password || generatedStartupPin;
}

// Rate-limiter khusus percobaan login gagal per IP
const failedLogins = new Map();
const RATE_WINDOW_MS = 60 * 1000;
const MAX_FAILED_ATTEMPTS = 6;

function isLoginRateLimited(ip) {
  const now = Date.now();
  const list = (failedLogins.get(ip) || []).filter((ts) => now - ts < RATE_WINDOW_MS);
  failedLogins.set(ip, list);
  return list.length >= MAX_FAILED_ATTEMPTS;
}

function recordFailedLogin(ip) {
  const now = Date.now();
  const list = (failedLogins.get(ip) || []).filter((ts) => now - ts < RATE_WINDOW_MS);
  list.push(now);
  failedLogins.set(ip, list);
}

function clearFailedLogins(ip) {
  failedLogins.delete(ip);
}

function safeTimingEqual(a = '', b = '') {
  const ha = crypto.createHash('sha256').update(String(a)).digest();
  const hb = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(ha, hb);
}

function createSessionToken(username, extra = {}) {
  const exp = Date.now() + Number(config.panel.sessionTtlMs || 12 * 3600 * 1000);
  const jti = extra.jti || crypto.randomBytes(12).toString('hex');
  const epoch = extra.epoch !== undefined ? Number(extra.epoch) : panel2fa.getSessionEpoch();
  const payload = Buffer.from(JSON.stringify({ u: username, exp, jti, ep: epoch })).toString('base64url');
  const sig = crypto
    .createHmac('sha256', activeSessionSecret)
    .update(payload)
    .digest('base64url');
  return { token: `${payload}.${sig}`, jti, exp, epoch };
}

function verifySessionToken(token = '') {
  const raw = String(token || '').trim();
  const dot = raw.indexOf('.');
  if (dot <= 0) return null;

  const payload = raw.slice(0, dot);
  const sig = raw.slice(dot + 1);
  const expected = crypto
    .createHmac('sha256', activeSessionSecret)
    .update(payload)
    .digest('base64url');

  if (!safeTimingEqual(sig, expected)) return null;

  try {
    const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (!parsed || !parsed.exp || Number(parsed.exp) <= Date.now()) return null;

    // Epoch harus cocok (naik saat "logout semua device")
    const currentEpoch = panel2fa.getSessionEpoch();
    if (parsed.ep !== undefined && Number(parsed.ep) !== currentEpoch) return null;

    // Sesi harus terdaftar & belum dicabut
    if (parsed.jti && !panel2fa.isSessionActive(parsed.jti)) return null;

    const sessionRow = parsed.jti ? panel2fa.getSession(parsed.jti) : null;
    return {
      username: parsed.u || 'admin',
      exp: Number(parsed.exp),
      jti: parsed.jti || null,
      epoch: parsed.ep !== undefined ? Number(parsed.ep) : currentEpoch,
      ip: sessionRow?.ip || null,
    };
  } catch {
    return null;
  }
}

function parseCookies(header = '') {
  const out = {};
  for (const seg of String(header || '').split(';')) {
    const idx = seg.indexOf('=');
    if (idx > 0) {
      const k = seg.slice(0, idx).trim();
      const v = decodeURIComponent(seg.slice(idx + 1).trim());
      out[k] = v;
    }
  }
  return out;
}

function extractSession(req, searchParams = null) {
  const auth = String(req.headers.authorization || '');
  if (auth.toLowerCase().startsWith('bearer ')) {
    const tok = verifySessionToken(auth.slice(7).trim());
    if (tok) return tok;
  }
  const cookies = parseCookies(req.headers.cookie || '');
  if (cookies.cp_session) {
    const tok = verifySessionToken(cookies.cp_session);
    if (tok) return tok;
  }
  if (searchParams && searchParams.get('token')) {
    return verifySessionToken(searchParams.get('token'));
  }
  return null;
}

const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
};

function sendJson(res, status, payload, extraHeaders = {}) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    ...SECURITY_HEADERS,
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...extraHeaders,
  });
  res.end(body);
}

function readJsonBody(req, maxBytes = 64 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > maxBytes) {
        reject(new Error('Payload melampaui batas 64 KB'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (chunks.length === 0) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(new Error('JSON tidak valid'));
      }
    });
    req.on('error', reject);
  });
}

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
};

function serveStaticFile(res, filePath) {
  if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
    res.writeHead(404, { ...SECURITY_HEADERS, 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not Found');
    return;
  }
  const ext = path.extname(filePath).toLowerCase();
  const isFontAsset = ext === '.woff2' || ext === '.woff';
  res.writeHead(200, {
    ...SECURITY_HEADERS,
    'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
    'Cache-Control': isFontAsset
      ? 'public, max-age=86400'
      : 'no-store, no-cache, must-revalidate',
  });
  fs.createReadStream(filePath).pipe(res);
}

function attachBotRuntimeToPanel(bridge = {}) {
  runtimeBridge = {
    ...runtimeBridge,
    ...bridge,
  };
}

function getSqliteTableStats() {
  const db = getDb();
  const out = [];
  for (const tbl of SQLITE_TABLES) {
    try {
      const row = db.get(`SELECT COUNT(*) AS cnt FROM ${tbl}`);
      out.push({ table: tbl, rows: Number(row?.cnt || 0) });
    } catch {
      out.push({ table: tbl, rows: 0 });
    }
  }
  return out;
}

function computeFileShortHash(filePath) {
  try {
    const fd = fs.openSync(filePath, 'r');
    const buf = Buffer.alloc(16384);
    const bytesRead = fs.readSync(fd, buf, 0, buf.length, 0);
    fs.closeSync(fd);
    return crypto
      .createHash('sha256')
      .update(buf.subarray(0, bytesRead))
      .digest('hex')
      .slice(0, 12);
  } catch {
    return '000000000000';
  }
}

function buildOverviewPayload() {
  const cmdInfo = runtimeBridge.getCommandsInfo();
  const diag = getSystemDiagnostics(cmdInfo.commandsCount || 0);
  const wa = runtimeBridge.getWaState();
  const sample = getLatestSample();
  const host = getStaticHostInfo();
  const op = getBotOperationalState();

  return {
    instance: {
      id: 'cipismp-wa-bot',
      name: config.botName,
      prefix: config.prefix,
      timezone: config.timezone,
      bind: `${serverBindInfo.host}:${serverBindInfo.port}`,
      sqliteDriver: getDriverName(),
      cardEngine: diag.cardEngine,
      wa,
      operational: op,
      commands: cmdInfo,
    },
    host,
    telemetry: sample,
    counts: {
      users: diag.usersCount,
      groups: diag.groupsCount,
      linkedMc: diag.linkedMcCount,
      activeVip: diag.activeVipCount,
      banned: diag.bannedCount,
      openTickets: diag.openTicketsCount,
      activeGiveaways: listActiveGiveaways().length,
      scheduledEvents: listScheduledEvents().length,
    },
    integrations: {
      ownerConfigured: config.ownerNumbers.length > 0,
      ownerCount: config.ownerNumbers.length,
      mcHostConfigured: Boolean(process.env.MC_HOST),
      minecraftHost: `${config.minecraft.host}:${config.minecraft.port}`,
      bedrockPort: config.minecraft.bedrockPort,
      pteroConfigured: isPteroConfigured(),
      rconConfigured: isRconConfigured(),
      discordWebhookConfigured: isDiscordWebhookConfigured(),
      discordBotConfigured: isDiscordBotConfigured(),
      aiProvider: config.ai.provider,
      aiModel: config.ai.model,
      aiKeyConfigured: Boolean(config.ai.apiKey),
    },
  };
}

/**
 * Eksekutor CLI internal pada tab Console (seperti input baris perintah Pterodactyl)
 */
async function executeInternalConsoleCommand(rawLine, actorLabel) {
  const clean = String(rawLine || '').trim();
  if (!clean) return { ok: false, output: 'Perintah kosong.' };

  pushConsoleEntry('cmd', 'CP-CLI', `$ ${clean}`);

  const parts = clean.split(/\s+/);
  const cmd = parts[0].toLowerCase().replace(/^\./, '');
  const arg1 = (parts[1] || '').toLowerCase();
  const rest = parts.slice(2).join(' ').trim();

  if (cmd === 'help' || cmd === '?') {
    const helpText =
      'CLI: status | mem | reload | cmd <cari> | addcoin <628..> <jml> | addvip <628..> <30d> | delvip <628..> | ban <628..> [alasan] | unban <628..> | mode <public|self> | maintenance <on|off> [pesan] | dryrun <on|off> | buttons <on|off> | backup | checkpoint | pairing <628...>';
    logger.info('CP-CLI', helpText);
    return { ok: true, output: helpText };
  }

  if (cmd === 'cmd' || cmd === 'commands') {
    const catalog =
      typeof runtimeBridge.getCommandsCatalog === 'function'
        ? runtimeBridge.getCommandsCatalog()
        : [];
    const q = arg1.toLowerCase();
    const matched = q
      ? catalog.filter(
          (c) =>
            c.name.includes(q) ||
            c.category.includes(q) ||
            (c.aliases || []).some((a) => a.includes(q))
        )
      : catalog;
    const sampleNames = matched.slice(0, 18).map((c) => `.${c.name}`).join(', ');
    const msg = `Ditemukan ${matched.length}/${catalog.length} command${q ? ` (filter: "${q}")` : ''}: ${sampleNames}${matched.length > 18 ? ' ...' : ''}`;
    logger.info('CP-CLI', msg);
    return { ok: true, output: msg };
  }

  if (cmd === 'addcoin') {
    const targetJid = normalizeUserJid(parts[1] || '');
    const amt = Math.floor(Number(parts[2] || 0));
    if (!targetJid || !Number.isFinite(amt) || amt === 0) {
      return { ok: false, output: 'Gunakan: addcoin 628xxxxxxxxxx <nominal>' };
    }
    ensureUser(targetJid);
    const newBal = amt > 0 ? addBalance(targetJid, amt) : deductBalance(targetJid, Math.abs(amt)).balance;
    addAuditLog({
      category: 'owner_admin',
      actorJid: actorLabel,
      target: targetJid,
      action: 'panel_cli_coins',
      details: { amt, newBal },
    });
    const msg = `Saldo ${targetJid} diperbarui -> ${newBal} Sakura Coin.`;
    logger.info('CP-CLI', msg);
    return { ok: true, output: msg };
  }

  if (cmd === 'addvip') {
    const targetJid = normalizeUserJid(parts[1] || '');
    const dur = parts[2] || '30d';
    if (!targetJid) return { ok: false, output: 'Gunakan: addvip 628xxxxxxxxxx 30d' };
    const res = grantPremium({ actorJid: actorLabel, targetRawJid: targetJid, durationInput: dur, note: 'CLI' });
    if (!res.ok) return { ok: false, output: 'Durasi tidak valid (contoh: 7d, 30d, permanen).' };
    const msg = `Sakura VIP aktif untuk ${targetJid} (${res.durationLabel}).`;
    logger.info('CP-CLI', msg);
    return { ok: true, output: msg };
  }

  if (cmd === 'delvip') {
    const targetJid = normalizeUserJid(parts[1] || '');
    if (!targetJid) return { ok: false, output: 'Gunakan: delvip 628xxxxxxxxxx' };
    revokePremium({ actorJid: actorLabel, targetRawJid: targetJid });
    const msg = `Sakura VIP dicabut untuk ${targetJid}.`;
    logger.info('CP-CLI', msg);
    return { ok: true, output: msg };
  }

  if (cmd === 'ban') {
    const targetJid = normalizeUserJid(parts[1] || '');
    if (!targetJid) return { ok: false, output: 'Gunakan: ban 628xxxxxxxxxx [alasan]' };
    const res = banUser({ actorJid: actorLabel, targetRawJid: targetJid, reason: rest || 'Banned via CLI' });
    if (!res.ok) return { ok: false, output: `Gagal ban (${res.reason}).` };
    const msg = `User ${targetJid} diblokir.`;
    logger.warn('CP-CLI', msg);
    return { ok: true, output: msg };
  }

  if (cmd === 'unban') {
    const targetJid = normalizeUserJid(parts[1] || '');
    if (!targetJid) return { ok: false, output: 'Gunakan: unban 628xxxxxxxxxx' };
    unbanUser({ actorJid: actorLabel, targetRawJid: targetJid });
    const msg = `Blokir ${targetJid} dibuka.`;
    logger.info('CP-CLI', msg);
    return { ok: true, output: msg };
  }

  if (cmd === 'status') {
    const s = getLatestSample();
    const wa = runtimeBridge.getWaState();
    const op = getBotOperationalState();
    const msg = `WA=${wa.status} | Mode=${op.botMode} | Maint=${op.maintenance ? 'ON' : 'OFF'} | CPU=${s.cpu.processPct}% | RSS=${s.memory.rssMb}MB | Loop=${s.runtime.eventLoopMs}ms`;
    logger.info('CP-CLI', msg);
    return { ok: true, output: msg };
  }

  if (cmd === 'mem') {
    const s = getLatestSample();
    const msg = `RSS=${s.memory.rssMb}MB | Heap=${s.memory.heapUsedMb}/${s.memory.heapTotalMb}MB | Ext=${s.memory.externalMb}MB | Host=${s.memory.osUsedMb}/${s.memory.osTotalMb}MB (${s.memory.osMemPct}%)`;
    logger.info('CP-CLI', msg);
    return { ok: true, output: msg };
  }

  if (cmd === 'reload') {
    const info =
      typeof runtimeBridge.reloadCommands === 'function'
        ? runtimeBridge.reloadCommands()
        : runtimeBridge.getCommandsInfo();
    addAuditLog({
      category: 'owner_admin',
      actorJid: actorLabel,
      target: 'commands',
      action: 'panel_cli_reload',
      details: info,
    });
    const msg = `Hot-reload selesai: ${info.commandsCount} command (${info.aliasesCount} alias) aktif.`;
    logger.info('CP-CLI', msg);
    return { ok: true, output: msg };
  }

  if (cmd === 'mode') {
    if (arg1 !== 'public' && arg1 !== 'self') {
      logger.warn('CP-CLI', 'Gunakan: mode public | mode self');
      return { ok: false, output: 'Gunakan: mode public | mode self' };
    }
    setBotAccessMode({ actorJid: actorLabel, mode: arg1 });
    const msg = `Mode akses bot diubah menjadi: ${arg1.toUpperCase()}`;
    logger.info('CP-CLI', msg);
    return { ok: true, output: msg };
  }

  if (cmd === 'maintenance' || cmd === 'mt') {
    if (arg1 !== 'on' && arg1 !== 'off') {
      logger.warn('CP-CLI', 'Gunakan: maintenance on [pesan] | maintenance off');
      return { ok: false, output: 'Gunakan: maintenance on [pesan] | maintenance off' };
    }
    const enabled = arg1 === 'on';
    setMaintenanceState({ actorJid: actorLabel, enabled, reason: rest });
    const msg = `Maintenance ${enabled ? 'DIAKTIFKAN' : 'DIMATIKAN'}${rest ? ` (${rest})` : ''}`;
    logger.info('CP-CLI', msg);
    return { ok: true, output: msg };
  }

  if (cmd === 'dryrun') {
    if (arg1 !== 'on' && arg1 !== 'off') {
      return { ok: false, output: 'Gunakan: dryrun on | dryrun off' };
    }
    config.dryRun = arg1 === 'on';
    const msg = `Dry-Run diubah menjadi: ${config.dryRun ? 'ON' : 'OFF'}`;
    logger.info('CP-CLI', msg);
    return { ok: true, output: msg };
  }

  if (cmd === 'buttons') {
    if (arg1 !== 'on' && arg1 !== 'off') {
      return { ok: false, output: 'Gunakan: buttons on | buttons off' };
    }
    config.useButtons = arg1 === 'on';
    const msg = `Interactive Buttons diubah menjadi: ${config.useButtons ? 'ON' : 'OFF'}`;
    logger.info('CP-CLI', msg);
    return { ok: true, output: msg };
  }

  if (cmd === 'backup') {
    const bkp = await createBackup('cli-panel');
    measureStorage(true);
    addAuditLog({
      category: 'backup',
      actorJid: actorLabel,
      target: bkp.fileName,
      action: 'panel_cli_backup',
    });
    return { ok: true, output: `Backup dibuat: ${bkp.fileName}` };
  }

  if (cmd === 'checkpoint') {
    try {
      getDb().exec('PRAGMA wal_checkpoint(TRUNCATE);');
    } catch {
      // sql.js in-memory mode aman mengabaikan wal_checkpoint
    }
    measureStorage(true);
    logger.info('CP-CLI', 'SQLite WAL checkpoint selesai dijalankan.');
    return { ok: true, output: 'SQLite WAL checkpoint selesai.' };
  }

  if (cmd === 'pairing') {
    const phone = (parts[1] || '').replace(/[^0-9]/g, '');
    if (phone.length < 8) {
      return { ok: false, output: 'Gunakan: pairing 628xxxxxxxxxx' };
    }
    if (typeof runtimeBridge.requestPairing !== 'function') {
      logger.warn('CP-CLI', 'Mode standalone: socket Baileys belum dijalankan pada proses ini.');
      return { ok: false, output: 'Socket WhatsApp tidak aktif di mode standalone.' };
    }
    const pr = await runtimeBridge.requestPairing(phone);
    if (!pr.ok) {
      logger.warn('CP-CLI', pr.error || 'Gagal meminta kode pairing.');
      return { ok: false, output: pr.error || 'Gagal meminta kode pairing.' };
    }
    logger.info('CP-CLI', `Kode Pairing untuk +${phone}: ${pr.pairingCode}`);
    return { ok: true, output: `Kode Pairing: ${pr.pairingCode}`, pairingCode: pr.pairingCode };
  }

  logger.warn('CP-CLI', `Perintah tidak dikenal: "${cmd}". Ketik "help" untuk daftar perintah.`);
  return { ok: false, output: `Perintah "${cmd}" tidak dikenal. Ketik "help".` };
}

/**
 * Handler SSE Real-Time (Console Logs + Telemetry)
 */
function handleSseStream(req, res) {
  res.writeHead(200, {
    ...SECURITY_HEADERS,
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });

  const writeEvent = (eventName, data) => {
    try {
      res.write(`event: ${eventName}\ndata: ${JSON.stringify(data)}\n\n`);
    } catch {
      // Koneksi sudah tertutup
    }
  };

  writeEvent('init', {
    consoleBuffer: getConsoleBuffer(180),
    telemetryHistory: getTelemetryHistory(),
    overview: buildOverviewPayload(),
  });

  const unsubLogs = subscribeConsoleLogs((entry) => {
    writeEvent('console', entry);
  });

  const unsubTelemetry = subscribeTelemetry((sample) => {
    writeEvent('telemetry', sample);
  });

  const keepAlive = setInterval(() => {
    try {
      res.write(': ping\n\n');
    } catch {
      // Abaikan
    }
  }, 15000);
  if (typeof keepAlive.unref === 'function') keepAlive.unref();

  const clientRef = {
    close() {
      clearInterval(keepAlive);
      unsubLogs();
      unsubTelemetry();
      try {
        res.end();
      } catch {
        // Abaikan
      }
    },
  };
  sseClients.add(clientRef);

  req.on('close', () => {
    sseClients.delete(clientRef);
    clientRef.close();
  });
}

/**
 * Petakan endpoint panel ke permission minimal.
 * GET default `view`; endpoint mutasi dipetakan ke grupnya masing-masing.
 */
const healthRateBuckets = new Map();
function allowHealthHit(ip) {
  const now = Date.now();
  const windowMs = 60 * 1000;
  const limit = 60;
  let bucket = healthRateBuckets.get(ip);
  if (!bucket || now > bucket.resetAt) {
    bucket = { count: 0, resetAt: now + windowMs };
    healthRateBuckets.set(ip, bucket);
  }
  bucket.count += 1;
  if (healthRateBuckets.size > 500) {
    for (const [key, value] of healthRateBuckets) {
      if (now > value.resetAt) healthRateBuckets.delete(key);
    }
  }
  return bucket.count <= limit;
}

function requiredPermission(pathname, method = 'GET') {
  if (pathname === '/api/staff/me') return 'view';
  if (pathname === '/api/security/lockdown') return 'admin';
  if (/^\/api\/security\/(guard|posture|integrity)/.test(pathname)) return 'security';
  if (/^\/api\/(staff|roles)/.test(pathname)) return 'admin';
  if (/^\/api\/logs/.test(pathname)) return 'admin';
  // Endpoint baca sensitif: unduhan DB, stream PTY, daftar sesi
  if (pathname === '/api/backups/download') return 'backup';
  if (pathname === '/api/vps/pty/stream') return 'vps';
  if (pathname === '/api/security/sessions') return 'security';
  if (method === 'GET') return 'view';
  if (/^\/api\/(vps|terminal|pty)/.test(pathname)) return 'vps';
  if (/^\/api\/(tickets|faq|vouchers|giveaways|warn)/.test(pathname)) return 'users';
  if (/^\/api\/storage/.test(pathname)) return 'backup';
  if (/^\/api\/(minecraft|server(?!-status)|ptero)/.test(pathname)) return 'minecraft';
  if (/^\/api\/(backups|database)/.test(pathname)) return 'backup';
  if (/^\/api\/(users|economy|market|season|attendance)/.test(pathname)) return 'users';
  if (/^\/api\/(broadcast|broadcasts)/.test(pathname)) return 'broadcast';
  if (/^\/api\/(security|sessions|2fa|audit)/.test(pathname)) return 'security';
  if (/^\/api\/(console|command|power|reload|runtime)/.test(pathname)) return 'console';
  return 'admin';
}

async function handleApiRequest(req, res, pathname, searchParams) {
  const clientIp = String(
    req.headers['x-forwarded-for'] || req.socket?.remoteAddress || 'unknown'
  )
    .split(',')[0]
    .trim();
  const isSandboxPreview = process.env.PANEL_SANDBOX_PREVIEW === 'true';

  // 0. Allowlist IP (berlaku untuk semua endpoint termasuk halaman statis/API)
  const ipCheck = panelGuard.isIpAllowed(clientIp);
  if (!ipCheck.allowed) {
    addAuditLog({
      level: 'warn',
      category: 'panel_auth',
      actorJid: `ip:${ipCheck.ip}`,
      target: pathname,
      action: 'panel_ip_blocked',
    });
    return sendJson(res, 403, {
      ok: false,
      error: 'Alamat IP ini tidak diizinkan mengakses Cipi Panel.',
      ipBlocked: true,
    });
  }

  // 1a. Health check publik untuk monitoring (tanpa sesi, data minim)
  if ((pathname === '/healthz' || pathname === '/api/healthz') && (req.method === 'GET' || req.method === 'HEAD')) {
    if (!allowHealthHit(clientIp)) {
      return sendJson(res, 429, { ok: false, error: 'Terlalu banyak permintaan health check.' });
    }
    let dbOk = true;
    try {
      getDb().get('SELECT 1 AS ok');
    } catch {
      dbOk = false;
    }
    let waState = 'unknown';
    try {
      const state = runtimeBridge.getWaState ? runtimeBridge.getWaState() : null;
      waState = state?.status || 'unknown';
    } catch {
      waState = 'unknown';
    }
    const payload = {
      ok: dbOk,
      service: 'cipisamp-wa-bot',
      version: PKG_INFO.version,
      uptimeSec: Math.round(process.uptime()),
      db: dbOk ? 'ok' : 'error',
      wa: waState,
      time: new Date().toISOString(),
    };
    if (req.method === 'HEAD') {
      res.writeHead(dbOk ? 200 : 503, { ...SECURITY_HEADERS, 'Content-Type': 'application/json' });
      return res.end();
    }
    return sendJson(res, dbOk ? 200 : 503, payload);
  }

  // 1. Endpoint Publik (Status Auth & Login)
  if (pathname === '/api/auth/status' && req.method === 'GET') {
    const sess = extractSession(req);
    const authActor = sess ? panelStaff.resolveActor(sess.username) : null;
    return sendJson(res, 200, {
      ok: true,
      authenticated: Boolean(sess),
      username: sess?.username || null,
      role: authActor?.role || null,
      permissions: authActor?.permissions || [],
      botName: config.botName,
      sandboxPreview: isSandboxPreview,
      usingGeneratedPin: !config.panel.password,
      twoFactorEnabled: panel2fa.is2faEnabled(),
      twoFactorRequired: Boolean(config.panel.require2fa),
    });
  }

  if (pathname === '/api/auth/login' && req.method === 'POST') {
    const body = await readJsonBody(req);
    const allowQuickPreview = isSandboxPreview && body.quickPreview === true;
    const inputUser = String(body.username || '').trim();
    const inputPass = String(body.password || '');

    // Quick preview (sandbox) tidak boleh terkunci oleh lockout percobaan lain,
    // tetapi login normal tetap melewati allowlist + lockout + rate limiter.
    if (!allowQuickPreview) {
      const guardCheck = panelGuard.checkLogin({ ip: clientIp, username: inputUser });
      if (!guardCheck.allowed) {
        return sendJson(res, guardCheck.reason === 'ip_blocked' ? 403 : 423, {
          ok: false,
          error: guardCheck.message,
          retryAfterSec: guardCheck.retryAfterSec || null,
          lockedUntil: guardCheck.lockedUntil || null,
        });
      }

      if (isLoginRateLimited(clientIp)) {
        return sendJson(res, 429, {
          ok: false,
          error: 'Terlalu banyak percobaan login gagal. Coba lagi dalam 60 detik.',
        });
      }
    }

    const validUser = safeTimingEqual(inputUser, config.panel.username || 'admin');
    const validPass = safeTimingEqual(inputPass, getEffectivePanelPassword());
    let credentialsValid = validUser && validPass;
    let loginUsername = config.panel.username || 'admin';

    // Akun staff tambahan (multi-user) — hanya bila kredensial bawaan tidak cocok
    if (!allowQuickPreview && !credentialsValid && inputUser && inputPass) {
      const staffAuth = panelStaff.authenticate(inputUser, inputPass);
      if (staffAuth.ok) {
        credentialsValid = true;
        loginUsername = staffAuth.username;
      }
    }

    if (!allowQuickPreview && !credentialsValid) {
      recordFailedLogin(clientIp);
      const failure = panelGuard.registerFailure({ ip: clientIp, username: inputUser, reason: 'wrong_credentials' });
      panelGuard.notifyLogin({
        success: false,
        username: inputUser || 'unknown',
        ip: clientIp,
        userAgent: req.headers['user-agent'],
        reason: failure.locks.length ? 'ambang batas tercapai, akun/IP dikunci sementara' : 'kredensial salah',
      }).catch(() => {});
      addAuditLog({
        level: 'warn',
        category: 'panel_auth',
        actorJid: clientIp,
        target: inputUser || 'unknown',
        action: 'panel_login_failed',
        details: { locked: failure.locks.length > 0 },
      });
      return sendJson(res, 401, {
        ok: false,
        error: failure.locks.length
          ? 'Terlalu banyak percobaan gagal — akses dikunci sementara.'
          : 'Kredensial tidak valid.',
        locked: failure.locks.length > 0,
      });
    }

    // Langkah 2FA: bila sudah aktif, wajib kode 6 digit dari authenticator
    if (!allowQuickPreview && panel2fa.is2faEnabled()) {
      const totpCode = String(body.totp || body.code || '').trim();
      if (!totpCode) {
        return sendJson(res, 401, {
          ok: false,
          requires2fa: true,
          error: 'Masukkan kode 6 digit dari aplikasi authenticator.',
        });
      }
      if (!panel2fa.verifyTotp(panel2fa.getSecret(), totpCode)) {
        recordFailedLogin(clientIp);
        panelGuard.registerFailure({ ip: clientIp, username: inputUser, reason: 'wrong_2fa' });
        addAuditLog({
          level: 'warn',
          category: 'panel_auth',
          actorJid: clientIp,
          target: inputUser || 'unknown',
          action: 'panel_login_2fa_failed',
        });
        return sendJson(res, 401, {
          ok: false,
          requires2fa: true,
          error: 'Kode 2FA salah atau sudah kedaluwarsa.',
        });
      }
    } else if (!allowQuickPreview && config.panel.require2fa && !panel2fa.is2faEnabled()) {
      return sendJson(res, 403, {
        ok: false,
        requiresSetup2fa: true,
        error: 'Panel mewajibkan 2FA, tetapi belum diaktifkan. Aktifkan dari server (lihat README) sebelum login.',
      });
    }

    clearFailedLogins(clientIp);
    if (!allowQuickPreview) {
      panelGuard.registerSuccess({ ip: clientIp, username: loginUsername });
    }
    const username = loginUsername;
    const sessionToken = createSessionToken(username);
    const token = sessionToken.token;
    const maxAge = Math.floor((config.panel.sessionTtlMs || 43200000) / 1000);

    panel2fa.registerSession({
      jti: sessionToken.jti,
      username,
      ip: clientIp,
      userAgent: String(req.headers['user-agent'] || '').slice(0, 200),
    });

    addAuditLog({
      level: 'info',
      category: 'panel_auth',
      actorJid: `panel:${username}`,
      target: clientIp,
      action: 'panel_login_success',
      details: { quickPreview: allowQuickPreview, twoFactor: panel2fa.is2faEnabled() },
    });

    panelGuard.enforceSessionLimit(`panel:${username}`);
    if (!allowQuickPreview) {
      panelGuard.notifyLogin({
        success: true,
        username,
        ip: clientIp,
        userAgent: req.headers['user-agent'],
      }).catch(() => {});
    }

    return sendJson(
      res,
      200,
      { ok: true, username, token },
      {
        'Set-Cookie': `cp_session=${encodeURIComponent(
          token
        )}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}`,
      }
    );
  }

  if (pathname === '/api/auth/logout' && req.method === 'POST') {
    const sess = extractSession(req);
    if (sess?.jti) panel2fa.revokeSession(sess.jti, `panel:${sess.username}`);
    return sendJson(
      res,
      200,
      { ok: true },
      { 'Set-Cookie': 'cp_session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0' }
    );
  }

  // Status publik (tanpa login) — hanya data agregat, tanpa informasi sensitif
  if (pathname === '/api/status' && req.method === 'GET') {
    const info = runtimeBridge.getCommandsInfo ? runtimeBridge.getCommandsInfo() : { commandsCount: 0 };
    const waState = runtimeBridge.getWaState ? runtimeBridge.getWaState() : { status: 'unknown' };
    return sendJson(
      res,
      200,
      publicStatus.buildPublicStatus({
        commandCount: info.commandsCount || 0,
        waStatus: waState?.status || 'unknown',
      })
    );
  }

  // 2. Seluruh Endpoint di Bawah Ini WAJIB Memiliki Sesi Valid
  const allowQueryToken =
    pathname === '/api/stream' || pathname === '/api/backups/download';
  const session = extractSession(req, allowQueryToken ? searchParams : null);
  if (!session) {
    return sendJson(res, 401, {
      ok: false,
      error: 'Sesi tidak terautentikasi atau telah berakhir.',
    });
  }
  const actorLabel = `panel:${session.username}`;

  // Binding sesi ke IP (opsional) — token tanpa IP (sesi lama) atau dari IP lain
  // wajib login ulang agar pengaturan keamanan ini benar-benar berlaku.
  if (config.security.bindSessionIp && !session.ip) {
    addAuditLog({
      level: 'warn',
      category: 'panel_auth',
      actorJid: actorLabel,
      target: panelGuard.normalizeIp(clientIp),
      action: 'panel_session_missing_ip',
    });
    return sendJson(res, 401, {
      ok: false,
      error: 'Sesi lama tanpa informasi IP. Silakan login ulang.',
    });
  }
  if (config.security.bindSessionIp && session.ip && panelGuard.normalizeIp(session.ip) !== panelGuard.normalizeIp(clientIp)) {
    addAuditLog({
      level: 'warn',
      category: 'panel_auth',
      actorJid: actorLabel,
      target: panelGuard.normalizeIp(clientIp),
      action: 'panel_session_ip_mismatch',
      details: { sessionIp: panelGuard.normalizeIp(session.ip) },
    });
    return sendJson(res, 401, {
      ok: false,
      error: 'Sesi ini terikat ke alamat IP lain. Silakan login ulang.',
    });
  }

  const panelActor = panelStaff.resolveActor(session.username);
  if (!panelActor) {
    return sendJson(res, 401, {
      ok: false,
      error: 'Akun panel ini sudah dinonaktifkan atau dihapus.',
    });
  }
  const neededPermission = requiredPermission(pathname, req.method);
  if (!panelStaff.hasPermission(panelActor, neededPermission)) {
    addAuditLog({
      level: 'warn',
      category: 'panel_auth',
      actorJid: actorLabel,
      target: pathname,
      action: 'panel_permission_denied',
      details: { required: neededPermission, role: panelActor.role },
    });
    return sendJson(res, 403, {
      ok: false,
      error: `Akses ditolak. Role ${panelActor.role} tidak memiliki izin "${neededPermission}".`,
      requiredPermission: neededPermission,
    });
  }

  if (pathname === '/api/security/guard/unlock' && req.method === 'POST') {
    return sendJson(res, 200, { ok: true, ...panelGuard.clearAllLocks(actorLabel) });
  }

  // Lockdown darurat: seluruh mutasi panel dibekukan kecuali endpoint lockdown itu sendiri
  if (lockdown.isActive() && req.method !== 'GET' && pathname !== '/api/security/lockdown') {
    return sendJson(res, 423, {
      ok: false,
      error: 'Lockdown aktif — perubahan dari panel dibekukan. Matikan lockdown terlebih dahulu.',
      lockdown: lockdown.getStatus(),
    });
  }

  // SSE Real-Time Stream
  if (pathname === '/api/stream' && req.method === 'GET') {
    return handleSseStream(req, res);
  }

  // Overview & Telemetry History
  if (pathname === '/api/overview' && req.method === 'GET') {
    return sendJson(res, 200, {
      ok: true,
      overview: buildOverviewPayload(),
      telemetryHistory: getTelemetryHistory(),
    });
  }

  // Power Actions (Instance Header Controls)
  if (pathname === '/api/power' && req.method === 'POST') {
    const body = await readJsonBody(req);
    const action = String(body.action || '').toLowerCase();

    if (action === 'reload') {
      const info =
        typeof runtimeBridge.reloadCommands === 'function'
          ? runtimeBridge.reloadCommands()
          : runtimeBridge.getCommandsInfo();
      addAuditLog({
        category: 'owner_admin',
        actorJid: actorLabel,
        target: 'commands',
        action: 'panel_hot_reload',
        details: info,
      });
      logger.info('PANEL', `Hot-reload dijalankan oleh ${session.username} (${info.commandsCount} command)`);
      return sendJson(res, 200, { ok: true, message: `Reloaded ${info.commandsCount} commands`, ...info });
    }

    if (action === 'restart') {
      const rst = await triggerGracefulBotRestart({ actorJid: actorLabel });
      return sendJson(res, 200, { ok: true, ...rst });
    }

    if (action === 'connect') {
      if (typeof runtimeBridge.connectWa === 'function') {
        await runtimeBridge.connectWa();
        logger.info('PANEL', 'Sinyal reconnect WhatsApp dikirim dari Cipi Panel.');
        return sendJson(res, 200, { ok: true, message: 'Sinyal koneksi WhatsApp dikirim.' });
      }
      return sendJson(res, 200, {
        ok: true,
        message: 'Mode standalone aktif (proses WhatsApp dikelola via npm start / PM2).',
      });
    }

    if (action === 'disconnect') {
      if (typeof runtimeBridge.disconnectWa === 'function') {
        await runtimeBridge.disconnectWa();
        logger.warn('PANEL', 'Socket WhatsApp diputus sementara melalui Cipi Panel.');
        return sendJson(res, 200, { ok: true, message: 'Socket WhatsApp diputus sementara.' });
      }
      return sendJson(res, 200, {
        ok: true,
        message: 'Tidak ada socket WhatsApp aktif pada mode standalone.',
      });
    }

    return sendJson(res, 400, { ok: false, error: 'Aksi power tidak dikenal.' });
  }

  // Console Internal Command Execution
  if (pathname === '/api/console/exec' && req.method === 'POST') {
    const body = await readJsonBody(req);
    const result = await executeInternalConsoleCommand(body.command, actorLabel);
    return sendJson(res, result.ok ? 200 : 400, result);
  }

  // Runtime Config & Pairing
  if (pathname === '/api/runtime/config' && req.method === 'POST') {
    const body = await readJsonBody(req);
    if (body.botMode === 'public' || body.botMode === 'self') {
      setBotAccessMode({ actorJid: actorLabel, mode: body.botMode });
      logger.info('PANEL', `Mode bot diubah ke ${body.botMode.toUpperCase()} oleh ${session.username}`);
    }
    if (typeof body.maintenance === 'boolean') {
      setMaintenanceState({
        actorJid: actorLabel,
        enabled: body.maintenance,
        reason: body.maintenanceReason || '',
      });
      logger.info(
        'PANEL',
        `Maintenance diubah ke ${body.maintenance ? 'ON' : 'OFF'} oleh ${session.username}`
      );
    }
    if (typeof body.dryRun === 'boolean') {
      config.dryRun = body.dryRun;
      addAuditLog({
        category: 'owner_admin',
        actorJid: actorLabel,
        target: 'dry_run',
        action: body.dryRun ? 'dryrun_on' : 'dryrun_off',
      });
      logger.info('PANEL', `Dry-Run diubah ke ${body.dryRun ? 'ON' : 'OFF'} oleh ${session.username}`);
    }
    if (typeof body.useButtons === 'boolean') {
      config.useButtons = body.useButtons;
      logger.info(
        'PANEL',
        `Interactive Buttons diubah ke ${body.useButtons ? 'ON' : 'OFF'} oleh ${session.username}`
      );
    }
    return sendJson(res, 200, { ok: true, overview: buildOverviewPayload() });
  }

  if (pathname === '/api/runtime/pairing' && req.method === 'POST') {
    const body = await readJsonBody(req);
    const phone = String(body.phone || '').replace(/[^0-9]/g, '');
    const force = Boolean(body.force);
    if (phone.length < 8 || phone.length > 16) {
      return sendJson(res, 400, {
        ok: false,
        error: 'Masukkan nomor telepon internasional yang valid (contoh: 6281234567890).',
      });
    }
    if (typeof runtimeBridge.requestPairing !== 'function') {
      return sendJson(res, 400, {
        ok: false,
        error: 'Panel berjalan dalam mode standalone. Jalankan via `npm start` atau PM2 di VPS untuk meminta Pairing Code langsung.',
      });
    }
    const pairRes = await runtimeBridge.requestPairing(phone, { force });
    if (pairRes && pairRes.ok) {
      addAuditLog({
        category: 'panel_auth',
        actorJid: session?.username || 'panel',
        action: force ? 'wa_pairing_force' : 'wa_pairing',
        details: { phone: `${phone.slice(0, 4)}***${phone.slice(-2)}`, via: pairRes.via || 'unknown' },
      });
    }
    return sendJson(res, pairRes.ok ? 200 : 400, pairRes);
  }

  // Mulai sesi pairing QR (tanpa nomor, scan pakai kamera HP)
  if (pathname === '/api/pairing/qr/start' && req.method === 'POST') {
    const body = await readJsonBody(req);
    if (typeof runtimeBridge.startQrPairing !== 'function') {
      return sendJson(res, 400, {
        ok: false,
        error: 'Panel berjalan dalam mode standalone. Jalankan via npm start / PM2 untuk memakai QR pairing.',
      });
    }
    const result = await runtimeBridge.startQrPairing({ force: Boolean(body.force) });
    if (result && result.ok) {
      addAuditLog({
        category: 'panel_auth',
        actorJid: session?.username || 'panel',
        action: 'wa_pairing_qr_start',
        details: { reset: Boolean(result.reset) },
      });
    }
    return sendJson(res, result.ok ? 200 : 400, result);
  }

  // Gambar QR (alternatif kode 8 digit) — QR diputar Baileys tiap ~20 detik
  if (pathname === '/api/pairing/qr' && req.method === 'GET') {
    if (typeof runtimeBridge.getPairingQr !== 'function') {
      return sendJson(res, 200, { ok: true, available: false, reason: 'standalone' });
    }
    const current = runtimeBridge.getPairingQr();
    if (!current || !current.qr) {
      return sendJson(res, 200, { ok: true, available: false, reason: 'no_qr' });
    }
    // QR > 25 detik sudah kedaluwarsa di sisi WhatsApp. Kalau tetap ditampilkan,
    // pengguna memindai QR mati dan WhatsApp menampilkan pesan "periksa koneksi
    // internet ponsel" — terasa seperti pairing rusak.
    if (current.stale) {
      return sendJson(res, 200, {
        ok: true,
        available: false,
        reason: 'stale',
        ageMs: current.ageMs ?? null,
      });
    }
    if (qrCache.at === current.at && qrCache.dataUrl) {
      return sendJson(res, 200, {
        ok: true,
        available: true,
        qrDataUrl: qrCache.dataUrl,
        ageMs: current.at ? Date.now() - current.at : null,
        cached: true,
      });
    }
    try {
      const qrDataUrl = await QRCode.toDataURL(current.qr, {
        errorCorrectionLevel: 'M',
        margin: 1,
        width: 320,
        color: { dark: '#000000', light: '#ffffff' },
      });
      qrCache = { at: current.at, dataUrl: qrDataUrl };
      return sendJson(res, 200, {
        ok: true,
        available: true,
        qrDataUrl,
        ageMs: current.at ? Date.now() - current.at : null,
      });
    } catch (err) {
      return sendJson(res, 500, { ok: false, error: `Gagal membuat gambar QR: ${err.message}` });
    }
  }

  // Status pairing WhatsApp untuk menu "WhatsApp Pairing"
  if (pathname === '/api/pairing' && req.method === 'GET') {
    const wa =
      typeof runtimeBridge.getWaState === 'function'
        ? runtimeBridge.getWaState()
        : { status: 'standalone', botJid: null, pairingCode: null };
    const info =
      typeof runtimeBridge.getPairingInfo === 'function' ? runtimeBridge.getPairingInfo() : {};
    return sendJson(res, 200, {
      ok: true,
      wa: wa || {},
      pairing: {
        available: typeof runtimeBridge.requestPairing === 'function',
        ...info,
        status: (info && info.status) || (wa && wa.status) || 'unknown',
        botJid: (info && info.botJid) || (wa && wa.botJid) || null,
        pairingCode: (info && info.pairingCode) || (wa && wa.pairingCode) || null,
      },
    });
  }

  // Command Registry (79 Commands + Aliases)
  if (pathname === '/api/commands' && req.method === 'GET') {
    const catalog =
      typeof runtimeBridge.getCommandsCatalog === 'function'
        ? runtimeBridge.getCommandsCatalog()
        : [];
    return sendJson(res, 200, {
      ok: true,
      prefix: config.prefix,
      count: catalog.length,
      commands: catalog,
    });
  }

  // Minecraft & Pterodactyl Wings Integration
  if (pathname === '/api/minecraft' && req.method === 'GET') {
    const mcStatus = await fetchMinecraftServerStatus(
      config.minecraft.host,
      config.minecraft.port
    ).catch((err) => ({ ok: false, online: false, error: err.message }));

    let pteroResources = null;
    if (isPteroConfigured() && !config.dryRun) {
      pteroResources = await getServerResources().catch(() => null);
    }

    const linkedPlayers = getDb().all(
      `SELECT l.jid, l.mc_username, l.is_bedrock, l.linked_at, u.name, u.phone, u.playtime_minutes
       FROM links l
       LEFT JOIN users u ON u.jid = l.jid
       WHERE l.status = 'linked'
       ORDER BY u.playtime_minutes DESC
       LIMIT 100`
    );

    return sendJson(res, 200, {
      ok: true,
      host: config.minecraft.host,
      port: config.minecraft.port,
      bedrockPort: config.minecraft.bedrockPort,
      pteroConfigured: isPteroConfigured(),
      rconConfigured: isRconConfigured(),
      whitelistCommands: config.minecraft.consoleWhitelist,
      whitelistPrefixes: config.minecraft.consoleParameterizedPrefixes,
      status: {
        online: Boolean(mcStatus?.online),
        playersOnline: Number(mcStatus?.playersOnline || 0),
        playersMax: Number(mcStatus?.playersMax || 0),
        version: mcStatus?.version || '-',
        motd: mcStatus?.motd || '',
        samplePlayers: mcStatus?.samplePlayers || [],
        sourceApi: mcStatus?.sourceApi || 'offline',
      },
      pteroResources,
      linkedPlayers: linkedPlayers.map((p) => ({
        jid: p.jid,
        waName: p.name || p.phone || extractPhoneFromJid(p.jid),
        phone: p.phone || extractPhoneFromJid(p.jid),
        mcUsername: p.mc_username,
        isBedrock: Boolean(p.is_bedrock),
        playtimeMinutes: Number(p.playtime_minutes || 0),
        linkedWib: formatTimestampWib(p.linked_at),
      })),
    });
  }

  if (pathname === '/api/minecraft/power' && req.method === 'POST') {
    const body = await readJsonBody(req);
    const action = String(body.action || '').toLowerCase();

    if (action === 'backup') {
      const bkp = await createPteroServerBackup(body.name || 'cp-backup');
      addAuditLog({
        category: 'server_control',
        actorJid: actorLabel,
        target: 'pterodactyl',
        action: 'panel_mc_backup',
        details: bkp,
      });
      return sendJson(res, bkp.ok ? 200 : 400, bkp);
    }

    if (!['start', 'restart', 'stop'].includes(action)) {
      return sendJson(res, 400, { ok: false, error: 'Sinyal power tidak valid.' });
    }

    const sigRes = await sendPowerSignal(action);
    addAuditLog({
      level: action === 'stop' ? 'warn' : 'info',
      category: 'server_control',
      actorJid: actorLabel,
      target: 'pterodactyl',
      action: `panel_power_${action}`,
      details: sigRes,
    });
    return sendJson(res, sigRes.ok ? 200 : 400, sigRes);
  }

  if (pathname === '/api/minecraft/console' && req.method === 'POST') {
    const body = await readJsonBody(req);
    const cmdText = String(body.command || '').trim();
    const check = validateWhitelistedConsoleCommand(cmdText);
    if (!check.allowed) {
      return sendJson(res, 403, {
        ok: false,
        error: `Ditolak whitelist keamanan: ${check.reason}`,
      });
    }

    const cleanCmd = check.cleanCommand || check.sanitized || cmdText;
    const execRes = await executeMinecraftCommand(cleanCmd, {
      preferRconForOutput: true,
    });
    addAuditLog({
      category: 'server_control',
      actorJid: actorLabel,
      target: 'mc_console',
      action: 'panel_console_cmd',
      details: { command: cleanCmd, ok: execRes.ok },
    });
    return sendJson(res, execRes.ok ? 200 : 400, execRes);
  }

  // Users, Economy & Sakura VIP
  if (pathname === '/api/users/ensure' && req.method === 'POST') {
    const body = await readJsonBody(req);
    const digits = String(body.phone || '').replace(/[^0-9]/g, '');
    if (digits.length < 7 || digits.length > 16) {
      return sendJson(res, 400, { ok: false, error: 'Masukkan nomor WhatsApp valid (contoh: 6281234567890).' });
    }
    const normalizedPhone = digits.startsWith('08') ? `62${digits.slice(1)}` : digits;
    const jid = normalizeUserJid(`${normalizedPhone}@s.whatsapp.net`);
    const cleanName = String(body.name || '').trim().slice(0, 48);
    ensureUser(jid, cleanName || undefined);
    if (cleanName) {
      getDb().run('UPDATE users SET name = ? WHERE jid = ?', [cleanName, jid]);
    }
    addAuditLog({
      category: 'owner_admin',
      actorJid: actorLabel,
      target: jid,
      action: 'panel_ensure_user',
    });
    logger.info('PANEL', `Akun user diregistrasi/diinspeksi di SQLite: ${jid}`);
    return sendJson(res, 200, { ok: true, jid, phone: normalizedPhone });
  }

  if (pathname === '/api/users' && req.method === 'GET') {
    const q = String(searchParams.get('q') || '').trim().toLowerCase();
    const filter = String(searchParams.get('filter') || 'all').toLowerCase();
    const page = Math.max(1, Number(searchParams.get('page') || 1));
    const pageSize = Math.max(5, Math.min(100, Number(searchParams.get('pageSize') || 25)));
    const now = Date.now();

    const rows = getDb().all(
      `SELECT u.jid, u.phone, u.name, u.title, u.level, u.xp, u.is_banned, u.ban_reason, u.playtime_minutes, u.last_seen,
              COALESCE(e.balance, 0) AS balance, COALESCE(e.bank, 0) AS bank, COALESCE(e.gacha_shards, 0) AS shards,
              p.active AS vip_active, p.expires_at AS vip_expires_at, p.note AS vip_note,
              l.mc_username, l.is_bedrock
       FROM users u
       LEFT JOIN economy e ON e.jid = u.jid
       LEFT JOIN premium p ON p.jid = u.jid
       LEFT JOIN links l ON l.jid = u.jid AND l.status = 'linked'
       ORDER BY u.last_seen DESC
       LIMIT 500`
    );

    const filtered = rows
      .map((r) => {
        const isVip = Boolean(r.vip_active && Number(r.vip_expires_at) > now);
        return {
          jid: r.jid,
          phone: r.phone || extractPhoneFromJid(r.jid),
          name: r.name || 'Member',
          title: r.title || '-',
          level: Number(r.level || 1),
          xp: Number(r.xp || 0),
          balance: Number(r.balance || 0),
          bank: Number(r.bank || 0),
          shards: Number(r.shards || 0),
          playtimeMinutes: Number(r.playtime_minutes || 0),
          isBanned: Boolean(r.is_banned),
          banReason: r.ban_reason || '',
          isVip,
          vipExpiresWib: isVip ? formatTimestampWib(r.vip_expires_at) : null,
          vipNote: r.vip_note || '',
          mcUsername: r.mc_username || null,
          isBedrock: Boolean(r.is_bedrock),
          lastSeenWib: formatTimestampWib(r.last_seen),
        };
      })
      .filter((u) => {
        if (filter === 'vip' && !u.isVip) return false;
        if (filter === 'banned' && !u.isBanned) return false;
        if (filter === 'linked' && !u.mcUsername) return false;
        if (!q) return true;
        return (
          u.name.toLowerCase().includes(q) ||
          u.phone.toLowerCase().includes(q) ||
          (u.mcUsername && u.mcUsername.toLowerCase().includes(q))
        );
      });

    const total = filtered.length;
    const totalPages = Math.max(1, Math.ceil(total / pageSize));
    const safePage = Math.min(page, totalPages);
    const items = filtered.slice((safePage - 1) * pageSize, safePage * pageSize);

    return sendJson(res, 200, {
      ok: true,
      total,
      page: safePage,
      pageSize,
      totalPages,
      users: items,
    });
  }

  if (pathname === '/api/users/coins' && req.method === 'POST') {
    const body = await readJsonBody(req);
    const jid = normalizeUserJid(body.jid || '');
    const delta = Math.floor(Number(body.delta || 0));
    if (!jid || !Number.isFinite(delta) || delta === 0 || Math.abs(delta) > 10_000_000) {
      return sendJson(res, 400, { ok: false, error: 'Target JID atau nominal koin tidak valid.' });
    }
    ensureUser(jid);
    let newBalance = 0;
    if (delta > 0) {
      newBalance = Number(addBalance(jid, delta) || 0);
    } else {
      const walletRes = deductBalance(jid, Math.abs(delta));
      if (!walletRes.ok) {
        return sendJson(res, 400, {
          ok: false,
          error: 'Saldo user tidak mencukupi untuk pengurangan tersebut.',
        });
      }
      newBalance = Number(walletRes.balance || 0);
    }
    addAuditLog({
      category: 'owner_admin',
      actorJid: actorLabel,
      target: jid,
      action: delta > 0 ? 'panel_add_coins' : 'panel_deduct_coins',
      details: { delta, newBalance },
    });
    logger.info('PANEL', `Saldo ${jid} diubah sebesar ${delta > 0 ? '+' : ''}${delta} (baru: ${newBalance})`);
    return sendJson(res, 200, { ok: true, newBalance });
  }

  if (pathname === '/api/users/vip' && req.method === 'POST') {
    const body = await readJsonBody(req);
    const jid = normalizeUserJid(body.jid || '');
    if (!jid) return sendJson(res, 400, { ok: false, error: 'Nomor/JID tidak valid.' });

    if (body.action === 'revoke') {
      const rev = revokePremium({ actorJid: actorLabel, targetRawJid: jid });
      logger.info('PANEL', `Status VIP dicabut untuk ${jid}`);
      return sendJson(res, 200, rev);
    }

    const granted = grantPremium({
      actorJid: actorLabel,
      targetRawJid: jid,
      durationInput: body.duration || '30d',
      note: body.note || 'Granted via Cipi Panel',
    });
    if (!granted.ok) {
      return sendJson(res, 400, {
        ok: false,
        error: 'Durasi tidak valid (gunakan 7d, 30d, 1bulan, 1tahun, atau permanen).',
      });
    }
    logger.info('PANEL', `Sakura VIP diberikan ke ${jid} (${body.duration || '30d'})`);
    return sendJson(res, 200, granted);
  }

  if (pathname === '/api/users/ban' && req.method === 'POST') {
    const body = await readJsonBody(req);
    const jid = normalizeUserJid(body.jid || '');
    if (!jid) return sendJson(res, 400, { ok: false, error: 'Nomor/JID tidak valid.' });

    if (body.action === 'unban') {
      const unb = unbanUser({ actorJid: actorLabel, targetRawJid: jid });
      logger.info('PANEL', `Unban user ${jid}`);
      return sendJson(res, 200, unb);
    }

    const banned = banUser({
      actorJid: actorLabel,
      targetRawJid: jid,
      reason: body.reason || 'Restricted via Cipi Panel',
    });
    if (!banned.ok) {
      return sendJson(res, 400, {
        ok: false,
        error:
          banned.reason === 'cannot_ban_owner'
            ? 'Nomor Owner dilindungi dan tidak dapat diblokir.'
            : 'Gagal memblokir user.',
      });
    }
    logger.warn('PANEL', `User ${jid} diblokir (${body.reason || 'Restricted via Cipi Panel'})`);
    return sendJson(res, 200, banned);
  }

  // Broadcast, Tickets & Community
  if (pathname === '/api/community' && req.method === 'GET') {
    const tickets = getDb().all(
      "SELECT * FROM tickets ORDER BY CASE WHEN status = 'open' THEN 0 ELSE 1 END, id DESC LIMIT 50"
    );
    const groups = getDb().all('SELECT * FROM groups ORDER BY updated_at DESC LIMIT 50');
    const giveaways = listActiveGiveaways();
    const events = listScheduledEvents();

    return sendJson(res, 200, {
      ok: true,
      tickets: tickets.map((t) => ({
        ticketNo: t.ticket_no,
        userName: t.user_name || extractPhoneFromJid(t.jid),
        jid: t.jid,
        category: t.category,
        subject: t.subject,
        message: t.message,
        status: t.status,
        resolution: t.resolution || '',
        createdWib: formatTimestampWib(t.created_at),
      })),
      giveaways: giveaways.map((g) => ({
        code: g.code,
        title: g.title,
        prize: g.prize,
        winnerCount: g.winner_count,
        participantsCount: JSON.parse(g.participants_json || '[]').length,
        endsWib: formatTimestampWib(g.ends_at),
      })),
      events: events.map((ev) => ({
        code: ev.code,
        title: ev.title,
        description: ev.description,
        schedule: ev.is_recurring ? `Cron: ${ev.cron_expr}` : formatTimestampWib(ev.run_at),
      })),
      groups: groups.map((gr) => ({
        jid: gr.jid,
        name: gr.name || gr.jid,
        welcome: Boolean(gr.welcome_enabled),
        antilink: Boolean(gr.antilink),
        antispam: Boolean(gr.antispam),
        muted: Boolean(gr.mute),
        bridge: Boolean(gr.bridge_enabled),
      })),
    });
  }

  if (pathname === '/api/broadcast' && req.method === 'POST') {
    const body = await readJsonBody(req);
    const targetMode = ['wa', 'mc', 'dc', 'all'].includes(body.targetMode)
      ? body.targetMode
      : 'all';
    const sanitized = sanitizeBroadcastInput(body.message || '');
    if (!sanitized.valid) {
      return sendJson(res, 400, {
        ok: false,
        error:
          sanitized.reason === 'too_long'
            ? `Pesan melampaui batas (${sanitized.length}/${sanitized.maxLen} karakter).`
            : 'Isi pesan pengumuman kosong atau tidak valid.',
      });
    }

    const bcRes = await executeConfirmedBroadcast({
      sock: runtimeBridge.getSock(),
      senderJid: config.ownerNumbers[0]
        ? `${config.ownerNumbers[0]}@s.whatsapp.net`
        : actorLabel,
      senderName: `${config.ownerName} (Panel)`,
      targetMode,
      sanitized,
    });
    logger.info('PANEL', `Broadcast dikirim ke target=${targetMode} oleh ${session.username}`);
    return sendJson(res, 200, { ok: true, result: bcRes });
  }

  if (pathname === '/api/tickets/close' && req.method === 'POST') {
    const body = await readJsonBody(req);
    const closed = await closeSupportTicket({
      actorRawJid: config.ownerNumbers[0] || actorLabel,
      actorName: session.username,
      isStaff: true,
      ticketNoInput: body.ticketNo,
      resolutionText: body.resolution || 'Closed via Cipi Panel',
    });
    if (!closed.ok) {
      return sendJson(res, 400, { ok: false, error: `Gagal menutup tiket (${closed.reason}).` });
    }
    logger.info('PANEL', `Tiket ${body.ticketNo} ditutup oleh ${session.username}`);
    return sendJson(res, 200, closed);
  }

  // ── Keamanan: 2FA + manajemen sesi per-device ─────────────────────
  if (pathname === '/api/security/status' && req.method === 'GET') {
    // Detail sesi & audit terminal hanya untuk role dengan izin "security".
    const canSeeSecurityDetails = panelStaff.hasPermission(panelActor, 'security');
    return sendJson(res, 200, {
      ok: true,
      ...panel2fa.get2faStatus(session.username),
      currentJti: session.jti || null,
      sessions: canSeeSecurityDetails ? panel2fa.listSessions(15) : [],
      securityDetailsHidden: !canSeeSecurityDetails,
      terminalAudit: canSeeSecurityDetails
        ? {
            total: terminalAudit.countTerminalAudit(),
            latest: terminalAudit.listTerminalAudit(5),
          }
        : { total: 0, latest: [] },
      raidGuard: raidGuard.getRaidStatus() ,
      raidEvents: raidGuard.listRaidEvents(10),
      moderation: {
        warnings: Number(getDb().get('SELECT COUNT(*) AS total FROM warnings WHERE active = 1')?.total || 0),
        muted: Number(getDb().get('SELECT COUNT(*) AS total FROM group_mutes WHERE muted_until > ?', [Date.now()])?.total || 0),
        faqEntries: Number(getDb().get('SELECT COUNT(*) AS total FROM faq_entries WHERE enabled = 1')?.total || 0),
      },
    });
  }

  if (pathname === '/api/security/2fa/setup' && req.method === 'POST') {
    const setup = panel2fa.startSetup(session.username);
    return sendJson(res, setup.ok ? 200 : 400, setup);
  }

  if (pathname === '/api/security/2fa/enable' && req.method === 'POST') {
    const body = await readJsonBody(req);
    const result = panel2fa.enable2fa(body.code, session.username);
    logger.info('PANEL', `Aktivasi 2FA oleh ${session.username}: ${result.ok ? 'sukses' : result.reason}`);
    return sendJson(res, result.ok ? 200 : 400, result);
  }

  if (pathname === '/api/security/2fa/disable' && req.method === 'POST') {
    const body = await readJsonBody(req);
    const result = panel2fa.disable2fa(body.code, session.username);
    return sendJson(res, result.ok ? 200 : 400, result);
  }

  if (pathname === '/api/security/sessions' && req.method === 'GET') {
    return sendJson(res, 200, {
      ok: true,
      currentJti: session.jti || null,
      epoch: panel2fa.getSessionEpoch(),
      sessions: panel2fa.listSessions(25),
    });
  }

  if (pathname === '/api/security/sessions/revoke' && req.method === 'POST') {
    const body = await readJsonBody(req);
    const jti = String(body.jti || '').trim();
    if (!jti) return sendJson(res, 400, { ok: false, error: 'JTI sesi wajib diisi.' });
    const result = panel2fa.revokeSession(jti, actorLabel);
    return sendJson(res, 200, { ok: true, ...result, sessions: panel2fa.listSessions(25) });
  }

  if (pathname === '/api/security/logout-all' && req.method === 'POST') {
    const result = panel2fa.revokeAllSessions(actorLabel);
    logger.warn('PANEL', `${session.username} mencabut semua sesi panel (${result.revoked} device).`);
    return sendJson(
      res,
      200,
      { ok: true, ...result },
      { 'Set-Cookie': 'cp_session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0' }
    );
  }

  // ── Insiden server (watchdog) ─────────────────────────────────────
  if (pathname === '/api/minecraft/incidents' && req.method === 'GET') {
    const limit = Math.max(1, Math.min(100, Number(searchParams.get('limit') || 20)));
    const onlyOpen = searchParams.get('open') === '1';
    return sendJson(res, 200, {
      ok: true,
      watchdog: watchdog.getWatchdogStatus(),
      incidents: watchdog.listIncidents(limit, { onlyOpen }),
    });
  }

  if (pathname === '/api/minecraft/incidents/resolve' && req.method === 'POST') {
    const body = await readJsonBody(req);
    const id = Number(body.id);
    if (!Number.isInteger(id) || id <= 0) {
      return sendJson(res, 400, { ok: false, error: 'ID insiden tidak valid.' });
    }
    const result = watchdog.resolveIncident(id, `ditandai selesai oleh ${session.username}`);
    addAuditLog({
      category: 'mc_watchdog',
      actorJid: actorLabel,
      target: String(id),
      action: 'incident_resolved_manual',
    });
    return sendJson(res, 200, { ok: true, ...result, incidents: watchdog.listIncidents(20) });
  }

  if (pathname === '/api/minecraft/watchdog' && req.method === 'POST') {
    const result = await watchdog.runWatchdogTick({ notify: true });
    addAuditLog({
      category: 'mc_watchdog',
      actorJid: actorLabel,
      target: 'manual_tick',
      action: 'watchdog_manual_tick',
      details: { events: (result.events || []).map((ev) => ev.kind) },
    });
    return sendJson(res, 200, { ok: true, ...result, status: watchdog.getWatchdogStatus() });
  }

  // ── Raport mingguan ───────────────────────────────────────────────
  if (pathname === '/api/report/weekly' && req.method === 'GET') {
    const last = weeklyReport.getLastWeeklyReport();
    const preview = weeklyReport.buildWeeklyReport();
    return sendJson(res, 200, {
      ok: true,
      cron: config.report.weeklyCron,
      enabled: config.report.enabled,
      last,
      preview: { ...preview, text: weeklyReport.formatWeeklyReport(preview) },
    });
  }

  if (pathname === '/api/report/weekly/send' && req.method === 'POST') {
    const sent = await weeklyReport.sendWeeklyReport({ notify: true });
    addAuditLog({
      category: 'report',
      actorJid: actorLabel,
      target: 'weekly',
      action: 'weekly_report_sent',
      details: { delivered: sent.delivery?.sent || 0 },
    });
    return sendJson(res, 200, {
      ok: true,
      text: sent.text,
      delivered: sent.delivery?.sent || 0,
      generatedAt: sent.report.generatedAt,
    });
  }

  // ── Audit khusus terminal VPS ─────────────────────────────────────
  if (pathname === '/api/terminal/audit' && req.method === 'GET') {
    const limit = Math.max(1, Math.min(200, Number(searchParams.get('limit') || 50)));
    return sendJson(res, 200, {
      ok: true,
      total: terminalAudit.countTerminalAudit(),
      entries: terminalAudit.listTerminalAudit(limit),
    });
  }

  // Backups & SQLite Storage
  if (pathname === '/api/backups' && req.method === 'GET') {
    const storage = measureStorage(true);
    const files = listBackups({ includeEncrypted: true }).map((f) => ({
      name: f.fileName,
      bytes: f.sizeBytes,
      sizeKb: Number((f.sizeBytes / 1024).toFixed(1)),
      sha256Short: computeFileShortHash(f.filePath),
      mtimeMs: f.mtimeMs,
      createdWib: formatTimestampWib(f.mtimeMs),
      encrypted: Boolean(f.encrypted),
    }));
    return sendJson(res, 200, {
      ok: true,
      keepLast: config.backup.keepLast,
      cronSchedule: config.backup.cronSchedule,
      storage,
      tables: getSqliteTableStats(),
      backups: files,
    });
  }

  if (pathname === '/api/backups/create' && req.method === 'POST') {
    const bkp = await createBackup('panel');
    measureStorage(true);
    addAuditLog({
      category: 'backup',
      actorJid: actorLabel,
      target: bkp.fileName,
      action: 'panel_manual_backup',
    });
    return sendJson(res, 200, { ok: true, backup: bkp });
  }

  if (pathname === '/api/backups/restore' && req.method === 'POST') {
    const body = await readJsonBody(req);
    const file = String(body.file || '').trim();
    const confirm = String(body.confirm || '').trim();
    if (!file) return sendJson(res, 400, { ok: false, error: 'Nama file backup wajib diisi.' });
    if (confirm !== 'RESTORE') {
      return sendJson(res, 400, {
        ok: false,
        error: 'Konfirmasi salah. Kirim {\"confirm\": \"RESTORE\"} untuk melanjutkan.',
      });
    }
    const result = await restoreBackup(file, { actorJid: actorLabel, restart: body.restart !== false });
    logger.warn('PANEL', `Restore backup ${file} oleh ${session.username}: ${result.ok ? 'OK' : result.reason}`);
    return sendJson(res, result.ok ? 200 : 400, result);
  }

  if (pathname === '/api/backups/download' && req.method === 'GET') {
    const safeName = path.basename(String(searchParams.get('file') || ''));
    if (!safeName.startsWith('cipismp-backup-') || !/\.db$|\.db\.enc$|\.cpenc$/.test(safeName)) {
      return sendJson(res, 400, { ok: false, error: 'Nama file backup tidak valid.' });
    }
    const activeBackupsDir = process.env.BACKUP_DIR
      ? path.resolve(process.env.BACKUP_DIR)
      : config.paths.backupsDir;
    const fullPath = path.join(activeBackupsDir, safeName);
    if (!fs.existsSync(fullPath)) {
      return sendJson(res, 404, { ok: false, error: 'File backup tidak ditemukan.' });
    }
    const stat = fs.statSync(fullPath);
    res.writeHead(200, {
      ...SECURITY_HEADERS,
      'Content-Type': 'application/octet-stream',
      'Content-Disposition': `attachment; filename="${safeName}"`,
      'Content-Length': stat.size,
    });
    fs.createReadStream(fullPath).pipe(res);
    return;
  }

  if (pathname === '/api/storage/checkpoint' && req.method === 'POST') {
    try {
      getDb().exec('PRAGMA wal_checkpoint(TRUNCATE);');
    } catch {
      // Aman diabaikan pada driver sql.js
    }
    const storage = measureStorage(true);
    addAuditLog({
      category: 'backup',
      actorJid: actorLabel,
      target: 'sqlite_wal',
      action: 'panel_wal_checkpoint',
    });
    logger.info('PANEL', 'SQLite WAL checkpoint berhasil dijalankan.');
    return sendJson(res, 200, { ok: true, storage });
  }

  // VPS Host Control & Interactive Linux Shell Terminal
  if (pathname === '/api/vps/overview' && req.method === 'GET') {
    const includePublicIp = searchParams.get('publicIp') === '1';
    const snapshot = await getVpsSystemSnapshot({
      sessionKey: actorLabel,
      includePublicIp,
      processLimit: 20,
    });
    return sendJson(res, 200, { ok: true, vps: snapshot });
  }

  if (pathname === '/api/vps/exec' && req.method === 'POST') {
    const body = await readJsonBody(req);
    const command = String(body.command || '').trim();
    if (!command) {
      return sendJson(res, 400, { ok: false, error: 'Perintah terminal tidak boleh kosong.' });
    }
    const timeoutMs = Number(body.timeoutMs) || 30000;
    const execRes = await executeVpsCommand({
      sessionKey: actorLabel,
      actorJid: actorLabel,
      source: 'panel',
      command,
      timeoutMs,
      redactOutput: Boolean(body.redactOutput !== false),
    });
    if (!execRes.ok) {
      return sendJson(res, 400, execRes);
    }
    logger.info(
      'PANEL',
      `VPS Shell [${session.username}] (${execRes.state.displayCwd}) -> exit ${execRes.exitCode} (${execRes.durationMs}ms)`
    );
    return sendJson(res, 200, execRes);
  }

  if (pathname === '/api/vps/abort' && req.method === 'POST') {
    const aborted = abortVpsSessionCommand(actorLabel, actorLabel);
    return sendJson(res, 200, {
      ok: true,
      aborted: aborted.aborted,
      message: aborted.message || 'Sinyal penghentian dikirim.',
      state: getVpsSessionState(actorLabel),
    });
  }

  if (pathname === '/api/vps/reset' && req.method === 'POST') {
    const state = resetVpsSessionState(actorLabel, actorLabel);
    addAuditLog({
      category: 'vps_control',
      actorJid: actorLabel,
      target: state.cwd,
      action: 'reset_shell_cwd',
    });
    return sendJson(res, 200, { ok: true, state });
  }

  if (pathname === '/api/vps/kill' && req.method === 'POST') {
    const body = await readJsonBody(req);
    const signal = body.signal === 'SIGKILL' ? 'SIGKILL' : 'SIGTERM';
    const killed = killVpsProcess({
      pid: body.pid,
      signal,
      actorJid: actorLabel,
      source: 'panel',
    });
    if (!killed.ok) {
      return sendJson(res, 400, killed);
    }
    logger.warn('PANEL', `Proses VPS PID ${killed.pid} dihentikan (${killed.signal}) oleh ${session.username}`);
    return sendJson(res, 200, killed);
  }

  // Full-PTY Fallback over SSE + HTTP POST (works behind Nginx/Cloudflare without WS Upgrade)
  if (pathname === '/api/vps/pty/stream' && req.method === 'GET') {
    openSsePtyStream(req, res, session, searchParams, SECURITY_HEADERS);
    return;
  }

  if (pathname === '/api/vps/pty/input' && req.method === 'POST') {
    const body = await readJsonBody(req, 128 * 1024);
    const ok = writeHttpPtyInput(body.sessionId, session.username, body.data);
    if (!ok) {
      return sendJson(res, 404, { ok: false, error: 'Sesi PTY tidak ditemukan atau sudah berakhir.' });
    }
    return sendJson(res, 200, { ok: true });
  }

  if (pathname === '/api/vps/pty/resize' && req.method === 'POST') {
    const body = await readJsonBody(req);
    const ok = resizeHttpPtySession(body.sessionId, session.username, body.cols, body.rows);
    return sendJson(res, 200, { ok });
  }

  // Audit Logs
  if (pathname === '/api/audit' && req.method === 'GET') {
    const limit = Math.max(5, Math.min(100, Number(searchParams.get('limit') || 50)));
    const category = String(searchParams.get('category') || '');
    const logs = getRecentAuditLogs(limit, category);
    return sendJson(res, 200, {
      ok: true,
      logs,
      retention: {
        days: config.logRetention.days,
        minKeep: config.logRetention.minKeep,
        anchor: logRetention.getChainAnchor(),
      },
    });
  }

  if (pathname === '/api/logs/prune' && req.method === 'POST') {
    const body = await readJsonBody(req);
    const dryRun = body.dryRun !== false; // default aman: hanya pratinjau
    const days = body.days === undefined ? undefined : Math.max(1, Number(body.days) || 0);
    const result = logRetention.pruneLogs({ days, dryRun });
    addAuditLog({
      category: 'panel_admin',
      actorJid: actorLabel,
      target: 'audit_logs',
      action: dryRun ? 'panel_log_prune_preview' : 'panel_log_prune',
      details: {
        days: result.days,
        minKeep: result.minKeep,
        removedLogs: result.removedLogs || 0,
        removedChain: result.removedChain || 0,
      },
    });
    logger.info(
      'PANEL',
      `Prune log oleh ${session.username}: ${dryRun ? 'pratinjau' : 'eksekusi'} (${result.removedLogs || 0} log, ${result.removedChain || 0} rantai)`
    );
    return sendJson(res, result.ok ? 200 : 400, result);
  }

  // Statistik pemakaian command
  if (pathname === '/api/stats/commands' && req.method === 'GET') {
    const days = Math.max(1, Math.min(90, Number(searchParams.get('days') || 14)));
    return sendJson(res, 200, {
      ok: true,
      summary: commandStats.getStatsSummary(),
      top: commandStats.getTopCommands(10, { days: 7 }),
      topToday: commandStats.getTopCommands(5, { day: commandStats.wibDayKey() }),
      series: commandStats.getDailySeries(days),
    });
  }

  // Diagnostik kesehatan sistem
  if (pathname === '/api/health' && req.method === 'GET') {
    const info = runtimeBridge.getCommandsInfo ? runtimeBridge.getCommandsInfo() : { commandsCount: 0 };
    return sendJson(res, 200, { ok: true, report: runDoctor({ commandCount: info.commandsCount || 0 }) });
  }

  // Backup cloud (rclone / Google Drive)
  if (pathname === '/api/backups/cloud' && req.method === 'GET') {
    return sendJson(res, 200, {
      ok: true,
      status: cloudBackup.getCloudStatus(),
      recent: cloudBackup.listCloudBackups(10),
    });
  }

  if (pathname === '/api/backups/cloud/upload' && req.method === 'POST') {
    const body = await readJsonBody(req);
    const target = String(body.file || '').trim();
    const result = target
      ? await cloudBackup.uploadBackup(target)
      : await cloudBackup.uploadLatestBackup();
    if (result.ok) {
      addAuditLog({
        level: 'info',
        category: 'backup',
        actorJid: `panel:${session.username}`,
        target: result.file,
        action: 'cloud_backup_upload',
        details: { remote: result.remote, simulated: Boolean(result.simulated) },
      });
    }
    return sendJson(res, result.ok ? 200 : 400, {
      ...result,
      status: cloudBackup.getCloudStatus(),
      recent: cloudBackup.listCloudBackups(10),
    });
  }

  // Marketplace pemain
  if (pathname === '/api/market' && req.method === 'GET') {
    return sendJson(res, 200, {
      ok: true,
      stats: marketplace.getMarketStats(),
      listings: marketplace.listOpenListings({ limit: 15 }).map((row) => ({
        id: row.id,
        itemName: row.item_name,
        qty: row.qty,
        price: row.price,
        status: row.status,
        sellerJid: row.seller_jid,
        sellerName: row.seller_name,
        createdAt: row.created_at,
        expiresAt: row.expires_at,
      })),
    });
  }

  // Musim & Hall of Fame
  if (pathname === '/api/season' && req.method === 'GET') {
    return sendJson(res, 200, { ok: true, ...seasonMod.getSeasonStatus() });
  }

  // Absensi event Minecraft
  if (pathname === '/api/attendance' && req.method === 'GET') {
    return sendJson(res, 200, { ok: true, ...attendanceMod.getStats(), events: attendanceMod.listEvents(10) });
  }

  // Anti-kasar (antitoxic)
  if (pathname === '/api/moderation/toxic' && req.method === 'GET') {
    return sendJson(res, 200, { ok: true, ...antitoxic.getStats() });
  }

  // Ringkasan moderasi (warn, mute, raid) untuk panel
  if (pathname === '/api/moderation/summary' && req.method === 'GET') {
    const db = getDb();
    return sendJson(res, 200, {
      ok: true,
      moderation: {
        warnings: Number(db.get('SELECT COUNT(*) AS total FROM warnings WHERE active = 1')?.total || 0),
        muted: Number(db.get('SELECT COUNT(*) AS total FROM group_mutes WHERE muted_until > ?', [Date.now()])?.total || 0),
        faqEntries: Number(db.get('SELECT COUNT(*) AS total FROM faq_entries WHERE enabled = 1')?.total || 0),
        vouchers: Number(db.get('SELECT COUNT(*) AS total FROM vouchers')?.total || 0),
        referrals: Number(db.get('SELECT COUNT(*) AS total FROM referrals')?.total || 0),
        toxicHits: Number(db.get('SELECT COUNT(*) AS total FROM toxic_hits')?.total || 0),
        toxicWords: Number(db.get('SELECT COUNT(*) AS total FROM toxic_words WHERE enabled = 1')?.total || 0),
      },
      raid: raidGuard.getRaidStatus(),
      raidEvents: raidGuard.listRaidEvents(10),
      warnings: db.all(
        `SELECT w.id, w.group_jid, w.target_jid, w.reason, w.created_at
         FROM warnings w WHERE w.active = 1 ORDER BY w.created_at DESC LIMIT 15`
      ),
      mutes: db.all('SELECT * FROM group_mutes WHERE muted_until > ? ORDER BY muted_until DESC LIMIT 15', [Date.now()]),
    });
  }

  // Profil aktor panel (siapa saya & izin yang dimiliki)
  if (pathname === '/api/staff/me' && req.method === 'GET') {
    return sendJson(res, 200, {
      ok: true,
      actor: {
        username: panelActor.username,
        displayName: panelActor.displayName,
        role: panelActor.role,
        permissions: panelActor.permissions,
        builtIn: panelActor.builtIn,
      },
    });
  }

  // Manajemen staff panel multi-user
  if (pathname === '/api/staff' && req.method === 'GET') {
    return sendJson(res, 200, {
      ok: true,
      enabled: Boolean(config.staff.enabled),
      maxAccounts: config.staff.maxAccounts,
      roles: panelStaff.listRoles(),
      staff: panelStaff.listStaff(),
      allPermissions: panelStaff.ALL_PERMISSIONS,
    });
  }

  if (pathname === '/api/staff/create' && req.method === 'POST') {
    const body = await readJsonBody(req);
    const resStaff = panelStaff.createStaff({
      username: body.username,
      password: body.password,
      role: String(body.role || 'viewer').toLowerCase(),
      displayName: body.displayName,
      createdBy: session.username,
    });
    if (!resStaff.ok) {
      const reasonMap = {
        disabled: 'Fitur staff panel dimatikan (PANEL_STAFF_ENABLED=false).',
        invalid_username: 'Username minimal 3 karakter (huruf/angka/titik/underscore).',
        username_reserved: 'Username tersebut dipakai akun bawaan panel.',
        weak_password: 'Password minimal 8 karakter.',
        invalid_role: 'Role tidak dikenal.',
        duplicate: 'Username sudah dipakai.',
        max_accounts: `Maksimal ${config.staff.maxAccounts} akun staff.`,
      };
      return sendJson(res, 400, { ok: false, error: reasonMap[resStaff.reason] || resStaff.reason });
    }
    logger.info('PANEL', `Staff ${resStaff.username} dibuat oleh ${session.username}`);
    return sendJson(res, 200, { ok: true, ...resStaff });
  }

  if (pathname === '/api/staff/update' && req.method === 'POST') {
    const body = await readJsonBody(req);
    const resStaff = panelStaff.updateStaff({
      username: body.username,
      patch: {
        role: body.role,
        active: body.active,
        displayName: body.displayName,
        password: body.password,
      },
      actor: session.username,
    });
    if (!resStaff.ok) {
      const reasonMap = {
        not_found: 'Akun staff tidak ditemukan.',
        invalid_role: 'Role tidak dikenal.',
        weak_password: 'Password minimal 8 karakter.',
        last_owner: 'Tidak bisa menonaktifkan/menurunkan owner terakhir.',
      };
      return sendJson(res, 400, { ok: false, error: reasonMap[resStaff.reason] || resStaff.reason });
    }
    return sendJson(res, 200, { ok: true, ...resStaff });
  }

  if (pathname === '/api/staff/delete' && req.method === 'POST') {
    const body = await readJsonBody(req);
    const resStaff = panelStaff.deleteStaff(body.username, session.username);
    if (!resStaff.ok) {
      const reasonMap = {
        not_found: 'Akun staff tidak ditemukan.',
        builtin_protected: 'Akun bawaan panel tidak bisa dihapus.',
        last_owner: 'Tidak bisa menghapus owner terakhir.',
      };
      return sendJson(res, 400, { ok: false, error: reasonMap[resStaff.reason] || resStaff.reason });
    }
    return sendJson(res, 200, { ok: true, ...resStaff });
  }

  // Broadcast terjadwal & tersegmentasi
  if (pathname === '/api/broadcasts/scheduled' && req.method === 'GET') {
    return sendJson(res, 200, {
      ok: true,
      stats: broadcastSchedule.getScheduledStats(),
      broadcasts: broadcastSchedule.listScheduledBroadcasts(15).map((row) => ({
        id: row.id,
        message: row.message,
        audience: row.audience,
        scheduledAt: row.scheduled_at,
        status: row.status,
        createdBy: row.created_by,
        delivered: row.delivered,
        failed: row.failed,
        note: row.message_note,
      })),
    });
  }

  if (pathname === '/api/broadcasts/schedule' && req.method === 'POST') {
    const body = await readJsonBody(req);
    const minutesAhead = Math.max(1, Number(body.minutesAhead || 10));
    const scheduledAt = body.scheduledAt ? Number(body.scheduledAt) : Date.now() + minutesAhead * 60000;
    const resBc = broadcastSchedule.createScheduledBroadcast({
      message: body.message,
      audience: body.audience,
      scheduledAt,
      createdBy: session.username,
    });
    if (!resBc.ok) {
      const reasonMap = {
        disabled: 'Fitur broadcast terjadwal dimatikan.',
        invalid_message: 'Pesan minimal 5 karakter (batas mengikuti konfigurasi broadcast).',
        invalid_audience: 'Segmen audiens tidak dikenal.',
        time_too_soon: 'Jadwal minimal 1 menit dari sekarang.',
        time_too_far: `Jadwal maksimal ${config.scheduledBroadcast.maxDaysAhead} hari ke depan.`,
        too_many_pending: 'Terlalu banyak broadcast menunggu.',
      };
      return sendJson(res, 400, { ok: false, error: reasonMap[resBc.reason] || resBc.reason });
    }
    return sendJson(res, 200, { ok: true, broadcast: resBc });
  }

  if (pathname === '/api/broadcasts/schedule/cancel' && req.method === 'POST') {
    const body = await readJsonBody(req);
    const resBc = broadcastSchedule.cancelScheduledBroadcast(body.id, session.username);
    if (!resBc.ok) {
      const reasonMap = { not_found: 'Broadcast tidak ditemukan.', not_pending: 'Broadcast sudah terkirim/dibatalkan.' };
      return sendJson(res, 400, { ok: false, error: reasonMap[resBc.reason] || resBc.reason });
    }
    return sendJson(res, 200, { ok: true, ...resBc });
  }

  // Misi komunitas mingguan
  if (pathname === '/api/community-goals' && req.method === 'GET') {
    return sendJson(res, 200, { ok: true, ...communityGoals.getGoalSummary() });
  }

  // Status AI tools (translate & OCR)
  if (pathname === '/api/ai-tools' && req.method === 'GET') {
    return sendJson(res, 200, { ok: true, ...aiTools.getAiToolsStatus() });
  }

  // Postur keamanan (security audit)
  if (pathname === '/api/security/posture' && req.method === 'GET') {
    return sendJson(res, 200, { ok: true, posture: securityAudit.runSecurityAudit() });
  }

  // Integritas rantai audit
  if (pathname === '/api/security/integrity' && req.method === 'GET') {
    return sendJson(res, 200, {
      ok: true,
      integrity: auditIntegrity.getIntegrityStatus(),
      entries: auditIntegrity.getRecentEntries(8),
    });
  }

  if (pathname === '/api/security/integrity/verify' && req.method === 'POST') {
    const body = await readJsonBody(req);
    const limit = body.limit ? Number(body.limit) : 1000;
    const result = auditIntegrity.verifyChain({ limit });
    addAuditLog({
      level: result.ok ? 'info' : 'warn',
      category: 'security',
      actorJid: actorLabel,
      target: 'audit_chain',
      action: 'audit_chain_verified',
      details: { ok: result.ok, checked: result.checked, reason: result.reason },
    });
    return sendJson(res, 200, { ok: true, verification: result });
  }

  // Status panel guard (allowlist, lockout, sesi)
  if (pathname === '/api/security/guard' && req.method === 'GET') {
    return sendJson(res, 200, { ok: true, ...panelGuard.getGuardStatus() });
  }

  // Lockdown darurat
  if (pathname === '/api/security/lockdown' && req.method === 'GET') {
    return sendJson(res, 200, { ok: true, lockdown: lockdown.getSummary() });
  }

  if (pathname === '/api/security/lockdown' && req.method === 'POST') {
    const body = await readJsonBody(req);
    if (body.active === false) {
      const result = lockdown.disable({ actor: actorLabel });
      return sendJson(res, 200, { ok: true, action: 'disabled', ...result });
    }
    const result = lockdown.enable({
      actor: actorLabel,
      reason: String(body.reason || '').trim(),
      minutes: body.minutes ? Number(body.minutes) : config.security.lockdownDefaultMinutes,
    });
    return sendJson(res, 200, { ok: true, action: 'enabled', ...result });
  }

  // Salinan backup terenkripsi
  if (pathname === '/api/backups/encrypted' && req.method === 'GET') {
    return sendJson(res, 200, {
      ok: true,
      crypto: backupCrypto.getCryptoStatus(),
      files: backupCrypto.listEncryptedBackups().slice(0, 10),
    });
  }

  return sendJson(res, 404, { ok: false, error: 'Endpoint tidak ditemukan.' });
}

function startControlPanelServer(opts = {}) {
  if (panelServer) return Promise.resolve(panelServer);

  startTelemetry();
  const host = opts.host || config.panel.host || '0.0.0.0';
  const port = opts.port !== undefined ? Number(opts.port) : Number(config.panel.port || 3000);

  return new Promise((resolve, reject) => {
    const srv = http.createServer(async (req, res) => {
      try {
        let parsed;
        try {
          parsed = new URL(req.url || '/', 'http://localhost');
        } catch {
          // Probe/metrics atau klien aneh bisa mengirim URL tanpa host (mis. "//").
          // Jangan sampai memicu "Unhandled error" di log tiap beberapa detik.
          res.writeHead(400, { ...SECURITY_HEADERS, 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ ok: false, error: 'URL permintaan tidak valid.' }));
          return;
        }
        const pathname = parsed.pathname;

        // `/healthz` sengaja publik (tanpa sesi) untuk monitoring uptime.
        if (pathname.startsWith('/api/') || pathname === '/healthz') {
          await handleApiRequest(req, res, pathname, parsed.searchParams);
          return;
        }

        if (pathname === '/status') {
          const info = runtimeBridge.getCommandsInfo ? runtimeBridge.getCommandsInfo() : { commandsCount: 0 };
          const waState = runtimeBridge.getWaState ? runtimeBridge.getWaState() : { status: 'unknown' };
          const snapshot = publicStatus.buildPublicStatus({
            commandCount: info.commandsCount || 0,
            waStatus: waState?.status || 'unknown',
          });
          res.writeHead(200, { ...SECURITY_HEADERS, 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
          res.end(publicStatus.renderStatusHtml(snapshot));
          return;
        }

        const rel = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
        const resolved = path.resolve(PUBLIC_DIR, rel);
        if (!resolved.startsWith(PUBLIC_DIR)) {
          res.writeHead(403, SECURITY_HEADERS);
          res.end('Forbidden');
          return;
        }

        if (fs.existsSync(resolved) && fs.statSync(resolved).isFile()) {
          return serveStaticFile(res, resolved);
        }

        return serveStaticFile(res, path.join(PUBLIC_DIR, 'index.html'));
      } catch (err) {
        logger.error('PANEL', 'Unhandled error pada HTTP server panel', err);
        if (!res.headersSent) {
          sendJson(res, 500, { ok: false, error: err.message || 'Internal Server Error' });
        }
      }
    });

    attachPtyWebSocketServer(srv, (req) => {
      const sess = extractSession(req);
      if (!sess) return null;
      const actor = panelStaff.resolveActor(sess.username);
      if (!actor || !panelStaff.hasPermission(actor, 'vps')) return null;
      return sess;
    });

    srv.once('error', (err) => {
      logger.error('PANEL', `Gagal mengikat port ${port}`, err);
      reject(err);
    });

    srv.listen(port, host, () => {
      panelServer = srv;
      const addr = srv.address();
      const actualPort = typeof addr === 'object' && addr ? addr.port : port;
      serverBindInfo = { host, port: actualPort };
      logger.info(
        'PANEL',
        `Cipi Panel aktif pada http://${host}:${actualPort} (user: ${config.panel.username})`
      );
      if (!config.panel.password) {
        logger.warn(
          'PANEL',
          `PANEL_PASSWORD kosong di .env — PIN sesi sementara: ${generatedStartupPin}`
        );
      }
      resolve(srv);
    });
  });
}

function stopControlPanelServer() {
  return new Promise((resolve) => {
    stopTelemetry();
    closeAllPtySessions();
    for (const client of sseClients) {
      client.close();
    }
    sseClients.clear();

    if (!panelServer) return resolve();
    const srv = panelServer;
    panelServer = null;
    srv.close(() => resolve());
  });
}

module.exports = {
  attachBotRuntimeToPanel,
  startControlPanelServer,
  stopControlPanelServer,
  getEffectivePanelPassword,
  createSessionToken,
  verifySessionToken,
};
