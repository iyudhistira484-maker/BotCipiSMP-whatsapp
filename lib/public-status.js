/**
 * Ringkasan status publik (tanpa data sensitif) untuk endpoint `/api/status`
 * dan halaman `/status` yang bisa dibagikan ke member tanpa login panel.
 */
const fs = require('fs');
const path = require('path');
const config = require('../config');
const { getDb } = require('./database');
const { listIncidents, getWatchdogStatus } = require('./server-watchdog');
const { listBackups } = require('./backup');
const { getStatsSummary, getTopCommands, getDailySeries } = require('./command-stats');
const { getCloudStatus } = require('./cloud-backup');

function readVersion() {
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(config.paths.root, 'package.json'), 'utf8'));
    return { name: pkg.name || 'cipismp-bot', version: pkg.version || '0.0.0' };
  } catch {
    return { name: 'cipismp-bot', version: '0.0.0' };
  }
}

function formatUptime(seconds) {
  const s = Math.max(0, Math.floor(Number(seconds) || 0));
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (d > 0) return `${d}h ${h}j ${m}m`;
  if (h > 0) return `${h}j ${m}m`;
  return `${m}m ${s % 60}s`;
}

function buildPublicStatus({ commandCount = 0, waStatus = 'unknown', botStartTime = 0, logger: logLib = null } = {}) {
  const db = getDb();
  const incidents = listIncidents ? listIncidents(200) : [];
  const openIncidents = incidents.filter((i) => !i.resolvedAt);
  const backup = listBackups()[0] || null;

  let dbSizeBytes = 0;
  try {
    dbSizeBytes = fs.statSync(config.paths.databaseFile).size;
  } catch {
    dbSizeBytes = 0;
  }

  const users = db.get('SELECT COUNT(*) AS total FROM users');
  const groups = db.get('SELECT COUNT(*) AS total FROM groups');
  const links = db.get("SELECT COUNT(*) AS total FROM links WHERE status IN ('linked','verified')");
  const tickets = db.get("SELECT COUNT(*) AS total FROM tickets WHERE status <> 'closed'");

  const uptimeSec = botStartTime ? (Date.now() - botStartTime) / 1000 : process.uptime();

  return {
    ok: true,
    generatedAt: Date.now(),
    bot: {
      ...readVersion(),
      name: config.botName,
      uptimeSeconds: Math.floor(uptimeSec),
      uptimeText: formatUptime(uptimeSec),
      timezone: config.timezone || 'Asia/Jakarta',
      commands: Number(commandCount) || 0,
      waStatus,
    },
    community: {
      members: Number(users?.total || 0),
      groups: Number(groups?.total || 0),
      linkedMinecraft: Number(links?.total || 0),
      openTickets: Number(tickets?.total || 0),
    },
    server: {
      watchdog: typeof getWatchdogStatus === 'function' ? getWatchdogStatus() : null,
      openIncidents: openIncidents.length,
      lastIncident: incidents[0]
        ? { kind: incidents[0].kind, message: incidents[0].message, detectedAt: incidents[0].detected_at, resolvedAt: incidents[0].resolved_at }
        : null,
    },
    storage: {
      dbSizeBytes,
      lastBackupAt: backup ? Number(backup.createdAt || backup.mtime || 0) : null,
      backupCount: listBackups().length,
      cloud: getCloudStatus(),
    },
    usage: {
      ...getStatsSummary(),
      topCommands: getTopCommands(5),
      series: getDailySeries(7),
    },
  };
}

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
}

