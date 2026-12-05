/* ═══════════════════════════════════════════════════════════════════════
   Cipi Panel (CP) — Production Client Controller (100% Real Backend)
   Zero dummy data — connects exclusively to live Node/OS/SQLite API & SSE
   ═══════════════════════════════════════════════════════════════════════ */

(function () {
  const state = {
    token: '',
    authenticated: false,
    sandboxPreview: false,
    activeView: 'console',
    pairingTimer: null,
    pairingCodeTimer: null,
    pairingQrTimer: null,
    pairingAutoStarted: false,
    pairingStaleRetryAt: 0,
    overview: null,
    telemetryHistory: [],
    consoleEntries: [],
    logFilter: 'ALL',
    autoScroll: true,
    cmdHistory: [],
    cmdHistoryIdx: -1,
    commandsCatalog: [],
    userFilter: 'all',
    userSearch: '',
    selectedUser: null,
    vpsSnapshot: null,
    vpsTerm: null,
    vpsFitAddon: null,
    vpsPtyWs: null,
    vpsPtySse: null,
    vpsPtySessionId: '',
    vpsPtyInputQueue: '',
    vpsPtyFlushInFlight: false,
    vpsPtyFallbackTimer: null,
    vpsPtyPingTimer: null,
    vpsTallMode: false,
    vpsProcFilter: '',
    vpsPublicIp: null,
    sse: null,
    confirmCallback: null,
  };

  try {
    state.token = sessionStorage.getItem('cp-token') || '';
  } catch {
    state.token = '';
  }

  const $ = (id) => document.getElementById(id);

  function saveToken(tok) {
    state.token = tok || '';
    try {
      if (state.token) sessionStorage.setItem('cp-token', state.token);
      else sessionStorage.removeItem('cp-token');
    } catch {
      // Ignore sandboxed storage errors
    }
  }

  // ─── Desktop Collapsible & Mobile Off-Canvas Sidebar Controller ───
  function setSidebarOpen(open) {
    const sidebar = $('sidebar');
    const backdrop = $('sidebarBackdrop');
    const isMobileOrTablet = window.innerWidth < 1024;
    if (sidebar) sidebar.classList.toggle('open', Boolean(open) && isMobileOrTablet);
    if (backdrop) backdrop.classList.toggle('open', Boolean(open) && isMobileOrTablet);
    document.body.classList.toggle('nav-locked', Boolean(open) && isMobileOrTablet);
  }

  function toggleSidebarMenu() {
    if (window.innerWidth >= 1024) {
      const shell = $('appShell');
      if (!shell) return;
      const collapsed = shell.classList.toggle('sidebar-collapsed');
      setSidebarOpen(false);
      try {
        localStorage.setItem('cp-sidebar-collapsed', collapsed ? '1' : '0');
      } catch {
        // Ignore storage error
      }
      if (state.activeView === 'console') {
        requestAnimationFrame(drawAllCharts);
        setTimeout(() => requestAnimationFrame(drawAllCharts), 255);
      } else if (state.activeView === 'vps') {
        setTimeout(() => requestAnimationFrame(fitVpsPty), 255);
      }
      return;
    }

    const isOpen = $('sidebar') && $('sidebar').classList.contains('open');
    setSidebarOpen(!isOpen);
  }

  // ─── Formatting Utilities ───
  function formatBytes(bytes) {
    const n = Number(bytes) || 0;
    if (n < 1024) return `${n} B`;
    if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
    if (n < 1024 * 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(2)} MB`;
    return `${(n / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  }

  function formatNumber(n) {
    return Number(n || 0).toLocaleString('id-ID');
  }

  function formatUptime(sec) {
    const s = Math.max(0, Math.floor(Number(sec) || 0));
    const d = Math.floor(s / 86400);
    const h = Math.floor((s % 86400) / 3600);
    const m = Math.floor((s % 3600) / 60);
    const rem = s % 60;
    const pad = (v) => String(v).padStart(2, '0');
    return d > 0 ? `${d}d ${pad(h)}h ${pad(m)}m` : `${pad(h)}h ${pad(m)}m ${pad(rem)}s`;
  }

  function formatTimeShort(entry) {
    if (entry?.ts) {
      const m = String(entry.ts).match(/(\d{2}:\d{2}:\d{2})/);
      if (m) return m[1];
    }
    const d = new Date(Number(entry?.epoch) || Date.now());
    return d.toTimeString().slice(0, 8);
  }

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function toast(msg, kind = 'ok') {
    const stack = $('toastStack');
    if (!stack) return;
    const el = document.createElement('div');
    el.className = `toast ${kind}`;
    el.textContent = msg;
    stack.appendChild(el);
    setTimeout(() => {
      el.classList.add('leaving');
      setTimeout(() => el.remove(), 180);
    }, 3200);
  }

  function closeUserDrawer() {
    const bd = $('userDrawerBackdrop');
    if (!bd || bd.classList.contains('hidden')) return;
    bd.classList.add('closing');
    setTimeout(() => {
      bd.classList.add('hidden');
      bd.classList.remove('closing');
    }, 170);
  }

  // ─── Operator Command Palette (Ctrl+K / Cmd+K) ───
  let paletteFiltered = [];
  let paletteSelectedIdx = 0;

  function getPaletteEntries() {
    return [
      {
        title: 'Console & Telemetry Graphs',
        sub: 'Live redacted instance console, Quick CLI & CPU/RAM/Loop spline graphs',
        tag: 'View',
        keywords: 'console logs graphs cpu memory telemetry tty0',
        run: () => switchView('console'),
      },
      {
        title: 'VPS Terminal (Full Interactive PTY)',
        sub: 'Real SSH-grade /dev/pts shell (nano, htop, vim, Tab, [Y/n]) & host processes',
        tag: 'View',
        keywords: 'vps ssh pty terminal bash linux host processes disk',
        run: () => switchView('vps'),
      },
      {
        title: 'Runtime Switches & 89 Commands',
        sub: 'Public/Self mode, maintenance, WhatsApp pairing code & command registry',
        tag: 'View',
        keywords: 'runtime commands pairing mode public self maintenance',
        run: () => switchView('runtime'),
      },
      {
        title: 'Minecraft & Pterodactyl Wings',
        sub: 'Live Java/Bedrock server probe, Wings power actions & whitelisted RCON',
        tag: 'View',
        keywords: 'minecraft rcon wings pterodactyl server start restart',
        run: () => switchView('minecraft'),
      },
      {
        title: 'Users, Economy & Sakura VIP',
        sub: 'Inspect SQLite accounts, adjust Sakura Coin wallet/bank, VIP & moderation',
        tag: 'View',
        keywords: 'users economy coins vip ban wallet sqlite',
        run: () => switchView('users'),
      },
      {
        title: 'Broadcast & Support Tickets',
        sub: 'Multi-channel WhatsApp/Minecraft/Discord announcements & ticket queue',
        tag: 'View',
        keywords: 'broadcast tickets support discord announcement',
        run: () => switchView('comms'),
      },
      {
        title: 'Backups & SQLite WAL Storage',
        sub: 'Create online database snapshots, checkpoint WAL & inspect disk usage',
        tag: 'View',
        keywords: 'storage backups sqlite wal snapshot download',
        run: () => switchView('storage'),
      },
      {
        title: 'Audit Ledger & Security Posture',
        sub: 'Review administrative actions, HMAC session security & access logs',
        tag: 'View',
        keywords: 'audit security logs posture auth',
        run: () => switchView('audit'),
      },
      {
        title: 'Toggle Dark / Light Theme',
        sub: 'Switch between Obsidian Dark and Swiss Architectural Light theme',
        tag: 'Action',
        keywords: 'theme dark light mode appearance color',
        run: () => toggleTheme(),
      },
      {
        title: 'Hot-Reload Command Registry',
        sub: 'Reload all 89 WhatsApp bot commands from disk without dropping socket',
        tag: 'Action',
        keywords: 'reload commands hot refresh registry',
        run: () => $('btnReloadCmds')?.click(),
      },
      {
        title: 'Create SQLite Database Snapshot',
        sub: 'Run online SQLite backup immediately and save checksummed archive',
        tag: 'Action',
        keywords: 'create backup snapshot database save',
        run: async () => {
          const res = await api('/api/storage/backup', { method: 'POST' });
          toast(`Snapshot created: ${res.backup?.name || 'OK'}`);
          if (state.activeView === 'storage') await loadStorageView();
        },
      },
      {
        title: 'Checkpoint SQLite WAL Journal',
        sub: 'Flush write-ahead log frames into primary SQLite database file',
        tag: 'Action',
        keywords: 'wal checkpoint flush sqlite journal',
        run: async () => {
          await api('/api/storage/checkpoint', { method: 'POST' });
          toast('SQLite WAL checkpoint completed');
          if (state.activeView === 'storage') await loadStorageView();
        },
      },
      {
        title: 'Respawn Interactive VPS PTY Shell',
        sub: 'Open VPS Terminal and spawn a fresh interactive /bin/bash PTY session',
        tag: 'Action',
        keywords: 'respawn reconnect pty shell bash reset terminal',
        run: async () => {
          await switchView('vps');
          connectPtyWebSocket(true);
          toast('Interactive PTY session respawned');
        },
      },
    ];
  }

  function renderCmdPaletteList() {
    const listEl = $('cmdPaletteList');
    if (!listEl) return;
    if (!paletteFiltered.length) {
      listEl.innerHTML = `<div class="palette-empty">Tidak ada menu atau aksi operator yang cocok.</div>`;
      return;
    }
    listEl.innerHTML = paletteFiltered
      .map(
        (item, idx) =>
          `<button type="button" class="cmd-palette-item ${idx === paletteSelectedIdx ? 'selected' : ''}" data-palette-idx="${idx}" role="option">` +
          `<span class="cmd-palette-left">` +
          `<span class="cmd-palette-title">${escapeHtml(item.title)}</span>` +
          `<span class="cmd-palette-sub">${escapeHtml(item.sub)}</span>` +
          `</span>` +
          `<span class="cmd-palette-tag">${escapeHtml(item.tag)}</span>` +
          `</button>`
      )
      .join('');

    listEl.querySelectorAll('[data-palette-idx]').forEach((btn) => {
      btn.addEventListener('mouseenter', () => {
        paletteSelectedIdx = Number(btn.dataset.paletteIdx) || 0;
        listEl.querySelectorAll('.cmd-palette-item').forEach((el, i) => {
          el.classList.toggle('selected', i === paletteSelectedIdx);
        });
      });
      btn.addEventListener('click', () => {
        executePaletteIndex(Number(btn.dataset.paletteIdx) || 0);
      });
    });

    const activeRow = listEl.querySelector('.cmd-palette-item.selected');
    activeRow?.scrollIntoView({ block: 'nearest' });
  }

  function filterCmdPalette(query) {
    const q = String(query || '').trim().toLowerCase();
    const all = getPaletteEntries();
    paletteFiltered = q
      ? all.filter(
          (it) =>
            it.title.toLowerCase().includes(q) ||
            it.sub.toLowerCase().includes(q) ||
            it.keywords.includes(q)
        )
      : all;
    paletteSelectedIdx = 0;
    renderCmdPaletteList();
  }

  function openCmdPalette() {
    if (!$('authOverlay')?.classList.contains('hidden')) return;
    const bd = $('cmdPaletteBackdrop');
    const inp = $('cmdPaletteInput');
    if (!bd || !inp) return;
    bd.classList.remove('hidden');
    inp.value = '';
    filterCmdPalette('');
    requestAnimationFrame(() => inp.focus());
  }

  function closeCmdPalette() {
    $('cmdPaletteBackdrop')?.classList.add('hidden');
  }

  async function executePaletteIndex(idx) {
    const chosen = paletteFiltered[idx];
    if (!chosen) return;
    closeCmdPalette();
    try {
      await chosen.run();
    } catch (err) {
      toast(err.message, 'error');
    }
  }

  function askConfirm(title, desc, onProceed) {
    $('confirmModalTitle').textContent = title;
    $('confirmModalDesc').textContent = desc;
    state.confirmCallback = onProceed;
    $('confirmModalBackdrop').classList.remove('hidden');
  }

  // ─── Theme Management (Dark Mode & Light Mode) ───
  function getActiveTheme() {
    return document.documentElement.getAttribute('data-theme') === 'light' ? 'light' : 'dark';
  }

  function syncThemeControls() {
    const isLight = getActiveTheme() === 'light';
    const label = $('themeModeLabel');
    if (label) label.textContent = isLight ? 'Light' : 'Dark';

    document.querySelectorAll('.theme-icon-moon').forEach((el) => el.classList.toggle('hidden', isLight));
    document.querySelectorAll('.theme-icon-sun').forEach((el) => el.classList.toggle('hidden', !isLight));
  }

  function toggleTheme() {
    const next = getActiveTheme() === 'dark' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', next);
    try {
      localStorage.setItem('cp-theme', next);
    } catch {
      // Ignore storage restrictions
    }
    syncThemeControls();
    drawAllCharts();
  }

  // ─── API Helper (Bearer + Same-Origin Cookie) ───
  async function api(url, opts = {}) {
    const headers = { ...(opts.headers || {}) };
    if (state.token) {
      headers.Authorization = `Bearer ${state.token}`;
    }
    const fetchOpts = {
      method: opts.method || 'GET',
      headers,
      credentials: 'same-origin',
    };
    if (opts.body !== undefined) {
      headers['Content-Type'] = 'application/json';
      fetchOpts.body = JSON.stringify(opts.body);
    }

    const res = await fetch(url, fetchOpts);
    const data = await res.json().catch(() => ({ ok: false, error: `HTTP ${res.status}` }));
    if (res.status === 401 && url !== '/api/auth/login') {
      saveToken('');
      showAuthGate();
      throw new Error(data.error || 'Sesi berakhir, silakan login ulang.');
    }
    if (!res.ok || data.ok === false) {
      const apiErr = new Error(data.error || data.output || `Request failed (${res.status})`);
      apiErr.data = data;
      apiErr.status = res.status;
      throw apiErr;
    }
    return data;
  }

  let topActivityTimer = null;
  function pulseTopActivity() {
    const bar = $('topActivityBar');
    if (!bar) return;
    bar.classList.remove('active');
    void bar.offsetWidth;
    bar.classList.add('active');
    clearTimeout(topActivityTimer);
    topActivityTimer = setTimeout(() => {
      bar.classList.remove('active');
    }, 680);
  }

  function closePtySocket() {
    if (state.vpsPtyFallbackTimer) {
      clearTimeout(state.vpsPtyFallbackTimer);
      state.vpsPtyFallbackTimer = null;
    }
    if (state.vpsPtyPingTimer) {
      clearInterval(state.vpsPtyPingTimer);
      state.vpsPtyPingTimer = null;
    }
    if (state.vpsPtyWs) {
      try {
        state.vpsPtyWs.onclose = null;
        state.vpsPtyWs.onerror = null;
        state.vpsPtyWs.close();
      } catch {
        // Ignore close error
      }
      state.vpsPtyWs = null;
    }
    if (state.vpsPtySse) {
      try {
        state.vpsPtySse.close();
      } catch {
        // Ignore close error
      }
      state.vpsPtySse = null;
    }
    state.vpsPtySessionId = '';
    state.vpsPtyInputQueue = '';
    state.vpsPtyFlushInFlight = false;
  }

  // ─── Auth Gate ───
  function showAuthGate() {
    if (state.sse) {
      state.sse.close();
      state.sse = null;
    }
    closePtySocket();
    setSidebarOpen(false);
    $('btnQuickPreview').classList.toggle('hidden', !state.sandboxPreview);
    $('authOverlay').classList.remove('hidden');
  }

  function hideAuthGate() {
    $('authOverlay').classList.add('hidden');
  }

  async function checkSessionAndBoot() {
    syncThemeControls();

    if (window.location.protocol === 'about:' || window.location.protocol === 'file:' || window.location.protocol === 'blob:') {
      $('sseLed').className = 'led danger';
      $('sseLabel').textContent = 'Static File';
      $('terminalViewport').innerHTML =
        `<div class="log-line"><span class="log-meta"><span class="log-lvl warn">WARN</span><span class="log-scope">[VIEWER]</span></span>` +
        `<span class="log-msg">File index.html sedang dibuka sebagai file statis tanpa koneksi daemon. Buka tab Live Preview "Cipi Panel" untuk terhubung ke proses Node.js, SQLite WAL, dan SSE real-time.</span></div>`;
      return;
    }

    try {
      const headers = state.token ? { Authorization: `Bearer ${state.token}` } : {};
      const res = await fetch('/api/auth/status', { headers, credentials: 'same-origin' });
      const st = await res.json();
      state.sandboxPreview = Boolean(st.sandboxPreview);

      if (!st.authenticated) {
        if (state.sandboxPreview) {
          const quick = await fetch('/api/auth/login', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            credentials: 'same-origin',
            body: JSON.stringify({ quickPreview: true }),
          });
          if (quick.ok) {
            const qData = await quick.json();
            if (qData.token) saveToken(qData.token);
            hideAuthGate();
            await initializeDashboard();
            return;
          }
        }
        showAuthGate();
        return;
      }

      hideAuthGate();
      await initializeDashboard();
    } catch (err) {
      $('sseLed').className = 'led danger';
      $('sseLabel').textContent = 'Daemon Offline';
      toast(`Tidak dapat menghubungi daemon Cipi Panel: ${err.message}`, 'error');
    }
  }

  function formatCompactPair(usedBytes, totalBytes) {
    const total = Math.max(0, Number(totalBytes) || 0);
    const used = Math.max(0, Number(usedBytes) || 0);
    const GB = 1024 * 1024 * 1024;
    const MB = 1024 * 1024;
    if (total >= GB) {
      return `${(used / GB).toFixed(2)} / ${(total / GB).toFixed(2)} GB`;
    }
    if (total >= MB) {
      return `${Math.round(used / MB)} / ${Math.round(total / MB)} MB`;
    }
    return `${formatBytes(used)} / ${formatBytes(total)}`;
  }

  // ─── Telemetry & Charts Rendering (Separated: Bot Strip vs Real VPS Strip) ───
  function meterSeverity(pct) {
    if (pct >= 85) return 'danger';
    if (pct >= 65) return 'warn';
    return 'ok';
  }

  function updateVpsMetricsStrip({
    hostCpuPct,
    cores,
    load1m,
    cpuModel,
    ramUsedBytes,
    ramTotalBytes,
    ramAvailBytes,
    ramPct,
    diskUsedBytes,
    diskTotalBytes,
    diskFreeBytes,
    diskPct,
    swapUsedBytes,
    swapTotalBytes,
    swapPct,
    osUptimeSec,
    distroLabel,
  }) {
    const cpuValEl = $('vpsMetricCpuVal');
    if (!cpuValEl) return;

    const safeCpu = Math.max(0, Math.min(100, Number(hostCpuPct) || 0));
    cpuValEl.textContent = `${safeCpu.toFixed(1)}%`;
    if ($('vpsMetricCpuSub')) {
      $('vpsMetricCpuSub').textContent = `${cores || 1} vCPU · load ${Number(load1m || 0).toFixed(2)}`;
    }
    if ($('vpsCpuCard') && cpuModel) {
      $('vpsCpuCard').title = `CPU Spec: ${cpuModel} (${cores || 1} cores)`;
    }
    const vpsMeterCpu = $('vpsMeterCpu');
    if (vpsMeterCpu) {
      vpsMeterCpu.style.width = `${Math.max(4, safeCpu)}%`;
      vpsMeterCpu.className = `meter-fill ${meterSeverity(safeCpu)}`;
    }

    if (ramTotalBytes > 0) {
      const safeRamPct = Math.max(0, Math.min(100, Number(ramPct) || 0));
      if ($('vpsMetricRamVal')) {
        $('vpsMetricRamVal').textContent = formatCompactPair(ramUsedBytes, ramTotalBytes);
      }
      if ($('vpsMetricRamSub')) {
        $('vpsMetricRamSub').textContent = `${safeRamPct.toFixed(1)}% · Free ${formatBytes(ramAvailBytes)}`;
      }
      const vpsMeterRam = $('vpsMeterRam');
      if (vpsMeterRam) {
        vpsMeterRam.style.width = `${Math.max(4, safeRamPct)}%`;
        vpsMeterRam.className = `meter-fill ${meterSeverity(safeRamPct)}`;
      }
    }

    if (diskTotalBytes > 0) {
      const safeDiskPct = Math.max(0, Math.min(100, Number(diskPct) || 0));
      if ($('vpsMetricDiskVal')) {
        $('vpsMetricDiskVal').textContent = formatCompactPair(diskUsedBytes, diskTotalBytes);
      }
      if ($('vpsMetricDiskSub')) {
        $('vpsMetricDiskSub').textContent = `${safeDiskPct.toFixed(1)}% · Free ${formatBytes(diskFreeBytes)}`;
      }
      const vpsMeterDisk = $('vpsMeterDisk');
      if (vpsMeterDisk) {
        vpsMeterDisk.style.width = `${Math.max(4, safeDiskPct)}%`;
        vpsMeterDisk.className = `meter-fill ${meterSeverity(safeDiskPct)}`;
      }
    }

    const hasSwap = Number(swapTotalBytes) > 0;
    const safeSwapPct = hasSwap ? Math.max(0, Math.min(100, Number(swapPct) || 0)) : 6;
    if ($('vpsMetricSwapVal')) {
      $('vpsMetricSwapVal').textContent = hasSwap
        ? formatCompactPair(swapUsedBytes, swapTotalBytes)
        : `Up ${formatUptime(osUptimeSec || 0)}`;
    }
    if ($('vpsMetricSwapSub')) {
      $('vpsMetricSwapSub').textContent = hasSwap
        ? `Swap ${safeSwapPct.toFixed(1)}% · Up ${formatUptime(osUptimeSec || 0)}`
        : `Swap Off · ${distroLabel || 'Linux Host'}`;
    }
    const vpsMeterSwap = $('vpsMeterSwap');
    if (vpsMeterSwap) {
      vpsMeterSwap.style.width = `${Math.max(4, safeSwapPct)}%`;
      vpsMeterSwap.className = `meter-fill ${hasSwap ? meterSeverity(safeSwapPct) : 'ok'}`;
    }
  }

  function updateMetricsStrip(sample) {
    if (!sample) return;

    $('headerUptime').textContent = formatUptime(sample.runtime?.processUptimeSec || 0);

    // 1) Bot-Only Strip (#view-console) — 100% Bot Daemon Process Metrics
    const cpuPct = Number(sample.cpu?.processPct || 0);
    const normBotCpu = Number(sample.cpu?.normalizedPct ?? cpuPct);
    const botPid = sample.runtime?.pid || state.overview?.host?.pid || '-';
    $('metricCpuVal').textContent = `${cpuPct.toFixed(1)}%`;
    $('metricCpuSub').textContent = `PID ${botPid} · Bot Process`;
    const meterCpu = $('meterCpu');
    meterCpu.style.width = `${Math.max(3, Math.min(100, normBotCpu))}%`;
    meterCpu.className = `meter-fill ${meterSeverity(normBotCpu)}`;

    const rssMb = Number(sample.memory?.rssMb || 0);
    const heapUsed = Number(sample.memory?.heapUsedMb || 0);
    const heapTotal = Math.max(1, Number(sample.memory?.heapTotalMb || 1));
    const botHeapPct = Math.min(100, (heapUsed / heapTotal) * 100);
    $('metricMemVal').textContent = `${rssMb.toFixed(1)} MB`;
    $('metricMemSub').textContent = `V8 Heap ${heapUsed.toFixed(0)}/${heapTotal.toFixed(0)} MB`;
    const meterMem = $('meterMem');
    meterMem.style.width = `${Math.max(5, botHeapPct)}%`;
    meterMem.className = `meter-fill ${meterSeverity(botHeapPct)}`;

    const loopMs = Number(sample.runtime?.eventLoopMs || 0);
    const totalCmds = Number(sample.runtime?.totalCommands || 0);
    $('metricLoopVal').textContent = `${loopMs.toFixed(2)} ms`;
    $('metricLoopSub').textContent = `${sample.runtime?.cmdPerMin || 0}/min · ${formatNumber(totalCmds)} total`;
    const loopPct = Math.min(100, (loopMs / 50) * 100);
    const meterLoop = $('meterLoop');
    meterLoop.style.width = `${Math.max(4, loopPct)}%`;
    meterLoop.className = `meter-fill ${meterSeverity(loopPct)}`;

    $('chartCpuLabel').textContent = `${cpuPct.toFixed(1)}%`;
    $('chartMemLabel').textContent = `${rssMb.toFixed(1)} MB`;
    $('chartLoopLabel').textContent = `${loopMs.toFixed(2)} ms`;

    const storage = sample.storage;
    if (storage) {
      const dbBytes = Number(storage.dbBytes || 0);
      const walBytes = Number(storage.walBytes || 0);
      const backupsCount = Number(storage.backupsCount || 0);
      const botDataPct = Math.min(100, Math.max(5, (dbBytes / (128 * 1024 * 1024)) * 100));
      $('metricDiskVal').textContent = formatBytes(dbBytes);
      $('metricDiskSub').textContent = `WAL ${formatBytes(walBytes)} · ${backupsCount} snap`;
      const meterDisk = $('meterDisk');
      meterDisk.style.width = `${botDataPct}%`;
      meterDisk.className = `meter-fill ${meterSeverity(botDataPct)}`;
    }

    // 2) Real VPS Host Strip (#view-vps) — Live 1.5s VPS Hardware Specs & Usage
    const ramTotalB =
      Number(sample.memory?.osTotalBytes) || Number(sample.memory?.osTotalMb || 0) * 1048576;
    const ramUsedB =
      Number(sample.memory?.osUsedBytes) || Number(sample.memory?.osUsedMb || 0) * 1048576;
    const ramAvailB =
      Number(sample.memory?.osAvailBytes) || Math.max(0, ramTotalB - ramUsedB);
    const rootDiskFromSnap = state.vpsSnapshot?.disks?.[0];

    updateVpsMetricsStrip({
      hostCpuPct: sample.cpu?.hostCpuPct ?? sample.cpu?.hostLoadPct ?? 0,
      cores: sample.cpu?.cores || state.vpsSnapshot?.cpu?.cores || 1,
      load1m: Array.isArray(sample.cpu?.loadAvg) ? sample.cpu.loadAvg[0] : 0,
      cpuModel: sample.host?.cpuModel || state.vpsSnapshot?.cpu?.model || '',
      ramUsedBytes: ramUsedB,
      ramTotalBytes: ramTotalB,
      ramAvailBytes: ramAvailB,
      ramPct: sample.memory?.osMemPct || 0,
      diskUsedBytes: rootDiskFromSnap?.usedBytes || storage?.diskUsedBytes || 0,
      diskTotalBytes: rootDiskFromSnap?.totalBytes || storage?.diskTotalBytes || 0,
      diskFreeBytes: rootDiskFromSnap?.freeBytes || storage?.diskFreeBytes || 0,
      diskPct: rootDiskFromSnap?.usedPct || storage?.diskUsedPct || 0,
      swapUsedBytes: sample.memory?.swapUsedBytes ?? state.vpsSnapshot?.memory?.swapUsedBytes ?? 0,
      swapTotalBytes: sample.memory?.swapTotalBytes ?? state.vpsSnapshot?.memory?.swapTotalBytes ?? 0,
      swapPct: sample.memory?.swapPct ?? state.vpsSnapshot?.memory?.swapUsedPct ?? 0,
      osUptimeSec: sample.runtime?.osUptimeSec || state.vpsSnapshot?.host?.uptimeSec || 0,
      distroLabel: sample.host?.distro || state.vpsSnapshot?.host?.distro || 'Linux',
    });
  }

  function drawAllCharts() {
    if (!window.CipiCharts || state.activeView !== 'console') return;
    const hist = state.telemetryHistory;
    const cpuSeries = hist.map((s) => s.cpu?.processPct || 0);
    const memSeries = hist.map((s) => s.memory?.rssMb || 0);
    const loopSeries = hist.map((s) => s.runtime?.eventLoopMs || 0);

    window.CipiCharts.renderTelemetryChart($('canvasCpu'), cpuSeries, {
      strokeVar: '--chart-cpu',
      fillVar: '--chart-cpu-fill',
      minCeiling: 25,
      unit: '%',
    });
    window.CipiCharts.renderTelemetryChart($('canvasMem'), memSeries, {
      strokeVar: '--chart-mem',
      fillVar: '--chart-mem-fill',
      minCeiling: 140,
      unit: 'M',
    });
    window.CipiCharts.renderTelemetryChart($('canvasLoop'), loopSeries, {
      strokeVar: '--chart-loop',
      fillVar: '--chart-loop-fill',
      minCeiling: 5,
      unit: 'ms',
    });
  }

  // ─── Console Stream Rendering ───
  function renderConsoleLines() {
    const vp = $('terminalViewport');
    if (!vp) return;

    const filtered =
      state.logFilter === 'ALL'
        ? state.consoleEntries
        : state.consoleEntries.filter((e) => String(e.level).toLowerCase() === state.logFilter);

    vp.innerHTML = filtered
      .map(
        (entry) =>
          `<div class="log-line">` +
          `<span class="log-meta">` +
          `<span class="log-ts">${escapeHtml(formatTimeShort(entry))}</span>` +
          `<span class="log-lvl ${escapeHtml(entry.level)}">${escapeHtml(entry.level)}</span>` +
          `<span class="log-scope">[${escapeHtml(entry.scope)}]</span>` +
          `</span>` +
          `<span class="log-msg">${escapeHtml(entry.message)}</span>` +
          `</div>`
      )
      .join('');

    if (state.autoScroll) {
      vp.scrollTop = vp.scrollHeight;
    }
  }

  function appendConsoleEntry(entry) {
    state.consoleEntries.push(entry);
    if (state.consoleEntries.length > 300) state.consoleEntries.shift();
    if (state.activeView === 'console') renderConsoleLines();
  }

  // ─── SSE Real-Time Connection ───
  function connectSseStream() {
    if (state.sse) state.sse.close();

    const sseUrl = state.token
      ? `/api/stream?token=${encodeURIComponent(state.token)}`
      : '/api/stream';
    const es = new EventSource(sseUrl);
    state.sse = es;

    es.onopen = () => {
      $('sseLed').className = 'led ok';
      $('sseLabel').textContent = 'SSE Live (1.5s)';
    };

    es.addEventListener('init', (ev) => {
      try {
        const data = JSON.parse(ev.data);
        if (data.overview) applyOverviewData(data.overview);
        if (Array.isArray(data.telemetryHistory)) {
          state.telemetryHistory = data.telemetryHistory;
          const last = state.telemetryHistory[state.telemetryHistory.length - 1];
          if (last) updateMetricsStrip(last);
          drawAllCharts();
        }
        if (Array.isArray(data.consoleBuffer)) {
          state.consoleEntries = data.consoleBuffer;
          renderConsoleLines();
        }
      } catch {
        // Ignore malformed frame
      }
    });

    es.addEventListener('telemetry', (ev) => {
      try {
        const sample = JSON.parse(ev.data);
        state.telemetryHistory.push(sample);
        if (state.telemetryHistory.length > 60) state.telemetryHistory.shift();
        updateMetricsStrip(sample);
        drawAllCharts();
      } catch {
        // Ignore
      }
    });

    es.addEventListener('console', (ev) => {
      try {
        const entry = JSON.parse(ev.data);
        appendConsoleEntry(entry);
      } catch {
        // Ignore
      }
    });

    es.onerror = () => {
      $('sseLed').className = 'led warn';
      $('sseLabel').textContent = 'Reconnecting...';
    };
  }

  function updateWaBadge(wa, op) {
    if (wa) {
      const status = String(wa.status || 'offline').toLowerCase();
      const badge = $('waBadge');
      const runtimeBadge = $('runtimeWaStatusBadge');
      const led = $('instanceLed');

      if (status === 'online') {
        badge.className = 'badge ok';
        badge.textContent = 'WA ONLINE';
        runtimeBadge.className = 'badge ok';
        runtimeBadge.textContent = wa.botJid ? `ONLINE · ${wa.botJid}` : 'ONLINE';
        led.className = 'led ok';
      } else if (status === 'unlinked') {
        badge.className = 'badge warn';
        badge.textContent = 'WA UNLINKED';
        runtimeBadge.className = 'badge warn';
        runtimeBadge.textContent = 'NO SESSION (PAIRING NEEDED)';
        led.className = 'led ok';
      } else if (status === 'session_saved' || status === 'pairing' || status === 'connecting' || status === 'standalone') {
        badge.className = 'badge warn';
        badge.textContent = status.replace('_', ' ').toUpperCase();
        runtimeBadge.className = 'badge warn';
        runtimeBadge.textContent = wa.botJid ? `${status.toUpperCase()} · ${wa.botJid}` : status.toUpperCase();
        led.className = 'led ok';
      } else {
        badge.className = 'badge danger';
        badge.textContent = 'WA OFFLINE';
        runtimeBadge.className = 'badge danger';
        runtimeBadge.textContent = 'OFFLINE';
        led.className = 'led danger';
      }

      const navPairing = $('navPairingStatus');
      if (navPairing) {
        navPairing.textContent =
          status === 'online' ? 'ON' : status === 'pairing' ? 'PAIR' : status === 'unlinked' ? 'OFF' : 'IDLE';
      }

      if (wa.pairingCode) {
        const box = $('pairingResultBox');
        box.classList.remove('hidden');
        box.textContent = `Pairing Code: ${wa.pairingCode}`;
      }
    }

    if (op) {
      const modeBadge = $('modeBadge');
      const curMode = op.botMode || op.mode || 'public';
      if (op.maintenance) {
        modeBadge.className = 'badge warn';
        modeBadge.textContent = 'MAINTENANCE';
      } else if (curMode === 'self') {
        modeBadge.className = 'badge accent';
        modeBadge.textContent = 'SELF MODE';
      } else {
        modeBadge.className = 'badge';
        modeBadge.textContent = 'PUBLIC';
      }

      const modeBtn = $('btnToggleBotMode');
      const maintBtn = $('btnToggleMaint');
      const dryBtn = $('btnToggleDryRun');
      const btnToggle = $('btnToggleButtons');

      modeBtn.textContent = `Mode: ${curMode.toUpperCase()}`;
      modeBtn.className = curMode === 'public' ? 'btn btn-sm btn-success' : 'btn btn-sm btn-warn';

      maintBtn.textContent = `Maintenance: ${op.maintenance ? 'ON' : 'OFF'}`;
      maintBtn.className = op.maintenance ? 'btn btn-sm btn-warn' : 'btn btn-sm';

      dryBtn.textContent = `Dry-Run: ${op.dryRun ? 'ON' : 'OFF'}`;
      dryBtn.className = op.dryRun ? 'btn btn-sm btn-warn' : 'btn btn-sm';

      btnToggle.textContent = `Buttons: ${op.useButtons ? 'ON' : 'OFF'}`;
      btnToggle.className = op.useButtons ? 'btn btn-sm btn-success' : 'btn btn-sm';
    }
  }

  function applyOverviewData(ov) {
    if (!ov) return;
    state.overview = ov;

    $('headerBotName').textContent = ov.instance.name;
    $('headerEndpoint').textContent = ov.instance.bind;
    $('nodeVerLabel').textContent = ov.host.nodeVersion;

    const cmdCount = ov.instance.commands?.commandsCount || 0;
    const usrCount = ov.counts?.users || 0;
    const tktCount = ov.counts?.openTickets || 0;

    $('navCmdCount').textContent = cmdCount;
    $('navUserCount').textContent = usrCount;
    $('navTicketCount').textContent = tktCount;

    const tabCmdCount = $('tabCmdCount');
    const tabUserCount = $('tabUserCount');
    const tabTicketCount = $('tabTicketCount');
    if (tabCmdCount) tabCmdCount.textContent = cmdCount;
    if (tabUserCount) tabUserCount.textContent = usrCount;
    if (tabTicketCount) tabTicketCount.textContent = tktCount;

    updateWaBadge(ov.instance.wa, ov.instance.operational);
    if (ov.telemetry) updateMetricsStrip(ov.telemetry);

    const curBotMode = ov.instance.operational?.botMode || ov.instance.operational?.mode || 'public';
    const envRows = [
      ['Bot Name / Prefix', `${ov.instance.name} (${ov.instance.prefix})`],
      ['Operational Mode', `${String(curBotMode).toUpperCase()} · Buttons ${ov.instance.operational?.useButtons ? 'ON' : 'OFF'}`],
      ['Node.js / Bot PID', `${ov.host.nodeVersion} · PID ${ov.host.pid}`],
      ['SQLite Driver', ov.instance.sqliteDriver],
      ['Card Renderer', ov.instance.cardEngine],
      ['Panel Endpoint', ov.instance.bind],
      ['Loaded Commands', `${ov.instance.commands.commandsCount} primary (${ov.instance.commands.aliasesCount} aliases)`],
    ];
    $('runtimeEnvKv').innerHTML = envRows
      .map(([k, v]) => `<div class="kv-row"><span class="kv-key">${escapeHtml(k)}</span><span class="kv-val">${escapeHtml(v)}</span></div>`)
      .join('');

    const secRows = [
      ['Session Signature', 'HMAC-SHA256 Signed Token (Bearer + HttpOnly)'],
      ['Brute-Force Protection', 'Active (6 failed attempts / 60s per IP -> HTTP 429)'],
      ['Secret Redaction Filter', 'Active (API keys, RCON, Discord & Panel secrets -> [REDACTED])'],
      ['Owner Numbers (.env)', ov.integrations.ownerConfigured ? `${ov.integrations.ownerCount} number(s) configured` : 'Not Set in .env (OWNER_NUMBERS empty)'],
      ['Minecraft RCON Policy', 'Strict Prefix Whitelist (blocks op / stop / deop with HTTP 403)'],
      ['AI Provider Integration', `${ov.integrations.aiProvider} (${ov.integrations.aiKeyConfigured ? 'Key Set' : 'No Key in .env'})`],
      ['Discord Integration', ov.integrations.discordWebhookConfigured || ov.integrations.discordBotConfigured ? 'Configured' : 'Not Set in .env'],
    ];
    $('securityPostureKv').innerHTML = secRows
      .map(([k, v]) => `<div class="kv-row"><span class="kv-key">${escapeHtml(k)}</span><span class="kv-val">${escapeHtml(v)}</span></div>`)
      .join('');
  }

  async function loadOverview() {
    const res = await api('/api/overview');
    applyOverviewData(res.overview);
    if (Array.isArray(res.telemetryHistory) && res.telemetryHistory.length) {
      state.telemetryHistory = res.telemetryHistory;
      drawAllCharts();
    }
  }

  async function loadCommandsView() {
    const data = await api('/api/commands');
    state.commandsCatalog = data.commands || [];
    $('navCmdCount').textContent = state.commandsCatalog.length;
    const tabCmdCount = $('tabCmdCount');
    if (tabCmdCount) tabCmdCount.textContent = state.commandsCatalog.length;

    const categories = Array.from(new Set(state.commandsCatalog.map((c) => c.category))).sort();
    const sel = $('cmdCategorySelect');
    const prev = sel.value || 'ALL';
    sel.innerHTML =
      `<option value="ALL">All Categories (${state.commandsCatalog.length})</option>` +
      categories.map((cat) => `<option value="${escapeHtml(cat)}">${escapeHtml(cat)}</option>`).join('');
    sel.value = categories.includes(prev) ? prev : 'ALL';

    renderCommandsTable();
  }

  function renderCommandsTable() {
    const q = ($('cmdSearchInput').value || '').trim().toLowerCase();
    const cat = $('cmdCategorySelect').value || 'ALL';

    const rows = state.commandsCatalog.filter((c) => {
      if (cat !== 'ALL' && c.category !== cat) return false;
      if (!q) return true;
      return (
        c.name.toLowerCase().includes(q) ||
        (c.aliases || []).some((a) => a.toLowerCase().includes(q)) ||
        (c.description || '').toLowerCase().includes(q)
      );
    });

    $('cmdTableBody').innerHTML = rows
      .map((c) => {
        const scopes = [];
        if (c.ownerOnly) scopes.push('<span class="badge danger">Owner</span>');
        if (c.adminOnly) scopes.push('<span class="badge warn">Admin</span>');
        if (c.premiumOnly) scopes.push('<span class="badge accent">VIP</span>');
        if (c.groupOnly) scopes.push('<span class="badge">Group</span>');
        if (!scopes.length) scopes.push('<span class="badge ok">Public</span>');

        return (
          `<tr>` +
          `<td class="mono cell-nowrap cell-strong">.${escapeHtml(c.name)}</td>` +
          `<td class="mono cell-muted">${escapeHtml((c.aliases || []).slice(0, 4).join(', ') || '-')}</td>` +
          `<td class="cell-nowrap"><span class="badge">${escapeHtml(c.category)}</span></td>` +
          `<td class="mono cell-nowrap">${c.cooldown}s</td>` +
          `<td class="cell-nowrap"><div class="badge-group">${scopes.join('')}</div></td>` +
          `<td class="cell-desc">${escapeHtml(c.description)}</td>` +
          `</tr>`
        );
      })
      .join('');
  }

  async function loadMinecraftView() {
    $('mcStatusKv').innerHTML = `<div class="kv-row"><span class="kv-key">Probe</span><span class="kv-val">Querying Minecraft endpoint...</span></div>`;
    const data = await api('/api/minecraft');

    const st = data.status || {};
    const mcRows = [
      ['Server Endpoint', `${data.host}:${data.port} (Bedrock :${data.bedrockPort})`],
      ['Network State', st.online ? `ONLINE (${st.playersOnline}/${st.playersMax} players)` : 'OFFLINE / Unreachable from current network'],
      ['Engine / Version', st.version || '-'],
      ['Probe Source', st.sourceApi || '-'],
      ['Linked Accounts', `${(data.linkedPlayers || []).length} players in SQLite`],
    ];
    $('mcStatusKv').innerHTML = mcRows
      .map(([k, v]) => `<div class="kv-row"><span class="kv-key">${escapeHtml(k)}</span><span class="kv-val">${escapeHtml(v)}</span></div>`)
      .join('');

    const pBadge = $('pteroConfigBadge');
    if (data.pteroConfigured) {
      pBadge.className = 'badge ok';
      pBadge.textContent = 'WINGS LINKED';
    } else {
      pBadge.className = 'badge warn';
      pBadge.textContent = 'ENV NOT SET';
    }

    const pr = data.pteroResources || {};
    const pRows = [
      ['Pterodactyl Client API', data.pteroConfigured ? 'Configured' : 'Set PTERO_PANEL_URL & PTERO_CLIENT_API_KEY in .env'],
      ['Direct RCON Socket', data.rconConfigured ? 'Configured' : 'Not Set in .env'],
      ['Wings Container State', pr.state || '-'],
      ['Wings CPU / RAM', pr.cpuAbsolute !== undefined ? `${pr.cpuAbsolute}% / ${pr.memoryMb || 0} MB` : '-'],
    ];
    $('pteroStatusKv').innerHTML = pRows
      .map(([k, v]) => `<div class="kv-row"><span class="kv-key">${escapeHtml(k)}</span><span class="kv-val">${escapeHtml(v)}</span></div>`)
      .join('');
  }

  async function loadUsersView() {
    const params = new URLSearchParams({
      filter: state.userFilter,
      q: state.userSearch,
      pageSize: '80',
    });
    const [listData, ovRes] = await Promise.all([api(`/api/users?${params}`), api('/api/overview')]);
    applyOverviewData(ovRes.overview);

    const counts = ovRes.overview.counts || {};
    $('econTotalUsers').textContent = formatNumber(counts.users);
    $('econVipUsers').textContent = formatNumber(counts.activeVip);
    $('econLinkedMc').textContent = formatNumber(counts.linkedMc);
    $('econBannedUsers').textContent = formatNumber(counts.banned);

    const tbody = $('usersTableBody');
    if (!listData.users.length) {
      tbody.innerHTML =
        `<tr><td colspan="6" class="empty-row">` +
        `Database SQLite belum memiliki user terdaftar. User otomatis tercatat saat mengirim chat ke bot, atau daftarkan nomor secara manual di kolom atas.` +
        `</td></tr>`;
      return;
    }

    tbody.innerHTML = listData.users
      .map((u) => {
        const badges = [];
        if (u.isBanned) badges.push('<span class="badge danger">BANNED</span>');
        if (u.isVip) badges.push('<span class="badge accent">VIP</span>');
        if (!badges.length) badges.push('<span class="badge ok">ACTIVE</span>');

        return (
          `<tr class="clickable" data-user-jid="${escapeHtml(u.jid)}">` +
          `<td class="cell-nowrap"><div class="cell-name">${escapeHtml(u.name)}</div><div class="mono cell-sub">+${escapeHtml(u.phone)}</div></td>` +
          `<td class="mono cell-nowrap">${escapeHtml(u.mcUsername || '-')}</td>` +
          `<td class="mono cell-nowrap">Lv.${u.level} <span class="cell-muted">(${formatNumber(u.xp)} XP)</span></td>` +
          `<td class="mono cell-nowrap">${formatNumber(u.balance)}</td>` +
          `<td class="mono cell-nowrap">${formatNumber(u.bank)}</td>` +
          `<td class="cell-nowrap"><div class="badge-group">${badges.join('')}</div></td>` +
          `</tr>`
        );
      })
      .join('');

    tbody.querySelectorAll('tr[data-user-jid]').forEach((row) => {
      row.addEventListener('click', () => {
        const found = listData.users.find((x) => x.jid === row.dataset.userJid);
        if (found) openUserDrawer(found);
      });
    });
  }

  function openUserDrawer(user) {
    state.selectedUser = user;
    const rows = [
      ['Display Name', user.name],
      ['WhatsApp JID', user.jid],
      ['Minecraft IGN', user.mcUsername || '-'],
      ['Wallet Coins', formatNumber(user.balance)],
      ['Bank Vault', formatNumber(user.bank)],
      ['Gacha Shards', formatNumber(user.shards)],
      ['Level / XP', `Lv.${user.level} (${formatNumber(user.xp)} XP)`],
      ['Sakura VIP', user.isVip ? `Active until ${user.vipExpiresWib}` : 'Standard'],
      ['Moderation', user.isBanned ? `BANNED (${user.banReason || 'Restricted'})` : 'Good Standing'],
    ];
    $('drawerUserKv').innerHTML = rows
      .map(([k, v]) => `<div class="kv-row"><span class="kv-key">${escapeHtml(k)}</span><span class="kv-val">${escapeHtml(v)}</span></div>`)
      .join('');
    $('userDrawerBackdrop').classList.remove('hidden');
  }

  async function loadCommsView() {
    const data = await api('/api/community');
    const tbody = $('ticketsTableBody');
    if (!data.tickets.length) {
      tbody.innerHTML = `<tr><td colspan="5" class="empty-row">Belum ada tiket masuk (.lapor) di SQLite.</td></tr>`;
      return;
    }

    tbody.innerHTML = data.tickets
      .map((t) => {
        const isOpen = t.status === 'open';
        return (
          `<tr>` +
          `<td class="mono cell-nowrap" style="font-weight:600;">${escapeHtml(t.ticketNo)}<div class="cell-sub">${escapeHtml(t.userName)}</div></td>` +
          `<td class="cell-nowrap"><span class="badge">${escapeHtml(t.category || 'umum')}</span></td>` +
          `<td class="cell-desc">${escapeHtml(t.subject || t.message)}</td>` +
          `<td class="cell-nowrap"><span class="badge ${isOpen ? 'warn' : 'ok'}">${escapeHtml(t.status.toUpperCase())}</span></td>` +
          `<td class="cell-nowrap">${
            isOpen
              ? `<button type="button" class="btn btn-sm btn-close-ticket" data-ticket="${escapeHtml(t.ticketNo)}">Close</button>`
              : '-'
          }</td>` +
          `</tr>`
        );
      })
      .join('');

    tbody.querySelectorAll('.btn-close-ticket').forEach((btn) => {
      btn.addEventListener('click', async () => {
        try {
          await api('/api/tickets/close', {
            method: 'POST',
            body: { ticketNo: btn.dataset.ticket, resolution: 'Resolved via Cipi Panel' },
          });
          toast(`Ticket ${btn.dataset.ticket} closed`);
          await loadCommsView();
          await loadOverview();
        } catch (err) {
          toast(err.message, 'error');
        }
      });
    });
  }

  async function loadStorageView() {
    loadCloudBackup().catch(() => {});
    const data = await api('/api/backups');
    const st = data.storage || {};
    $('backupRotationSub').textContent = `Schedule: ${data.cronSchedule} WIB · Keep last ${data.keepLast}`;

    const breakdown = [
      ['SQLite Primary (.db)', formatBytes(st.dbPrimaryBytes ?? st.dbBytes)],
      ['SQLite Write-Ahead Log (-wal)', formatBytes(st.walBytes || 0)],
      ['SQLite Shared Memory (-shm)', formatBytes(st.shmBytes || 0)],
      ['Snapshot Archives (backups/)', `${formatBytes(st.backupsBytes)} (${st.backupsCount || 0} files)`],
      ['Baileys Auth State (session/)', `${formatBytes(st.sessionBytes)} (${st.sessionFiles || 0} files)`],
      ['Rotating Logs (logs/)', formatBytes(st.logsBytes)],
    ];
    $('storageBreakdownKv').innerHTML = breakdown
      .map(([k, v]) => `<div class="kv-row"><span class="kv-key">${escapeHtml(k)}</span><span class="kv-val">${escapeHtml(v)}</span></div>`)
      .join('');

    const totalRows = (data.tables || []).reduce((acc, t) => acc + Number(t.rows || 0), 0);
    const fsRows = [
      ['Host Filesystem Used', st.diskTotalBytes ? `${formatBytes(st.diskUsedBytes)} / ${formatBytes(st.diskTotalBytes)} (${st.diskUsedPct}%)` : 'N/A'],
      ['Host Filesystem Free', st.diskFreeBytes ? formatBytes(st.diskFreeBytes) : 'N/A'],
      ['SQLite Total Records', `${formatNumber(totalRows)} rows across ${(data.tables || []).length} tables`],
      ['Active Database File', st.dbPath ? st.dbPath.split('/').slice(-2).join('/') : 'database/cipismp.db'],
    ];
    $('filesystemKv').innerHTML = fsRows
      .map(([k, v]) => `<div class="kv-row"><span class="kv-key">${escapeHtml(k)}</span><span class="kv-val">${escapeHtml(v)}</span></div>`)
      .join('');

    const tbody = $('backupsTableBody');
    if (!data.backups.length) {
      tbody.innerHTML = `<tr><td colspan="5" class="empty-row">Belum ada snapshot di folder backups/. Klik "Create Snapshot" di atas untuk membuat backup SQLite.</td></tr>`;
      return;
    }

    const tokenParam = state.token ? `&token=${encodeURIComponent(state.token)}` : '';
    tbody.innerHTML = data.backups
      .map(
        (b) =>
          `<tr>` +
          `<td class="mono cell-nowrap">${escapeHtml(b.name)}${b.encrypted ? ' <span class="badge accent">ENC</span>' : ''}</td>` +
          `<td class="mono cell-nowrap">${formatBytes(b.bytes)}</td>` +
          `<td class="mono cell-nowrap cell-muted">${escapeHtml(b.sha256Short)}</td>` +
          `<td class="mono cell-nowrap">${escapeHtml(b.createdWib)}</td>` +
          `<td class="cell-nowrap"><a class="btn btn-sm" href="/api/backups/download?file=${encodeURIComponent(b.name)}${tokenParam}">${b.encrypted ? 'Download .enc' : 'Download .db'}</a></td>` +
          `<td class="cell-nowrap"><button type="button" class="btn btn-sm btn-restore" data-backup="${escapeHtml(b.name)}">Restore</button></td>` +
          `</tr>`
      )
      .join('');
  }

  async function loadAuditView() {
    const cat = $('auditCategorySelect').value || '';
    const data = await api(`/api/audit?limit=80&category=${encodeURIComponent(cat)}`);
    const auditBody = $('auditTableBody');
    if (!data.logs.length) {
      auditBody.innerHTML = `<tr><td colspan="5" class="empty-row">Tidak ada catatan audit yang cocok dengan filter.</td></tr>`;
      return;
    }

    auditBody.innerHTML = data.logs
      .map(
        (l) =>
          `<tr>` +
          `<td class="mono cell-nowrap cell-muted">${escapeHtml(l.timeWib || '-')}</td>` +
          `<td class="cell-nowrap"><span class="badge">${escapeHtml(l.category || 'system')}</span></td>` +
          `<td class="mono cell-nowrap">${escapeHtml(l.actorJid || l.actor_jid || '-')}</td>` +
          `<td class="cell-nowrap"><span class="badge accent">${escapeHtml(l.action)}</span></td>` +
          `<td class="mono">${escapeHtml(l.target || '-')}</td>` +
          `</tr>`
      )
      .join('');
  }

  // ─── Server Incidents (Watchdog) ───
  async function loadIncidentsView() {
    const data = await api('/api/minecraft/incidents?limit=25');
    const wd = data.watchdog || {};
    const kv = [
      ['Watchdog', wd.enabled ? (wd.running ? 'AKTIF' : 'SIAP (belum berjalan)') : 'NONAKTIF'],
      ['Interval probe', `${Math.round((wd.intervalMs || 60000) / 1000)} detik`],
      ['Auto-restart', wd.autoRestart ? 'ON' : 'OFF'],
      ['Ambang RAM', `${wd.memoryAlertPct || 90}%`],
      ['Probe terakhir', wd.lastTickAt ? formatTimeShort({ timestamp: wd.lastTickAt }) : 'belum ada'],
      ['Insiden terbuka', String((wd.openIncidents || []).length)],
    ];
    $('watchdogStatusKv').innerHTML = kv
      .map(([k, v]) => `<div class="kv-row"><span class="kv-key">${escapeHtml(k)}</span><span class="kv-val">${escapeHtml(v)}</span></div>`)
      .join('');

    const tbody = $('incidentsTableBody');
    if (!data.incidents.length) {
      tbody.innerHTML = `<tr><td colspan="6" class="empty-row">Belum ada insiden tercatat.</td></tr>`;
      return;
    }
    tbody.innerHTML = data.incidents
      .map(
        (inc) =>
          `<tr>` +
          `<td class="mono cell-nowrap cell-muted">${escapeHtml(formatTimeShort({ timestamp: inc.detectedAt }))}</td>` +
          `<td class="cell-nowrap"><span class="badge">${escapeHtml(inc.kind)}</span></td>` +
          `<td class="cell-nowrap"><span class="badge ${inc.severity === 'critical' ? 'danger' : 'accent'}">${escapeHtml(inc.severity)}</span></td>` +
          `<td>${escapeHtml(inc.message)}</td>` +
          `<td class="cell-nowrap">${escapeHtml(inc.actionTaken || (inc.resolvedAt ? 'pulih' : '-'))}</td>` +
          `<td class="cell-nowrap">${
            inc.resolvedAt ? '<span class="badge">closed</span>' : `<button type="button" class="btn btn-sm btn-resolve-incident" data-id="${inc.id}">Resolve</button>`
          }</td>` +
          `</tr>`
      )
      .join('');
  }

  // ─── Weekly Report ───
  async function loadWeeklyReport() {
    const data = await api('/api/report/weekly');
    const text = (data.last && data.last.text) || (data.preview && data.preview.text) || 'Belum ada raport.';
    const header = data.last
      ? `Raport terakhir: ${formatTimeShort({ timestamp: data.last.generatedAt })} · cron ${data.cron} WIB\n\n`
      : `Belum pernah dikirim · cron ${data.cron} WIB\n\n`;
    $('weeklyReportText').textContent = header + text;
  }

  // ─── Security (2FA + Sessions + Terminal Audit) ───
  function renderSessions(sessions, currentJti) {
    const tbody = $('sessionsTableBody');
    if (!sessions || !sessions.length) {
      tbody.innerHTML = `<tr><td colspan="5" class="empty-row">Belum ada sesi tercatat.</td></tr>`;
      return;
    }
    tbody.innerHTML = sessions
      .map((sess) => {
        const isCurrent = sess.jti === currentJti;
        const status = sess.revoked ? 'revoked' : isCurrent ? 'this device' : 'active';
        return (
          `<tr>` +
          `<td class="mono cell-nowrap cell-muted">${escapeHtml(formatTimeShort({ timestamp: sess.lastSeen }))}</td>` +
          `<td class="mono cell-nowrap">${escapeHtml(sess.ip || '-')}</td>` +
          `<td class="mono cell-truncate">${escapeHtml((sess.userAgent || '-').slice(0, 90))}</td>` +
          `<td class="cell-nowrap"><span class="badge ${sess.revoked ? '' : 'accent'}">${escapeHtml(status)}</span></td>` +
          `<td class="cell-nowrap">${
            sess.revoked ? '' : `<button type="button" class="btn btn-sm btn-revoke-session" data-jti="${escapeHtml(sess.jti)}">Revoke</button>`
          }</td>` +
          `</tr>`
        );
      })
      .join('');
  }

  function renderTerminalAudit(entries) {
    const tbody = $('terminalAuditTableBody');
    if (!entries || !entries.length) {
      tbody.innerHTML = `<tr><td colspan="5" class="empty-row">Belum ada aktivitas terminal.</td></tr>`;
      return;
    }
    tbody.innerHTML = entries
      .map(
        (entry) =>
          `<tr>` +
          `<td class="mono cell-nowrap cell-muted">${escapeHtml(formatTimeShort({ timestamp: entry.createdAt }))}</td>` +
          `<td class="cell-nowrap"><span class="badge">${escapeHtml(entry.source)}</span></td>` +
          `<td class="mono cell-nowrap">${escapeHtml(entry.actorJid || '-')}</td>` +
          `<td class="mono cell-truncate-lg">${escapeHtml(entry.command)}</td>` +
          `<td class="cell-nowrap">${
            entry.blocked ? '<span class="badge danger">blocked</span>' : escapeHtml(entry.exitCode === null || entry.exitCode === undefined ? '-' : String(entry.exitCode))
          }</td>` +
          `</tr>`
      )
      .join('');
  }

  // ─── Health (Doctor), Statistik Command, Cloud Backup, Moderasi & Anti-Raid ───
  function renderKvList(targetId, rows) {
    const el = $(targetId);
    if (!el) return;
    el.innerHTML = rows
      .map(([k, v]) => `<div class="kv-row"><span class="kv-key">${escapeHtml(k)}</span><span class="kv-val">${escapeHtml(v)}</span></div>`)
      .join('');
  }

  async function loadDoctor() {
    const res = await api('/api/health');
    const report = res.report || {};
    const badge = $('doctorSummaryBadge');
    if (badge) {
      badge.textContent = report.healthy ? 'HEALTHY' : `${report.fail || 0} FAIL`;
      badge.className = `badge ${report.healthy ? 'accent' : ''}`;
    }
    const rows = (report.checks || []).map((c) => [`${String(c.status || '').toUpperCase()} - ${c.label}`, `${c.detail} (${c.ms}ms)`]);
    rows.push(['Ringkasan', `${report.ok || 0} OK · ${report.warn || 0} peringatan · ${report.fail || 0} gagal`]);
    renderKvList('doctorList', rows);
    return report;
  }

  async function loadCommandStats() {
    const data = await api('/api/stats/commands?days=14');
    const summary = data.summary || {};
    const badge = $('commandStatsSummary');
    if (badge) {
      badge.textContent = `Hari ini ${formatNumber(summary.today || 0)} · total ${formatNumber(summary.allTime || 0)} · ${summary.distinctCommands || 0} command`;
    }
    const series = data.series || [];
    const max = Math.max(1, ...series.map((p) => Number(p.total) || 0));
    const barsEl = $('commandBars');
    if (barsEl) {
      barsEl.innerHTML = series
        .map((p) => {
          const pct = Math.max(3, Math.round(((Number(p.total) || 0) / max) * 100));
          return `<div class="command-bar-col" title="${escapeHtml(p.day)}: ${Number(p.total) || 0}">
            <div class="command-bar" style="height:${pct}%"></div>
            <span class="command-bar-label">${escapeHtml(String(p.day || '').slice(8, 10))}</span>
          </div>`;
        })
        .join('');
    }
    const body = $('topCommandsTableBody');
    if (body) {
      const rows = data.top || [];
      body.innerHTML = rows.length
        ? rows
            .map(
              (r) =>
                `<tr><td><code>.${escapeHtml(r.command)}</code></td><td>${formatNumber(Number(r.count) || 0)}</td></tr>`
            )
            .join('')
        : '<tr><td colspan="2" class="empty-cell">Belum ada data pemakaian command.</td></tr>';
    }
    return data;
  }

  async function loadCloudBackup() {
    const data = await api('/api/backups/cloud');
    const st = data.status || {};
    const badge = $('cloudBackupBadge');
    if (badge) {
      badge.textContent = st.enabled ? (st.configured ? 'ACTIVE' : 'NO REMOTE') : 'DISABLED';
      badge.className = `badge ${st.enabled && st.configured ? 'accent' : ''}`;
    }
    renderKvList('cloudBackupKv', [
      ['Status', st.enabled ? 'Aktif' : 'Nonaktif (BACKUP_CLOUD_ENABLED=false)'],
      ['Remote rclone', st.remote || '-'],
      ['Mode', st.dryRun ? 'DRY-RUN (simulasi)' : 'Produksi'],
      ['Terunggah', `${st.uploaded || 0} file · gagal ${st.failed || 0}`],
      ['Total ukuran', formatBytes(st.totalBytes || 0)],
      ['Upload terakhir', st.lastUploadAt ? formatTimeShort({ epoch: st.lastUploadAt }) + ' WIB' : '-'],
    ]);
    const body = $('cloudBackupTableBody');
    if (body) {
      const rows = data.recent || [];
      body.innerHTML = rows.length
        ? rows
            .map((r) => {
              const ok = ['uploaded', 'simulated'].includes(r.status);
              return `<tr>
                <td class="mono">${formatTimeShort({ epoch: r.uploaded_at })}</td>
                <td class="mono">${escapeHtml(r.file_name)}</td>
                <td class="mono ellipsis">${escapeHtml(r.remote || '-')}</td>
                <td>${formatBytes(r.size_bytes)}</td>
                <td><span class="badge ${ok ? 'accent' : ''}">${escapeHtml(r.status)}</span></td>
              </tr>`;
            })
            .join('')
        : '<tr><td colspan="5" class="empty-cell">Belum ada riwayat upload cloud.</td></tr>';
    }
    return data;
  }

  async function loadModerationExtra() {
    const data = await api('/api/moderation/summary');
    const mod = data.moderation || {};
    const raid = data.raid || {};
    renderKvList('moderationSummaryKv', [
      ['Warn aktif', String(mod.warnings || 0)],
      ['Member di-mute', String(mod.muted || 0)],
      ['Entri FAQ', String(mod.faqEntries || 0)],
      ['Voucher dibuat', String(mod.vouchers || 0)],
      ['Referral tercatat', String(mod.referrals || 0)],
    ]);
    const raidBadge = $('raidGuardBadge');
    if (raidBadge) {
      raidBadge.textContent = raid.enabled ? `GUARD: ${raid.threshold}/${raid.windowSec}s` : 'DISABLED';
      raidBadge.className = `badge ${raid.enabled ? 'accent' : ''}`;
    }
    renderKvList('raidGuardKv', [
      ['Status', raid.enabled ? 'Aktif' : 'Nonaktif'],
      ['Ambang join', `${raid.threshold || 0} member / ${raid.windowSec || 0} detik`],
      ['Auto-kick', raid.autoKick ? 'Aktif' : 'Nonaktif'],
      ['Join terpantau', String(raid.recentJoins ?? 0)],
    ]);

    const warnBody = $('warningsTableBody');
    if (warnBody) {
      const rows = data.warnings || [];
      warnBody.innerHTML = rows.length
        ? rows
            .map(
              (w) => `<tr>
                <td class="mono ellipsis">${escapeHtml(String(w.group_jid || '').split('@')[0])}</td>
                <td class="mono">${escapeHtml(String(w.target_jid || '').split('@')[0])}</td>
                <td class="ellipsis">${escapeHtml(w.reason || '-')}</td>
                <td class="mono">${formatTimeShort({ epoch: w.created_at })}</td>
              </tr>`
            )
            .join('')
        : '<tr><td colspan="4" class="empty-cell">Belum ada peringatan aktif.</td></tr>';
    }

    const raidBody = $('raidEventsTableBody');
    if (raidBody) {
      const rows = data.raidEvents || [];
      raidBody.innerHTML = rows.length
        ? rows
            .map(
              (ev) => `<tr>
                <td class="mono">${formatTimeShort({ epoch: ev.created_at })}</td>
                <td class="mono ellipsis">${escapeHtml(String(ev.group_jid || '').split('@')[0])}</td>
                <td>${Number(ev.joins) || 0}</td>
                <td>${Number(ev.window_sec) || 0}s</td>
                <td><span class="badge ${ev.action === 'kick' ? 'accent' : ''}">${escapeHtml(ev.action || '-')}</span></td>
              </tr>`
            )
            .join('')
        : '<tr><td colspan="5" class="empty-cell">Tidak ada insiden anti-raid.</td></tr>';
    }
    return data;
  }

  // ─── Season, Marketplace, Attendance & Anti-Kasar (Gelombang 5A) ───
  async function loadSeasonView() {
    const data = await api('/api/season');
    const badge = $('seasonBadge');
    const active = data.active;
    if (badge) {
      badge.textContent = active ? `${String(active.name).toUpperCase()} · ${active.daysLeft}D` : 'NO SEASON';
      badge.className = `badge ${active ? 'accent' : ''}`;
    }
    renderKvList('seasonStatusKv', [
      ['Musim', active ? active.name : '-'],
      ['Sisa waktu', active ? `${active.daysLeft} hari` : '-'],
      ['Peserta', String(data.members || 0)],
      ['Total poin', formatNumber(data.points || 0)],
      ['Hall of Fame', String((data.hallOfFame || []).length)],
    ]);

    const body = $('seasonLeaderboardBody');
    if (body) {
      const rows = data.leaderboard || [];
      body.innerHTML = rows.length
        ? rows
            .map(
              (r, i) => `<tr>
                <td class="mono">#${i + 1}</td>
                <td class="ellipsis">${escapeHtml(r.name || String(r.jid || '').split('@')[0])}</td>
                <td>${formatNumber(r.points || 0)}</td>
                <td>${formatNumber(r.messages || 0)}</td>
                <td>${formatNumber(r.commands || 0)}</td>
              </tr>`
            )
            .join('')
        : '<tr><td colspan="5" class="empty-cell">Belum ada poin musim ini.</td></tr>';
    }
    return data;
  }

  async function loadMarketView() {
    const data = await api('/api/market');
    const stats = data.stats || {};
    const badge = $('marketBadge');
    if (badge) {
      badge.textContent = stats.enabled ? `${stats.open || 0} OPEN` : 'DISABLED';
      badge.className = `badge ${stats.enabled ? 'accent' : ''}`;
    }
    renderKvList('marketStatsKv', [
      ['Listing aktif', String(stats.open || 0)],
      ['Terjual 24 jam', `${stats.sold24h || 0} (${formatNumber(stats.volume24h || 0)} koin)`],
      ['Total terjual', String(stats.soldAllTime || 0)],
      ['Fee penjual', `${stats.feePct || 0}%`],
      ['Auto-expire', `${stats.expireHours || 0} jam`],
    ]);

    const body = $('marketListingsBody');
    if (body) {
      const rows = data.listings || [];
      body.innerHTML = rows.length
        ? rows
            .map(
              (l) => `<tr>
                <td class="mono">#${l.id}</td>
                <td class="ellipsis">${escapeHtml(l.itemName)}</td>
                <td>${Number(l.qty) || 0}</td>
                <td>${formatNumber(l.price || 0)}</td>
                <td class="ellipsis">${escapeHtml(l.sellerName || String(l.sellerJid || '').split('@')[0])}</td>
                <td><span class="badge">${escapeHtml(l.status)}</span></td>
              </tr>`
            )
            .join('')
        : '<tr><td colspan="6" class="empty-cell">Belum ada listing di pasar.</td></tr>';
    }
    return data;
  }

  async function loadAttendanceView() {
    const data = await api('/api/attendance');
    const badge = $('attendanceBadge');
    if (badge) {
      badge.textContent = data.enabled ? `${data.openEvents || 0} OPEN` : 'DISABLED';
      badge.className = `badge ${data.enabled ? 'accent' : ''}`;
    }
    renderKvList('attendanceStatusKv', [
      ['Total event', String(data.events || 0)],
      ['Event terbuka', String(data.openEvents || 0)],
      ['Total check-in', String(data.checkins || 0)],
    ]);

    const body = $('attendanceEventsBody');
    if (body) {
      const rows = data.events || [];
      body.innerHTML = rows.length
        ? rows
            .map(
              (ev) => `<tr>
                <td class="mono">${escapeHtml(ev.code)}</td>
                <td class="ellipsis">${escapeHtml(ev.title)}</td>
                <td>${Number(ev.participants) || 0}</td>
                <td>${Number(ev.linked) || 0}</td>
                <td><span class="badge ${ev.status === 'open' ? 'accent' : ''}">${escapeHtml(ev.status)}</span></td>
                <td class="mono">${formatTimeShort({ epoch: ev.closes_at })}</td>
              </tr>`
            )
            .join('')
        : '<tr><td colspan="6" class="empty-cell">Belum ada event absensi.</td></tr>';
    }
    return data;
  }

  async function loadToxicView() {
    const data = await api('/api/moderation/toxic');
    const badge = $('toxicBadge');
    if (badge) {
      badge.textContent = data.enabled ? `${data.hits24h || 0} HITS/24H` : 'DISABLED';
      badge.className = `badge ${data.enabled ? 'accent' : ''}`;
    }
    renderKvList('toxicKv', [
      ['Kata terdaftar', String(data.words || 0)],
      ['Pelanggaran 24 jam', String(data.hits24h || 0)],
      ['Total pelanggaran', String(data.hitsTotal || 0)],
      ['Kata teratas', (data.topWords || []).map((w) => w.word).join(', ') || '-'],
    ]);

    const body = $('toxicHitsBody');
    if (body) {
      const rows = data.recent || [];
      body.innerHTML = rows.length
        ? rows
            .map(
              (h) => `<tr>
                <td class="mono">${formatTimeShort({ epoch: h.created_at })}</td>
                <td class="ellipsis">${escapeHtml(h.name || String(h.jid || '').split('@')[0])}</td>
                <td class="mono">${escapeHtml(h.word || '-')}</td>
                <td><span class="badge">${escapeHtml(h.action || '-')}</span></td>
                <td class="mono ellipsis">${escapeHtml(String(h.group_jid || '').split('@')[0])}</td>
              </tr>`
            )
            .join('')
        : '<tr><td colspan="5" class="empty-cell">Belum ada pelanggaran kata kasar.</td></tr>';
    }
    return data;
  }

  async function loadStaffView() {
    const badge = $('staffBadge');
    try {
      const data = await api('/api/staff');
      const staffRows = data.staff || [];
      if (badge) {
        badge.textContent = data.enabled ? `${staffRows.length}/${data.maxAccounts} AKUN` : 'DISABLED';
        badge.className = `badge ${data.enabled ? 'accent' : ''}`;
      }
      renderKvList('staffKv', [
        ['Akun tambahan', String(staffRows.length)],
        ['Batas akun', String(data.maxAccounts)],
        ['Role sistem', String((data.roles || []).length)],
      ]);

      const roleTags = $('staffRoleTags');
      if (roleTags) {
        roleTags.textContent = (data.roles || [])
          .map((r) => `${r.label || r.name} [${(r.permissions || []).join(', ')}]`)
          .join('  ·  ');
      }

      const roleSelect = $('staffRole');
      if (roleSelect && !roleSelect.dataset.filled) {
        roleSelect.innerHTML = (data.roles || [])
          .map((r) => `<option value="${escapeHtml(r.name)}">${escapeHtml(r.label || r.name)}</option>`)
          .join('');
        roleSelect.dataset.filled = '1';
      }

      const body = $('staffTableBody');
      if (body) {
        body.innerHTML = staffRows.length
          ? staffRows
              .map(
                (st) => `<tr>
                  <td class="mono">${escapeHtml(st.username)}</td>
                  <td class="ellipsis">${escapeHtml(st.displayName || '-')}</td>
                  <td>
                    <select class="select select-compact" data-role-user="${escapeHtml(st.username)}">
                      ${(data.roles || [])
                        .map(
                          (r) =>
                            `<option value="${escapeHtml(r.name)}"${r.name === st.role ? ' selected' : ''}>${escapeHtml(r.name)}</option>`
                        )
                        .join('')}
                    </select>
                  </td>
                  <td><span class="badge ${st.active ? 'accent' : ''}">${st.active ? 'AKTIF' : 'NONAKTIF'}</span></td>
                  <td class="mono">${st.lastLoginAt ? formatTimeShort({ epoch: st.lastLoginAt }) : '-'}</td>
                  <td>
                    <button type="button" class="btn btn-sm" data-act="toggle" data-user="${escapeHtml(st.username)}" data-active="${st.active ? '1' : '0'}">${st.active ? 'Nonaktifkan' : 'Aktifkan'}</button>
                    <button type="button" class="btn btn-sm" data-act="delete" data-user="${escapeHtml(st.username)}">Hapus</button>
                  </td>
                </tr>`
              )
              .join('')
          : '<tr><td colspan="6" class="empty-cell">Belum ada akun staff tambahan.</td></tr>';
      }
      return data;
    } catch (err) {
      if (badge) {
        badge.textContent = err.status === 403 ? 'NO ACCESS' : 'ERROR';
        badge.className = 'badge';
      }
      renderKvList('staffKv', [['Status', err.status === 403 ? 'Role ini tidak boleh mengelola staff' : err.message]]);
      return null;
    }
  }

  async function loadBcScheduleView() {
    const data = await api('/api/broadcasts/scheduled');
    const stats = data.stats || {};
    const badge = $('bcScheduleBadge');
    if (badge) {
      badge.textContent = stats.enabled ? `${stats.scheduled || 0} QUEUED` : 'DISABLED';
      badge.className = `badge ${stats.enabled ? 'accent' : ''}`;
    }

    const body = $('bcScheduleBody');
    if (body) {
      const rows = data.broadcasts || [];
      body.innerHTML = rows.length
        ? rows
            .map(
              (b) => `<tr>
                <td class="mono">#${b.id}</td>
                <td class="mono">${formatTimeShort({ epoch: b.scheduledAt })}</td>
                <td class="mono">${escapeHtml(b.audience)}</td>
                <td><span class="badge ${b.status === 'scheduled' ? 'accent' : ''}">${escapeHtml(String(b.status).toUpperCase())}</span></td>
                <td>${Number(b.delivered) || 0}${Number(b.failed) ? ` / ${Number(b.failed)} gagal` : ''}</td>
                <td>${
                  b.status === 'scheduled' || b.status === 'sending'
                    ? `<button type="button" class="btn btn-sm" data-cancel-bc="${b.id}">Batalkan</button>`
                    : '-'
                }</td>
              </tr>`
            )
            .join('')
        : '<tr><td colspan="6" class="empty-cell">Belum ada broadcast terjadwal.</td></tr>';
    }
    return data;
  }

  async function loadGoalsView() {
    const data = await api('/api/community-goals');
    const badge = $('goalsBadge');
    if (badge) {
      badge.textContent = `${data.completed || 0}/${data.total || 0} CLEARED`;
      badge.className = `badge ${(data.completed || 0) > 0 ? 'accent' : ''}`;
    }
    renderKvList('goalsKv', [
      ['Minggu', data.weekKey || '-'],
      ['Misi selesai', `${data.completed || 0} / ${data.total || 0}`],
      ['Status', data.enabled ? 'Aktif' : 'Nonaktif'],
    ]);

    const body = $('goalsBody');
    if (body) {
      const rows = data.goals || [];
      body.innerHTML = rows.length
        ? rows
            .map(
              (g) => `<tr>
                <td class="ellipsis">${escapeHtml(g.title)}</td>
                <td class="mono">${formatNumber(g.progress)} / ${formatNumber(g.target)} (${g.percent}%)</td>
                <td class="mono">${formatNumber(g.rewardCoins)}</td>
                <td>${Number(g.contributors) || 0}</td>
                <td><span class="badge ${g.status === 'completed' ? 'accent' : ''}">${escapeHtml(String(g.status).toUpperCase())}</span></td>
              </tr>`
            )
            .join('')
        : '<tr><td colspan="5" class="empty-cell">Belum ada misi minggu ini.</td></tr>';
    }
    return data;
  }

  let securityPosture = null;

  async function loadSecurityPosture() {
    const badge = $('postureBadge');
    try {
      const postureRes = await api('/api/security/posture');
      const posture = postureRes.posture || {};
      securityPosture = posture;
      const guard = await api('/api/security/guard').catch(() => null);

      if (badge) {
        badge.textContent = `GRADE ${posture.grade || '-'} · ${posture.score ?? 0}`;
        badge.className = `badge ${posture.grade === 'A' ? 'accent' : ''}`;
      }

      renderKvList('postureKv', [
        ['Skor keamanan', `${posture.score ?? 0}/100 (Grade ${posture.grade || '-'})`],
        ['Lolos / peringatan / gagal', `${posture.totals?.pass ?? 0} / ${posture.totals?.warn ?? 0} / ${posture.totals?.fail ?? 0}`],
        ['Rantai audit', `${posture.integrity?.entries ?? 0} entri · ${posture.integrity?.unchainedLogs ?? 0} belum disegel`],
        ['Allowlist IP', guard?.allowlistEnabled ? guard.allowlist.join(', ') : 'nonaktif'],
        ['Lockout login', guard ? `${guard.lockout.threshold} gagal / ${guard.lockout.windowMinutes} menit` : '-'],
        ['Sesi aktif', `${guard?.activeSessions ?? 0} / ${guard?.maxSessions ?? '-'}`],
        ['Kunci aktif', String((guard?.activeLocks || []).length)],
        ['Lockdown', posture.lockdown?.active ? `AKTIF — ${posture.lockdown.reason}` : 'normal'],
      ]);

      const body = $('postureBody');
      if (body) {
        const checks = posture.checks || [];
        body.innerHTML = checks.length
          ? checks
              .map(
                (c) => `<tr>
                  <td class="ellipsis">${escapeHtml(c.label)}</td>
                  <td><span class="badge ${c.status === 'pass' ? 'accent' : ''}">${escapeHtml(String(c.status).toUpperCase())}</span></td>
                  <td class="ellipsis">${escapeHtml(c.detail || '-')}</td>
                  <td class="ellipsis">${escapeHtml(c.hint || '-')}</td>
                </tr>`
              )
              .join('')
          : '<tr><td colspan="4" class="empty-cell">Belum ada hasil audit.</td></tr>';
      }

      const guardBody = $('guardBody');
      if (guardBody) {
        const attempts = guard?.recentAttempts || [];
        guardBody.innerHTML = attempts.length
          ? attempts
              .map(
                (a) => `<tr>
                  <td class="mono">${formatTimeShort({ epoch: a.createdAt })}</td>
                  <td class="ellipsis">${escapeHtml(a.username || '-')}</td>
                  <td class="mono">${escapeHtml(a.ip || '-')}</td>
                  <td><span class="badge ${a.success ? 'accent' : ''}">${a.success ? 'SUKSES' : 'GAGAL'}</span></td>
                </tr>`
              )
              .join('')
          : '<tr><td colspan="4" class="empty-cell">Belum ada percobaan login tercatat.</td></tr>';
      }

      const toggle = $('btnToggleLockdown');
      if (toggle) toggle.textContent = posture.lockdown?.active ? 'Matikan Lockdown' : 'Aktifkan Lockdown';
      return posture;
    } catch (err) {
      if (badge) {
        badge.textContent = err.status === 403 ? 'NO ACCESS' : 'ERROR';
        badge.className = 'badge';
      }
      renderKvList('postureKv', [['Status', err.status === 403 ? 'Role ini tidak punya izin security' : err.message]]);
      return null;
    }
  }

  async function loadSecurityView() {
    const data = await api('/api/security/status');
    state.security = data;
    $('twoFaBadge').textContent = data.enabled ? 'ENABLED' : 'DISABLED';
    $('twoFaBadge').className = `badge ${data.enabled ? 'accent' : ''}`;

    const kv = [
      ['Status 2FA', data.enabled ? 'Aktif' : 'Belum aktif'],
      ['Diaktifkan', data.enabledAt ? formatTimeShort({ timestamp: data.enabledAt }) : '-'],
      ['Sesi aktif', String(data.sessionsActive ?? 0)],
      ['Epoch sesi', String(data.sessionEpoch ?? 1)],
    ];
    $('twoFaStatusKv').innerHTML = kv
      .map(([k, v]) => `<div class="kv-row"><span class="kv-key">${escapeHtml(k)}</span><span class="kv-val">${escapeHtml(v)}</span></div>`)
      .join('');

    $('btnStart2fa').classList.toggle('hidden', Boolean(data.enabled));
    $('btnDisable2fa').classList.toggle('hidden', !data.enabled);
    $('twoFaSetupBox').classList.add('hidden');
    $('twoFaSecret').textContent = '';

    const statusKv = [
      ['Total audit terminal', String(data.terminalAudit?.total ?? 0)],
      ['Aktor panel', state.overview?.panel?.username || 'admin'],
      ['Device terdaftar', String((data.sessions || []).length)],
    ];
    $('securityStatusKv').innerHTML = statusKv
      .map(([k, v]) => `<div class="kv-row"><span class="kv-key">${escapeHtml(k)}</span><span class="kv-val">${escapeHtml(v)}</span></div>`)
      .join('');

    renderSessions(data.sessions || [], data.currentJti);
    renderTerminalAudit(data.terminalAudit?.latest || []);
    await loadModerationExtra().catch(() => {});
    await loadToxicView().catch(() => {});
    await loadStaffView().catch(() => {});
    await loadSecurityPosture().catch(() => {});
  }

  // ─── VPS Host Control & Full Interactive PTY Terminal (xterm.js + WebSocket) ───
  const PTY_SPECIAL_SEQUENCES = {
    ESC: '\x1b',
    TAB: '\t',
    CTRL_C: '\x03',
    CTRL_X: '\x18',
    CTRL_O: '\x0f',
    CTRL_Z: '\x1a',
    CTRL_D: '\x04',
    CTRL_L: '\x0c',
    UP: '\x1b[A',
    DOWN: '\x1b[B',
    LEFT: '\x1b[D',
    RIGHT: '\x1b[C',
  };

  function setPtyBanner(visible, text) {
    const banner = $('vpsPtyStatusBanner');
    const txt = $('vpsPtyStatusText');
    if (txt && text) txt.textContent = text;
    if (banner) {
      banner.classList.toggle('ready-hidden', !visible);
    }
  }

  function setPtyBadgeState(status, labelText) {
    const badge = $('vpsShellStateBadge');
    if (!badge) return;
    badge.textContent = labelText;
    badge.className = `badge ${status}`;
  }

  async function flushHttpPtyInput() {
    if (state.vpsPtyFlushInFlight || !state.vpsPtyInputQueue || !state.vpsPtySessionId) return;
    state.vpsPtyFlushInFlight = true;
    const chunk = state.vpsPtyInputQueue;
    state.vpsPtyInputQueue = '';
    try {
      await api('/api/vps/pty/input', {
        method: 'POST',
        body: { sessionId: state.vpsPtySessionId, data: chunk },
      });
    } catch {
      // Session ended
    } finally {
      state.vpsPtyFlushInFlight = false;
      if (state.vpsPtyInputQueue && state.vpsPtySessionId) {
        flushHttpPtyInput();
      }
    }
  }

  function isPtyConnected() {
    return (
      (state.vpsPtyWs && state.vpsPtyWs.readyState === WebSocket.OPEN) ||
      (state.vpsPtySse && state.vpsPtySse.readyState === EventSource.OPEN && Boolean(state.vpsPtySessionId))
    );
  }

  function sendPtyPayload(payload) {
    const ws = state.vpsPtyWs;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(payload));
      return true;
    }
    if (state.vpsPtySse && state.vpsPtySessionId) {
      if (payload.type === 'input' && typeof payload.data === 'string') {
        state.vpsPtyInputQueue += payload.data;
        flushHttpPtyInput();
        return true;
      }
      if (payload.type === 'resize') {
        api('/api/vps/pty/resize', {
          method: 'POST',
          body: {
            sessionId: state.vpsPtySessionId,
            cols: payload.cols,
            rows: payload.rows,
          },
        }).catch(() => {});
        return true;
      }
    }
    return false;
  }

  function sendPtyInput(rawStr) {
    if (!rawStr) return false;
    return sendPtyPayload({ type: 'input', data: String(rawStr) });
  }

  function fitVpsPty() {
    if (!state.vpsTerm || !state.vpsFitAddon) return;
    const mount = $('vpsXtermMount');
    if (!mount || mount.offsetWidth < 40 || mount.offsetHeight < 40) return;
    try {
      state.vpsFitAddon.fit();
      const cols = state.vpsTerm.cols || 100;
      const rows = state.vpsTerm.rows || 30;
      if ($('vpsSizeBadge')) $('vpsSizeBadge').textContent = `${cols}x${rows}`;
      sendPtyPayload({ type: 'resize', cols, rows });
    } catch {
      // Ignore layout transient errors
    }
  }

  function ensureXtermMounted() {
    if (state.vpsTerm) return state.vpsTerm;
    const mount = $('vpsXtermMount');
    if (!mount || typeof window.Terminal !== 'function') return null;

    const term = new window.Terminal({
      cursorBlink: true,
      cursorStyle: 'block',
      scrollback: 5000,
      fontFamily: "'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, monospace",
      fontSize: window.innerWidth < 768 ? 12 : 13,
      lineHeight: 1.24,
      convertEol: false,
      theme: {
        background: '#08080a',
        foreground: '#e5e7eb',
        cursor: '#a78bfa',
        cursorAccent: '#08080a',
        selectionBackground: 'rgba(139, 92, 246, 0.3)',
        black: '#18181f',
        red: '#f87171',
        green: '#34d399',
        yellow: '#fbbf24',
        blue: '#60a5fa',
        magenta: '#c084fc',
        cyan: '#22d3ee',
        white: '#e5e7eb',
        brightBlack: '#6b7280',
        brightRed: '#fca5a5',
        brightGreen: '#6ee7b7',
        brightYellow: '#fde68a',
        brightBlue: '#93c5fd',
        brightMagenta: '#d8b4fe',
        brightCyan: '#67e8f9',
        brightWhite: '#ffffff',
      },
    });

    const FitCtor = window.FitAddon && (window.FitAddon.FitAddon || window.FitAddon);
    if (typeof FitCtor === 'function') {
      const fitAddon = new FitCtor();
      term.loadAddon(fitAddon);
      state.vpsFitAddon = fitAddon;
    }

    mount.innerHTML = '';
    term.open(mount);

    term.onData((data) => {
      if (!sendPtyInput(data) && !isPtyConnected()) {
        connectPtyWebSocket(false);
      }
    });

    term.onResize(({ cols, rows }) => {
      if ($('vpsSizeBadge')) $('vpsSizeBadge').textContent = `${cols}x${rows}`;
      sendPtyPayload({ type: 'resize', cols, rows });
    });

    if (typeof ResizeObserver === 'function') {
      const ro = new ResizeObserver(() => {
        if (state.activeView === 'vps') {
          requestAnimationFrame(fitVpsPty);
        }
      });
      ro.observe(mount);
    }

    state.vpsTerm = term;
    requestAnimationFrame(fitVpsPty);
    return term;
  }

  function connectPtySseFallback(cols, rows) {
    const term = ensureXtermMounted();
    if (!term) return;

    if (state.vpsPtyWs) {
      try {
        state.vpsPtyWs.onclose = null;
        state.vpsPtyWs.onerror = null;
        state.vpsPtyWs.close();
      } catch {
        // Ignore
      }
      state.vpsPtyWs = null;
    }

    setPtyBadgeState('warn', 'SSE PTY...');
    setPtyBanner(true, 'Proxy WebSocket upgrade blocked — connecting via SSE PTY...');

    const tokenParam = state.token ? `&token=${encodeURIComponent(state.token)}` : '';
    const sseUrl = `/api/vps/pty/stream?cols=${cols}&rows=${rows}${tokenParam}`;
    const es = new EventSource(sseUrl);
    state.vpsPtySse = es;

    es.addEventListener('session', (ev) => {
      try {
        const d = JSON.parse(ev.data);
        if (d.sessionId) state.vpsPtySessionId = d.sessionId;
      } catch {
        // Ignore
      }
    });

    es.addEventListener('ready', (ev) => {
      try {
        const msg = JSON.parse(ev.data);
        if (msg.sessionId) state.vpsPtySessionId = msg.sessionId;
        setPtyBadgeState('ok', 'PTY LIVE · SSE');
        setPtyBanner(false);
        if ($('vpsTtyBadge')) {
          $('vpsTtyBadge').textContent = msg.tty || '/dev/pts';
          $('vpsTtyBadge').title = `Shell PID ${msg.pid || '-'} (${msg.backend || 'pty'} via SSE)`;
        }
        fitVpsPty();
        term.focus();
      } catch {
        // Ignore
      }
    });

    es.addEventListener('output', (ev) => {
      try {
        const msg = JSON.parse(ev.data);
        if (typeof msg.data === 'string') {
          setPtyBanner(false);
          term.write(msg.data);
        }
      } catch {
        // Ignore
      }
    });

    es.addEventListener('exit', (ev) => {
      let code = 0;
      try {
        code = JSON.parse(ev.data).exitCode ?? 0;
      } catch {
        // Ignore
      }
      setPtyBadgeState('danger', `EXITED (${code})`);
      setPtyBanner(false);
      term.write(
        `\r\n\x1b[33m[PTY session closed — exit code ${code}. Press Enter or click "Reconnect PTY" to open a new shell.]\x1b[0m\r\n`
      );
      closePtySocket();
    });

    es.onerror = () => {
      if (state.vpsPtySse === es && es.readyState === EventSource.CLOSED) {
        setPtyBadgeState('danger', 'DISCONNECTED');
      }
    };
  }

  function connectPtyWebSocket(resetScreen = false) {
    const term = ensureXtermMounted();
    if (!term) return;

    closePtySocket();
    if (resetScreen) {
      term.reset();
    }
    fitVpsPty();

    const cols = term.cols || 100;
    const rows = term.rows || 30;
    const wsProto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const tokenParam = state.token ? `&token=${encodeURIComponent(state.token)}` : '';
    const wsUrl = `${wsProto}//${window.location.host}/api/vps/pty?cols=${cols}&rows=${rows}${tokenParam}`;

    setPtyBadgeState('warn', 'CONNECTING');
    setPtyBanner(true, 'Allocating Linux kernel PTY (/dev/pts)...');

    let wsOpened = false;
    let switchedToSse = false;
    const triggerSseFallback = () => {
      if (wsOpened || switchedToSse) return;
      switchedToSse = true;
      if (state.vpsPtyFallbackTimer) {
        clearTimeout(state.vpsPtyFallbackTimer);
        state.vpsPtyFallbackTimer = null;
      }
      connectPtySseFallback(cols, rows);
    };

    let ws;
    try {
      ws = new WebSocket(wsUrl);
    } catch {
      triggerSseFallback();
      return;
    }
    state.vpsPtyWs = ws;

    state.vpsPtyFallbackTimer = setTimeout(() => {
      if (!wsOpened) triggerSseFallback();
    }, 1500);

    ws.onopen = () => {
      wsOpened = true;
      if (state.vpsPtyFallbackTimer) {
        clearTimeout(state.vpsPtyFallbackTimer);
        state.vpsPtyFallbackTimer = null;
      }
      setPtyBadgeState('ok', 'PTY LIVE · WS');
      setPtyBanner(false);
      fitVpsPty();
      term.focus();
      state.vpsPtyPingTimer = setInterval(() => {
        sendPtyPayload({ type: 'ping' });
      }, 25000);
    };

    ws.onmessage = (ev) => {
      let msg;
      try {
        msg = JSON.parse(ev.data);
      } catch {
        return;
      }
      if (msg.type === 'output' && typeof msg.data === 'string') {
        setPtyBanner(false);
        term.write(msg.data);
      } else if (msg.type === 'ready') {
        setPtyBadgeState('ok', 'PTY LIVE · WS');
        setPtyBanner(false);
        if ($('vpsTtyBadge')) {
          $('vpsTtyBadge').textContent = msg.tty || '/dev/pts';
          $('vpsTtyBadge').title = `Shell PID ${msg.pid || '-'} (${msg.backend || 'pty'})`;
        }
      } else if (msg.type === 'exit') {
        setPtyBadgeState('danger', `EXITED (${msg.exitCode ?? 0})`);
        setPtyBanner(false);
        term.write(
          `\r\n\x1b[33m[PTY session closed — exit code ${msg.exitCode ?? 0}. Press Enter or click "Reconnect PTY" to open a new shell.]\x1b[0m\r\n`
        );
      }
    };

    ws.onclose = () => {
      if (!wsOpened) {
        triggerSseFallback();
        return;
      }
      if (state.vpsPtyPingTimer) {
        clearInterval(state.vpsPtyPingTimer);
        state.vpsPtyPingTimer = null;
      }
      if (state.vpsPtyWs === ws) {
        state.vpsPtyWs = null;
        if (String($('vpsShellStateBadge')?.textContent || '').startsWith('PTY LIVE')) {
          setPtyBadgeState('danger', 'DISCONNECTED');
        }
      }
    };

    ws.onerror = () => {
      if (!wsOpened) {
        triggerSseFallback();
      } else {
        setPtyBadgeState('danger', 'WS ERROR');
      }
    };
  }

  function renderVpsProcesses() {
    const tbody = $('vpsProcessesBody');
    if (!tbody) return;
    const allProcs = state.vpsSnapshot?.processes || [];
    const q = (state.vpsProcFilter || '').trim().toLowerCase();
    const filtered = q
      ? allProcs.filter(
          (p) =>
            String(p.pid).includes(q) ||
            String(p.user || '').toLowerCase().includes(q) ||
            String(p.command || '').toLowerCase().includes(q) ||
            String(p.args || '').toLowerCase().includes(q)
        )
      : allProcs;

    if (!filtered.length) {
      tbody.innerHTML = `<tr><td colspan="8" class="empty-row">Tidak ada proses host yang cocok.</td></tr>`;
      return;
    }

    tbody.innerHTML = filtered
      .map((p) => {
        const actionCell = p.isSelf
          ? `<span class="badge accent">Panel/Bot</span>`
          : p.pid <= 1
            ? `<span class="badge">Kernel</span>`
            : `<button type="button" class="btn btn-danger btn-sm btn-kill-proc" data-pid="${p.pid}" data-cmd="${escapeHtml(p.command)}">Terminate</button>`;
        return (
          `<tr>` +
          `<td class="mono cell-nowrap">${p.pid}</td>` +
          `<td class="mono cell-nowrap">${escapeHtml(p.user)}</td>` +
          `<td class="mono cell-nowrap">${Number(p.cpuPct || 0).toFixed(1)}%</td>` +
          `<td class="mono cell-nowrap">${Number(p.memPct || 0).toFixed(1)}%</td>` +
          `<td class="mono cell-nowrap">${Number(p.rssMb || 0).toFixed(1)} MB</td>` +
          `<td class="mono cell-nowrap cell-muted">${escapeHtml(p.elapsed)}</td>` +
          `<td class="mono" title="${escapeHtml(p.args)}">${escapeHtml(p.args || p.command)}</td>` +
          `<td class="cell-nowrap">${actionCell}</td>` +
          `</tr>`
        );
      })
      .join('');

    tbody.querySelectorAll('.btn-kill-proc').forEach((btn) => {
      btn.addEventListener('click', () => {
        const pid = Number(btn.dataset.pid);
        const name = btn.dataset.cmd || '';
        askConfirm(
          `Terminate Host Process PID ${pid}`,
          `Send SIGTERM to process "${name}" (PID ${pid}) on the VPS host?`,
          async () => {
            await api('/api/vps/kill', { method: 'POST', body: { pid, signal: 'SIGTERM' } });
            toast(`SIGTERM sent to PID ${pid}`);
            await loadVpsView(false);
          }
        );
      });
    });
  }

  function renderVpsHostDetails(vps) {
    if (!vps) return;

    if (vps.network?.publicIp) {
      state.vpsPublicIp = vps.network.publicIp;
    }

    const primaryDisk = (vps.disks || []).find((d) => d.mount === '/') || (vps.disks || [])[0];
    updateVpsMetricsStrip({
      hostCpuPct: vps.cpu?.hostPct ?? 0,
      cores: vps.cpu?.cores || 1,
      load1m: vps.cpu?.load1 ?? 0,
      cpuModel: vps.cpu?.model || '',
      ramUsedBytes: vps.memory?.usedBytes || 0,
      ramTotalBytes: vps.memory?.totalBytes || 0,
      ramAvailBytes: vps.memory?.freeBytes || 0,
      ramPct: vps.memory?.usedPct || 0,
      diskUsedBytes: primaryDisk?.usedBytes || 0,
      diskTotalBytes: primaryDisk?.totalBytes || 0,
      diskFreeBytes: primaryDisk?.freeBytes || 0,
      diskPct: primaryDisk?.usedPct || 0,
      swapUsedBytes: vps.memory?.swapUsedBytes || 0,
      swapTotalBytes: vps.memory?.swapTotalBytes || 0,
      swapPct: vps.memory?.swapUsedPct || 0,
      osUptimeSec: vps.host?.uptimeSec || 0,
      distroLabel: `${vps.host?.distro || 'Linux'} · ${vps.host?.arch || ''}`.replace(/\s+·\s*$/, ''),
    });

    const ifaces = (vps.network?.interfaces || [])
      .map((n) => `${n.iface}: ${n.address} (${n.family})`)
      .join(' · ');

    const pm2Summary =
      Array.isArray(vps.pm2) && vps.pm2.length > 0
        ? vps.pm2.map((p) => `${p.name} [${p.status}, ${p.memMb}MB]`).join(' · ')
        : 'None / Not running under PM2';

    const kvRows = [
      ['Hostname & Operator', `${vps.terminal?.user || 'operator'}@${vps.host.hostname}`],
      ['Operating System', `${vps.host.distro} (${vps.host.platform}/${vps.host.arch})`],
      ['Kernel & Node Runtime', `${vps.host.kernel} · Node ${vps.host.nodeVersion}`],
      ['CPU Model & Cores', `${vps.cpu.model} (${vps.cpu.cores} cores)`],
      ['Host Load Average', `${vps.cpu.load1} (1m) · ${vps.cpu.load5} (5m) · ${vps.cpu.load15} (15m) · ${vps.cpu.hostPct}%`],
      ['Host Physical RAM', `${formatBytes(vps.memory.usedBytes)} / ${formatBytes(vps.memory.totalBytes)} (${vps.memory.usedPct}%)`],
      ['Host Uptime', formatUptime(vps.host.uptimeSec)],
      ['Network Interfaces', ifaces || 'Loopback only'],
      ['Detected Public IP', state.vpsPublicIp || 'Click "Check Public IP" above'],
      ['PM2 Daemons', pm2Summary],
    ];

    const hostKvEl = $('vpsHostInfoKv');
    if (hostKvEl) {
      hostKvEl.innerHTML = kvRows
        .map(
          ([k, v]) =>
            `<div class="kv-row"><span class="kv-key">${escapeHtml(k)}</span><span class="kv-val mono">${escapeHtml(v)}</span></div>`
        )
        .join('');
    }

    const swapSub = $('vpsSwapSub');
    if (swapSub) {
      swapSub.textContent =
        vps.memory.swapTotalBytes > 0
          ? `Swap: ${formatBytes(vps.memory.swapUsedBytes)} / ${formatBytes(vps.memory.swapTotalBytes)} (${vps.memory.swapUsedPct}%)`
          : 'Swap: Disabled (0 B)';
    }

    const disksEl = $('vpsDisksList');
    if (disksEl) {
      const disks = vps.disks || [];
      if (!disks.length) {
        disksEl.innerHTML = `<div class="empty-note">Tidak ada block filesystem ter-mount.</div>`;
      } else {
        disksEl.innerHTML = disks
          .map((d) => {
            const pct = Math.min(100, Math.max(0, Number(d.usedPct) || 0));
            const barState = pct >= 90 ? 'danger' : pct >= 75 ? 'warn' : 'ok';
            return (
              `<div class="vps-disk-item">` +
              `<div class="vps-disk-top">` +
              `<div><span class="vps-disk-mount mono">${escapeHtml(d.mount)}</span><span class="vps-disk-fs mono">${escapeHtml(d.filesystem)}</span></div>` +
              `<span class="badge ${barState} mono">${pct}% used</span>` +
              `</div>` +
              `<div class="meter-track"><div class="meter-fill ${barState}" style="width:${Math.max(2, pct)}%;"></div></div>` +
              `<div class="vps-disk-stats mono">` +
              `<span>Used: ${formatBytes(d.usedBytes)} / ${formatBytes(d.totalBytes)}</span>` +
              `<span>Free: ${formatBytes(d.freeBytes)}</span>` +
              `</div>` +
              `</div>`
            );
          })
          .join('');
      }
    }

    renderVpsProcesses();
  }

  async function loadVpsView(includePublicIp = false) {
    ensureXtermMounted();
    if (!isPtyConnected() && !state.vpsPtyWs && !state.vpsPtySse) {
      connectPtyWebSocket(false);
    } else {
      requestAnimationFrame(() => {
        fitVpsPty();
        state.vpsTerm?.focus();
      });
    }
    const query = includePublicIp ? '?publicIp=1' : '';
    const data = await api(`/api/vps/overview${query}`);
    state.vpsSnapshot = data.vps;
    renderVpsHostDetails(data.vps);
    return data.vps;
  }

  // ─── WhatsApp Pairing View ───
  const PAIRING_TTL_FALLBACK_MS = 60000;
  function stopPairingPoll() {
    if (state.pairingTimer) {
      clearInterval(state.pairingTimer);
      state.pairingTimer = null;
    }
    if (state.pairingCodeTimer) {
      clearInterval(state.pairingCodeTimer);
      state.pairingCodeTimer = null;
    }
    if (state.pairingQrTimer) {
      clearInterval(state.pairingQrTimer);
      state.pairingQrTimer = null;
    }
  }

  async function refreshPairingQr({ quiet = false } = {}) {
    const wrap = $('waPairingQrWrap');
    const img = $('waPairingQrImg');
    const status = $('waPairingQrStatus');
    if (!wrap || !img) return;
    try {
      const data = await api('/api/pairing/qr');
      if (data.available && data.qrDataUrl) {
        state.pairingAutoStarted = true;
        img.src = data.qrDataUrl;
        wrap.classList.remove('hidden');
        const ageSec = data.ageMs != null ? Math.round(data.ageMs / 1000) : null;
        if (status) {
          status.textContent =
            ageSec != null
              ? `QR aktif (dibuat ${ageSec} detik lalu) — scan sekarang, QR berganti otomatis.`
              : 'QR aktif — scan sekarang, QR berganti otomatis.';
        }
      } else {
        wrap.classList.add('hidden');
        if (status && !quiet) {
          if (data.reason === 'standalone') {
            status.textContent = 'QR hanya tersedia saat panel berjalan di dalam proses bot.';
          } else if (data.reason === 'stale') {
            status.textContent =
              'QR sebelumnya sudah kedaluwarsa — QR baru sedang disiapkan, tunggu ±20 detik lalu scan.';
          } else {
            status.textContent =
              'QR belum tersedia — sedang menyiapkan sesi. Tunggu beberapa detik atau klik "Tampilkan QR".';
          }
        }
        // QR basi = socket berhenti memutar QR. Minta sesi QR baru, maksimal
        // sekali per 30 detik supaya tidak berkedip terus.
        if (data.reason === 'stale') {
          const now = Date.now();
          if (!state.pairingStaleRetryAt || now - state.pairingStaleRetryAt > 30000) {
            state.pairingStaleRetryAt = now;
            startWaQr({ silent: true }).catch(() => {});
          }
        }
      }
    } catch (err) {
      if (!quiet) setPairingFeedback(`Gagal memuat QR: ${err.message}`, 'error');
    }
  }

  function startPairingQrPolling() {
    if (state.pairingQrTimer) clearInterval(state.pairingQrTimer);
    state.pairingQrTimer = setInterval(() => {
      if (state.activeView === 'pairing') refreshPairingQr({ quiet: true });
    }, 4000);
  }

  async function startWaQr({ silent = false } = {}) {
    const force = silent ? true : Boolean($('waPairingForce')?.checked);
    const btn = $('btnWaQrStart');
    if (btn) {
      btn.disabled = true;
      btn.textContent = 'Memulai...';
    }
    setPairingFeedback(
      force
        ? 'Menutup sesi lama, mengarsipkan folder session, lalu menyiapkan QR...'
        : 'Menyiapkan sesi QR...'
    );
    try {
      const res = await api('/api/pairing/qr/start', { method: 'POST', body: { force } });
      setPairingFeedback(
        res.message ||
          `Sesi QR dimulai${res.archived ? ` (sesi lama diarsipkan: ${res.archived})` : ''}. Menunggu QR dari WhatsApp...`,
        'ok'
      );
      startPairingQrPolling();
      await refreshPairingQr();
      await loadPairingView();
    } catch (err) {
      state.pairingAutoStarted = false;
      setPairingFeedback(err.message, 'error');
      if (!silent) toast(err.message, 'error');
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.textContent = 'Tampilkan QR';
      }
    }
  }

  /** Buka menu pairing → langsung siapkan QR kalau sesi memang belum tertaut. */
  async function ensurePairingQr(data) {
    const pr = (data && data.pairing) || {};
    const wa = (data && data.wa) || {};
    const online = String(wa.status || pr.status || '').toLowerCase() === 'online';
    // Kode 8 digit yang masih berlaku jangan ditimpa sesi QR baru: socket-nya sama,
    // dan memulai QR akan menghanguskan kode yang sedang diketik pengguna.
    const codeActive =
      Boolean(pr.pairingCode) && Number(pr.pairingExpiresAt || 0) > Date.now();
    if (online || pr.credsRegistered || pr.qrAvailable || codeActive || state.pairingAutoStarted) {
      return;
    }
    if (pr.available === false) return;
    state.pairingAutoStarted = true;
    await startWaQr({ silent: true });
  }

  function renderPairingCountdown(expiresAt, ttlMs) {
    const el = $('waPairingCountdown');
    if (!el) return;
    if (state.pairingCodeTimer) {
      clearInterval(state.pairingCodeTimer);
      state.pairingCodeTimer = null;
    }
    if (!expiresAt) {
      el.classList.add('hidden');
      el.textContent = '';
      return;
    }
    const ttl = Number(ttlMs) || 60000;
    const tick = () => {
      const left = Math.max(0, Number(expiresAt) - Date.now());
      const secs = Math.ceil(left / 1000);
      el.classList.remove('hidden');
      if (left <= 0) {
        el.dataset.tone = 'danger';
        el.textContent = 'Kode kedaluwarsa — klik "Minta Kode Pairing" lagi lalu masukkan kode yang baru.';
        if (state.pairingCodeTimer) {
          clearInterval(state.pairingCodeTimer);
          state.pairingCodeTimer = null;
        }
        return;
      }
      el.dataset.tone = secs <= 15 ? 'danger' : secs <= 30 ? 'warn' : 'muted';
      el.textContent = `Berlaku ${secs} detik lagi (total ${Math.round(ttl / 1000)} detik) — masukkan ke WhatsApp sekarang.`;
    };
    tick();
    state.pairingCodeTimer = setInterval(tick, 1000);
  }

  function pairingStageLabel(stage) {
    const map = {
      idle: 'idle',
      requesting: 'meminta kode...',
      'creating-socket': 'membuat koneksi WhatsApp...',
      'waiting-handshake': 'menunggu handshake WhatsApp...',
      'waiting-qr': 'menyiapkan QR...',
      'code-issued': 'kode sudah dibuat',
      failed: 'gagal (lihat error)',
    };
    return map[stage] || stage || 'idle';
  }

  function digitsOnly(jid) {
    return String(jid || '').split('@')[0].replace(/[^0-9]/g, '');
  }

  function pairingBadgeMeta(status) {
    const map = {
      online: ['badge ok', 'ONLINE', 'ON'],
      pairing: ['badge warn', 'PAIRING', 'PAIR'],
      connecting: ['badge warn', 'CONNECTING', 'SYNC'],
      unlinked: ['badge danger', 'UNLINKED', 'OFF'],
      offline: ['badge danger', 'OFFLINE', 'OFF'],
      session_saved: ['badge warn', 'SESSION SAVED', 'IDLE'],
      standalone: ['badge warn', 'STANDALONE', 'N/A'],
    };
    return map[String(status || '').toLowerCase()] || ['badge', String(status || 'unknown').toUpperCase(), '?'];
  }

  function renderPairingView(data) {
    const wa = (data && data.wa) || {};
    const pr = (data && data.pairing) || {};
    const status = String(pr.status || wa.status || 'unknown').toLowerCase();
    const [badgeClass, badgeLabel, shortLabel] = pairingBadgeMeta(status);
    const badge = $('pairingStatusBadge');
    if (badge) {
      badge.className = badgeClass;
      badge.textContent = badgeLabel;
    }
    const navCount = $('navPairingStatus');
    if (navCount) navCount.textContent = shortLabel;

    const botDigits = digitsOnly(pr.botJid || wa.botJid);
    const rows = [
      ['Koneksi WhatsApp', badgeLabel],
      ['Nomor Bot', botDigits || 'belum tertaut'],
      [
        'Sesi Tersimpan',
        pr.sessionFiles ? `${pr.sessionFiles} file di ./${pr.sessionDir || 'session'}` : `belum ada ./${pr.sessionDir || 'session'}`,
      ],
      ['Kredensial Terdaftar', pr.credsRegistered ? 'ya (sesi lama aktif)' : 'belum — siap pairing'],
      ['Socket Terbuka', pr.socketOpen ? 'ya (siap kirim permintaan)' : 'belum terbuka'],
      ['Kode Terakhir', pr.pairingCode || wa.pairingCode || '-'],
      ['Proses Pairing', pr.busy ? pairingStageLabel(pr.stage) : 'idle'],
      ['Error Pairing', pr.lastError || '-'],
      ['Error Koneksi WA', pr.lastConnectionError || '-'],
      ['Versi WA Web', pr.webVersion ? `${pr.webVersion} (${pr.versionSource || '?'})` : '-'],
      ['QR Pairing', pr.qrAvailable ? 'tersedia' : 'belum tersedia'],
      ['Event QR', pr.qrEvents != null ? String(pr.qrEvents) : '-'],
      ['Mode Panel', pr.available === false ? 'standalone (bukan proses bot)' : 'terhubung ke proses bot'],
    ];
    const kv = $('pairingStatusKv');
    if (kv) {
      kv.innerHTML = rows
        .map(
          ([k, v]) =>
            `<div class="kv-row"><span class="kv-key">${escapeHtml(k)}</span><span class="kv-val mono">${escapeHtml(v)}</span></div>`
        )
        .join('');
    }

    const box = $('waPairingCodeBox');
    if (box) {
      if (pr.pairingCode) {
        box.classList.remove('hidden');
        box.dataset.code = String(pr.pairingCode).replace(/[^A-Za-z0-9]/g, '').toUpperCase();
        const valueEl = box.querySelector('.pairing-code-value');
        if (valueEl) valueEl.textContent = pr.pairingCode;
        const metaEl = box.querySelector('.pairing-code-meta');
        if (metaEl) {
          metaEl.textContent = botDigits
            ? `Nomor +${botDigits} — masukkan tanpa tanda hubung di WhatsApp, Perangkat Tertaut.`
            : 'Masukkan tanpa tanda hubung di WhatsApp, Perangkat Tertaut.';
        }
        $('btnWaPairingCopy')?.classList.remove('hidden');
      } else if (wa.status === 'online') {
        box.classList.add('hidden');
        delete box.dataset.code;
        $('btnWaPairingCopy')?.classList.add('hidden');
      }
    }
    renderPairingCountdown(pr.pairingExpiresAt, pr.pairingTtlMs);
  }

  function setPairingFeedback(message, tone = 'muted') {
    const el = $('waPairingFeedback');
    if (!el) return;
    if (!message) {
      el.classList.add('hidden');
      el.textContent = '';
      return;
    }
    el.classList.remove('hidden');
    el.dataset.tone = tone === 'error' || tone === 'ok' ? tone : 'muted';
    el.textContent = message;
  }

  async function loadPairingView() {
    try {
      const data = await api('/api/pairing');
      renderPairingView(data);
      return data;
    } catch (err) {
      setPairingFeedback(`Gagal memuat status pairing: ${err.message}`, 'error');
      return null;
    }
  }

  async function submitWaPairing(event) {
    event.preventDefault();
    const phone = ($('waPairingPhone').value || '').trim();
    const force = Boolean($('waPairingForce').checked);
    const submitBtn = $('btnWaPairingRequest');
    const digits = phone.replace(/[^0-9]/g, '');
    if (digits.length < 8 || digits.length > 16) {
      setPairingFeedback('Nomor tidak valid. Contoh: 6281234567890', 'error');
      return;
    }

    submitBtn.disabled = true;
    submitBtn.textContent = force ? 'Mereset sesi...' : 'Meminta kode...';
    setPairingFeedback(
      force
        ? 'Menutup sesi lama, mengarsipkan folder session, lalu membuat kode pairing baru...'
        : 'Menghubungi WhatsApp untuk meminta kode pairing...'
    );
    try {
      const res = await api('/api/runtime/pairing', { method: 'POST', body: { phone: digits, force } });
      const box = $('waPairingCodeBox');
      box.classList.remove('hidden');
      box.textContent = `Pairing Code (+${res.phone || digits}): ${res.pairingCode}`;
      $('btnWaPairingCopy').classList.remove('hidden');
      renderPairingCountdown(res.expiresAt, PAIRING_TTL_FALLBACK_MS);
      setPairingFeedback(
        res.reset
          ? `Sesi lama diarsipkan${res.archived ? ` (${res.archived})` : ''}. Masukkan kode di WhatsApp sebelum kedaluwarsa (~60 detik).`
          : 'Kode dibuat. Masukkan di WhatsApp → Perangkat Tertaut → Tautkan dengan nomor telepon.',
        'ok'
      );
      toast('Pairing code dibuat — masukkan di WhatsApp sekarang');
      await loadPairingView();
    } catch (err) {
      const code = err.data && err.data.code;
      if (code === 'session_exists' || code === 'already_linked') {
        setPairingFeedback(`Perlu konfirmasi: ${err.message}`, 'error');
        $('waPairingForce').focus();
      } else {
        setPairingFeedback(err.message, 'error');
      }
      toast(err.message, 'error');
      await loadPairingView();
    } finally {
      submitBtn.disabled = false;
      submitBtn.textContent = 'Minta Kode Pairing';
    }
  }

  async function copyPairingCode() {
    const box = $('waPairingCodeBox');
    const source = box?.dataset.code || box?.querySelector('.pairing-code-value')?.textContent || '';
    const text = String(source).replace(/[^A-Za-z0-9]/g, '').toUpperCase();
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      toast('Kode pairing disalin');
    } catch {
      toast('Gagal menyalin — salin manual dari kotak kode', 'error');
    }
  }

  // ─── Navigation Switching (Sidebar + Mobile/Tablet Quick Tabs) ───
  async function switchView(viewName) {
    state.activeView = viewName;
    if (viewName !== 'pairing') stopPairingPoll();
    pulseTopActivity();
    document.querySelectorAll('[data-view]').forEach((btn) => {
      const isActive = btn.dataset.view === viewName;
      btn.classList.toggle('active', isActive);
      if (isActive && btn.classList.contains('view-tab-pill') && typeof btn.scrollIntoView === 'function') {
        btn.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' });
      }
    });
    document.querySelectorAll('.view-section').forEach((sec) => {
      sec.classList.toggle('hidden', sec.id !== `view-${viewName}`);
    });
    setSidebarOpen(false);
    const workspaceEl = document.querySelector('.workspace');
    if (workspaceEl && window.innerWidth >= 1024) {
      workspaceEl.scrollTop = 0;
    } else {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }

    try {
      if (viewName === 'console') {
        renderConsoleLines();
        requestAnimationFrame(drawAllCharts);
      } else if (viewName === 'vps') {
        await loadVpsView(false);
      } else if (viewName === 'runtime') {
        await Promise.all([loadOverview(), loadCommandsView(), loadIncidentsView(), loadWeeklyReport(), loadDoctor(), loadCommandStats()]);
      } else if (viewName === 'pairing') {
        const pairingData = await loadPairingView();
        await refreshPairingQr({ quiet: true });
        await ensurePairingQr(pairingData);
        stopPairingPoll();
        state.pairingTimer = setInterval(() => {
          if (state.activeView === 'pairing') loadPairingView();
        }, 5000);
      } else if (viewName === 'minecraft') {
        await loadMinecraftView();
      } else if (viewName === 'users') {
        await Promise.all([loadUsersView(), loadSeasonView(), loadMarketView()]);
      } else if (viewName === 'comms') {
        await Promise.all([loadCommsView(), loadAttendanceView(), loadBcScheduleView(), loadGoalsView()]);
      } else if (viewName === 'storage') {
        await loadStorageView();
      } else if (viewName === 'audit') {
        await loadAuditView();
      } else if (viewName === 'security') {
        await loadSecurityView();
      }
    } catch (err) {
      toast(err.message, 'error');
    }
  }

  async function initializeDashboard() {
    await loadOverview();
    connectSseStream();
    requestAnimationFrame(drawAllCharts);
  }

  async function runConsoleCommand(cmd) {
    const clean = String(cmd || '').trim();
    if (!clean) return;
    state.cmdHistory.push(clean);
    state.cmdHistoryIdx = state.cmdHistory.length;
    try {
      await api('/api/console/exec', { method: 'POST', body: { command: clean } });
      await loadOverview();
    } catch (err) {
      toast(err.message, 'error');
    }
  }

  // ─── Event Listeners Wiring ───
  function bindEvents() {
    $('themeToggleBtn').addEventListener('click', toggleTheme);
    $('loginThemeBtn').addEventListener('click', toggleTheme);

    $('mobileMenuBtn').addEventListener('click', toggleSidebarMenu);

    try {
      if (window.innerWidth >= 1024 && localStorage.getItem('cp-sidebar-collapsed') === '1') {
        const shell = $('appShell');
        if (shell) shell.classList.add('sidebar-collapsed');
      }
    } catch {
      // Ignore storage error
    }

    const closeSidebarBtn = $('sidebarCloseBtn');
    if (closeSidebarBtn) {
      closeSidebarBtn.addEventListener('click', () => setSidebarOpen(false));
    }

    const sidebarBackdrop = $('sidebarBackdrop');
    if (sidebarBackdrop) {
      sidebarBackdrop.addEventListener('click', () => setSidebarOpen(false));
    }

    $('cmdPaletteBtn')?.addEventListener('click', openCmdPalette);
    $('cmdPaletteBackdrop')?.addEventListener('click', (e) => {
      if (e.target === $('cmdPaletteBackdrop')) closeCmdPalette();
    });
    $('cmdPaletteInput')?.addEventListener('input', (e) => {
      filterCmdPalette(e.target.value);
    });
    $('cmdPaletteInput')?.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        if (paletteFiltered.length) {
          paletteSelectedIdx = (paletteSelectedIdx + 1) % paletteFiltered.length;
          renderCmdPaletteList();
        }
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        if (paletteFiltered.length) {
          paletteSelectedIdx = (paletteSelectedIdx - 1 + paletteFiltered.length) % paletteFiltered.length;
          renderCmdPaletteList();
        }
      } else if (e.key === 'Enter') {
        e.preventDefault();
        executePaletteIndex(paletteSelectedIdx);
      } else if (e.key === 'Escape') {
        e.preventDefault();
        closeCmdPalette();
      }
    });

    document.addEventListener('keydown', (e) => {
      if ((e.ctrlKey || e.metaKey) && (e.key === 'k' || e.key === 'K')) {
        e.preventDefault();
        if ($('cmdPaletteBackdrop')?.classList.contains('hidden')) {
          openCmdPalette();
        } else {
          closeCmdPalette();
        }
        return;
      }
      if (e.key === 'Escape') {
        setSidebarOpen(false);
        closeUserDrawer();
        closeCmdPalette();
        $('confirmModalBackdrop').classList.add('hidden');
      }
    });

    window.addEventListener('resize', () => {
      if (window.innerWidth >= 1024) {
        document.body.classList.remove('nav-locked');
        const sidebarBackdropEl = $('sidebarBackdrop');
        if (sidebarBackdropEl) sidebarBackdropEl.classList.remove('open');
      }
      if (state.activeView === 'console') drawAllCharts();
    });

    if (typeof ResizeObserver === 'function') {
      const ro = new ResizeObserver(() => {
        if (state.activeView === 'console') requestAnimationFrame(drawAllCharts);
      });
      ['canvasCpu', 'canvasMem', 'canvasLoop'].forEach((id) => {
        const el = $(id);
        if (el && el.parentElement) ro.observe(el.parentElement);
      });
    }

    document.querySelectorAll('[data-view]').forEach((btn) => {
      btn.addEventListener('click', () => switchView(btn.dataset.view));
    });

    // Login & Quick Sandbox Preview
    $('loginForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      $('authError').classList.add('hidden');
      try {
        const totpValue = ($('loginTotp').value || '').trim();
        const loginData = await api('/api/auth/login', {
          method: 'POST',
          body: {
            username: $('loginUsername').value.trim(),
            password: $('loginPassword').value,
            totp: totpValue || undefined,
          },
        });
        if (loginData.token) saveToken(loginData.token);
        $('loginPassword').value = '';
        $('loginTotp').value = '';
        $('loginTotpField').classList.add('hidden');
        hideAuthGate();
        await initializeDashboard();
      } catch (err) {
        if (err.data && err.data.requires2fa) {
          $('loginTotpField').classList.remove('hidden');
          $('loginTotp').focus();
        }
        $('authError').textContent = err.message;
        $('authError').classList.remove('hidden');
      }
    });

    $('btnQuickPreview').addEventListener('click', async () => {
      try {
        const loginData = await api('/api/auth/login', { method: 'POST', body: { quickPreview: true } });
        if (loginData.token) saveToken(loginData.token);
        hideAuthGate();
        await initializeDashboard();
      } catch (err) {
        toast(err.message, 'error');
      }
    });

    $('logoutBtn').addEventListener('click', async () => {
      await api('/api/auth/logout', { method: 'POST' }).catch(() => {});
      saveToken('');
      state.sandboxPreview = false;
      showAuthGate();
    });

    // Persistent Instance Header Controls
    $('btnWaConnect').addEventListener('click', async () => {
      try {
        const res = await api('/api/power', { method: 'POST', body: { action: 'connect' } });
        toast(res.message || 'WhatsApp start signal sent');
        await loadOverview();
      } catch (err) {
        toast(err.message, 'error');
      }
    });

    $('btnReloadCmds').addEventListener('click', async () => {
      try {
        const res = await api('/api/power', { method: 'POST', body: { action: 'reload' } });
        toast(`Hot-reloaded ${res.commandsCount} primary commands (${res.aliasesCount} aliases)`);
        await loadOverview();
        if (state.activeView === 'runtime') await loadCommandsView();
      } catch (err) {
        toast(err.message, 'error');
      }
    });

    $('btnWaDisconnect').addEventListener('click', () => {
      askConfirm(
        'Disconnect WhatsApp Socket',
        'Temporarily close the active WhatsApp Baileys socket? You can reconnect anytime using Start.',
        async () => {
          const res = await api('/api/power', { method: 'POST', body: { action: 'disconnect' } });
          toast(res.message || 'WhatsApp socket disconnected');
          await loadOverview();
        }
      );
    });

    // Console Controls, Quick Chips & Internal CLI
    document.querySelectorAll('[data-log-filter]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.logFilter = btn.dataset.logFilter;
        document.querySelectorAll('[data-log-filter]').forEach((b) => b.classList.toggle('active', b === btn));
        renderConsoleLines();
      });
    });

    document.querySelectorAll('[data-cli-chip]').forEach((chip) => {
      chip.addEventListener('click', () => {
        runConsoleCommand(chip.dataset.cliChip);
      });
    });

    $('btnAutoScroll').addEventListener('click', () => {
      state.autoScroll = !state.autoScroll;
      $('btnAutoScroll').textContent = `Auto-Scroll: ${state.autoScroll ? 'ON' : 'OFF'}`;
      if (state.autoScroll) renderConsoleLines();
    });

    $('btnClearConsole').addEventListener('click', () => {
      state.consoleEntries = [];
      renderConsoleLines();
    });

    $('consoleCmdInput').addEventListener('keydown', (e) => {
      if (!state.cmdHistory.length) return;
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        state.cmdHistoryIdx = Math.max(0, state.cmdHistoryIdx - 1);
        $('consoleCmdInput').value = state.cmdHistory[state.cmdHistoryIdx] || '';
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        state.cmdHistoryIdx = Math.min(state.cmdHistory.length, state.cmdHistoryIdx + 1);
        $('consoleCmdInput').value = state.cmdHistory[state.cmdHistoryIdx] || '';
      }
    });

    $('consoleExecForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const input = $('consoleCmdInput');
      const cmd = input.value.trim();
      if (!cmd) return;
      input.value = '';
      await runConsoleCommand(cmd);
    });

    // Runtime Switches & Pairing
    $('btnToggleBotMode').addEventListener('click', async () => {
      const cur = state.overview?.instance?.operational?.botMode || 'public';
      const next = cur === 'public' ? 'self' : 'public';
      try {
        const res = await api('/api/runtime/config', { method: 'POST', body: { botMode: next } });
        applyOverviewData(res.overview);
        toast(`Bot access mode set to ${next.toUpperCase()}`);
      } catch (err) {
        toast(err.message, 'error');
      }
    });

    $('btnToggleMaint').addEventListener('click', async () => {
      const cur = Boolean(state.overview?.instance?.operational?.maintenance);
      try {
        const res = await api('/api/runtime/config', { method: 'POST', body: { maintenance: !cur } });
        applyOverviewData(res.overview);
        toast(`Maintenance mode ${!cur ? 'ENABLED' : 'DISABLED'}`);
      } catch (err) {
        toast(err.message, 'error');
      }
    });

    $('btnToggleDryRun').addEventListener('click', async () => {
      const cur = Boolean(state.overview?.instance?.operational?.dryRun);
      try {
        const res = await api('/api/runtime/config', { method: 'POST', body: { dryRun: !cur } });
        applyOverviewData(res.overview);
        toast(`Dry-Run simulation ${!cur ? 'ENABLED' : 'DISABLED'}`);
      } catch (err) {
        toast(err.message, 'error');
      }
    });

    $('btnToggleButtons').addEventListener('click', async () => {
      const cur = Boolean(state.overview?.instance?.operational?.useButtons);
      try {
        const res = await api('/api/runtime/config', { method: 'POST', body: { useButtons: !cur } });
        applyOverviewData(res.overview);
        toast(`Interactive buttons ${!cur ? 'ENABLED' : 'DISABLED'}`);
      } catch (err) {
        toast(err.message, 'error');
      }
    });

    // WhatsApp Pairing view (menu khusus)
    $('waPairingForm').addEventListener('submit', submitWaPairing);
    $('btnWaPairingRefresh').addEventListener('click', () =>
      loadPairingView().then(() => toast('Status pairing diperbarui')).catch((err) => toast(err.message, 'error'))
    );
    $('btnWaPairingCopy').addEventListener('click', copyPairingCode);
    $('btnWaQrStart').addEventListener('click', startWaQr);
    $('btnWaQrRefresh').addEventListener('click', () => refreshPairingQr().catch(() => {}));

    $('cmdSearchInput').addEventListener('input', renderCommandsTable);
    $('cmdCategorySelect').addEventListener('change', renderCommandsTable);

    // Minecraft & Wings View
    $('btnRefreshMc').addEventListener('click', () => loadMinecraftView().catch((e) => toast(e.message, 'error')));

    document.querySelectorAll('.ptero-power-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const sig = btn.dataset.signal;
        const execPower = async () => {
          const res = await api('/api/minecraft/power', { method: 'POST', body: { action: sig } });
          toast(res.message || `Wings action "${sig}" dispatched`);
          await loadMinecraftView();
        };
        if (sig === 'stop' || sig === 'restart') {
          askConfirm(
            `Confirm Wings ${sig.toUpperCase()}`,
            `Send "${sig}" power signal to Pterodactyl Wings container? Active players may be disconnected.`,
            execPower
          );
        } else {
          execPower().catch((err) => toast(err.message, 'error'));
        }
      });
    });

    document.querySelectorAll('.rcon-preset').forEach((btn) => {
      btn.addEventListener('click', () => {
        $('rconInput').value = btn.dataset.cmd;
      });
    });

    $('rconForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const cmd = $('rconInput').value.trim();
      if (!cmd) return;
      try {
        const res = await api('/api/minecraft/console', { method: 'POST', body: { command: cmd } });
        $('rconOutput').textContent = `[OK] $ ${cmd}\n${res.output || res.message || 'Dispatched to server.'}`;
        toast('RCON command executed');
      } catch (err) {
        $('rconOutput').textContent = `[REJECTED] $ ${cmd}\n${err.message}`;
        toast(err.message, 'error');
      }
    });

    // Users & Economy View (including Real SQLite User Registration/Lookup)
    const ensureForm = $('ensureUserForm');
    if (ensureForm) {
      ensureForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        try {
          const res = await api('/api/users/ensure', {
            method: 'POST',
            body: {
              phone: $('ensureUserPhone').value,
              name: $('ensureUserName').value,
            },
          });
          $('ensureUserPhone').value = '';
          $('ensureUserName').value = '';
          toast(`User +${res.phone} registered in SQLite`);
          await loadUsersView();
          const refreshed = await api(`/api/users?q=${encodeURIComponent(res.phone)}&pageSize=5`);
          const found = (refreshed.users || []).find((u) => u.jid === res.jid);
          if (found) openUserDrawer(found);
        } catch (err) {
          toast(err.message, 'error');
        }
      });
    }

    document.querySelectorAll('[data-user-filter]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.userFilter = btn.dataset.userFilter;
        document.querySelectorAll('[data-user-filter]').forEach((b) => b.classList.toggle('active', b === btn));
        loadUsersView().catch((err) => toast(err.message, 'error'));
      });
    });

    let searchTimer = null;
    $('userSearchInput').addEventListener('input', () => {
      clearTimeout(searchTimer);
      searchTimer = setTimeout(() => {
        state.userSearch = $('userSearchInput').value.trim();
        loadUsersView().catch((err) => toast(err.message, 'error'));
      }, 220);
    });

    $('btnCloseDrawer').addEventListener('click', () => {
      closeUserDrawer();
    });
    $('userDrawerBackdrop').addEventListener('click', (e) => {
      if (e.target === $('userDrawerBackdrop')) closeUserDrawer();
    });

    async function mutateSelectedUser(url, body, okMsg) {
      if (!state.selectedUser) return;
      await api(url, { method: 'POST', body: { jid: state.selectedUser.jid, ...body } });
      toast(okMsg);
      await loadUsersView();
      const refreshed = await api(`/api/users?q=${encodeURIComponent(state.selectedUser.phone)}&pageSize=10`);
      const found = (refreshed.users || []).find((u) => u.jid === state.selectedUser.jid);
      if (found) openUserDrawer(found);
    }

    $('btnDrawerAddCoin').addEventListener('click', () => {
      const amt = Math.abs(Number($('drawerCoinAmount').value || 0));
      mutateSelectedUser('/api/users/coins', { delta: amt }, `+${formatNumber(amt)} coins added`).catch((e) =>
        toast(e.message, 'error')
      );
    });

    $('btnDrawerSubCoin').addEventListener('click', () => {
      const amt = Math.abs(Number($('drawerCoinAmount').value || 0));
      mutateSelectedUser('/api/users/coins', { delta: -amt }, `-${formatNumber(amt)} coins deducted`).catch((e) =>
        toast(e.message, 'error')
      );
    });

    $('btnDrawerGrantVip').addEventListener('click', () => {
      const duration = ($('drawerVipDuration').value || '30d').trim();
      mutateSelectedUser('/api/users/vip', { duration }, `Granted Sakura VIP (${duration})`).catch((e) =>
        toast(e.message, 'error')
      );
    });

    $('btnDrawerRevokeVip').addEventListener('click', () => {
      mutateSelectedUser('/api/users/vip', { action: 'revoke' }, 'Sakura VIP revoked').catch((e) =>
        toast(e.message, 'error')
      );
    });

    $('btnDrawerBan').addEventListener('click', () => {
      const reason = $('drawerBanReason').value.trim();
      mutateSelectedUser('/api/users/ban', { reason }, 'User restricted (banned)').catch((e) =>
        toast(e.message, 'error')
      );
    });

    $('btnDrawerUnban').addEventListener('click', () => {
      mutateSelectedUser('/api/users/ban', { action: 'unban' }, 'User unbanned').catch((e) =>
        toast(e.message, 'error')
      );
    });

    // Broadcast & Tickets View
    const bcMsgInput = $('bcMessage');
    const bcCharCounter = $('bcCharCount');
    if (bcMsgInput && bcCharCounter) {
      bcMsgInput.addEventListener('input', () => {
        bcCharCounter.textContent = `${bcMsgInput.value.length} / 300`;
      });
    }

    $('broadcastForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        const res = await api('/api/broadcast', {
          method: 'POST',
          body: {
            targetMode: $('bcTargetMode').value,
            message: $('bcMessage').value,
          },
        });
        const box = $('bcResultInfo');
        box.classList.remove('hidden');
        const r = res.result || {};
        box.textContent = `${r.dryRun ? '[DRY-RUN]' : '[LIVE]'} Broadcast dispatched (target=${$('bcTargetMode').value})`;
        toast('Broadcast job completed');
      } catch (err) {
        toast(err.message, 'error');
      }
    });

    $('btnRefreshComms').addEventListener('click', () => loadCommsView().catch((e) => toast(e.message, 'error')));

    // Storage & Backups View
    $('btnCreateBackup').addEventListener('click', async () => {
      try {
        await api('/api/backups/create', { method: 'POST' });
        toast('SQLite snapshot created');
        await loadStorageView();
      } catch (err) {
        toast(err.message, 'error');
      }
    });

    $('btnWalCheckpoint').addEventListener('click', async () => {
      try {
        await api('/api/storage/checkpoint', { method: 'POST' });
        toast('SQLite WAL TRUNCATE checkpoint completed');
        await loadStorageView();
      } catch (err) {
        toast(err.message, 'error');
      }
    });

    // Audit View
    $('auditCategorySelect').addEventListener('change', () => loadAuditView().catch((e) => toast(e.message, 'error')));
    $('btnRefreshAudit').addEventListener('click', () => loadAuditView().catch((e) => toast(e.message, 'error')));

    const pruneBtn = $('btnPruneLogs');
    if (pruneBtn) {
      pruneBtn.addEventListener('click', async () => {
        try {
          const preview = await api('/api/logs/prune', { method: 'POST', body: { dryRun: true } });
          if (!preview.removableLogs && !preview.removableChain) {
            toast('Tidak ada log lama yang perlu dibersihkan.');
            return;
          }
          askConfirm(
            'Bersihkan Log Lama',
            `${preview.removableLogs} log dan ${preview.removableChain} entri rantai audit (lebih tua dari ${preview.days} hari) akan dihapus permanen. Rantai audit tetap bisa diverifikasi lewat anchor.`,
            async () => {
              const result = await api('/api/logs/prune', { method: 'POST', body: { dryRun: false } });
              toast(`Log dibersihkan: ${result.removedLogs} log, ${result.removedChain} rantai.`);
              await loadAuditView();
            }
          );
        } catch (e) {
          toast(e.message, 'error');
        }
      });
    }

    // ─── Watchdog & Weekly Report ───
    $('btnRefreshIncidents').addEventListener('click', () => loadIncidentsView().catch((e) => toast(e.message, 'error')));
    $('btnWatchdogTick').addEventListener('click', async () => {
      try {
        const res = await api('/api/minecraft/watchdog', { method: 'POST' });
        const kinds = (res.events || []).map((e) => e.kind).join(', ') || 'tidak ada perubahan';
        toast(`Probe selesai: ${kinds}`);
        await loadIncidentsView();
      } catch (err) {
        toast(err.message, 'error');
      }
    });

    $('incidentsTableBody').addEventListener('click', async (ev) => {
      const btn = ev.target.closest('.btn-resolve-incident');
      if (!btn) return;
      try {
        await api('/api/minecraft/incidents/resolve', { method: 'POST', body: { id: Number(btn.dataset.id) } });
        toast('Insiden ditandai selesai');
        await loadIncidentsView();
      } catch (err) {
        toast(err.message, 'error');
      }
    });

    $('btnSendWeekly').addEventListener('click', async () => {
      try {
        const res = await api('/api/report/weekly/send', { method: 'POST' });
        toast(`Raport dikirim ke ${res.delivered || 0} owner`);
        await loadWeeklyReport();
      } catch (err) {
        toast(err.message, 'error');
      }
    });

    // ─── Health, Statistik Command, Cloud Backup & Moderasi ───
    $('btnRunDoctor').addEventListener('click', async () => {
      try {
        const report = await loadDoctor();
        toast(report.healthy ? 'Sistem sehat: semua pemeriksaan lulus' : `Diagnostik: ${report.fail} gagal, ${report.warn} peringatan`);
      } catch (err) {
        toast(err.message, 'error');
      }
    });
    $('btnRefreshStats').addEventListener('click', () => loadCommandStats().catch((e) => toast(e.message, 'error')));
    $('btnCloudUpload').addEventListener('click', async () => {
      try {
        const res = await api('/api/backups/cloud/upload', { method: 'POST', body: {} });
        toast(res.simulated ? 'Upload disimulasikan (DRY_RUN)' : `Backup ${res.file} terunggah ke cloud`);
        await loadCloudBackup();
      } catch (err) {
        toast(err.message, 'error');
      }
    });
    $('btnRefreshModeration').addEventListener('click', () => loadModerationExtra().catch((e) => toast(e.message, 'error')));
    $('btnRefreshSeason').addEventListener('click', () => loadSeasonView().catch((e) => toast(e.message, 'error')));
    $('btnRefreshBcSchedule').addEventListener('click', () => loadBcScheduleView().catch((e) => toast(e.message, 'error')));
    $('btnRefreshGoals').addEventListener('click', () => loadGoalsView().catch((e) => toast(e.message, 'error')));
    $('btnRefreshStaff').addEventListener('click', () => loadStaffView().catch((e) => toast(e.message, 'error')));
    $('btnRefreshPosture').addEventListener('click', () =>
      loadSecurityPosture()
        .then((p) => p && toast(`Skor keamanan ${p.score}/100 (Grade ${p.grade}).`, 'success'))
        .catch((e) => toast(e.message, 'error'))
    );
    $('btnVerifyChain').addEventListener('click', async () => {
      try {
        const res = await api('/api/security/integrity/verify', { method: 'POST', body: { limit: 2000 } });
        const v = res.verification || {};
        toast(
          v.ok
            ? `Rantai audit utuh (${v.verified}/${v.checked} entri).`
            : `Rantai audit RUSAK di log #${v.brokenAt?.logId} (${v.reason}).`,
          v.ok ? 'success' : 'error'
        );
        await loadSecurityPosture();
      } catch (err) {
        toast(err.message, 'error');
      }
    });
    $('btnToggleLockdown').addEventListener('click', async () => {
      const active = Boolean(securityPosture?.lockdown?.active);
      try {
        const res = await api('/api/security/lockdown', {
          method: 'POST',
          body: active ? { active: false } : { active: true, minutes: 60, reason: 'Lockdown dari panel' },
        });
        toast(res.action === 'disabled' ? 'Lockdown dimatikan.' : 'Lockdown aktif — bot dibekukan.', 'success');
        await loadSecurityPosture();
      } catch (err) {
        toast(err.message, 'error');
      }
    });

    $('bcScheduleForm').addEventListener('submit', async (event) => {
      event.preventDefault();
      const msg = $('bcScheduleMsg');
      try {
        const created = await api('/api/broadcasts/schedule', {
          method: 'POST',
          body: {
            message: $('bcScheduleMessage').value.trim(),
            audience: $('bcScheduleAudience').value,
            minutesAhead: Number($('bcScheduleMinutes').value) || 15,
          },
        });
        msg.classList.remove('hidden');
        msg.textContent = `Broadcast #${created.broadcast.id} dijadwalkan pada ${formatTimeShort({ epoch: created.broadcast.scheduledAt })} WIB.`;
        $('bcScheduleMessage').value = '';
        await loadBcScheduleView();
      } catch (err) {
        msg.classList.remove('hidden');
        msg.textContent = err.message;
        toast(err.message, 'error');
      }
    });

    $('bcScheduleBody').addEventListener('click', async (event) => {
      const btn = event.target.closest('button[data-cancel-bc]');
      if (!btn) return;
      try {
        await api('/api/broadcasts/schedule/cancel', { method: 'POST', body: { id: Number(btn.dataset.cancelBc) } });
        toast('Broadcast dibatalkan.', 'success');
        await loadBcScheduleView();
      } catch (err) {
        toast(err.message, 'error');
      }
    });

    $('staffCreateForm').addEventListener('submit', async (event) => {
      event.preventDefault();
      const msg = $('staffMsg');
      try {
        const created = await api('/api/staff/create', {
          method: 'POST',
          body: {
            username: $('staffUsername').value.trim(),
            displayName: $('staffDisplayName').value.trim(),
            password: $('staffPassword').value,
            role: $('staffRole').value,
          },
        });
        msg.classList.remove('hidden');
        msg.textContent = `Staff ${created.username} ditambahkan sebagai ${created.role}.`;
        $('staffUsername').value = '';
        $('staffDisplayName').value = '';
        $('staffPassword').value = '';
        await loadStaffView();
      } catch (err) {
        msg.classList.remove('hidden');
        msg.textContent = err.message;
        toast(err.message, 'error');
      }
    });

    $('staffTableBody').addEventListener('click', async (event) => {
      const btn = event.target.closest('button[data-act]');
      if (!btn) return;
      try {
        if (btn.dataset.act === 'delete') {
          await api('/api/staff/delete', { method: 'POST', body: { username: btn.dataset.user } });
          toast(`Staff ${btn.dataset.user} dihapus.`, 'success');
        } else {
          await api('/api/staff/update', {
            method: 'POST',
            body: { username: btn.dataset.user, active: btn.dataset.active !== '1' },
          });
          toast(`Status ${btn.dataset.user} diperbarui.`, 'success');
        }
        await loadStaffView();
      } catch (err) {
        toast(err.message, 'error');
      }
    });

    $('staffTableBody').addEventListener('change', async (event) => {
      const sel = event.target.closest('select[data-role-user]');
      if (!sel) return;
      try {
        await api('/api/staff/update', { method: 'POST', body: { username: sel.dataset.roleUser, role: sel.value } });
        toast(`Role ${sel.dataset.roleUser} menjadi ${sel.value}.`, 'success');
        await loadStaffView();
      } catch (err) {
        toast(err.message, 'error');
        await loadStaffView();
      }
    });
    $('btnRefreshMarket').addEventListener('click', () => loadMarketView().catch((e) => toast(e.message, 'error')));
    $('btnRefreshAttendance').addEventListener('click', () => loadAttendanceView().catch((e) => toast(e.message, 'error')));
    $('btnRefreshToxic').addEventListener('click', () => loadToxicView().catch((e) => toast(e.message, 'error')));

    // ─── Security & 2FA ───
    $('btnRefreshSecurity').addEventListener('click', () => loadSecurityView().catch((e) => toast(e.message, 'error')));

    $('btnStart2fa').addEventListener('click', async () => {
      try {
        const res = await api('/api/security/2fa/setup', { method: 'POST' });
        $('twoFaSetupBox').classList.remove('hidden');
        $('twoFaSecret').textContent = res.manualKey || res.secret;
        toast('Scan secret di authenticator, lalu masukkan kodenya');
      } catch (err) {
        toast(err.message, 'error');
      }
    });

    $('twoFaEnableForm').addEventListener('submit', async (ev) => {
      ev.preventDefault();
      try {
        await api('/api/security/2fa/enable', { method: 'POST', body: { code: $('twoFaCodeInput').value.trim() } });
        $('twoFaCodeInput').value = '';
        toast('2FA aktif');
        await loadSecurityView();
      } catch (err) {
        toast(err.message, 'error');
      }
    });

    $('btnDisable2fa').addEventListener('click', async () => {
      const code = window.prompt('Masukkan kode 6 digit yang sedang berlaku untuk menonaktifkan 2FA:');
      if (!code) return;
      try {
        await api('/api/security/2fa/disable', { method: 'POST', body: { code: code.trim() } });
        toast('2FA dinonaktifkan');
        await loadSecurityView();
      } catch (err) {
        toast(err.message, 'error');
      }
    });

    $('btnLogoutAll').addEventListener('click', () => {
      askConfirm('Logout Semua Device', 'Semua sesi panel (termasuk perangkat ini) akan dicabut dan kamu harus login ulang.', async () => {
        try {
          await api('/api/security/logout-all', { method: 'POST' });
          saveToken('');
          showAuthGate();
          toast('Semua sesi dicabut');
        } catch (err) {
          toast(err.message, 'error');
        }
      });
    });

    $('sessionsTableBody').addEventListener('click', async (ev) => {
      const btn = ev.target.closest('.btn-revoke-session');
      if (!btn) return;
      try {
        await api('/api/security/sessions/revoke', { method: 'POST', body: { jti: btn.dataset.jti } });
        toast('Sesi dicabut');
        await loadSecurityView();
      } catch (err) {
        toast(err.message, 'error');
      }
    });

    // ─── Restore backup (storage) ───
    $('backupsTableBody').addEventListener('click', (ev) => {
      const btn = ev.target.closest('.btn-restore');
      if (!btn) return;
      const file = btn.dataset.backup;
      askConfirm('Restore Database', `Database aktif akan diganti dengan ${file}. Backup pengaman otomatis dibuat lebih dulu, lalu bot dimuat ulang.`, async () => {
        try {
          const res = await api('/api/backups/restore', {
            method: 'POST',
            body: { file, confirm: 'RESTORE' },
          });
          toast(res.simulated ? 'Restore disimulasikan (DRY-RUN)' : 'Restore berhasil, bot dimuat ulang…');
          await loadStorageView();
        } catch (err) {
          toast(err.message, 'error');
        }
      });
    });

    // VPS Host Control & Full Interactive PTY Terminal View
    const vpsExecForm = $('vpsExecForm');
    const vpsCmdInput = $('vpsCmdInput');
    if (vpsExecForm && vpsCmdInput) {
      vpsExecForm.addEventListener('submit', (e) => {
        e.preventDefault();
        const val = vpsCmdInput.value;
        vpsCmdInput.value = '';
        if (!isPtyConnected()) {
          connectPtyWebSocket(false);
          setTimeout(() => {
            sendPtyInput(`${val}\r`);
            state.vpsTerm?.focus();
          }, 320);
          return;
        }
        sendPtyInput(`${val}\r`);
        state.vpsTerm?.focus();
      });
    }

    document.querySelectorAll('[data-pty-seq]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const seq = PTY_SPECIAL_SEQUENCES[btn.dataset.ptySeq];
        if (!seq) return;
        if (!sendPtyInput(seq)) {
          toast('PTY disconnected. Clicking Reconnect PTY to open shell.', 'warn');
          connectPtyWebSocket(false);
          return;
        }
        state.vpsTerm?.focus();
      });
    });

    document.querySelectorAll('[data-vps-chip]').forEach((chip) => {
      chip.addEventListener('click', () => {
        const cmd = chip.dataset.vpsChip || '';
        if (!cmd) return;
        if (!sendPtyInput(`${cmd}\r`)) {
          connectPtyWebSocket(false);
          setTimeout(() => sendPtyInput(`${cmd}\r`), 260);
          return;
        }
        state.vpsTerm?.focus();
      });
    });

    $('btnVpsExpand')?.addEventListener('click', () => {
      const card = $('vpsTerminalCard');
      if (!card) return;
      state.vpsTallMode = !state.vpsTallMode;
      card.classList.toggle('tall', state.vpsTallMode);
      $('btnVpsExpand').textContent = state.vpsTallMode ? 'Compact View' : 'Tall View';
      requestAnimationFrame(fitVpsPty);
      setTimeout(() => requestAnimationFrame(fitVpsPty), 255);
      state.vpsTerm?.focus();
    });

    $('btnVpsReconnect')?.addEventListener('click', () => {
      connectPtyWebSocket(true);
      toast('Interactive PTY session respawned');
    });

    $('btnVpsClear')?.addEventListener('click', () => {
      if (state.vpsTerm) {
        state.vpsTerm.clear();
        sendPtyInput('\x0c');
        state.vpsTerm.focus();
      }
    });

    $('btnVpsRefresh')?.addEventListener('click', () =>
      loadVpsView(false)
        .then(() => toast('VPS host telemetry refreshed'))
        .catch((e) => toast(e.message, 'error'))
    );

    $('btnVpsCheckPublicIp')?.addEventListener('click', async () => {
      try {
        const vps = await loadVpsView(true);
        if (vps?.network?.publicIp) {
          toast(`Public IP: ${vps.network.publicIp}`);
        } else {
          toast('Public IP lookup unavailable in offline/dry-run mode', 'warn');
        }
      } catch (err) {
        toast(err.message, 'error');
      }
    });

    $('btnVpsRefreshProcs')?.addEventListener('click', () =>
      loadVpsView(false).catch((e) => toast(e.message, 'error'))
    );

    $('vpsProcSearchInput')?.addEventListener('input', (e) => {
      state.vpsProcFilter = e.target.value || '';
      renderVpsProcesses();
    });

    // Confirmation Modal
    $('btnConfirmCancel').addEventListener('click', () => {
      state.confirmCallback = null;
      $('confirmModalBackdrop').classList.add('hidden');
    });

    $('btnConfirmProceed').addEventListener('click', async () => {
      const fn = state.confirmCallback;
      state.confirmCallback = null;
      $('confirmModalBackdrop').classList.add('hidden');
      if (typeof fn === 'function') {
        try {
          await fn();
        } catch (err) {
          toast(err.message, 'error');
        }
      }
    });
  }

  document.addEventListener('DOMContentLoaded', () => {
    bindEvents();
    checkSessionAndBoot();
  });
})();