function formatBytes(bytes) {
  const n = Number(bytes) || 0;
  if (n <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  const i = Math.min(units.length - 1, Math.floor(Math.log(n) / Math.log(1024)));
  return `${(n / 1024 ** i).toFixed(i === 0 ? 0 : 1)} ${units[i]}`;
}

function renderStatusHtml(status) {
  const s = status;
  const topRows = (s.usage.topCommands || [])
    .map((c) => `<tr><td><code>.${escapeHtml(c.command)}</code></td><td>${Number(c.count) || 0}</td></tr>`)
    .join('');
  const series = s.usage.series || [];
  const maxTotal = Math.max(1, ...series.map((p) => Number(p.total) || 0));
  const bars = series
    .map((p) => {
      const h = Math.max(4, Math.round((Number(p.total) || 0) / maxTotal * 100));
      return `<div class="bar" style="height:${h}%" title="${escapeHtml(p.day)}: ${Number(p.total) || 0}"></div>`;
    })
    .join('');

  return `<!DOCTYPE html>
<html lang="id"><head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>Status ${escapeHtml(s.bot.name)}</title>
<style>
  :root { --pink:#ff5c97; --bg:#0b0b0f; --card:#15151c; --line:#24242f; --text:#f4f4f7; --muted:#9898a6; }
  * { box-sizing: border-box; }
  body { margin:0; font-family: ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif; background: radial-gradient(1200px 600px at 20% -10%, #2a1020, transparent), var(--bg); color:var(--text); }
  .wrap { max-width: 920px; margin: 0 auto; padding: 40px 20px 60px; }
  header { display:flex; align-items:center; gap:14px; margin-bottom: 26px; }
  .logo { width:48px; height:48px; border-radius:14px; background: linear-gradient(135deg, var(--pink), #8b5cf6); display:grid; place-items:center; font-weight:800; letter-spacing:-1px; }
  h1 { font-size: 22px; margin:0; }
  p.sub { margin:4px 0 0; color:var(--muted); font-size: 13px; }
  .badge { padding: 4px 10px; border-radius: 999px; font-size: 12px; font-weight: 600; border:1px solid var(--line); }
  .badge.ok { color:#4ade80; border-color:#14532d; background:#052e16; }
  .badge.warn { color:#fbbf24; border-color:#78350f; background:#2a1a05; }
  .grid { display:grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: 12px; }
  .card { background: var(--card); border:1px solid var(--line); border-radius:16px; padding:16px; }
  .card h2 { font-size:12px; text-transform: uppercase; letter-spacing:.08em; color:var(--muted); margin:0 0 8px; }
  .big { font-size: 24px; font-weight: 700; }
  .small { font-size: 12px; color: var(--muted); }
  table { width:100%; border-collapse: collapse; font-size: 13px; }
  th, td { text-align:left; padding:8px 6px; border-bottom:1px solid var(--line); }
  th { color: var(--muted); font-weight:600; font-size:12px; }
  .chart { display:flex; align-items:flex-end; gap:6px; height: 90px; margin-top:10px; }
  .bar { flex:1; background: linear-gradient(180deg, var(--pink), #7c3aed); border-radius: 6px 6px 2px 2px; opacity:.85; }
  footer { margin-top: 26px; color: var(--muted); font-size: 12px; display:flex; justify-content:space-between; gap:10px; flex-wrap:wrap; }
  a { color: var(--pink); text-decoration:none; }
  code { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
</style>
</head><body>
<div class="wrap">
  <header>
    <div class="logo">CP</div>
    <div>
      <h1>${escapeHtml(s.bot.name)}</h1>
      <p class="sub">${escapeHtml(s.bot.name)} · v${escapeHtml(s.bot.version)} · uptime ${escapeHtml(s.bot.uptimeText)} · ${escapeHtml(s.bot.timezone)}</p>
    </div>
    <span style="flex:1"></span>
    <span class="badge ${s.server.openIncidents > 0 ? 'warn' : 'ok'}">
      ${s.server.openIncidents > 0 ? `${s.server.openIncidents} insiden terbuka` : 'Semua sistem normal'}
    </span>
  </header>

  <div class="grid">
    <div class="card"><h2>Member</h2><div class="big">${s.community.members}</div><div class="small">Grup terdaftar: ${s.community.groups}</div></div>
    <div class="card"><h2>Akun MC Tertaut</h2><div class="big">${s.community.linkedMinecraft}</div><div class="small">Whitelist otomatis aktif</div></div>
    <div class="card"><h2>Command Hari Ini</h2><div class="big">${s.usage.today}</div><div class="small">Total ${s.usage.allTime} · ${s.bot.commands} command</div></div>
    <div class="card"><h2>Database</h2><div class="big">${formatBytes(s.storage.dbSizeBytes)}</div><div class="small">${s.storage.backupCount} backup tersimpan</div></div>
  </div>

  <div class="card" style="margin-top:12px">
    <h2>Pemakaian Command 7 Hari</h2>
    <div class="chart">${bars}</div>
    <table style="margin-top:14px">
      <tr><th>Command</th><th>Total</th></tr>
      ${topRows || '<tr><td colspan="2" class="small">Belum ada data pemakaian.</td></tr>'}
    </table>
  </div>

  <div class="card" style="margin-top:12px">
    <h2>Insiden Terakhir</h2>
    <p class="small">${s.server.lastIncident ? `${escapeHtml(s.server.lastIncident.kind)} — ${escapeHtml(s.server.lastIncident.message)} (${new Date(s.server.lastIncident.detectedAt).toLocaleString('id-ID')})` : 'Tidak ada insiden tercatat ✿'}</p>
  </div>

  <footer>
    <span>Terakhir diperbarui: ${new Date(s.generatedAt).toLocaleString('id-ID')}</span>
    <a href="/">Masuk Cipi Panel →</a>
  </footer>
</div>
</body></html>`;
}

module.exports = { buildPublicStatus, renderStatusHtml, formatUptime, formatBytes };
