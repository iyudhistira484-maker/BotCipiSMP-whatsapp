/**
 * Smoke Test Terpadu (Fase 1 + Fase 2 + Fase 3)
 * Memverifikasi seluruh modul inti tanpa memerlukan koneksi WhatsApp aktif.
 */
const assert = require('assert');
const fs = require('fs');
const net = require('net');
const path = require('path');

process.env.SESSION_DIR = '/tmp/cipismp-smoke/session';
process.env.DB_PATH = '/tmp/cipismp-smoke/bot.db';
process.env.BACKUP_DIR = '/tmp/cipismp-smoke/backups';
process.env.OWNER_NUMBERS = '6281234567890';
process.env.CIPI_DISABLE_YTDLP = '1';

const config = require('../config');
const {
  smallcaps,
  renderBox,
  formatSuccess,
  formatWarning,
  formatError,
  keep,
  mono,
} = require('../lib/smallcaps');
const {
  initDatabase,
  getDriverName,
  ensureUser,
  ensureGroup,
  getPremiumStatus,
  getUserProfile,
  addXp,
  addAuditLog,
  closeDatabase,
  getDb,
} = require('../lib/database');
const {
  getDailyLimitStatus,
  consumeDailyLimit,
} = require('../lib/limits');
const { createBackup } = require('../lib/backup');
const {
  renderMenuCard,
  renderProfileCard,
  renderStatusCard,
  renderWelcomeLeaveCard,
  renderLeaderboardCard,
  renderServerCard,
  renderGachaCard,
  renderPetCard,
  renderTebakGambarCard,
} = require('../lib/card');
const {
  sendButtons,
  extractButtonResponse,
} = require('../lib/buttons');
const {
  addBalance,
  getEconomy,
  claimDaily,
  claimWeekly,
  doWork,
  transferCoins,
  getLeaderboardData,
} = require('../lib/economy');
const {
  performGachaPull,
  redeemCharacterWithShards,
  getUserGachaSummary,
  adoptPet,
  feedPet,
  playWithPet,
  restPet,
  renamePet,
  buyOrEquipShopItem,
  setUserBirthday,
  listUpcomingBirthdays,
  runDailyBirthdayCheck,
  startQuizSession,
  startTebakGambarSession,
  checkGameAnswer,
  forfeitActiveGameSession,
  drawDailyFortune,
  getRandomAnimeQuote,
  playRockPaperScissors,
  spinKawaiiSlot,
  stopKawaiiSchedulers,
} = require('../lib/kawaii');
const {
  banUser,
  unbanUser,
  listBannedUsers,
  getBotOperationalState,
  setBotAccessMode,
  setMaintenanceState,
  grantPremium,
  revokePremium,
  listActivePremiumUsers,
  getSystemDiagnostics,
  getRecentAuditLogs,
  triggerGracefulBotRestart,
  redactSecrets,
  executeControlledEval,
} = require('../lib/owner-manager');
const { getWibParts } = require('../lib/logger');
const {
  getMilestoneTitle,
} = require('../lib/leveling');
const {
  detectDisallowedLink,
  detectSpamBurst,
  computeAccurateGroupMemberCount,
} = require('../lib/group-guard');
const {
  imageToSticker,
  stickerToImage,
} = require('../lib/sticker');
const {
  validatePublicUrl,
  runWithApiFallback,
  fetchMinecraftServerStatus,
  askAiAssistant,
  fetchTikTokMedia,
  fetchInstagramMedia,
  fetchYouTubeMedia,
  fetchRandomAnimeImage,
} = require('../lib/api');
const {
  sanitizeMinecraftText,
  buildTellrawBroadcastCommand,
  buildBridgeTellrawCommand,
  validateWhitelistedConsoleCommand,
  startPteroConsoleStream,
  stopPteroConsoleStream,
  sendRconCommand,
  sendMinecraftBroadcast,
} = require('../lib/ptero');
const {
  sanitizeDiscordText,
  sendDiscordWebhookBroadcast,
} = require('../lib/discord');
const {
  setWaGroupBridgeState,
  isWaGroupBridged,
  buildBridgePrivacyNotice,
  extractWhatsAppReplyContext,
  relayFromWhatsApp,
  relayFromDiscord,
  handleMinecraftConsoleLine,
  handleServerStatusTransition,
  initiateAccountLink,
  verifyAccountFromWhisperPin,
  getLinkedAccountDetails,
  unlinkAccount,
  redeemCoinsForMcReward,
  stopBridgeServices,
} = require('../lib/bridge');
const {
  parseEventScheduleInput,
  createGiveaway,
  joinGiveaway,
  finishGiveaway,
  rerollGiveaway,
  createScheduledEvent,
  deleteScheduledEvent,
  fireScheduledEvent,
  createSupportTicket,
  closeSupportTicket,
  replySupportTicket,
  handleDiscordTicketIncoming,
  ensureUserDailyQuests,
  recordQuestProgress,
  claimDailyQuestRewards,
  getServerLeaderboardData,
  stopCommunitySchedulers,
} = require('../lib/scheduler');
const {
  sanitizeBroadcastInput,
  initiateBroadcastFlow,
  consumePendingConfirmation,
  cancelPendingConfirmation,
  checkBroadcastCooldown,
  resetBroadcastCooldownForTest,
} = require('../lib/broadcast');
const { loadCommands, handleIncomingMessage, commands } = require('../index');

async function run() {
  console.log('╭─❖ Smoke Test Terpadu Bot CipiSMP (Fase 1 s/d Fase 7 Lengkap) ❖');

  // Bersihkan direktori uji sementara & arahkan path DB/Backup ke sandbox uji
  fs.rmSync('/tmp/cipismp-smoke', { recursive: true, force: true });
  config.paths.databaseDir = '/tmp/cipismp-smoke/db';
  config.paths.databaseFile = '/tmp/cipismp-smoke/db/cipismp.db';
  config.paths.backupsDir = '/tmp/cipismp-smoke/backups';

  // 1. Uji Smallcaps & Formatter
  const sample = smallcaps(
    `Halo @6281234567890 ketik ${mono('.menu')} atau klik https://cipismp.my.id buat ${keep('.Steve_BE')} 123!`
  );
  assert(sample.includes('ʜᴀʟᴏ'), 'Huruf biasa harus berubah menjadi smallcaps');
  assert(sample.includes('@6281234567890'), '@mention tidak boleh rusak');
  assert(sample.includes('`.menu`'), 'Command monospace tidak boleh berubah');
  assert(sample.includes('https://cipismp.my.id'), 'URL tidak boleh berubah');
  assert(sample.includes('.Steve_BE'), 'Username yang di-keep tidak boleh berubah');
  assert(sample.includes('123'), 'Angka tidak boleh berubah');
  const box = renderBox('Menu Uji', ['✦ Harga : 1.500 Koin', '◦ Ketik .menu untuk bantuan'], { footer: config.footer });
  assert(box.includes('🌸 *ᴍᴇɴᴜ ᴜᴊɪ*') && box.includes('───────────────'), 'Box frame baru wajib rapi & minimalis');
  assert(!box.includes('\n│ '), 'Box baru tidak boleh memakai garis samping │ yang patah di layar HP');
  const warnBox = formatWarning('Saldo Tidak Cukup', ['✦ Harga : 1.500 Sakura Coin']);
  assert(warnBox.includes('⚠️ *sᴀʟᴅᴏ ᴛɪᴅᴀᴋ ᴄᴜᴋᴜᴘ*'), 'formatWarning wajib tersedia dan jelas');
  console.log('│ ✅ [1/30] Smallcaps & Box Formatter lulus');

  // 2. Uji Database SQLite & Schema Lengkap 14 Tabel
  await initDatabase();
  const driver = getDriverName();
  const tables = getDb()
    .all("SELECT name FROM sqlite_master WHERE type = 'table'")
    .map((r) => r.name);
  const expectedTables = [
    'users', 'groups', 'economy', 'inventory', 'gacha', 'pets', 'tickets',
    'giveaways', 'events', 'links', 'settings', 'premium', 'quests', 'logs',
  ];
  for (const tbl of expectedTables) {
    assert(tables.includes(tbl), `Tabel wajib "${tbl}" belum dibuat`);
  }

  const testJid = '6281234567890@s.whatsapp.net';
  const secondJid = '6289876543210@s.whatsapp.net';
  const groupJid = '120363099999999999@g.us';
  ensureUser(testJid, 'Yudhis');
  ensureUser(secondJid, 'SakuraChan');
  const gInfo = ensureGroup(groupJid, 'CipiSMP Official');
  assert.strictEqual(gInfo.welcome_enabled, 1);

  const summary = getUserProfile(testJid);
  assert.strictEqual(summary.balance, config.economy.startingBalance);
  addAuditLog({ category: 'smoke_test', actorJid: testJid, action: 'init_ok' });
  console.log(`│ ✅ [2/30] Database SQLite (${driver}) & 14 tabel lulus`);

  // 3. Uji Limit Harian WIB & Tier Premium
  let lim = getDailyLimitStatus(secondJid, 'ai');
  assert.strictEqual(lim.max, config.limits.free.ai);
  consumeDailyLimit(secondJid, 'ai', 1);
  lim = getDailyLimitStatus(secondJid, 'ai');
  assert.strictEqual(lim.used, 1);

  getDb().run(
    `INSERT OR REPLACE INTO premium (jid, tier, expires_at, granted_by, note, active, created_at, updated_at)
     VALUES (?, 'Sakura VIP', ?, ?, 'Test VIP', 1, ?, ?)`,
    [secondJid, Date.now() + 7 * 86400 * 1000, testJid, Date.now(), Date.now()]
  );
  assert.strictEqual(getPremiumStatus(secondJid).isPremium, true);
  lim = getDailyLimitStatus(secondJid, 'ai');
  assert.strictEqual(lim.max, config.limits.premium.ai);
  console.log('│ ✅ [3/30] Sistem Limit Harian WIB & Premium lulus');

  // 4. Uji Ekonomi (Daily, Weekly, Kerja, Transfer & Leaderboard)
  const daily1 = claimDaily(testJid, 'Yudhis');
  assert.strictEqual(daily1.ok, true);
  assert.strictEqual(claimDaily(testJid, 'Yudhis').ok, false);
  assert.strictEqual(claimWeekly(testJid, 'Yudhis').ok, true);
  assert.strictEqual(doWork(testJid, 'Yudhis').ok, true);

  const txOk = transferCoins(testJid, secondJid, 500);
  assert.strictEqual(txOk.ok, true);
  assert.strictEqual(getEconomy(secondJid).balance, config.economy.startingBalance + 500);
  const lbSaldo = getLeaderboardData('saldo', testJid, 5);
  assert(lbSaldo.rows.length >= 2);
  console.log('│ ✅ [4/30] Ekonomi (Daily, Weekly, Kerja, Transfer) lulus');

  // 5. Uji Auto-XP Leveling
  const xpUp = addXp(testJid, 350);
  assert(xpUp.leveledUp && xpUp.newLevel >= 2);
  assert(getMilestoneTitle(xpUp.newLevel).length > 0);
  console.log('│ ✅ [5/30] Sistem Auto-XP & Leveling lulus');

  // 6. Uji Moderasi Grup (Antilink & Antispam)
  const linkCheck = await detectDisallowedLink(
    null,
    groupJid,
    'Yuk join grup lain https://chat.whatsapp.com/AbCdEfGhIjKlMnOpQrStUv',
    false
  );
  assert(linkCheck !== null, 'Link grup WA asing harus terdeteksi antilink');
  let spamFlag = null;
  for (let i = 0; i < 8; i += 1) {
    spamFlag = detectSpamBurst(groupJid, secondJid, 'spam pesan berulang');
  }
  assert(spamFlag !== null);
  console.log('│ ✅ [6/30] Sistem Moderasi Grup lulus');

  // 7. Uji Stiker EXIF & Konversi Gambar (.sticker & .toimg)
  const mascotBuf = fs.readFileSync(path.join(config.paths.assetsDir, 'mascot.png'));
  const webpSticker = await imageToSticker(mascotBuf, {
    packName: 'CipiSMP Pack',
    authorName: 'Sakura Bot',
  });
  assert.strictEqual(webpSticker.subarray(0, 4).toString('ascii'), 'RIFF');
  const WebP = require('node-webpmux');
  const webpImg = new WebP.Image();
  await webpImg.load(webpSticker);
  const exifJsonStr = webpImg.exif.subarray(22).toString('utf8');
  assert(exifJsonStr.includes('CipiSMP Pack'));
  const backToPng = await stickerToImage(webpSticker);
  assert(backToPng[0] === 0x89 && backToPng[1] === 0x50);
  console.log('│ ✅ [7/30] Konversi Stiker WebP + EXIF & .toimg lulus');

  // 8. Uji Canvas Renderer Fase 1 + 2 + 3 (termasuk renderServerCard Java + Bedrock)
  const backend = '@napi-rs/canvas';
  const menuCard = await renderMenuCard({
    userName: 'Yudhis',
    level: summary.level,
    xp: summary.xp,
    xpNeeded: summary.xpNeeded,
    balance: summary.balance,
    isPremium: true,
    uptimeText: '2j 15m',
    categoryCount: 7,
    commandCount: 38,
  });
  const profileCard = await renderProfileCard({
    profile: summary,
    aiLimitText: '15/15',
    dlLimitText: '20/20',
  });
  const statusCard = await renderStatusCard({
    pingMs: 28,
    uptimeText: '2j 15m',
    ramUsedMb: 145,
    ramTotalMb: 4096,
    totalUsers: 2,
    totalGroups: 1,
    dbDriver: driver,
    canvasEngine: backend,
  });
  const welcomeCard = await renderWelcomeLeaveCard({
    mode: 'welcome',
    userName: 'SakuraChan',
    groupName: 'CipiSMP Official',
    memberCount: 128,
  });
  const lbCard = await renderLeaderboardCard({
    mode: 'saldo',
    rows: lbSaldo.rows,
  });
  const serverOnlineCard = await renderServerCard({
    online: true,
    host: 'play.cipismp.my.id',
    javaPort: 25565,
    bedrockPort: 19132,
    version: 'Paper 1.21.4 (Geyser)',
    motd: '✿ CipiSMP Season 3 — Dunia Survival Kawaii & Hangat! ✿',
    playersOnline: 24,
    playersMax: 60,
    playerSample: ['Yudhis', '.Sakura_BE', 'KawaiiNeko', '.RizkyPocket', 'MochiCraft', 'NanaChan'],
    iconBuffer: mascotBuf,
  });
  const serverOfflineCard = await renderServerCard({
    online: false,
    host: 'play.cipismp.my.id',
    javaPort: 25565,
    bedrockPort: 19132,
    version: '-',
    motd: 'Server sedang maintenance terjadwal ♡',
    playersOnline: 0,
    playersMax: 60,
    playerSample: [],
  });

  for (const [label, buf] of [
    ['Menu', menuCard],
    ['Profil', profileCard],
    ['Status', statusCard],
    ['Welcome', welcomeCard],
    ['Leaderboard', lbCard],
    ['ServerOnline', serverOnlineCard],
    ['ServerOffline', serverOfflineCard],
  ]) {
    assert(Buffer.isBuffer(buf) && buf.length > 5000, `Kartu ${label} tidak valid`);
    assert(buf[0] === 0xff && buf[1] === 0xd8, `Kartu ${label} harus berformat JPEG`);
  }
  console.log(`│ ✅ [8/30] Canvas Card Engine (${backend}) 7 tipe kartu lulus`);

  // 9. Uji Validasi Keamanan URL Anti-SSRF & Fallback Antar API (lib/api.js)
  assert.strictEqual(validatePublicUrl('http://127.0.0.1:8080/secret').valid, false);
  assert.strictEqual(validatePublicUrl('http://192.168.1.10/admin').valid, false);
  assert.strictEqual(validatePublicUrl('http://localhost/api').valid, false);
  assert.strictEqual(
    validatePublicUrl('https://vt.tiktok.com/ZSY12345/', [/(^|\.)tiktok\.com$/i]).valid,
    true
  );
  assert.strictEqual(
    validatePublicUrl('https://evil.example.com/ZSY12345/', [/(^|\.)tiktok\.com$/i]).valid,
    false
  );

  let attempts = 0;
  const chainRes = await runWithApiFallback('TEST_CHAIN', [
    {
      name: 'PrimaryBroken',
      fn: async () => {
        attempts += 1;
        throw new Error('502 Bad Gateway');
      },
    },
    {
      name: 'SecondaryHealthy',
      fn: async () => {
        attempts += 1;
        return { hello: 'sakura' };
      },
    },
  ]);
  assert.strictEqual(chainRes.ok, true);
  assert.strictEqual(chainRes.provider, 'SecondaryHealthy');
  assert.strictEqual(attempts, 2);
  console.log('│ ✅ [9/30] Anti-SSRF Validator & Multi-API Fallback Engine lulus');

  // 10. Uji Mocked API Eksternal (.server, .ai, .tiktok, .ig, .yt, .anime)
  const originalFetch = global.fetch;
  try {
    const tinyIconBase64 = `data:image/png;base64,${mascotBuf.toString('base64')}`;
    global.fetch = async (url) => {
      const u = String(url);
      // Simulasikan provider pertama mcsrvstat gagal 503 -> otomatis pindah ke mcstatus.io!
      if (u.includes('api.mcsrvstat.us/3/')) {
        return new Response('Service Unavailable', { status: 503 });
      }
      if (u.includes('api.mcstatus.io/v2/status/java/')) {
        return new Response(
          JSON.stringify({
            online: true,
            version: { name_clean: 'Paper 1.21.4' },
            motd: { clean: '§d✿ CipiSMP Survival ✿' },
            players: {
              online: 12,
              max: 50,
              list: [{ name_clean: 'Yudhis' }, { name_clean: '.BedrockGamer' }],
            },
            icon: tinyIconBase64,
          }),
          { status: 200 }
        );
      }
      if (u.includes('generativelanguage.googleapis.com')) {
        return new Response(
          JSON.stringify({
            candidates: [
              { content: { parts: [{ text: 'Halo kak! Bikin iron farm gampang banget kok ♡' }] } },
            ],
          }),
          { status: 200 }
        );
      }
      // Simulasikan TikWM gagal -> otomatis jatuh ke TiklyDown!
      if (u.includes('tikwm.com')) {
        return new Response(JSON.stringify({ code: -1, msg: 'rate limit' }), { status: 200 });
      }
      if (u.includes('tiklydown.eu.org')) {
        return new Response(
          JSON.stringify({
            title: 'Build Rumah Sakura Minecraft',
            author: { name: 'CipiBuilder' },
            video: { noWatermark: 'https://cdn.example.com/video.mp4' },
          }),
          { status: 200 }
        );
      }
      if (u.includes('ryzendesu.vip/api/downloader/igdl')) {
        return new Response(
          JSON.stringify({
            data: [{ url: 'https://cdn.example.com/reel.mp4', type: 'video' }],
          }),
          { status: 200 }
        );
      }
      if (u.includes('ryzendesu.vip/api/downloader/ytmp3')) {
        return new Response(
          JSON.stringify({
            title: 'OST Minecraft Sweden Kawaii Remix',
            url: 'https://cdn.example.com/song.mp3',
          }),
          { status: 200 }
        );
      }
      // Simulasikan waifu.pics gagal -> otomatis jatuh ke nekos.best!
      if (u.includes('api.waifu.pics')) {
        return new Response('Timeout', { status: 504 });
      }
      if (u.includes('nekos.best/api/v2/neko')) {
        return new Response(
          JSON.stringify({
            results: [{ url: 'https://cdn.example.com/neko.png', artist_name: 'SakuraArt' }],
          }),
          { status: 200 }
        );
      }
      if (u.includes('cdn.example.com/neko.png')) {
        return new Response(mascotBuf, {
          status: 200,
          headers: { 'content-type': 'image/png' },
        });
      }
      return new Response('{}', { status: 404 });
    };

    const mcStat = await fetchMinecraftServerStatus('play.cipismp.my.id', 25565);
    assert.strictEqual(mcStat.ok, true);
    assert.strictEqual(mcStat.sourceApi, 'mcstatus.io (v2)');
    assert.strictEqual(mcStat.playersOnline, 12);
    assert(Buffer.isBuffer(mcStat.iconBuffer));

    const prevKey = config.ai.apiKey;
    config.ai.apiKey = 'test-dummy-key';
    const aiReply = await askAiAssistant('Cara bikin iron farm?', 'Yudhis');
    config.ai.apiKey = prevKey;
    assert.strictEqual(aiReply.ok, true);
    assert(aiReply.answer.includes('iron farm'));

    const ttRes = await fetchTikTokMedia('https://vt.tiktok.com/ZSY12345/');
    assert.strictEqual(ttRes.ok, true);
    assert.strictEqual(ttRes.provider, 'TiklyDown');

    const igRes = await fetchInstagramMedia('https://www.instagram.com/reel/C12345/');
    assert.strictEqual(igRes.ok, true);
    assert.strictEqual(igRes.provider, 'RyzenDesu-IG');

    const ytRes = await fetchYouTubeMedia('https://youtu.be/dQw4w9WgXcQ', 'mp3');
    assert.strictEqual(ytRes.ok, true);
    assert.strictEqual(ytRes.type, 'audio');

    const animeRes = await fetchRandomAnimeImage('neko');
    assert.strictEqual(animeRes.ok, true);
    assert.strictEqual(animeRes.provider, 'nekos.best');
    assert(Buffer.isBuffer(animeRes.buffer));
  } finally {
    global.fetch = originalFetch;
  }
  console.log('│ ✅ [10/30] Integrasi mcsrvstat, AI, Downloader (TT/IG/YT) & Anime lulus');

  // 11. Uji Sanitasi Minecraft & Protokol TCP Source RCON Murni (lib/ptero.js)
  const dirtyMc = '/op EvilPlayer\n§4Hack @e @a Halo semuanya!';
  const cleanMc = sanitizeMinecraftText(dirtyMc);
  assert(!cleanMc.startsWith('/'), 'Slash di awal harus dihapus untuk mencegah injeksi command');
  assert(!cleanMc.includes('\n'), 'Newline harus dihapus');
  assert(!cleanMc.includes('§4'), 'Formatting code § harus dihapus');
  assert(!/@[ea]\b/.test(cleanMc), 'Selector @e/@a harus dinetralkan');
  const tellrawCmd = buildTellrawBroadcastCommand(cleanMc);
  assert(
    tellrawCmd.startsWith('tellraw @a {"text":"","extra":['),
    'Tellraw wajib memakai compound homogen yang valid di MC 1.8 s/d 1.21.5+ SNBT'
  );

  // Jalankan server TCP RCON tiruan lokal untuk menguji klien RCON murni
  let receivedRconCmd = '';
  const mockRconServer = net.createServer((socket) => {
    socket.on('data', (buf) => {
      const id = buf.readInt32LE(4);
      const type = buf.readInt32LE(8);
      const body = buf.subarray(12, buf.length - 2).toString('utf8');

      const sendPkt = (resId, resType, resBody) => {
        const b = Buffer.from(resBody, 'utf8');
        const len = 4 + 4 + b.length + 2;
        const p = Buffer.alloc(4 + len);
        p.writeInt32LE(len, 0);
        p.writeInt32LE(resId, 4);
        p.writeInt32LE(resType, 8);
        b.copy(p, 12);
        p.writeInt16LE(0, 12 + b.length);
        socket.write(p);
      };

      if (type === 3) {
        sendPkt(body === 'secret-rcon' ? id : -1, 2, '');
      } else if (type === 2) {
        receivedRconCmd = body;
        sendPkt(id, 0, 'Broadcast sent');
      }
    });
  });

  await new Promise((resolve) => mockRconServer.listen(0, '127.0.0.1', resolve));
  const rconPort = mockRconServer.address().port;
  const oldRcon = { ...config.rcon };
  try {
    config.rcon.host = '127.0.0.1';
    config.rcon.port = rconPort;
    config.rcon.password = 'secret-rcon';

    const rconDirect = await sendRconCommand('say Halo dari RCON');
    assert.strictEqual(rconDirect.ok, true);
    assert.strictEqual(receivedRconCmd, 'say Halo dari RCON');

    // Karena Pterodactyl belum diisi, sendMinecraftBroadcast otomatis fallback ke RCON dengan perintah say!
    const mcBc = await sendMinecraftBroadcast('Event dimulai 10 menit lagi!');
    assert.strictEqual(mcBc.ok, true);
    assert.strictEqual(mcBc.via, 'RCON (say)');
    assert(receivedRconCmd.startsWith('say [CipiSMP]'));
  } finally {
    Object.assign(config.rcon, oldRcon);
    mockRconServer.close();
  }
  console.log('│ ✅ [11/30] Sanitasi Minecraft & Fallback TCP Source RCON lulus');

  // 12. Uji Sanitasi Discord & Webhook Embed Pink + Thumbnail Anime (lib/discord.js)
  const cleanDc = sanitizeDiscordText('Halo @everyone dan @here juga <@&99887766>!');
  assert(!cleanDc.includes('@everyone'), '@everyone wajib dinetralkan');
  assert(!cleanDc.includes('@here'), '@here wajib dinetralkan');
  assert(!cleanDc.includes('<@&99887766>'), 'Role mention wajib dinetralkan');

  const oldWebhook = config.discord.webhookUrl;
  let webhookMultipartCaptured = false;
  try {
    config.discord.webhookUrl = 'https://discord.com/api/webhooks/123456789/abcdefg';
    global.fetch = async (_url, opts) => {
      if (opts?.body && typeof opts.body.get === 'function') {
        const jsonPart = JSON.parse(opts.body.get('payload_json'));
        if (
          jsonPart.embeds?.[0]?.color === 0xff5c97 &&
          jsonPart.embeds?.[0]?.thumbnail?.url === 'attachment://mascot.png'
        ) {
          webhookMultipartCaptured = true;
        }
      }
      return new Response(JSON.stringify({ id: '1' }), { status: 200 });
    };

    const dcRes = await sendDiscordWebhookBroadcast({
      message: 'Maintenance selesai, ayo login semuanya! @everyone',
      senderLabel: 'Yudhis',
    });
    assert.strictEqual(dcRes.ok, true);
    assert.strictEqual(webhookMultipartCaptured, true);
  } finally {
    config.discord.webhookUrl = oldWebhook;
    global.fetch = originalFetch;
  }
  console.log('│ ✅ [12/30] Discord Webhook (Embed Pink + Thumbnail Lokal + Anti-@everyone) lulus');

  // 13. Uji Alur Broadcast Owner (.bcall + Preview + .batal + .ya + Cooldown 60d + Audit Log + DRY_RUN)
  resetBroadcastCooldownForTest();
  assert.strictEqual(sanitizeBroadcastInput('A'.repeat(301)).valid, false);

  const sentPayloads = [];
  const prevButtonsMode = config.useButtons;
  const prevDryRun = config.dryRun;
  config.useButtons = false;
  config.dryRun = true;

  const mockSock = {
    sendMessage: async (jid, content) => {
      sentPayloads.push({ jid, content });
      return { key: { id: `MSG_${sentPayloads.length}` } };
    },
    groupFetchAllParticipating: async () => ({
      [groupJid]: { id: groupJid, subject: 'CipiSMP Official' },
    }),
  };

  const makeOwnerCtx = (commandName, text) => ({
    sock: mockSock,
    msg: { key: { id: 'M1', remoteJid: testJid } },
    chatJid: testJid,
    senderJid: testJid,
    pushName: 'OwnerYudhis',
    commandName,
    text,
    args: text ? text.split(/\s+/) : [],
    reply: async (t) => mockSock.sendMessage(testJid, { text: t }),
  });

  // Uji preview lalu dibatalkan dengan .batal
  await initiateBroadcastFlow(makeOwnerCtx('bcall', 'Tes batal dulu'), 'all');
  assert(sentPayloads.at(-1).content.text.includes('ᴘʀᴇᴠɪᴇᴡ & ᴋᴏɴꜰɪʀᴍᴀsɪ ʙʀᴏᴀᴅᴄᴀsᴛ'));
  const cancelled = cancelPendingConfirmation(testJid);
  assert(cancelled !== null);
  assert.strictEqual(consumePendingConfirmation(testJid), null);

  // Uji preview lalu dikonfirmasi dengan .ya (dalam mode DRY_RUN)
  await initiateBroadcastFlow(
    makeOwnerCtx('bcall', 'Event malam minggu dimulai pukul 19:30 WIB!'),
    'all'
  );
  const yaCmd = require('../commands/owner/ya');
  await yaCmd.execute(makeOwnerCtx('ya', ''));

  const lastReport = sentPayloads.at(-1).content.text;
  assert(lastReport.includes('ʟᴀᴘᴏʀᴀɴ ʜᴀsɪʟ ʙʀᴏᴀᴅᴄᴀsᴛ'), 'Laporan per tujuan harus dikirim');
  assert(
    lastReport.includes('ᴡʜᴀᴛsᴀᴘᴘ') &&
      lastReport.includes('ᴍɪɴᴇᴄʀᴀꜰᴛ') &&
      lastReport.includes('ᴅɪsᴄᴏʀᴅ'),
    'Laporan harus memuat status WhatsApp, Minecraft, dan Discord'
  );

  // Pastikan cooldown 60 detik langsung aktif setelah eksekusi
  assert.strictEqual(checkBroadcastCooldown().allowed, false);

  // Pastikan pengirim dan detail tercatat di tabel audit logs
  const bcLog = getDb().get(
    "SELECT * FROM logs WHERE category = 'broadcast' ORDER BY id DESC LIMIT 1"
  );
  assert(bcLog && bcLog.actor_jid === testJid, 'Log pengirim broadcast harus tercatat');

  config.useButtons = prevButtonsMode;
  config.dryRun = prevDryRun;
  resetBroadcastCooldownForTest();
  console.log('│ ✅ [13/30] Alur Broadcast Multi-Platform (.bcall/.ya/.batal/Cooldown/Audit/DryRun) lulus');

  // 14. Uji Tautan Akun WA <-> Minecraft Java & Geyser Bedrock (.link, .unlink, .akun, .tukar)
  // A. Tautan Java Edition + Verifikasi Otomatis lewat Baris Chat Console Minecraft
  const javaLinkReq = await initiateAccountLink(testJid, 'YudhisCraft');
  assert.strictEqual(javaLinkReq.ok, true);
  assert.strictEqual(javaLinkReq.isBedrock, false);
  await handleMinecraftConsoleLine(
    `[15:10:01 INFO]: <YudhisCraft> Halo aku mau verifikasi ${javaLinkReq.publicChatCode}`
  );
  const javaDetails = getLinkedAccountDetails(testJid);
  assert.strictEqual(javaDetails.status, 'verified');
  assert.strictEqual(javaDetails.mcUsername, 'YudhisCraft');

  // Cegah user lain mengklaim username yang sudah terverifikasi
  const hijackAttempt = await initiateAccountLink(secondJid, 'yudhiscraft');
  assert.strictEqual(hijackAttempt.ok, false);
  assert.strictEqual(hijackAttempt.reason, 'username_taken');

  // B. Tautan Geyser Bedrock dengan spasi & awalan "." + Verifikasi lewat PIN Bisikan (/tell)
  const bedrockLinkReq = await initiateAccountLink(secondJid, 'Sakura Gamer', 'bedrock');
  assert.strictEqual(bedrockLinkReq.ok, true);
  assert.strictEqual(bedrockLinkReq.isBedrock, true);
  assert.strictEqual(bedrockLinkReq.mcUsername, '.Sakura Gamer');

  const rawPendingRow = getDb().get('SELECT verify_code FROM links WHERE jid = ?', [secondJid]);
  const whisperedPin = rawPendingRow.verify_code.split('|')[1];
  const pinVerif = verifyAccountFromWhisperPin(secondJid, whisperedPin);
  assert.strictEqual(pinVerif.ok, true);
  assert.strictEqual(pinVerif.isBedrock, true);

  // C. Uji Penukaran Poin .tukar (Refund otomatis saat server mati, dan sukses saat DRY_RUN / RCON aktif)
  const walletBeforeFail = getEconomy(secondJid).balance;
  config.dryRun = false;
  const failRedeem = await redeemCoinsForMcReward(secondJid, 'roti_kit');
  assert.strictEqual(failRedeem.ok, false);
  assert.strictEqual(failRedeem.reason, 'delivery_failed');
  assert.strictEqual(
    getEconomy(secondJid).balance,
    walletBeforeFail,
    'Koin wajib di-refund 100% bila pengiriman ke server gagal!'
  );

  config.dryRun = true;
  const okRedeem = await redeemCoinsForMcReward(secondJid, 'roti_kit');
  assert.strictEqual(okRedeem.ok, true);
  assert.strictEqual(okRedeem.remainingDaily, config.minecraft.dailyRewardLimit - 1);
  config.dryRun = prevDryRun;

  // D. Uji .unlink
  const unlinked = unlinkAccount(testJid);
  assert.strictEqual(unlinked.ok, true);
  assert.strictEqual(getLinkedAccountDetails(testJid), null);
  console.log('│ ✅ [14/30] Tautan Akun Java & Geyser Bedrock (.link/.unlink/.akun/.tukar + Auto-Refund) lulus');

  // 15. Uji Jembatan Komunitas 2 Arah (WA <-> MC <-> Discord), Join/Leave Playtime & Privasi
  setWaGroupBridgeState(groupJid, true);
  assert.strictEqual(isWaGroupBridged(groupJid), true);
  const privacyNotice = buildBridgePrivacyNotice();
  assert(
    privacyNotice.includes('ᴘʀɪᴠᴀsɪ') && /tidak menyimpan/i.test(privacyNotice),
    'Pemberitahuan privasi wajib menjelaskan isi chat tidak disimpan di DB'
  );

  config.dryRun = true;
  const secretBridgeSentence = 'KalimatRahasiaEphemeral998877';
  await relayFromWhatsApp({
    chatJid: groupJid,
    senderJid: secondJid,
    pushName: 'SakuraChan',
    body: secretBridgeSentence,
  });
  await relayFromDiscord({
    authorName: 'NekoDiscord',
    content: secretBridgeSentence,
    messageId: 'DC_1',
  });
  await handleMinecraftConsoleLine(
    `[15:12:00 INFO]: <.Sakura Gamer> ${secretBridgeSentence}`
  );
  await handleMinecraftConsoleLine('[15:12:05 INFO]: .Sakura Gamer joined the game');
  await handleMinecraftConsoleLine('[15:12:55 INFO]: .Sakura Gamer left the game');
  await handleServerStatusTransition('running', 'starting');
  await handleServerStatusTransition('offline', 'running');
  config.dryRun = prevDryRun;

  // Pastikan kalimat chat bridge TIDAK PERNAH tersimpan di tabel mana pun pada SQLite
  const leakedInLogs = getDb().get(
    'SELECT id FROM logs WHERE details_json LIKE ?',
    [`%${secretBridgeSentence}%`]
  );
  assert(!leakedInLogs, 'Isi chat bridge dilarang keras disimpan ke database!');

  // Pastikan playtime pemain Bedrock yang sudah .link tercatat otomatis saat keluar server
  const updatedBedrockAcc = getLinkedAccountDetails(secondJid);
  assert(updatedBedrockAcc.playtimeMinutes >= 1, 'Playtime pemain tertaut harus bertambah saat leave');
  console.log('│ ✅ [15/30] Bridge 2 Arah (WA<->MC<->DC), Join/Leave Playtime & Jaminan Privasi lulus');

  // 16. Uji Stream WebSocket Pterodactyl Wings Real-Time + Refresh Token Otomatis
  const { WebSocketServer } = require('ws');
  const wss = new WebSocketServer({ port: 0, host: '127.0.0.1' });
  await new Promise((resolve) => wss.once('listening', resolve));
  const wsPort = wss.address().port;

  let wsAuthedCount = 0;
  let capturedConsoleLines = [];
  let capturedStatuses = [];

  wss.on('connection', (socket, req) => {
    assert.strictEqual(req.headers.origin, 'http://127.0.0.1:8080');
    socket.on('message', (raw) => {
      const msg = JSON.parse(raw.toString('utf8'));
      if (msg.event === 'auth') {
        wsAuthedCount += 1;
        socket.send(JSON.stringify({ event: 'auth success', args: [] }));
        if (wsAuthedCount === 1) {
          socket.send(JSON.stringify({ event: 'status', args: ['running'] }));
          socket.send(
            JSON.stringify({
              event: 'console output',
              args: ['\x1b[32m[15:20:00 INFO]: <.BedrockNeko> Miaw halo semuanya!\x1b[0m'],
            })
          );
          socket.send(JSON.stringify({ event: 'token expiring', args: [] }));
        }
      }
    });
  });

  const prevPtero = { ...config.pterodactyl };
  try {
    config.pterodactyl.panelUrl = 'http://127.0.0.1:8080';
    config.pterodactyl.clientApiKey = 'ptlc_dummy_smoke';
    config.pterodactyl.serverId = 'srv12345';

    global.fetch = async (url) => {
      if (String(url).endsWith('/websocket')) {
        return new Response(
          JSON.stringify({
            data: {
              socket: `ws://127.0.0.1:${wsPort}`,
              token: `jwt-token-${wsAuthedCount + 1}`,
            },
          }),
          { status: 200 }
        );
      }
      return new Response('{}', { status: 200 });
    };

    await startPteroConsoleStream({
      onConsoleLine: async (line) => capturedConsoleLines.push(line),
      onStatusChange: async (st) => capturedStatuses.push(st),
    });

    await new Promise((resolve) => setTimeout(resolve, 180));
    assert(wsAuthedCount >= 2, 'WebSocket harus otomatis refresh token saat token expiring');
    assert(capturedStatuses.includes('running'));
    assert(
      capturedConsoleLines.some((l) => l.includes('<.BedrockNeko> Miaw halo semuanya!')),
      'Kode warna ANSI harus dibersihkan dari console output'
    );
  } finally {
    stopPteroConsoleStream();
    wss.close();
    Object.assign(config.pterodactyl, prevPtero);
    global.fetch = originalFetch;
  }
  console.log('│ ✅ [16/30] Pterodactyl Wings WebSocket Stream & Auto-Token-Refresh lulus');

  // 17. Uji Whitelist .console & Kontrol Server Owner (.start, .stop, .restart, .backup)
  assert.strictEqual(validateWhitelistedConsoleCommand('list').allowed, true);
  assert.strictEqual(validateWhitelistedConsoleCommand('/tps').allowed, true);
  assert.strictEqual(
    validateWhitelistedConsoleCommand('whitelist add .Sakura Gamer').cleanCommand,
    'whitelist add ".Sakura Gamer"'
  );
  assert.strictEqual(validateWhitelistedConsoleCommand('op EvilHacker').allowed, false);
  assert.strictEqual(validateWhitelistedConsoleCommand('list; op EvilHacker').allowed, false);
  assert.strictEqual(validateWhitelistedConsoleCommand('execute as @a run kill').allowed, false);

  config.dryRun = true;
  config.useButtons = false;
  const startCmd = require('../commands/owner/start');
  const stopCmd = require('../commands/owner/stop');
  const restartCmd = require('../commands/owner/restart');
  const backupCmd = require('../commands/owner/backup');
  const consoleCmd = require('../commands/owner/console');
  const bridgeCmd = require('../commands/owner/bridge');
  const akunCmd = require('../commands/server/akun');

  await bridgeCmd.execute({
    ...makeOwnerCtx('bridge', 'status'),
    isGroup: true,
    chatJid: groupJid,
  });
  assert(sentPayloads.at(-1).content.text.includes('sᴛᴀᴛᴜs ᴊᴇᴍʙᴀᴛᴀɴ ᴋᴏᴍᴜɴɪᴛᴀs'));

  await akunCmd.execute({
    ...makeOwnerCtx('akun', ''),
    senderJid: secondJid,
    replyCard: async (_buf, caption) => mockSock.sendMessage(secondJid, { text: caption }),
  });
  assert(sentPayloads.at(-1).content.text.includes('.Sakura Gamer'));

  await startCmd.execute(makeOwnerCtx('start', ''));
  assert(sentPayloads.at(-1).content.text.includes('sɪɴʏᴀʟ sᴛᴀʀᴛ ᴅɪᴋɪʀɪᴍ'));

  await stopCmd.execute(makeOwnerCtx('stop', ''));
  assert(sentPayloads.at(-1).content.text.includes('ᴋᴏɴꜰɪʀᴍᴀsɪ ᴍᴀᴛɪᴋᴀɴ sᴇʀᴠᴇʀ'));
  await yaCmd.execute(makeOwnerCtx('ya', ''));
  assert(sentPayloads.at(-1).content.text.includes('sɪɴʏᴀʟ sᴛᴏᴘ ᴅɪᴋɪʀɪᴍ'));

  await restartCmd.execute(makeOwnerCtx('restart', ''));
  assert(sentPayloads.at(-1).content.text.includes('ᴋᴏɴꜰɪʀᴍᴀsɪ ʀᴇsᴛᴀʀᴛ sᴇʀᴠᴇʀ'));
  cancelPendingConfirmation(testJid);

  await backupCmd.execute(makeOwnerCtx('backup', 'pra-event'));
  assert(sentPayloads.at(-1).content.text.includes('ʙᴀᴄᴋᴜᴘ sᴇʀᴠᴇʀ ᴅɪᴍᴜʟᴀɪ'));

  await consoleCmd.execute(makeOwnerCtx('console', 'op Hacker'));
  assert(sentPayloads.at(-1).content.text.includes('ᴅɪᴛᴏʟᴀᴋ ᴡʜɪᴛᴇʟɪsᴛ'));

  await consoleCmd.execute(makeOwnerCtx('console', 'list'));
  assert(sentPayloads.at(-1).content.text.includes('ᴘᴇʀɪɴᴛᴀʜ ᴄᴏɴsᴏʟᴇ ᴛᴇʀᴋɪʀɪᴍ'));

  config.dryRun = prevDryRun;
  config.useButtons = prevButtonsMode;
  console.log('│ ✅ [17/30] Kontrol Server Owner (.start/.stop/.restart/.backup) & Whitelist .console lulus');

  // 18. Uji Giveaway Berdurasi, Pendaftaran Peserta, Undian Pemenang Otomatis + Bonus Koin & Reroll
  config.dryRun = true;
  const gw = createGiveaway({
    hostRawJid: testJid,
    groupJid,
    durationMs: 60000,
    winnerCount: 1,
    prizeAmount: 750,
    prizeLabel: 'VIP Sakura + 750 Koin',
  });
  assert(gw.code.startsWith('GW-'));
  assert.strictEqual(joinGiveaway(testJid, groupJid, gw.code).ok, true);
  assert.strictEqual(joinGiveaway(testJid, groupJid, gw.code).reason, 'already_joined');
  assert.strictEqual(joinGiveaway(secondJid, groupJid, gw.code).ok, true);

  const totalCoinsBeforeGw =
    getEconomy(testJid).balance + getEconomy(secondJid).balance;
  const gwDone = await finishGiveaway(gw.code);
  assert.strictEqual(gwDone.ok, true);
  assert.strictEqual(gwDone.winners.length, 1);
  const totalCoinsAfterGw =
    getEconomy(testJid).balance + getEconomy(secondJid).balance;
  assert.strictEqual(
    totalCoinsAfterGw,
    totalCoinsBeforeGw + 750,
    'Pemenang giveaway wajib menerima bonus koin otomatis'
  );

  const gwReroll = rerollGiveaway(gw.code);
  assert.strictEqual(gwReroll.ok, true);
  assert.notStrictEqual(
    gwReroll.newWinner,
    gwDone.winners[0],
    'Reroll harus memprioritaskan peserta lain yang belum menang'
  );
  console.log('│ ✅ [18/30] Giveaway Berdurasi, Undian Pemenang Otomatis & Reroll lulus');

  // 19. Uji Penjadwal Event Sekali & Berulang via node-cron WIB
  assert.strictEqual(parseEventScheduleInput('2027-05-10 19:30').valid, true);
  assert.strictEqual(parseEventScheduleInput('harian 19:00').cronExpr, '0 19 * * *');
  assert.strictEqual(parseEventScheduleInput('mingguan sabtu 20:00').cronExpr, '0 20 * * 6');
  assert.strictEqual(parseEventScheduleInput('0 21 * * 0').valid, true);

  const evCreated = createScheduledEvent({
    rawSchedule: 'mingguan sabtu 20:00',
    title: 'Boss Raid Akhir Pekan',
    description: 'Kumpul di Arena Spawn CipiSMP!',
    targetGroups: [groupJid],
    actorJid: testJid,
  });
  assert.strictEqual(evCreated.ok, true);
  const evRow = getDb().get('SELECT * FROM events WHERE code = ?', [evCreated.code]);
  const evFired = await fireScheduledEvent(evRow);
  assert.strictEqual(evFired.ok, true);
  assert.strictEqual(deleteScheduledEvent(evCreated.code).ok, true);
  console.log('│ ✅ [19/30] Penjadwal Event Komunitas (Sekali & Cron Berulang WIB) lulus');

  // 20. Uji Sistem Tiket / Laporan User (.lapor & .tiket) Tersinkron 2 Arah ke Discord
  const tkt = await createSupportTicket({
    senderRawJid: secondJid,
    pushName: 'SakuraChan',
    categoryInput: 'bug',
    messageInput: 'Ada bug chest tidak bisa dibuka di dekat koordinat spawn 120 65 -80',
  });
  assert.strictEqual(tkt.ok, true);
  assert(tkt.ticketNo.startsWith('TKT-'));

  // Simulasikan Admin Discord membalas langsung di Thread tiket
  const threadReply = await handleDiscordTicketIncoming({
    authorName: 'ModHaruka',
    content: 'Halo kak Sakura, sedang kami cek di lokasi ya!',
    channelId: 'dryrun-thread-id',
    isThread: true,
  });
  assert.strictEqual(threadReply.handled, true);
  assert.strictEqual(threadReply.action, 'replied_thread');

  // Simulasikan Pelapor WA membalas balik lewat .tiket balas
  const waFollowUp = await replySupportTicket({
    actorRawJid: secondJid,
    actorName: 'SakuraChan',
    isStaff: false,
    ticketNoInput: tkt.ticketNo,
    replyText: 'Siap kak, terima kasih banyak!',
  });
  assert.strictEqual(waFollowUp.ok, true);

  // Simulasikan Admin Discord menutup tiket lewat !tutup TKT-XXXX
  const dcClose = await handleDiscordTicketIncoming({
    authorName: 'ModHaruka',
    content: `!tutup ${tkt.ticketNo} Proteksi chunk sudah diperbaiki!`,
    channelId: 'dryrun-thread-id',
    isThread: true,
  });
  assert.strictEqual(dcClose.handled, true);
  const closedTktRow = getDb().get('SELECT * FROM tickets WHERE ticket_no = ?', [tkt.ticketNo]);
  assert.strictEqual(closedTktRow.status, 'closed');
  assert(closedTktRow.resolution.includes('Proteksi chunk'));
  config.dryRun = prevDryRun;
  console.log('│ ✅ [20/30] Sistem Tiket .lapor <-> Channel/Thread Admin Discord 2 Arah lulus');

  // 21. Uji 3 Quest Harian Acak WIB, Bonus Komplit 3/3 & Kartu Papan Peringkat Server (.topserver)
  const myQuests = ensureUserDailyQuests(secondJid);
  assert.strictEqual(myQuests.length, 3, 'Setiap user wajib mendapat 3 misi acak harian');
  for (const q of myQuests) {
    recordQuestProgress(secondJid, q.quest_code, Number(q.target_count));
  }
  const claimedQuests = claimDailyQuestRewards(secondJid);
  assert.strictEqual(claimedQuests.ok, true);
  assert.strictEqual(
    claimedQuests.fullClearBonusCoins,
    300,
    'Sapu bersih 3/3 misi wajib mendapat bonus ekstra 300 Sakura Coin'
  );

  const srvLbPlaytime = getServerLeaderboardData('playtime', secondJid, 10);
  const srvLbQuest = getServerLeaderboardData('quest', secondJid, 10);
  assert(srvLbPlaytime.rows.length >= 1);
  assert(srvLbQuest.rows.length >= 1 && srvLbQuest.rows[0].completedQuests >= 3);

  const topServerCmd = require('../commands/community/topserver');
  let renderedTopServerCard = null;
  await topServerCmd.execute({
    ...makeOwnerCtx('topserver', 'playtime'),
    senderJid: secondJid,
    replyCard: async (buf, caption) => {
      renderedTopServerCard = buf;
      return mockSock.sendMessage(secondJid, { text: caption });
    },
  });
  assert(Buffer.isBuffer(renderedTopServerCard) && renderedTopServerCard.length > 5000);
  console.log('│ ✅ [21/30] 3 Quest Harian WIB, Bonus 3/3 & Kartu .topserver lulus');

  // 22. Uji Gacha Karakter/Waifu (1x, 10x Multi-Pull Jaminan SR+, Shard Duplikat, Tukar SSR & Kartu Canvas)
  addBalance(secondJid, 20000);
  const g1 = performGachaPull(secondJid, 1);
  assert.strictEqual(g1.ok, true);
  assert.strictEqual(g1.results.length, 1);

  const g10 = performGachaPull(secondJid, 10);
  assert.strictEqual(g10.ok, true);
  assert.strictEqual(g10.results.length, 10);
  assert(
    g10.results.some((r) => r.character.rarity === 'SR' || r.character.rarity === 'SSR'),
    'Multi-Pull 10x wajib menjamin minimal 1 karakter SR atau SSR'
  );

  const gachaCardBuf = await renderGachaCard({
    character: g10.featured.character,
    isNew: g10.featured.isNew,
    shardsGained: g10.totalShardsGained,
    pullCount: 10,
    totalOwnedCount: g10.featured.totalOwnedCount,
    pullSummary: g10.results.map((r) => ({
      rarity: r.character.rarity,
      shortName: r.character.shortName,
    })),
    userName: 'SakuraChan',
  });
  assert(Buffer.isBuffer(gachaCardBuf) && gachaCardBuf.length > 5000);

  // Uji penukaran Starlight Shards langsung ke SSR
  getDb().run('UPDATE economy SET gacha_shards = 500 WHERE jid = ?', [secondJid]);
  const redeemedSsr = redeemCharacterWithShards(secondJid, 'ssr_sakura');
  assert.strictEqual(redeemedSsr.ok, true);
  assert.strictEqual(redeemedSsr.character.rarity, 'SSR');
  assert.strictEqual(redeemedSsr.remainingShards, 100);
  const gSummary = getUserGachaSummary(secondJid);
  assert(gSummary.uniqueOwned >= 1 && gSummary.totalPulls >= 12);
  console.log('│ ✅ [22/30] Gacha Waifu (1x, 10x Jaminan SR+, Tukar Shards SSR & Kartu Canvas) lulus');

  // 23. Uji Pet Virtual (Adopsi, Makan, Main, Istirahat, Rename & Kartu Canvas)
  const adopted = adoptPet(secondJid, 'kitsune', 'Koharu');
  assert.strictEqual(adopted.ok, true);
  assert.strictEqual(adoptPet(secondJid, 'neko', 'Mochi').reason, 'already_have_pet');

  const playedPet = playWithPet(secondJid);
  assert.strictEqual(playedPet.ok, true);
  assert(playedPet.foundCoins >= 25);

  const fedPet = feedPet(secondJid);
  assert.strictEqual(fedPet.ok, true);

  const restedPet = restPet(secondJid);
  assert.strictEqual(restedPet.ok, true);
  assert.strictEqual(restedPet.pet.energy, 100);

  const renamedPet = renamePet(secondJid, 'Kurama');
  assert.strictEqual(renamedPet.ok, true);

  const petCardBuf = await renderPetCard({
    pet: restedPet.pet,
    speciesMeta: restedPet.pet.speciesMeta,
    ownerName: 'SakuraChan',
  });
  assert(Buffer.isBuffer(petCardBuf) && petCardBuf.length > 5000);
  console.log('│ ✅ [23/30] Sistem Pet Virtual (Adopsi, Makan, Main, Tidur, Rename & Kartu Canvas) lulus');

  // 24. Uji Toko Kustomisasi Profil (Background, Bingkai, Gelar) & Pengingat Ulang Tahun Harian WIB
  const boughtBg = buyOrEquipShopItem(secondJid, 'bg_starlight');
  const boughtFrame = buyOrEquipShopItem(secondJid, 'frame_gold');
  const boughtTitle = buyOrEquipShopItem(secondJid, 'title_legenda');
  assert(boughtBg.ok && boughtFrame.ok && boughtTitle.ok);

  const customizedProfile = getUserProfile(secondJid);
  assert.strictEqual(customizedProfile.profileBg, 'starlight-night');
  assert.strictEqual(customizedProfile.profileFrame, 'royal-gold');
  assert.strictEqual(customizedProfile.title, 'Legenda CipiSMP');

  const customProfileCard = await renderProfileCard({
    profile: customizedProfile,
    avatarUrl: null,
    aiLimitText: '15/15',
    dlLimitText: '20/20',
  });
  assert(Buffer.isBuffer(customProfileCard) && customProfileCard.length > 5000);

  // Uji Ulang Tahun hari ini (WIB) + hadiah otomatis idempoten
  const wibNow = getWibParts();
  const bdaySet = setUserBirthday(secondJid, `${wibNow.day}-${wibNow.month}`);
  assert.strictEqual(bdaySet.ok, true);
  assert(listUpcomingBirthdays(5).some((u) => u.isToday));

  config.dryRun = true;
  const balBeforeBday = getEconomy(secondJid).balance;
  const bdayRun1 = await runDailyBirthdayCheck();
  assert.strictEqual(bdayRun1.celebrated, 1);
  assert.strictEqual(getEconomy(secondJid).balance, balBeforeBday + 1000);
  const bdayRun2 = await runDailyBirthdayCheck();
  assert.strictEqual(bdayRun2.celebrated, 0, 'Kado ulang tahun wajib idempoten 1x per tahun');
  config.dryRun = prevDryRun;
  console.log('│ ✅ [24/30] Toko Kustomisasi Profil (.toko -> .profil) & Kado Ultah Harian WIB lulus');

  // 25. Uji Game Hiburan (.kuis, .tebakgambar + Kartu Canvas, .ramalan, .quotes, .suit, .slot)
  const qSession = startQuizSession(groupJid, 30000);
  assert.strictEqual(qSession.ok, true);
  const qAns = checkGameAnswer(groupJid, secondJid, qSession.session.answers[0]);
  assert.strictEqual(qAns.matched, true);

  const tgSession = startTebakGambarSession(groupJid, 30000);
  assert.strictEqual(tgSession.ok, true);
  const tgCardBuf = await renderTebakGambarCard({
    clues: tgSession.session.clues,
    category: tgSession.session.category,
    answerMask: tgSession.session.answerMask,
    rewardCoins: tgSession.session.rewardCoins,
  });
  assert(Buffer.isBuffer(tgCardBuf) && tgCardBuf.length > 5000);
  const tgAns = checkGameAnswer(groupJid, secondJid, tgSession.session.answers[0]);
  assert.strictEqual(tgAns.matched, true);
  assert.strictEqual(forfeitActiveGameSession(groupJid), null);

  const omikuji1 = drawDailyFortune(secondJid);
  const omikuji2 = drawDailyFortune(secondJid);
  assert(omikuji1.grantedBonus > 0);
  assert.strictEqual(omikuji2.grantedBonus, 0, 'Berkah koin Omikuji hanya 1x per hari WIB');
  assert.strictEqual(omikuji1.grade, omikuji2.grade);

  const quoteItem = getRandomAnimeQuote();
  assert(quoteItem.quote.length > 10 && quoteItem.anime.length > 2);

  const rpsRes = playRockPaperScissors(secondJid, 'batu', 100);
  assert.strictEqual(rpsRes.ok, true);

  const slotRes = spinKawaiiSlot(secondJid, 100);
  assert.strictEqual(slotRes.ok, true);
  assert.strictEqual(slotRes.reels.length, 3);
  console.log('│ ✅ [25/30] Game Hiburan (.kuis, .tebakgambar, .ramalan, .quotes, .suit, .slot) lulus');

  // 26. Uji Ban / Unban User, Proteksi Anti-Ban Owner & Blokir Router index.js
  loadCommands();
  assert.strictEqual(
    banUser({ actorJid: testJid, targetRawJid: testJid, reason: 'Coba ban owner' }).reason,
    'cannot_ban_owner',
    'Owner tidak boleh bisa di-ban'
  );
  const banned = banUser({
    actorJid: testJid,
    targetRawJid: secondJid,
    reason: 'Uji spam command',
  });
  assert.strictEqual(banned.ok, true);
  assert.strictEqual(listBannedUsers().length, 1);

  const countBeforeBanMsg = sentPayloads.length;
  await handleIncomingMessage(mockSock, {
    key: { remoteJid: secondJid, fromMe: false, id: 'MSG-BAN-1' },
    pushName: 'SakuraChan',
    message: { conversation: '.quotes' },
  });
  assert(
    sentPayloads.length > countBeforeBanMsg &&
      sentPayloads.at(-1).content.text.includes('ᴀᴋsᴇs ᴅɪʙᴀᴛᴀsɪ'),
    'User yang di-ban wajib ditolak oleh router index.js'
  );

  const unbanned = unbanUser({ actorJid: testJid, targetRawJid: secondJid });
  assert.strictEqual(unbanned.ok, true);
  assert.strictEqual(listBannedUsers().length, 0);
  console.log('│ ✅ [26/30] Manajemen Ban/Unban, Banlist & Proteksi Anti-Ban Owner lulus');

  // 27. Uji Mode Self / Public & Mode Maintenance pada Router Utama
  setBotAccessMode({ actorJid: testJid, mode: 'self' });
  assert.strictEqual(getBotOperationalState().botMode, 'self');
  const countBeforeSelfMsg = sentPayloads.length;
  await handleIncomingMessage(mockSock, {
    key: { remoteJid: secondJid, fromMe: false, id: 'MSG-SELF-1' },
    pushName: 'SakuraChan',
    message: { conversation: '.quotes' },
  });
  assert.strictEqual(
    sentPayloads.length,
    countBeforeSelfMsg,
    'Pada Mode Self, command dari non-owner harus diabaikan secara hening'
  );
  setBotAccessMode({ actorJid: testJid, mode: 'public' });

  setMaintenanceState({
    actorJid: testJid,
    enabled: true,
    reason: 'Upgrade mesin Sakura v2 ♡',
  });
  await handleIncomingMessage(mockSock, {
    key: { remoteJid: secondJid, fromMe: false, id: 'MSG-MT-1' },
    pushName: 'SakuraChan',
    message: { conversation: '.quotes' },
  });
  assert(
    sentPayloads.at(-1).content.text.includes('ᴍᴏᴅᴇ ᴍᴀɪɴᴛᴇɴᴀɴᴄᴇ'),
    'Member reguler wajib menerima pesan maintenance saat aktif'
  );
  setMaintenanceState({ actorJid: testJid, enabled: false });
  console.log('│ ✅ [27/30] Kontrol Mode Self/Public & Maintenance Kustom lulus');

  // 28. Uji Manajemen Sakura VIP (.addprem, Perpanjangan, .listprem, .vip & .delprem)
  const thirdJid = '6287778889990@s.whatsapp.net';
  const vip1 = grantPremium({
    actorJid: testJid,
    targetRawJid: thirdJid,
    durationInput: '7d',
    note: 'Juara Event Build',
  });
  assert.strictEqual(vip1.ok, true);
  assert.strictEqual(vip1.wasExtended, false);
  assert.strictEqual(getPremiumStatus(thirdJid).isPremium, true);
  assert.strictEqual(
    getDailyLimitStatus(thirdJid, 'ai').max,
    config.limits.premium.ai,
    'Member Sakura VIP wajib langsung mendapat kuota limit VIP'
  );

  const vip2 = grantPremium({
    actorJid: testJid,
    targetRawJid: thirdJid,
    durationInput: '30d',
  });
  assert.strictEqual(vip2.ok, true);
  assert.strictEqual(vip2.wasExtended, true, 'Penambahan VIP kedua wajib memperpanjang durasi sebelumnya');
  assert(vip2.expiresAt > vip1.expiresAt + 25 * 24 * 60 * 60 * 1000);
  assert(listActivePremiumUsers().some((u) => u.jid === thirdJid));

  const vipRevoked = revokePremium({ actorJid: testJid, targetRawJid: thirdJid });
  assert.strictEqual(vipRevoked.ok, true);
  assert.strictEqual(getPremiumStatus(thirdJid).isPremium, false);
  console.log('│ ✅ [28/30] Manajemen Sakura VIP (.addprem, Perpanjangan, .listprem, .delprem) lulus');

  // 29. Uji Controlled Sandbox .eval, Redaksi Rahasia, Diagnostik .logs & Restart Aman
  config.ai.apiKey = 'sk-super-secret-ai-key-999';
  config.rcon.password = 'rcon-ultra-secret-777';
  assert.strictEqual(
    redactSecrets('Token: sk-super-secret-ai-key-999 & rcon-ultra-secret-777'),
    'Token: [REDACTED_SECRET] & [REDACTED_SECRET]'
  );

  // Ditolak bila bukan Owner
  const nonOwnerEval = await executeControlledEval({
    actorJid: secondJid,
    code: '1 + 1',
  });
  assert.strictEqual(nonOwnerEval.reason, 'not_owner');

  // Ditolak secara default saat ENABLE_OWNER_EVAL=false
  config.enableOwnerEval = false;
  const disabledEval = await executeControlledEval({
    actorJid: testJid,
    code: '1 + 1',
  });
  assert.strictEqual(disabledEval.reason, 'eval_disabled');

  // Diizinkan saat ENABLE_OWNER_EVAL=true untuk ekspresi aman, namun blokir escape & redaksi secret
  config.enableOwnerEval = true;
  const safeEval = await executeControlledEval({
    actorJid: testJid,
    code: '({ sum: 20 + 26, aiKey: config.ai.apiKey, users: db.get("SELECT COUNT(*) AS cnt FROM users").cnt })',
    meta: { commandsCount: commands.size },
  });
  assert.strictEqual(safeEval.ok, true);
  assert(safeEval.output.includes('46') && safeEval.output.includes('[REDACTED]'));
  assert(!safeEval.output.includes('sk-super-secret-ai-key-999'));

  const blockedEscape = await executeControlledEval({
    actorJid: testJid,
    code: 'this.constructor.constructor("return process")()',
  });
  assert.strictEqual(blockedEscape.reason, 'blocked_pattern');

  const writeAttempt = await executeControlledEval({
    actorJid: testJid,
    code: 'db.get("DELETE FROM users")',
  });
  assert.strictEqual(writeAttempt.ok, false, 'Sandbox DB wajib menolak query non-SELECT');
  config.enableOwnerEval = false;
  config.ai.apiKey = '';
  config.rcon.password = '';

  const diag = getSystemDiagnostics(commands.size);
  assert(diag.usersCount >= 2 && diag.commandsCount >= 75);
  assert(getRecentAuditLogs(5, 'owner_eval').length >= 3);

  config.dryRun = true;
  const simRestart = await triggerGracefulBotRestart({ actorJid: testJid });
  assert.strictEqual(simRestart.simulated, true);
  config.dryRun = prevDryRun;
  console.log('│ ✅ [29/30] Sandbox .eval Aman + Redaksi Rahasia, Audit .logs & Restart Bot lulus');

  // 30. Uji Button Registry, Backup Database & Command Loader Lengkap (79 Command Fase 1 s/d Fase 7)
  config.useButtons = false;
  await sendButtons(mockSock, testJid, {
    text: formatSuccess('Tes', ['Isi pesan']),
    ownerJid: testJid,
    oneTime: true,
    buttons: [{ command: '.ping', text: 'Cek Ping' }],
  });
  config.useButtons = prevButtonsMode;
  assert.strictEqual(
    extractButtonResponse({ conversation: 'halo' }),
    null
  );

  const bkp = await createBackup('smoke');
  assert(fs.existsSync(bkp.filePath));

  loadCommands();
  const requiredCommands = [
    // Fase 1 (5)
    'menu', 'ping', 'owner', 'profil', 'backupdb',
    // Fase 2 (20)
    'welcome', 'antilink', 'antispam', 'tagall', 'hidetag', 'kick',
    'promote', 'demote', 'mute', 'buka', 'tutup',
    'saldo', 'daily', 'weekly', 'kerja', 'transfer', 'leaderboard', 'level',
    'sticker', 'toimg',
    // Fase 3 (13)
    'server', 'ai',
    'tiktok', 'ig', 'yt', 'dl',
    'anime',
    'bc', 'bcmc', 'bcdc', 'bcall', 'ya', 'batal',
    // Fase 4 (10)
    'link', 'unlink', 'akun', 'tukar',
    'bridge', 'start', 'stop', 'restart', 'backup', 'console',
    // Fase 5 (7)
    'giveaway', 'ikut', 'event', 'lapor', 'tiket', 'topserver', 'quest',
    // Fase 6 (11)
    'gacha', 'koleksi', 'pet', 'toko', 'ultah',
    'kuis', 'tebakgambar', 'ramalan', 'quotes', 'suit', 'slot',
    // Fase 7 (13)
    'vip',
    'ban', 'unban', 'banlist',
    'self', 'public', 'maintenance',
    'restartbot',
    'addprem', 'delprem', 'listprem',
    'eval', 'logs',
    // Fitur Baru: Stiker .qc, .brat, Sistem .afk Grup, Paket Minecraft (.ach, .skin, .poll) & Sandi (.encode/.ecode, .decode/.dcode)
    'qc', 'brat', 'afk',
    'ach', 'skin', 'poll',
    'encode', 'decode',
    'vps', 'sh',
  ];
  for (const name of requiredCommands) {
    assert(commands.has(name), `Command wajib .${name} harus terdaftar`);
  }
  assert(!commands.has('contoh'), '_template.js harus diabaikan');
  assert(!commands.has('contohkartu'), '_template-buttons-card.js harus diabaikan');
  assert(!commands.has('contohapi'), '_template-api-limit.js harus diabaikan');
  console.log(`│ ✅ [30/31] Command Loader (${requiredCommands.length} command utama aktif) & Backup DB lulus`);

  // 31. Regresi Live Bugfix (@lid Mention, Button contextInfo, Anti-Spam Adil, .toko, .event Mudah, .tiket Balas)
  const {
    registerLidMapping,
    normalizeUserJid: normJidFn,
    formatMentionTag,
  } = require('../lib/database');

  // 31a. @lid -> @s.whatsapp.net auto-resolution & mention tag
  registerLidMapping('2832737723@lid', '6289911223344@s.whatsapp.net');
  assert.strictEqual(normJidFn('2832737723@lid'), '6289911223344@s.whatsapp.net');
  assert.strictEqual(formatMentionTag('2832737723@lid'), '@6289911223344');

  // 31b. sendButtons menyuntikkan contextInfo.mentionedJid ke interactiveMessage
  let capturedInteractive = null;
  await sendButtons(
    {
      user: { id: '6281234567890:1@s.whatsapp.net' },
      relayMessage: async (_jid, msgObj) => {
        capturedInteractive = msgObj;
        return 'ok';
      },
      waUploadToServer: async () => ({}),
    },
    groupJid,
    {
      title: 'Uji Mention',
      text: 'Halo @6289911223344',
      mentions: ['2832737723@lid'],
      buttons: [{ id: '.menu', text: 'Menu' }],
    }
  );
  assert.deepStrictEqual(
    capturedInteractive?.interactiveMessage?.contextInfo?.mentionedJid,
    ['6289911223344@s.whatsapp.net']
  );

  // 31c. Anti-spam mengabaikan command & balasan singkat wajar ("ok")
  for (let i = 0; i < 12; i += 1) {
    assert.strictEqual(detectSpamBurst(groupJid, '6289911223344@s.whatsapp.net', '.menu'), null);
  }
  for (let i = 0; i < 6; i += 1) {
    assert.strictEqual(detectSpamBurst(groupJid, '6289911223344@s.whatsapp.net', 'ok'), null);
  }

  // 31d. .toko nomor urut & newBalance terdefinisi
  addBalance('6289911223344@s.whatsapp.net', 5000);
  const shopRes = buyOrEquipShopItem('6289911223344@s.whatsapp.net', '2');
  assert.strictEqual(shopRes.ok, true);
  assert(Number.isFinite(shopRes.newBalance) && shopRes.newBalance > 0);

  // 31e. .event jadwal mudah tanpa tanda "|" & hapus pakai nomor urut "1"
  assert.strictEqual(parseEventScheduleInput('20:00').valid, true);
  assert.strictEqual(parseEventScheduleInput('besok 19:30').valid, true);
  assert.strictEqual(parseEventScheduleInput('sabtu 20:00').valid, true);
  const easyEv = createScheduledEvent({
    rawSchedule: 'besok 20:00',
    title: 'Mabar Boss Dragon',
    actorJid: testJid,
  });
  assert.strictEqual(easyEv.ok, true);
  const delEasyEv = deleteScheduledEvent('1');
  assert.strictEqual(delEasyEv.ok, true);

  // 31f-extra: Minecraft 26.3 "System chat:" log join/leave regex
  const mc263Join = config.minecraft.joinRegex.exec('[21:20:59 INFO]: System chat: Yudhis joined the game');
  assert(mc263Join && mc263Join[1] === 'Yudhis', 'Join regex wajib mengenali log System chat: Minecraft 26.3');
  const mc263Leave = config.minecraft.leaveRegex.exec('[21:20:59 INFO]: System chat: .Cello_BE left the game');
  assert(mc263Leave && mc263Leave[1] === '.Cello_BE', 'Leave regex wajib mengenali log System chat: Minecraft 26.3');
  const prevDry = config.dryRun;
  config.dryRun = true;
  const tktCreated = await createSupportTicket({
    senderRawJid: '2832737723@lid',
    pushName: 'Member LID',
    messageInput: 'Koordinat portal nether rusak di X=120 Z=-45',
  });
  assert.strictEqual(tktCreated.ok, true);
  const replyWithHash = await replySupportTicket({
    actorRawJid: '6289911223344@s.whatsapp.net',
    actorName: 'Member LID',
    isStaff: false,
    ticketNoInput: `#${tktCreated.ticketNo}`,
    replyText: 'Tambahan info: sudah dicek ulang barusan kak',
  });
  assert.strictEqual(replyWithHash.ok, true);
  const replyByIndex = await replySupportTicket({
    actorRawJid: testJid,
    actorName: 'Owner Cipi',
    isStaff: true,
    ticketNoInput: '1',
    replyText: 'Siap kak, sedang kami perbaiki!',
  });
  assert.strictEqual(replyByIndex.ok, true);
  config.dryRun = prevDry;

  // 32. Uji Regresi Gelombang 2: Akurasi Member 100->99, Saldo Tidak Cukup, & Konteks Reply Bridge
  const base99 = Array.from({ length: 99 }, (_, i) => ({
    id: `628100000${String(i + 1).padStart(3, '0')}@s.whatsapp.net`,
  }));
  const testerPn = '6285599887766@s.whatsapp.net';
  const testerLid = '9911223344@lid';

  // Saat member ke-100 masuk -> harus tepat 100
  const countOnJoin = computeAccurateGroupMemberCount({
    groupJid: '120363999888777@g.us',
    groupMeta: { participants: [...base99, { id: testerLid, phoneNumber: testerPn }] },
    mode: 'welcome',
    targetJid: testerPn,
    rawParticipant: { id: testerLid, phoneNumber: testerPn },
  });
  assert.strictEqual(countOnJoin, 100, 'Saat member ke-100 masuk, jumlah wajib 100');

  // Saat member itu langsung keluar, walau groupMetadata WA masih stale + duplikat @lid & @s.whatsapp.net (101 entri mentah!), hasil WAJIB 99!
  const countOnLeave = computeAccurateGroupMemberCount({
    groupJid: '120363999888777@g.us',
    groupMeta: {
      participants: [
        ...base99,
        { id: testerLid },
        { id: testerPn },
      ],
    },
    mode: 'leave',
    targetJid: testerPn,
    rawParticipant: { id: testerPn },
  });
  assert.strictEqual(countOnLeave, 99, 'Saat member ke-100 keluar, jumlah wajib turun menjadi 99 (bukan 101)');

  // Uji Konteks Reply Bridge: Cello Cristia me-reply pesan "ル aev.yth: nyoli mas?" dengan "mas mulutnya"
  const aevJid = '6287711223344@s.whatsapp.net';
  ensureUser(aevJid, 'ル aev.yth');
  const replyCtxWa = extractWhatsAppReplyContext({
    quotedMessage: { conversation: 'nyoli mas?' },
    quotedSenderJid: aevJid,
  });
  assert(replyCtxWa && replyCtxWa.targetName === 'ル aev.yth', 'Target reply member WA wajib terbaca akurat');
  assert.strictEqual(replyCtxWa.snippet, 'nyoli mas?');

  const bridgeCmdWa = buildBridgeTellrawCommand({
    sourceTag: 'WA',
    senderName: 'Cello Cristia',
    message: 'mas mulutnya',
    replyTo: replyCtxWa,
  });
  assert.strictEqual(
    bridgeCmdWa.say,
    'say [WA] Cello Cristia -> ル aev.yth ("nyoli mas?"): mas mulutnya',
    'Format say bridge Minecraft wajib menampilkan siapa & pesan apa yang di-reply'
  );

  // Uji Reply ke pesan meneruskan dari pemain Minecraft di WA
  const replyCtxMc = extractWhatsAppReplyContext({
    quotedMessage: { conversation: '⛏️ *[MC] Yudhis*: ada yg mau beli diamond?' },
    quotedSenderJid: '6285194139174@s.whatsapp.net',
  });
  assert(replyCtxMc && replyCtxMc.targetName === 'Yudhis', 'Reply ke pesan bridge MC wajib menargetkan nama pemain MC');
  assert.strictEqual(replyCtxMc.snippet, 'ada yg mau beli diamond?');

  // Uji Live Router: User miskin (saldo 0) menjalankan .toko beli 2, .gacha, .slot 200, .suit batu 200, .transfer -> WAJIB "Saldo Tidak Cukup" (tanpa error "tersandung")!
  const brokeJid = '6283300001111@s.whatsapp.net';
  ensureUser(brokeJid, 'BrokeTester');
  getDb().run('UPDATE economy SET balance = 0 WHERE jid = ?', [brokeJid]);

  const brokeReplies = [];
  const brokeSock = {
    user: { id: '6280000000000@s.whatsapp.net' },
    sendMessage: async (_jid, content) => {
      if (content?.text) brokeReplies.push(content.text);
      return { key: { id: 'BROKE_MSG' } };
    },
    groupMetadata: async () => ({ subject: 'Tes', participants: [] }),
  };

  for (const rawCmd of [
    '.toko beli 2',
    '.gacha',
    '.slot 200',
    '.suit batu 200',
    '.transfer 6281234567890 500',
  ]) {
    brokeReplies.length = 0;
    await handleIncomingMessage(brokeSock, {
      key: { remoteJid: brokeJid, fromMe: false, id: `BRK_${rawCmd}` },
      pushName: 'BrokeTester',
      message: { conversation: rawCmd },
    });
    const out = brokeReplies.join('\n');
    assert(
      out.includes('sᴀʟᴅᴏ ᴛɪᴅᴀᴋ ᴄᴜᴋᴜᴘ') && !out.includes('tersandung'),
      `Command "${rawCmd}" saat saldo 0 wajib membalas "Saldo Tidak Cukup", bukan "tersandung". Dapat: ${out}`
    );
  }

  // 33. Regresi Pembatasan Command Tag (hidetag & tagall Wajib Khusus Owner — Admin & Member Ditolak!)
  const { groupCommandsByCategory } = require('../lib/menu');
  const nonOwnerAdminJid = '6287700112233@s.whatsapp.net';
  const regularMemberJid = '6287700998877@s.whatsapp.net';
  const tagTestGroupJid = '120363999000111222@g.us';
  const tagTestPayloads = [];

  const tagTestSock = {
    user: { id: '6280000000000@s.whatsapp.net' },
    sendMessage: async (_jid, content) => {
      tagTestPayloads.push(content);
      return { key: { id: 'TAG_TEST_MSG' } };
    },
    groupMetadata: async () => ({
      id: tagTestGroupJid,
      subject: 'CipiSMP Tag Guard Group',
      participants: [
        { id: '6280000000000@s.whatsapp.net', admin: 'admin' },
        { id: nonOwnerAdminJid, admin: 'admin' }, // Admin Grup tapi BUKAN Owner!
        { id: regularMemberJid, admin: null },
      ],
    }),
  };

  for (const [callerLabel, callerJid] of [
    ['Admin Grup Non-Owner', nonOwnerAdminJid],
    ['Member Reguler', regularMemberJid],
  ]) {
    for (const rawTagCmd of ['.tagall Halo', '.everyone Halo', '.hidetag Pengumuman', '.ht Pengumuman', '.totag Tes']) {
      tagTestPayloads.length = 0;
      await handleIncomingMessage(tagTestSock, {
        key: {
          remoteJid: tagTestGroupJid,
          participant: callerJid,
          fromMe: false,
          id: `TAG_${callerJid}_${rawTagCmd}`,
        },
        pushName: callerLabel,
        message: { conversation: rawTagCmd },
      });
      const combinedText = tagTestPayloads.map((p) => p?.text || '').join('\n');
      assert(
        combinedText.includes('ᴋʜᴜsᴜs ᴏᴡɴᴇʀ'),
        `${callerLabel} yang mengetik "${rawTagCmd}" wajib ditolak dengan "Khusus Owner", dapat: ${combinedText}`
      );
      assert(
        !tagTestPayloads.some((p) => Array.isArray(p?.mentions) && p.mentions.length >= 2),
        `${callerLabel} tidak boleh berhasil memicu mention massal lewat "${rawTagCmd}"`
      );
    }
  }

  // Pastikan di .menu member/admin non-owner, hidetag & tagall disembunyikan, sedangkan di .menu Owner muncul
  const publicCats = groupCommandsByCategory(commands, { includeOwner: false });
  const publicNames = publicCats.flatMap((c) => c.commands.map((cmd) => cmd.name));
  assert(!publicNames.includes('tagall') && !publicNames.includes('hidetag'), 'tagall/hidetag wajib tersembunyi dari menu non-owner');

  const ownerCats = groupCommandsByCategory(commands, { includeOwner: true });
  const ownerNames = ownerCats.flatMap((c) => c.commands.map((cmd) => cmd.name));
  assert(ownerNames.includes('tagall') && ownerNames.includes('hidetag'), 'tagall/hidetag wajib tampil pada menu Owner');

  // 34. Regresi Antilink Pintar: Izinkan .tt/.tiktok/.ig/.reels/.yt/.ytmp3/.dl dengan URL resmi, blokir penyelundupan link lain!
  for (const validDlCmd of [
    '.tt https://vt.tiktok.com/ZSY12345/',
    '.tiktok https://www.tiktok.com/@user/video/7123456789',
    '.ig https://www.instagram.com/reel/Cxyz123/?igsh=abc',
    '.reels https://instagr.am/p/Abc123/',
    '.yt https://youtu.be/dQw4w9WgXcQ',
    '.ytmp3 https://www.youtube.com/watch?v=dQw4w9WgXcQ',
    '.dl https://youtube.com/shorts/AbcDef123',
  ]) {
    const checkValid = await detectDisallowedLink(null, tagTestGroupJid, validDlCmd, true);
    assert.strictEqual(
      checkValid,
      null,
      `Command downloader sah "${validDlCmd}" TIDAK boleh dihapus oleh Antilink!`
    );
  }

  for (const sneakyBad of [
    '.tt https://chat.whatsapp.com/AbCdEfGhIjKlMnOpQrSt',
    '.tt https://vt.tiktok.com/ZSY123/ join yuk https://chat.whatsapp.com/AbCdEfGhIjKlMnOpQrSt',
    '.ig https://phishing-tiktok.com/login',
    'tonton ini https://vt.tiktok.com/ZSY12345/',
  ]) {
    const checkBad = await detectDisallowedLink(null, tagTestGroupJid, sneakyBad, false);
    assert(
      checkBad !== null,
      `Pesan tautan terlarang / penyelundupan "${sneakyBad}" WAJIB tetap tertangkap Antilink!`
    );
  }

  // Uji live lewat router saat antilink=1 aktif di grup: member kirim .tt <url> TIDAK boleh di-delete!
  ensureGroup(tagTestGroupJid, 'CipiSMP Tag Guard Group');
  getDb().run('UPDATE groups SET antilink = 1 WHERE jid = ?', [tagTestGroupJid]);
  tagTestPayloads.length = 0;
  await handleIncomingMessage(tagTestSock, {
    key: {
      remoteJid: tagTestGroupJid,
      participant: regularMemberJid,
      fromMe: false,
      id: 'ANTILINK_DL_LIVE_1',
    },
    pushName: 'MemberReguler',
    message: { conversation: '.tt https://vt.tiktok.com/ZSY12345/' },
  });
  assert(
    !tagTestPayloads.some((p) => p && p.delete),
    'Pesan member yang menjalankan .tt <link tiktok> saat antilink aktif TIDAK boleh dihapus!'
  );
  assert(
    !tagTestPayloads.some((p) => String(p?.text || '').includes('ᴀɴᴛɪʟɪɴᴋ ɢʀᴜᴘ ᴀᴋᴛɪꜰ')),
    'Member yang menjalankan .tt <link tiktok> TIDAK boleh kena peringatan Antilink!'
  );

  // 35. Regresi .link Akun Minecraft Real-World:
  //     - Ketik .link <6-digit PIN> langsung tanpa kata "verif" TIDAK menimpa username, melainkan langsung memverifikasi!
  //     - Ketik .link kirim mengirim ulang PIN tanpa merusak data pending
  //     - Ketik .link CP-XXXXXX di WA memberi peringatan jelas tanpa menimpa username
  //     - Format chat plugin Paper/Purpur/LuckPerms ([Rank] Nama: CP-XXXXXX & Nama » CP-XXXXXX) terbaca otomatis!
  const linkRealMemberJid = '6287711223344@s.whatsapp.net';
  const linkCmdObj = commands.get('link');
  const prevLinkCd = linkCmdObj.cooldown;
  linkCmdObj.cooldown = 0;
  getDb().run('UPDATE groups SET antilink = 0 WHERE jid = ?', [tagTestGroupJid]);
  await handleIncomingMessage(tagTestSock, {
    key: { remoteJid: linkRealMemberJid, fromMe: false, id: 'LINK_REAL_1' },
    pushName: 'PlayerCipi',
    message: { conversation: '.link CipiHero26' },
  });
  let pendingReal = getDb().get('SELECT * FROM links WHERE jid = ?', [linkRealMemberJid]);
  assert(pendingReal && pendingReal.status === 'pending', '.link CipiHero26 wajib membuat status pending');
  assert.strictEqual(pendingReal.mc_username, 'CipiHero26');

  const [realPubCode, realSecretPin] = String(pendingReal.verify_code).split('|');

  // Salah tempel kode publik CP-XXXXXX di WA -> TIDAK boleh menimpa mc_username!
  await handleIncomingMessage(tagTestSock, {
    key: { remoteJid: linkRealMemberJid, fromMe: false, id: 'LINK_REAL_WRONG_CODE' },
    pushName: 'PlayerCipi',
    message: { conversation: `.link ${realPubCode}` },
  });
  pendingReal = getDb().get('SELECT * FROM links WHERE jid = ?', [linkRealMemberJid]);
  assert.strictEqual(pendingReal.mc_username, 'CipiHero26', 'Salah ketik .link CP-XXXXXX tidak boleh menimpa username!');
  assert.strictEqual(pendingReal.status, 'pending');

  // Kirim ulang PIN via .link kirim -> tetap pending dengan username CipiHero26
  await handleIncomingMessage(tagTestSock, {
    key: { remoteJid: linkRealMemberJid, fromMe: false, id: 'LINK_REAL_RESEND' },
    pushName: 'PlayerCipi',
    message: { conversation: '.link kirim' },
  });
  pendingReal = getDb().get('SELECT * FROM links WHERE jid = ?', [linkRealMemberJid]);
  assert.strictEqual(pendingReal.mc_username, 'CipiHero26');

  // Ketik .link <6-digit PIN> langsung (tanpa kata "verif") -> WAJIB langsung verified!
  await handleIncomingMessage(tagTestSock, {
    key: { remoteJid: linkRealMemberJid, fromMe: false, id: 'LINK_REAL_PIN_DIRECT' },
    pushName: 'PlayerCipi',
    message: { conversation: `.link ${realSecretPin}` },
  });
  const verifiedReal = getLinkedAccountDetails(linkRealMemberJid);
  assert(verifiedReal && verifiedReal.status === 'verified', '.link <6-digit PIN> wajib langsung memverifikasi akun!');
  assert.strictEqual(verifiedReal.mcUsername, 'CipiHero26', 'Username tidak boleh tertimpa menjadi angka PIN!');
  linkCmdObj.cooldown = prevLinkCd;

  // Uji verifikasi chat in-game dengan plugin rank Paper/Purpur/LuckPerms ([Member] Nama: CP-XXXXXX)
  const rankedMemberJid = '6287755667788@s.whatsapp.net';
  const rankedInit = await initiateAccountLink(rankedMemberJid, 'SultanPurpur');
  assert.strictEqual(rankedInit.ok, true);
  await handleMinecraftConsoleLine(
    `[18:30:11] [Async Chat Thread - #2/INFO]: [Member] SultanPurpur » halo min ${rankedInit.publicChatCode}`
  );
  const rankedVerified = getLinkedAccountDetails(rankedMemberJid);
  assert(
    rankedVerified && rankedVerified.status === 'verified',
    'Format chat plugin [Rank] Nama » CP-XXXXXX wajib terverifikasi otomatis!'
  );

  // 36. Uji Fitur Baru: Stiker .qc (Quote Chat WA), .brat (Putih/Hijau), & Sistem .afk Grup Otomatis
  const { renderQuoteChatSticker, renderBratSticker } = require('../lib/sticker');
  const { getUserAfk } = require('../lib/database');

  const qcWebp = await renderQuoteChatSticker({
    senderName: 'YudhisCipi',
    text: 'Ayo mabar di CipiSMP malam ini!',
    theme: 'dark',
  });
  assert(Buffer.isBuffer(qcWebp) && qcWebp.length > 500, 'Stiker .qc wajib menghasilkan buffer WebP valid');
  assert.strictEqual(qcWebp.subarray(0, 4).toString('ascii'), 'RIFF');
  assert.strictEqual(qcWebp.subarray(8, 12).toString('ascii'), 'WEBP');

  const bratWebp = await renderBratSticker({
    text: 'lagi nambang netherite jangan diganggu',
    theme: 'hijau',
  });
  assert(Buffer.isBuffer(bratWebp) && bratWebp.length > 500, 'Stiker .brat wajib menghasilkan buffer WebP valid');
  assert.strictEqual(bratWebp.subarray(0, 4).toString('ascii'), 'RIFF');
  assert.strictEqual(bratWebp.subarray(8, 12).toString('ascii'), 'WEBP');

  // Uji alur live .afk di grup: pasang AFK -> teman nge-tag -> bot membalas SEDANG AFK -> user chat lagi -> AFK dicabut
  require('../lib/group-guard').register(require('../index'));

  const afkUserJid = '6287799001122@s.whatsapp.net';
  const callerUserJid = '6287799003344@s.whatsapp.net';
  tagTestPayloads.length = 0;

  await handleIncomingMessage(tagTestSock, {
    key: { remoteJid: tagTestGroupJid, participant: afkUserJid, fromMe: false, id: 'AFK_SET_1' },
    pushName: 'PetualangAFK',
    message: { conversation: '.afk Lagi makan siang bentar' },
  });
  const activeAfk = getUserAfk(afkUserJid);
  assert(activeAfk && activeAfk.reason === 'Lagi makan siang bentar', 'Status AFK wajib tersimpan di SQLite');

  tagTestPayloads.length = 0;
  await handleIncomingMessage(tagTestSock, {
    key: { remoteJid: tagTestGroupJid, participant: callerUserJid, fromMe: false, id: 'AFK_TAG_1' },
    pushName: 'TemanMabar',
    message: {
      extendedTextMessage: {
        text: 'Woi @6287799001122 ayo nambang!',
        contextInfo: { mentionedJid: [afkUserJid] },
      },
    },
  });
  assert(
    tagTestPayloads.some(
      (p) => String(p?.text || '').includes('Lagi makan siang bentar') && Array.isArray(p?.mentions) && p.mentions.includes(afkUserJid)
    ),
    'Saat member AFK di-tag, bot wajib membalas alasan AFK dengan mention asli!'
  );

  tagTestPayloads.length = 0;
  await handleIncomingMessage(tagTestSock, {
    key: { remoteJid: tagTestGroupJid, participant: afkUserJid, fromMe: false, id: 'AFK_BACK_1' },
    pushName: 'PetualangAFK',
    message: { conversation: 'Halo aku udah balik nih!' },
  });
  assert.strictEqual(getUserAfk(afkUserJid), null, 'Status AFK wajib otomatis dicabut saat member kembali chat');
  assert(
    tagTestPayloads.some((p) => String(p?.text || '').includes('Selamat datang kembali')),
    'Bot wajib menyambut member yang kembali dari AFK'
  );

  // 37. Uji Paket Khas Minecraft SMP: .ach (PNG & Stiker .sach), .skin (Kartu 3D/Pixel + UUID v3), & .poll (WA Poll Asli)
  const { renderMinecraftAchievementCard, renderMinecraftSkinCard } = require('../lib/card');
  const { renderAchievementSticker } = require('../lib/sticker');

  const achPng = await renderMinecraftAchievementCard({
    title: 'Achievement Get!',
    description: 'Dapat Full Netherite di CipiSMP!',
    icon: 'creeper',
  });
  assert(Buffer.isBuffer(achPng) && achPng.length > 800 && achPng[1] === 0x50 && achPng[2] === 0x4e && achPng[3] === 0x47);

  const achSticker = await renderAchievementSticker({
    title: 'Challenge Complete!',
    description: 'Solo Ender Dragon!',
    challenge: true,
  });
  assert.strictEqual(achSticker.subarray(0, 4).toString('ascii'), 'RIFF');
  assert.strictEqual(achSticker.subarray(8, 12).toString('ascii'), 'WEBP');

  const skinPng = await renderMinecraftSkinCard({
    username: 'Cello',
    edition: 'Java Edition',
    offlineUuid: '12345678-1234-3123-8123-1234567890ab',
  });
  assert(Buffer.isBuffer(skinPng) && skinPng.length > 1500 && skinPng[1] === 0x50);

  // Uji live .skin <Java>, .skin <.Bedrock>, dan .skin tanpa argumen (akun tertaut di tabel links)
  tagTestPayloads.length = 0;
  await handleIncomingMessage(tagTestSock, {
    key: { remoteJid: tagTestGroupJid, participant: '6287799004411@s.whatsapp.net', fromMe: false, id: 'SKIN_JAVA_1' },
    pushName: 'CekJava',
    message: { conversation: '.skin Cello' },
  });
  const skinJavaMsg = tagTestPayloads.find((p) => Buffer.isBuffer(p?.image));
  assert(
    skinJavaMsg && String(skinJavaMsg.caption || '').includes('Cello'),
    '.skin Cello wajib mengirim kartu PNG & caption username Cello!'
  );

  tagTestPayloads.length = 0;
  await handleIncomingMessage(tagTestSock, {
    key: { remoteJid: tagTestGroupJid, participant: '6287799004422@s.whatsapp.net', fromMe: false, id: 'SKIN_BE_1' },
    pushName: 'CekBedrock',
    message: { conversation: '.skin .PlayerBedrock' },
  });
  const skinBedrockMsg = tagTestPayloads.find((p) => Buffer.isBuffer(p?.image));
  assert(
    skinBedrockMsg && String(skinBedrockMsg.caption || '').includes('Bedrock'),
    '.skin .PlayerBedrock wajib mengenali akun Geyser Bedrock!'
  );

  // Uji live .poll cepat (otomatis opsi Setuju / Tidak Setuju) & .sach stiker di grup
  tagTestPayloads.length = 0;
  await handleIncomingMessage(tagTestSock, {
    key: { remoteJid: tagTestGroupJid, participant: callerUserJid, fromMe: false, id: 'POLL_QUICK_1' },
    pushName: 'TemanMabar',
    message: { conversation: '.poll Malam ini event Boss Fight?' },
  });
  assert(
    tagTestPayloads.some(
      (p) =>
        p?.poll &&
        p.poll.name === 'Malam ini event Boss Fight?' &&
        Array.isArray(p.poll.values) &&
        p.poll.values.includes('Setuju') &&
        p.poll.selectableCount === 1
    ),
    '.poll cepat wajib mengirim payload native WhatsApp Poll dengan opsi Setuju/Tidak Setuju!'
  );

  tagTestPayloads.length = 0;
  await handleIncomingMessage(tagTestSock, {
    key: { remoteJid: tagTestGroupJid, participant: callerUserJid, fromMe: false, id: 'SACH_1' },
    pushName: 'TemanMabar',
    message: { conversation: '.sach Kena Ledakan Creeper!' },
  });
  assert(
    tagTestPayloads.some((p) => Buffer.isBuffer(p?.sticker) && p.sticker.subarray(8, 12).toString('ascii') === 'WEBP'),
    '.sach wajib mengirim stiker WebP Achievement Minecraft!'
  );

  // 38. Uji Fitur .ecode (.encode Script Obfuscator) & .dcode (.decode Script Deobfuscator + Beautifier + Sandi)
  const { encodeText, decodeText } = require('../lib/codec');
  const {
    obfuscateJavaScript,
    deobfuscateAndBeautifyJavaScript,
    auditObfuscationResidue,
  } = require('../lib/script-codec');

  // 38a. Uji Obfuscate -> Deobfuscate & Sempurnakan (Beautify) pada file script .js via WhatsApp Document!
  const rawBotScript = [
    '// Plugin hadiah CipiSMP',
    'module.exports = {',
    '  name: "hadiah",',
    '  active: true,',
    '  hitung(nama, poin) {',
    '    if (/vip/i.test(nama)) {',
    '      return "Selamat " + nama + " dapat " + (poin + 500);',
    '    }',
    '    return "Halo " + nama;',
    '  }',
    '};',
  ].join('\n');

  tagTestPayloads.length = 0;
  await handleIncomingMessage(tagTestSock, {
    key: { remoteJid: tagTestGroupJid, participant: callerUserJid, fromMe: false, id: 'ECODE_DOC_1' },
    pushName: 'TemanMabar',
    message: {
      extendedTextMessage: {
        text: '.ecode',
        contextInfo: {
          stanzaId: 'DOC_RAW_1',
          participant: callerUserJid,
          quotedMessage: {
            documentMessage: {
              fileName: 'hadiah.js',
              mimetype: 'application/javascript',
              fileLength: Buffer.byteLength(rawBotScript),
              _mockBuffer: Buffer.from(rawBotScript, 'utf8'),
            },
          },
        },
      },
    },
  });
  const encDocMsg = tagTestPayloads.find((p) => Buffer.isBuffer(p?.document));
  assert(encDocMsg && encDocMsg.fileName === 'hadiah-enc.js', '.ecode pada file .js wajib mengirim dokumen hadiah-enc.js');
  const encryptedScriptStr = encDocMsg.document.toString('utf8');
  assert(!encryptedScriptStr.includes('Selamat '), 'String asli harus terenkripsi di dalam hadiah-enc.js');

  // Sekarang reply hadiah-enc.js dengan .dcode untuk mendekripsi & menyempurnakan kembali jadi hadiah-clean.js!
  tagTestPayloads.length = 0;
  await handleIncomingMessage(tagTestSock, {
    key: { remoteJid: tagTestGroupJid, participant: callerUserJid, fromMe: false, id: 'DCODE_DOC_1' },
    pushName: 'TemanMabar',
    message: {
      extendedTextMessage: {
        text: '.dcode',
        contextInfo: {
          stanzaId: 'DOC_ENC_1',
          participant: callerUserJid,
          quotedMessage: {
            documentMessage: {
              fileName: 'hadiah-enc.js',
              mimetype: 'application/javascript',
              fileLength: encDocMsg.document.length,
              _mockBuffer: encDocMsg.document,
            },
          },
        },
      },
    },
  });
  const decDocMsg = tagTestPayloads.find((p) => Buffer.isBuffer(p?.document));
  assert(decDocMsg && decDocMsg.fileName === 'hadiah-clean.js', '.dcode pada file terenkripsi wajib mengirim hadiah-clean.js');
  const cleanedScriptStr = decDocMsg.document.toString('utf8');
  assert(cleanedScriptStr.includes('module.exports') && cleanedScriptStr.includes('Selamat '), 'Kode hasil .dcode wajib kembali bersih & terbaca');
  assert(cleanedScriptStr.includes('/vip/i.test(nama)'), 'Akses method regex wajib rapi kembali ke notasi titik');

  // Pastikan kode hasil .dcode tetap 100% jalan dieksekusi identik!
  const testMod = { exports: {} };
  new Function('exports', 'require', 'module', cleanedScriptStr)(testMod.exports, require, testMod);
  assert.strictEqual(testMod.exports.hitung('YudhisVIP', 250), 'Selamat YudhisVIP dapat 750');

  // 38b. Uji Zlib+XOR Pack Container & Dean Edwards P.A.C.K.E.R
  const packedJs = obfuscateJavaScript(rawBotScript, { mode: 'pack' });
  const unpackedJs = deobfuscateAndBeautifyJavaScript(packedJs.code);
  assert(unpackedJs.code.includes('Selamat ') && unpackedJs.syntaxValid);

  // 38b-2. Audit sisa obfuscation: hasil decode wajib BENAR-BENAR bersih (0 sisa)
  assert(unpackedJs.fullyDecoded === true, 'Hasil .dcode container wajib lolos audit sisa obfuscation');
  assert(unpackedJs.residue.hexIdentifiers === 0, 'Tidak boleh ada identifier _0x tersisa');
  assert(unpackedJs.residue.stringArrays === 0, 'Tidak boleh ada string-array obfuscator tersisa');
  const dirtyAudit = auditObfuscationResidue(
    "var _0x4f2a=['log'];(function(_0x1a,_0x2b){_0x1a['push'](_0x1a['shift']());}(_0x4f2a,0x1f));console[_0x4f2a[0x0]]();"
  );
  assert(dirtyAudit.clean === false && dirtyAudit.score > 0, 'Audit wajib mendeteksi kode yang masih ter-obfuscate');
  const cleanAudit = auditObfuscationResidue('const answer = 42;\nconsole.log(answer);');
  assert(cleanAudit.clean === true && cleanAudit.score === 0, 'Audit wajib menyatakan bersih untuk kode normal');

  // 38c. Uji juga sandi teks biasa (Base64/Hex/Biner/Morse) & proteksi Antilink
  const b64Enc = encodeText('b64', 'Rahasia Berlian CipiSMP 26.3');
  assert.strictEqual(decodeText('auto', b64Enc.result).result, 'Rahasia Berlian CipiSMP 26.3');

  const hexEnc = encodeText('hex', 'Koordinat Base: 120, 64, -800');
  assert.strictEqual(decodeText('auto', hexEnc.result).result, 'Koordinat Base: 120, 64, -800');

  const binEnc = encodeText('biner', 'CIPISMP');
  assert.strictEqual(decodeText('auto', binEnc.result).result, 'CIPISMP');

  const morseEnc = encodeText('morse', 'HALO CIPI 26');
  assert.strictEqual(decodeText('auto', morseEnc.result).result, 'HALO CIPI 26');

  // Uji live .ecode lalu reply hasil bot dengan .dcode tanpa menyebut format
  const cipherTesterJid = '6287799005566@s.whatsapp.net';
  tagTestPayloads.length = 0;
  await handleIncomingMessage(tagTestSock, {
    key: { remoteJid: tagTestGroupJid, participant: cipherTesterJid, fromMe: false, id: 'ECODE_1' },
    pushName: 'CipherUser',
    message: { conversation: '.ecode Rahasia Kastil Cipi' },
  });
  const ecodeReplyText = tagTestPayloads.find((p) => String(p?.text || '').includes('aGFzaWE') || String(p?.text || '').includes('UmFoYXNpYS'))?.text || '';
  assert(ecodeReplyText.includes('UmFoYXNpYSBLYXN0aWwgQ2lwaQ=='), '.ecode wajib meng-encode Base64 dengan benar');

  tagTestPayloads.length = 0;
  await handleIncomingMessage(tagTestSock, {
    key: { remoteJid: tagTestGroupJid, participant: cipherTesterJid, fromMe: false, id: 'DCODE_REPLY_1' },
    pushName: 'CipherUser',
    message: {
      extendedTextMessage: {
        text: '.dcode',
        contextInfo: {
          quotedMessage: { conversation: ecodeReplyText },
        },
      },
    },
  });
  assert(
    tagTestPayloads.some((p) => String(p?.text || '').includes('Rahasia Kastil Cipi')),
    'Reply pesan hasil .ecode dengan .dcode wajib otomatis mengembalikan teks asli!'
  );

  // Uji anti-penyelundupan tautan tersembunyi via Base64 saat Antilink grup aktif
  const badLinkUserJid = '6287799007788@s.whatsapp.net';
  getDb().run('UPDATE groups SET antilink = 1 WHERE jid = ?', [tagTestGroupJid]);
  const hiddenInviteB64 = Buffer.from('Ayo join https://chat.whatsapp.com/AbCdEfGhIjKlMnOpQrStUv', 'utf8').toString('base64');
  tagTestPayloads.length = 0;
  await handleIncomingMessage(tagTestSock, {
    key: { remoteJid: tagTestGroupJid, participant: badLinkUserJid, fromMe: false, id: 'DCODE_BADLINK_1' },
    pushName: 'TemanMabar',
    message: { conversation: `.dcode ${hiddenInviteB64}` },
  });
  assert(
    !tagTestPayloads.some((p) => String(p?.text || '').includes('chat.whatsapp.com')),
    '.dcode tidak boleh memunculkan link grup WA terlarang saat Antilink aktif!'
  );

  // 39. Uji Live .dcode terhadap Script Obfuscator.io v4 Hoisted (Pola rudal2.js)
  const hoistedObfuscatorScript = [
    'const _0x184ec0 = _0x5dcb;',
    '(function(_0x48d8ea, _0x371736) {',
    '  const _0x52d868 = _0x5dcb, _0x12f5d4 = _0x48d8ea();',
    '  while (true) {',
    '    try {',
    '      const _0x289d93 = parseInt(_0x52d868(300)) / 1 + parseInt(_0x52d868(301)) / 2;',
    '      if (_0x289d93 === _0x371736) break;',
    '      else _0x12f5d4.push(_0x12f5d4.shift());',
    '    } catch (_0x4ac7de) { _0x12f5d4.push(_0x12f5d4.shift()); }',
    '  }',
    '}(_0x1a7c, 740518));',
    "const net = require('net'), http2 = require(_0x184ec0(302));",
    'function _0x1a7c() {',
    "  const _0x5d8599 = ['split', 'utf-8', 'https', '400518abc', '680000xyz', 'http2', 'readFileSync'];",
    '  _0x1a7c = function() { return _0x5d8599; };',
    '  return _0x1a7c();',
    '}',
    'function readLines(_0x8d3d0e) {',
    '  const _0x40c0b2 = _0x184ec0;',
    '  return `${_0x40c0b2(306)}:${_0x8d3d0e[_0x40c0b2(304)](",")[0]}`;',
    '}',
    'function _0x5dcb(_0x11a, _0x22b) {',
    '  const _0xee11 = _0x1a7c();',
    '  return _0x5dcb = function(_0xdd22) { return _0xee11[_0xdd22 - 300]; }, _0x5dcb(_0x11a, _0x22b);',
    '}',
    "readLines(Buffer.from('a,b'));",
  ].join('\n');

  const decodedHoisted = decodeText('auto', hoistedObfuscatorScript);
  assert.strictEqual(decodedHoisted.syntaxValid, true, 'Hasil deobfuscate hoisted wajib valid JS');
  assert(!decodedHoisted.result.includes('_0x'), `Hasil .dcode wajib bersih dari sisa _0x:\n${decodedHoisted.result}`);
  assert(decodedHoisted.result.includes("require('http2')"), 'String array hoisted wajib terdekripsi ke literal asli');
  assert(decodedHoisted.identifiersRenamed >= 1, 'Variabel lokal _0x wajib dirapikan');

  // 39b. Uji .dcode Control-Flow Flattening + Anti-Tamper (pola XCDDOS.js)
  const flattenedScript = [
    'function banner() {',
    "  const order = '2|0|1'.split('|');",
    '  let i = 0;',
    '  while (true) {',
    '    switch (order[i++]) {',
    "      case '0':",
    "        console.log('LANGKAH-B');",
    '        continue;',
    "      case '1':",
    "        console.log('LANGKAH-C');",
    '        continue;',
    "      case '2':",
    "        console.log('LANGKAH-A');",
    '        continue;',
    '    }',
    '    break;',
    '  }',
    '}',
    'function guard() {',
    '  try {',
    "    return Function('return (function() ' + '{}.constructor(\"return this\")( )' + ');')();",
    '  } catch (e) {',
    '    return null;',
    '  }',
    '}',
    'function cabang() {',
    "  if ((('aBcD') === ('aBcD'))) {",
    "    console.log('CABANG-ASYIK');",
    '  } else {',
    "    console.log('CABANG-MATI');",
    '  }',
    '}',
    'guard();',
    'cabang();',
    'banner();',
  ].join('\n');

  const decodedFlat = decodeText('auto', flattenedScript);
  assert.strictEqual(decodedFlat.syntaxValid, true, 'Hasil deobfuscate control-flow flattening wajib valid JS');
  assert(
    !/'\d+(?:\|\d+)+'/.test(decodedFlat.result),
    `String orde flattening wajib hilang:\n${decodedFlat.result}`
  );
  assert(
    !decodedFlat.result.includes('{}.constructor'),
    `Blok anti-tamper (self defending) wajib dibuang:\n${decodedFlat.result}`
  );
  const flatOrder = ['LANGKAH-A', 'LANGKAH-B', 'LANGKAH-C'].map((tag) => decodedFlat.result.indexOf(tag));
  assert(
    flatOrder.every((idx) => idx !== -1) && flatOrder[0] < flatOrder[1] && flatOrder[1] < flatOrder[2],
    `Badan case wajib dirangkai ulang sesuai string orde (A -> B -> C):\n${decodedFlat.result}`
  );
  assert(
    decodedFlat.result.includes('banner();') && !decodedFlat.result.includes('guard();'),
    'Fungsi asli yang dipakai wajib tetap ada, sisa pemanggilan guard wajib ikut terhapus'
  );
  assert(
    decodedFlat.result.includes('CABANG-ASYIK') && !decodedFlat.result.includes('CABANG-MATI'),
    `Opaque predicate wajib dinilai konstan & cabang mati dibuang:\n${decodedFlat.result}`
  );
  assert(
    !decodedFlat.result.includes("=== ('aBcD')") && !decodedFlat.result.includes("!== ('aBcD')"),
    `Perbandingan literal string wajib disederhanakan:\n${decodedFlat.result}`
  );

  // 40. Uji Kontrol VPS & Terminal (.vps, .sh, $ shortcut) — Ketat Khusus Owner!
  // Admin grup & member biasa WAJIB ditolak!
  for (const [labelRole, senderTest] of [
    ['Admin Grup', nonOwnerAdminJid],
    ['Member Biasa', regularMemberJid],
  ]) {
    tagTestPayloads.length = 0;
    await handleIncomingMessage(tagTestSock, {
      key: { remoteJid: tagTestGroupJid, participant: senderTest, fromMe: false, id: `VPS_DENY_${labelRole}` },
      pushName: labelRole,
      message: { conversation: '.sh whoami' },
    });
    assert(
      tagTestPayloads.some((p) => String(p?.text || '').includes('ᴋʜᴜsᴜs ᴏᴡɴᴇʀ')),
      `${labelRole} wajib ditolak saat mencoba .sh!`
    );

    tagTestPayloads.length = 0;
    await handleIncomingMessage(tagTestSock, {
      key: { remoteJid: tagTestGroupJid, participant: senderTest, fromMe: false, id: `DOLLAR_DENY_${labelRole}` },
      pushName: labelRole,
      message: { conversation: '$ echo HACK_ATTEMPT' },
    });
    assert(
      !tagTestPayloads.some((p) => String(p?.text || '').includes('HACK_ATTEMPT')),
      `Shortcut $ wajib diabaikan sepenuhnya untuk ${labelRole}!`
    );
  }

  // Owner menjalankan .vps status, .sh cd /tmp -> $ pwd -> .sh reset -> blokir rm -rf /
  const ownerRealJid = `${config.ownerNumbers[0]}@s.whatsapp.net`;
  tagTestPayloads.length = 0;
  await handleIncomingMessage(tagTestSock, {
    key: { remoteJid: ownerRealJid, fromMe: false, id: 'VPS_STATUS_OWNER_1' },
    pushName: 'OwnerCipi',
    message: { conversation: '.vps' },
  });
  assert(
    tagTestPayloads.some((p) => String(p?.text || '').includes('ʀᴀᴍ ᴠᴘs')),
    'Owner wajib menerima laporan status host .vps!'
  );

  tagTestPayloads.length = 0;
  await handleIncomingMessage(tagTestSock, {
    key: { remoteJid: ownerRealJid, fromMe: false, id: 'SH_CD_TMP_1' },
    pushName: 'OwnerCipi',
    message: { conversation: '.sh cd /tmp' },
  });
  tagTestPayloads.length = 0;
  await handleIncomingMessage(tagTestSock, {
    key: { remoteJid: ownerRealJid, fromMe: false, id: 'SH_DOLLAR_PWD_1' },
    pushName: 'OwnerCipi',
    message: { conversation: '$ pwd && echo CIPI_VPS_OK' },
  });
  assert(
    tagTestPayloads.some(
      (p) => String(p?.text || '').includes('/tmp') && String(p?.text || '').includes('CIPI_VPS_OK')
    ),
    'Direktori kerja .sh wajib persisten ke /tmp dan shortcut $ wajib aktif untuk Owner!'
  );

  tagTestPayloads.length = 0;
  await handleIncomingMessage(tagTestSock, {
    key: { remoteJid: ownerRealJid, fromMe: false, id: 'SH_BLOCK_RM_1' },
    pushName: 'OwnerCipi',
    message: { conversation: '.sh rm -rf /' },
  });
  assert(
    tagTestPayloads.some((p) => {
      const txt = String(p?.text || '');
      return txt.includes('diblokir') || txt.includes('ᴅɪʙʟᴏᴋɪʀ');
    }),
    'Proteksi keselamatan wajib memblokir rm -rf /!'
  );

  await handleIncomingMessage(tagTestSock, {
    key: { remoteJid: ownerRealJid, fromMe: false, id: 'SH_RESET_1' },
    pushName: 'OwnerCipi',
    message: { conversation: '.sh reset' },
  });


  // 41. Fitur Gelombang 3 — Auto-whitelist, Watchdog, Pemindai Tautan, SLA Tiket,
  //     Audit Terminal, 2FA Panel, Raport Mingguan, & Restore Backup.
  const mcWhitelist = require('../lib/mc-whitelist');
  const linkScanner = require('../lib/link-scanner');
  const watchdog = require('../lib/server-watchdog');
  const terminalAudit = require('../lib/terminal-audit');
  const panel2fa = require('../lib/panel-2fa');
  const weeklyReport = require('../lib/weekly-report');
  const { restoreBackup, listBackups } = require('../lib/backup');

  // a) Auto-whitelist setelah .link terverifikasi
  const wlJid = '628900001111@s.whatsapp.net';
  getDb().run(
    'INSERT OR REPLACE INTO links (jid, mc_username, mc_normalized, is_bedrock, status, updated_at) VALUES (?,?,?,?,?,?)',
    [wlJid, 'Cello', 'cello', 0, 'verified', Date.now()]
  );
  const wlCommands = [];
  const wlRes = await mcWhitelist.syncWhitelistForJid(wlJid, {
    send: async (cmd) => {
      wlCommands.push(cmd);
      return { ok: true, via: 'fake', response: 'Added Cello' };
    },
  });
  assert(wlRes.ok && wlRes.status === 'added', 'Auto-whitelist wajib sukses saat server merespons OK');
  assert(wlCommands[0] === 'whitelist add Cello', 'Perintah pertama wajib whitelist add <nama>');
  assert(wlCommands[1] === 'whitelist reload', 'Setelah menambah, whitelist reload wajib dikirim');
  assert.strictEqual(mcWhitelist.getWhitelistState(wlJid).status, 'added', 'Status whitelist wajib tersimpan di DB');
  const wlAgain = await mcWhitelist.syncWhitelistForJid(wlJid, {
    send: async () => {
      throw new Error('tidak boleh dipanggil ulang');
    },
  });
  assert.strictEqual(wlAgain.status, 'already_added', 'Sync ulang wajib idempoten (tidak menembak server dua kali)');

  const wlFail = await mcWhitelist.syncWhitelistForJid('628900002222@s.whatsapp.net', {
    send: async () => ({ ok: false, error: 'server offline' }),
  });
  assert.strictEqual(wlFail.status, 'not_linked', 'Akun tanpa tautan tidak boleh masuk whitelist');

  // b) Pemindai tautan penipuan (shortlink -> judi)
  const shortScan = await linkScanner.scanMessageLinks('ikut yuk https://bit.ly/promo', {
    fetchImpl: async () => ({ status: 301, headers: { get: () => 'https://maxwin77.com/daftar' } }),
  });
  assert(shortScan.blocked, 'Shortlink yang mengarah ke domain judi wajib diblokir');
  assert.strictEqual(linkScanner.inspectUrl('http://45.12.3.4/login').code, 'ip_literal', 'URL ber-IP wajib dicurigai');
  assert.strictEqual(linkScanner.inspectUrl('https://youtu.be/abc').verdict, 'allow', 'YouTube biasa tidak boleh diblokir');
  const safeScan = await linkScanner.scanMessageLinks('nonton https://youtu.be/abc', {});
  assert(!safeScan.blocked, 'Tautan aman tidak boleh diblokir pemindai');

  // c) Watchdog server: /list hanya via RCON, restart hanya pada state eksplisit
  watchdog.resetWatchdogState();
  assert.deepStrictEqual(
    watchdog.parsePlayerList('❄ ᴏɴʟɪɴᴇ • ᴀᴅᴀ 0/20 ᴘᴇᴍᴀɪɴ ᴏɴʟɪɴᴇ ♡'),
    { online: 0, max: 20 },
    'Parser wajib memahami /list kustom plugin'
  );
  assert.deepStrictEqual(watchdog.parsePlayerList('There are 3 of a max of 20 players online'), { online: 3, max: 20 });

  const runningResources = () => ({
    current_state: 'running',
    resources: { memory_bytes: 120, memory_limit_bytes: 2048, cpu_absolute: 4 },
  });
  const listCalls = [];
  const powerSignals = [];
  const runningDeps = {
    isPteroConfigured: () => true,
    isRconConfigured: () => false,
    getServerResources: async () => runningResources(),
    executeMinecraftCommand: async (cmd, opts) => {
      listCalls.push({ cmd, opts });
      return { ok: true, response: '0/20' };
    },
    sendPowerSignal: async (signal) => {
      powerSignals.push(signal);
      return { ok: true, dryRun: true, signal };
    },
  };

  await watchdog.runWatchdogTick({ deps: runningDeps, notify: false });
  assert.strictEqual(listCalls.length, 0, 'Tanpa RCON, watchdog tidak boleh mengirim /list lewat console');
  assert.strictEqual(watchdog.getWatchdogStatus().lastSample.players, null);

  const rconDeps = { ...runningDeps, isRconConfigured: () => true };
  await watchdog.runWatchdogTick({ deps: rconDeps, notify: false });
  assert.strictEqual(listCalls.length, 1, 'Dengan RCON, /list dikirim sekali');
  assert.strictEqual(listCalls[0].opts.rconOnly, true, 'Mode auto tidak boleh fallback ke console');
  assert.deepStrictEqual(watchdog.getWatchdogStatus().lastSample.players, { online: 0, max: 20 });
  await watchdog.runWatchdogTick({ deps: rconDeps, notify: false });
  assert.strictEqual(listCalls.length, 1, '/list wajib di-cache sesuai MC_WATCHDOG_LIST_INTERVAL_MS');

  // API Pterodactyl gagal: status tidak pasti -> hanya insiden, tanpa restart
  watchdog.resetWatchdogState();
  let apiTick = null;
  const apiDownDeps = {
    ...runningDeps,
    getServerResources: async () => {
      throw new Error('ETIMEDOUT');
    },
  };
  for (let i = 0; i < 3; i += 1) apiTick = await watchdog.runWatchdogTick({ deps: apiDownDeps, notify: false });
  assert(apiTick.events.some((ev) => ev.kind === 'api_unreachable'), 'API macet wajib tercatat sebagai insiden');
  assert(!apiTick.events.some((ev) => ev.kind === 'auto_restart'), 'API macet tidak boleh memicu restart');
  assert.strictEqual(powerSignals.length, 0);

  // State eksplisit stopped x3 -> konfirmasi ulang -> restart
  watchdog.resetWatchdogState();
  powerSignals.length = 0;
  const stoppedDeps = {
    ...runningDeps,
    getServerResources: async () => ({
      current_state: 'stopped',
      resources: { memory_bytes: 0, memory_limit_bytes: 2048, cpu_absolute: 0 },
    }),
  };
  let wdDown = null;
  for (let i = 0; i < 3; i += 1) wdDown = await watchdog.runWatchdogTick({ deps: stoppedDeps, notify: false });
  assert(wdDown.events.some((ev) => ev.kind === 'server_down'), 'Insiden server_down wajib tercatat setelah 3 strike');
  assert(wdDown.events.some((ev) => ev.kind === 'auto_restart'), 'Auto-restart wajib dikirim saat state stopped');
  assert.deepStrictEqual(powerSignals, ['restart']);

  // Konfirmasi ulang menunjukkan running -> restart dibatalkan
  watchdog.resetWatchdogState();
  powerSignals.length = 0;
  const flipStates = ['stopped', 'stopped', 'stopped', 'running'];
  let flipIndex = 0;
  const flipDeps = {
    ...runningDeps,
    getServerResources: async () => {
      const current = flipStates[Math.min(flipIndex, flipStates.length - 1)];
      flipIndex += 1;
      return {
        current_state: current,
        resources: { memory_bytes: current === 'running' ? 100 : 0, memory_limit_bytes: 2048, cpu_absolute: 0 },
      };
    },
  };
  let wdFlip = null;
  for (let i = 0; i < 3; i += 1) wdFlip = await watchdog.runWatchdogTick({ deps: flipDeps, notify: false });
  assert(wdFlip.events.some((ev) => ev.kind === 'restart_skipped_unconfirmed'), 'Restart wajib dibatalkan bila konfirmasi ulang tidak down');
  assert.strictEqual(powerSignals.length, 0);

  const wdUp = await watchdog.runWatchdogTick({ deps: runningDeps, notify: false });
  assert(wdUp.events.some((ev) => ev.kind === 'server_recovered'), 'Insiden wajib ditutup otomatis saat server pulih');
  assert(watchdog.listIncidents(5).length >= 1, 'Riwayat insiden wajib bisa dibaca panel');

  // d) Tiket: SLA, rating, eskalasi & auto-close
  const { rateTicket, runTicketSlaSweep } = require('../lib/scheduler');
  const slaTicket = await createSupportTicket({
    senderRawJid: wlJid,
    pushName: 'Cello',
    categoryInput: 'bug',
    subjectInput: 'Uji SLA',
    messageInput: 'Server suka delay saat ramai, tolong dicek ya',
  });
  assert(slaTicket.ok, 'Tiket uji wajib berhasil dibuat');
  const tktRow = getDb().get('SELECT * FROM tickets WHERE ticket_no = ?', [slaTicket.ticketNo]);
  assert(tktRow.sla_due_at > tktRow.created_at, 'sla_due_at wajib diisi sesuai config.tickets.slaHours');

  // rating sebelum ditutup harus ditolak
  const earlyRate = rateTicket({ ticketNoInput: slaTicket.ticketNo, rating: 5, actorRawJid: wlJid });
  assert.strictEqual(earlyRate.reason, 'not_closed', 'Rating hanya boleh setelah tiket ditutup');

  await closeSupportTicket({
    actorRawJid: config.ownerNumbers[0],
    actorName: 'OwnerCipi',
    isStaff: true,
    ticketNoInput: slaTicket.ticketNo,
    resolutionText: 'Sudah dioptimalkan',
  });
  const rated = rateTicket({ ticketNoInput: slaTicket.ticketNo, rating: 5, actorRawJid: wlJid });
  assert(rated.ok && rated.rating === 5, 'Rating 5 bintang wajib tersimpan');
  const ratedAgain = rateTicket({ ticketNoInput: slaTicket.ticketNo, rating: 4, actorRawJid: wlJid });
  assert.strictEqual(ratedAgain.reason, 'already_rated', 'Rating ganda wajib ditolak');

  // eskalasi SLA: tiket lama tanpa respons
  const staleTkt = await createSupportTicket({
    senderRawJid: '628900003333@s.whatsapp.net',
    pushName: 'TemanMabar',
    categoryInput: 'umum',
    subjectInput: 'Belum dijawab',
    messageInput: 'Halo admin, saya menunggu balasan sejak lama sekali',
  });
  getDb().run('UPDATE tickets SET created_at = ? WHERE ticket_no = ?', [Date.now() - 48 * 3600 * 1000, staleTkt.ticketNo]);
  const sweep = await runTicketSlaSweep({ notify: false });
  assert(sweep.escalated.includes(staleTkt.ticketNo), 'Tiket lewat SLA wajib dieskalasi');
  assert(
    getDb().get('SELECT escalated_at FROM tickets WHERE ticket_no = ?', [staleTkt.ticketNo]).escalated_at > 0,
    'escalated_at wajib tersimpan'
  );

  // e) Audit trail terminal
  terminalAudit.logTerminalExec({ actorJid: '6281234567890', source: 'whatsapp', command: 'pm2 status', exitCode: 0, durationMs: 12 });
  terminalAudit.notePtyInput({ sessionKey: 'unit', actorJid: 'panel:admin', source: 'panel-pty', data: 'htop\r' });
  const auditEntries = terminalAudit.listTerminalAudit(10);
  assert(
    auditEntries.some((e) => e.command === 'pm2 status' && e.source === 'whatsapp'),
    'Perintah .sh wajib tercatat di audit terminal'
  );
  assert(
    auditEntries.some((e) => e.command === 'htop' && e.source === 'panel-pty'),
    'Ketik di PTY sampai Enter wajib tercatat di audit terminal'
  );
  assert(terminalAudit.countTerminalAudit() >= 2, 'Total audit terminal wajib terhitung');

  // f) 2FA TOTP + sesi panel
  const twoFaSetup = panel2fa.startSetup('admin');
  assert(twoFaSetup.ok && twoFaSetup.secret.length >= 16, 'Setup 2FA wajib menghasilkan secret base32');
  const twoFaCode = panel2fa.totpAt(twoFaSetup.secret, Date.now());
  assert(panel2fa.verifyTotp(twoFaSetup.secret, twoFaCode), 'Kode TOTP yang dihitung sendiri wajib valid');
  assert(!panel2fa.verifyTotp(twoFaSetup.secret, '000000'), 'Kode TOTP salah wajib ditolak');
  assert(panel2fa.enable2fa(twoFaCode, 'admin').ok && panel2fa.is2faEnabled(), '2FA wajib aktif setelah kode benar');
  panel2fa.registerSession({ jti: 'unit-jti', username: 'admin', ip: '127.0.0.1', userAgent: 'unit-test' });
  assert(panel2fa.isSessionActive('unit-jti'), 'Sesi baru wajib aktif');
  const revokeAll = panel2fa.revokeAllSessions('unit-test');
  assert(revokeAll.revoked >= 1 && !panel2fa.isSessionActive('unit-jti'), 'Logout semua device wajib mencabut sesi');
  assert(panel2fa.disable2fa(panel2fa.totpAt(panel2fa.getSecret(), Date.now()), 'admin').ok, '2FA wajib bisa dinonaktifkan');
  assert(!panel2fa.is2faEnabled(), 'Status 2FA wajib kembali nonaktif');

  // g) Raport mingguan
  const report = weeklyReport.buildWeeklyReport();
  const reportText = weeklyReport.formatWeeklyReport(report);
  assert(reportText.includes('ʀᴀᴘᴏʀᴛ ᴍɪɴɢɢᴜᴀɴ'), 'Raport mingguan wajib punya judul');
  assert(report.users.total >= 1 && typeof report.tickets.opened === 'number', 'Data raport wajib berisi angka nyata');
  assert(report.tickets.avgRating === 5, 'Rating tiket rata-rata wajib terbaca di raport');

  // h) Restore backup (simulasi agar DB uji tidak tertimpa)
  const snapshot = await createBackup('unit-restore');
  const restoreSim = await restoreBackup(snapshot.fileName, { actorJid: 'unit-test', restart: false, simulate: true });
  assert(restoreSim.ok && restoreSim.simulated, 'Restore simulasi wajib sukses tanpa menyentuh DB aktif');
  assert(restoreSim.safetyBackup, 'Restore wajib membuat backup pengaman lebih dulu');
  const rejectedRestore = await restoreBackup('../../etc/passwd', { restart: false, simulate: true });
  assert(!rejectedRestore.ok, 'Path traversal pada restore wajib ditolak');
  assert(listBackups().length >= 1, 'Daftar backup wajib terbaca');


  // 42. Gelombang 4 — Warn, Anti-Raid, FAQ, Voucher, Referral, Statistik, Cloud Backup & Doctor.
  const warnMod = require('../lib/warn');
  const raidGuard = require('../lib/raid-guard');
  const faqMod = require('../lib/faq');
  const voucherMod = require('../lib/voucher');
  const referralMod = require('../lib/referral');
  const commandStats = require('../lib/command-stats');
  const cloudBackup = require('../lib/cloud-backup');
  const doctorMod = require('../lib/doctor');
  const publicStatus = require('../lib/public-status');

  // a) Warn bertingkat + mute otomatis + pembersihan
  const warnGroup = '120363000000001@g.us';
  const warnTarget = '628900009999@s.whatsapp.net';
  const w1 = warnMod.addWarning({ groupJid: warnGroup, targetJid: warnTarget, actorJid: config.ownerNumbers[0], reason: 'spam link' });
  assert.strictEqual(w1.count, 1, 'Warn pertama wajib tercatat sebagai hitungan 1');
  assert.strictEqual(w1.action, 'none', 'Warn di bawah ambang tidak boleh memicu mute');
  warnMod.addWarning({ groupJid: warnGroup, targetJid: warnTarget, actorJid: config.ownerNumbers[0], reason: 'spam lagi' });
  const w3 = warnMod.addWarning({ groupJid: warnGroup, targetJid: warnTarget, actorJid: config.ownerNumbers[0], reason: 'spam ketiga' });
  assert.strictEqual(w3.count, config.warn.muteThreshold, 'Hitungan warn wajib mencapai ambang config');
  assert.strictEqual(w3.action, 'mute', 'Ambang warn wajib memicu auto-mute');
  assert(warnMod.isMuted(warnGroup, warnTarget), 'Member wajib berstatus mute setelah ambang tercapai');
  const muteState = warnMod.getMuteState(warnGroup, warnTarget);
  assert(muteState.remainingMs > 0 && muteState.remainingMs <= config.warn.muteHours * 3600 * 1000, 'Durasi mute wajib sesuai config');
  const summaryWarn = warnMod.getWarnSummary(warnGroup);
  assert(summaryWarn.total === 3 && summaryWarn.members === 1 && summaryWarn.muted === 1, 'Ringkasan warn grup wajib akurat');
  const clearedWarn = warnMod.clearWarnings({ groupJid: warnGroup, targetJid: warnTarget });
  assert.strictEqual(clearedWarn.cleared, 3, 'Semua warn aktif wajib bisa dicabut');
  assert(!warnMod.isMuted(warnGroup, warnTarget), 'Mencabut warn wajib ikut melepas mute');
  const muteManual = warnMod.muteMember({ groupJid: warnGroup, targetJid: warnTarget, hours: 1, reason: 'uji manual' });
  assert(muteManual.ok && warnMod.isMuted(warnGroup, warnTarget), 'Mute manual wajib berfungsi');
  assert(warnMod.unmuteMember({ groupJid: warnGroup, targetJid: warnTarget }).removed, 'Unmute manual wajib mencabut mute');
  assert(warnMod.purgeExpired({ warnDays: 0 }).expiredWarnings >= 0, 'Purge warn kedaluwarsa wajib berjalan tanpa error');

  // b) Anti-raid join guard
  const raidGroup = '120363000000002@g.us';
  const raidSingle = await raidGuard.recordJoins({ groupJid: raidGroup, participants: ['6281@s.whatsapp.net'], notify: false });
  assert.strictEqual(raidSingle.triggered, false);
  const raidBurst = Array.from({ length: config.raidGuard.threshold }, (_, i) => `62877700${i}@s.whatsapp.net`);
  const raidRes = await raidGuard.recordJoins({ groupJid: raidGroup, participants: raidBurst, notify: false });
  assert(raidRes.triggered, 'Lonjakan join melebihi ambang wajib memicu anti-raid');
  assert(raidRes.joins >= config.raidGuard.threshold, 'Jumlah join terdeteksi wajib sesuai');
  assert(raidGuard.listRaidEvents(5).length >= 1, 'Insiden raid wajib tercatat di DB');
  assert(raidGuard.getRaidStatus(raidGroup).threshold === config.raidGuard.threshold, 'Status raid wajib melaporkan ambang');
  const raidCooldown = await raidGuard.recordJoins({ groupJid: raidGroup, participants: raidBurst, notify: false });
  assert(!raidCooldown.triggered, 'Anti-raid wajib menghormati cooldown antar alert');

  // c) FAQ auto-responder
  const faqGroup = '120363000000003@g.us';
  const faqAdd = faqMod.addFaq({ groupJid: faqGroup, keywords: 'ip server, alamat server', answer: 'play.cipismp.id:25565', createdBy: config.ownerNumbers[0] });
  assert(faqAdd.ok && faqAdd.id > 0, 'FAQ baru wajib tersimpan');
  const faqHit = faqMod.findAnswer({ groupJid: faqGroup, text: 'kak minta alamat server dong' });
  assert(faqHit && faqHit.answer === 'play.cipismp.id:25565', 'FAQ wajib cocok dengan variasi kata kunci');
  assert.strictEqual(faqMod.findAnswer({ groupJid: faqGroup, text: 'halo semua apa kabar' }), null, 'Pesan tanpa kata kunci tidak boleh dijawab');
  assert.strictEqual(faqMod.findAnswer({ groupJid: '999@g.us', text: 'alamat server?' }), null, 'FAQ grup lain tidak boleh bocor ke grup berbeda');
  const faqGlobal = faqMod.addFaq({ groupJid: '*', keywords: 'donasi, top up', answer: 'Ketik .owner untuk info donasi', createdBy: config.ownerNumbers[0] });
  assert.strictEqual(faqMod.findAnswer({ groupJid: '999@g.us', text: 'cara donasi gimana?' })?.answer, 'Ketik .owner untuk info donasi', 'FAQ global (*) wajib berlaku di semua grup');
  faqMod.removeFaq(faqGlobal.id);
  assert(faqMod.getFaqStats().hits >= 1, 'Statistik hit FAQ wajib bertambah');
  assert(faqMod.isOnCooldown(faqGroup, '628111@s.whatsapp.net').onCooldown === false, 'Pesan pertama tidak boleh kena cooldown');
  assert(faqMod.isOnCooldown(faqGroup, '628111@s.whatsapp.net').onCooldown === true, 'Pesan kedua dalam jendela wajib kena cooldown');
  assert(faqMod.removeFaq(faqAdd.id).ok, 'FAQ wajib bisa dihapus');

  // d) Voucher & redeem
  const voucherNew = voucherMod.createVoucher({ coins: 750, quota: 2, createdBy: config.ownerNumbers[0], note: 'uji smoke' });
  assert(voucherNew.ok && /^CP-[A-Z0-9]{6}$/.test(voucherNew.code), 'Kode voucher wajib berformat CP-XXXXXX');
  const redeem1 = voucherMod.redeemVoucher({ code: voucherNew.code, jid: '628900009999@s.whatsapp.net' });
  assert(redeem1.ok && redeem1.coins === 750, 'Voucher wajib bisa ditukar sesuai nominal');
  assert.strictEqual(voucherMod.redeemVoucher({ code: voucherNew.code, jid: '628900009999@s.whatsapp.net' }).reason, 'already_claimed', 'Klaim ganda wajib ditolak');
  assert(voucherMod.redeemVoucher({ code: voucherNew.code, jid: '628900001111@s.whatsapp.net' }).ok, 'Kuota kedua wajib bisa dipakai akun lain');
  assert.strictEqual(voucherMod.redeemVoucher({ code: voucherNew.code, jid: '628900002222@s.whatsapp.net' }).reason, 'quota_full', 'Kuota habis wajib ditolak');
  assert.strictEqual(voucherMod.redeemVoucher({ code: 'CP-TIDAKADA', jid: '628900003333@s.whatsapp.net' }).reason, 'not_found', 'Kode tidak dikenal wajib ditolak');
  assert(voucherMod.getVoucherStats().claimed >= 2, 'Statistik voucher wajib mencatat klaim');
  assert(voucherMod.deleteVoucher(voucherNew.code).ok, 'Voucher wajib bisa dihapus Owner');

  // e) Referral
  const inviter = '628900005555@s.whatsapp.net';
  ensureUser(inviter, 'Pengundang');
  const refCode = referralMod.getOrCreateCode(inviter);
  assert(refCode.ok && /^[A-Z0-9]{6}$/.test(refCode.code), 'Kode referral wajib 6 karakter');
  assert.strictEqual(referralMod.getOrCreateCode(inviter).code, refCode.code, 'Kode referral wajib stabil untuk user yang sama');
  const invited = '628900006666@s.whatsapp.net';
  ensureUser(invited, 'TemanBaru');
  const refClaim = referralMod.claimReferral({ code: refCode.code, invitedJid: invited, pushName: 'TemanBaru' });
  assert(refClaim.ok && refClaim.bonusInviter === config.referral.inviterBonus, 'Klaim referral wajib memberi bonus sesuai config');
  assert.strictEqual(referralMod.claimReferral({ code: refCode.code, invitedJid: invited }).reason, 'already_referred', 'Klaim referral ganda wajib ditolak');
  assert.strictEqual(referralMod.claimReferral({ code: refCode.code, invitedJid: inviter }).reason, 'self_referral', 'Self-referral wajib ditolak');
  const refStats = referralMod.getReferralStats(inviter);
  assert(refStats.invited >= 1 && refStats.earned >= config.referral.inviterBonus, 'Statistik referral wajib mencatat undangan');
  assert(referralMod.getTopReferrers(3).some((r) => r.jid === inviter), 'Leaderboard referral wajib memuat pengundang');

  // f) Statistik command
  commandStats.recordCommand('menu');
  commandStats.recordCommand('menu');
  commandStats.recordCommand('ping');
  const statsSummary = commandStats.getStatsSummary();
  assert(statsSummary.today >= 3, 'Statistik hari ini wajib mencatat pemakaian');
  assert(commandStats.getTopCommands(5).some((r) => r.command === 'menu' && Number(r.count) >= 2), 'Command terpopuler wajib terhitung');
  assert.strictEqual(commandStats.getDailySeries(7).length, 7, 'Seri harian wajib 7 titik');
  assert(commandStats.purgeOldStats().cutoff, 'Purge statistik lama wajib mengembalikan cutoff');

  // g) Cloud backup (rclone) — simulasi runner
  const cloudFile = (await createBackup('smoke-cloud')).fileName;
  const realEnabled = config.cloudBackup.enabled;
  const realRemote = config.cloudBackup.remote;
  config.cloudBackup.enabled = true;
  config.cloudBackup.remote = 'gdrive:CipiSMP-Backup';
  const realDryRun = config.dryRun;
  config.dryRun = true;
  const dryUpload = await cloudBackup.uploadBackup(cloudFile);
  assert(dryUpload.ok && dryUpload.simulated, 'DRY_RUN wajib membuat upload cloud tersimulasi');
  config.dryRun = realDryRun;
  assert(cloudBackup.getCloudStatus().simulated >= 1, 'Riwayat upload cloud (simulasi) wajib tercatat');
  const fakeUpload = await cloudBackup.uploadBackup(cloudFile, {
    runner: async (args) => {
      assert(args[0] === 'copyto' && String(args[2]).startsWith('gdrive:CipiSMP-Backup/'), 'Perintah rclone wajib copyto ke remote');
      return { ok: true, stdout: 'Transferred: 220 KB' };
    },
  });
  assert(fakeUpload.ok && !fakeUpload.simulated, 'Upload nyata (runner palsu) wajib sukses & tercatat');
  const failedUpload = await cloudBackup.uploadBackup(cloudFile, { runner: async () => ({ ok: false, error: 'rclone: auth expired' }) });
  assert(!failedUpload.ok, 'Kegagalan rclone wajib dilaporkan gagal');
  assert.strictEqual((await cloudBackup.uploadBackup('tidak-ada.db')).reason, 'file_not_found', 'File hilang wajib ditolak');
  assert((await cloudBackup.uploadLatestBackup({ runner: async () => ({ ok: true }) })).ok, 'Upload backup terbaru wajib memilih file terbaru');
  config.cloudBackup.enabled = realEnabled;
  config.cloudBackup.remote = realRemote;

  // h) Doctor + status publik
  const doctorReport = doctorMod.runDoctor({ commandCount: commands.size });
  assert(doctorReport.total >= 10 && Array.isArray(doctorReport.checks), 'Doctor wajib menjalankan seluruh pemeriksaan');
  assert(doctorReport.checks.some((c) => c.id === 'db_integrity' && c.status === 'ok'), 'Integritas SQLite wajib OK');
  assert(doctorReport.checks.some((c) => c.id === 'backup'), 'Doctor wajib memeriksa kesegaran backup');
  assert(doctorMod.formatDoctorReport(doctorReport).includes('Status :'), 'Format laporan doctor wajib valid');

  const statusSnapshot = publicStatus.buildPublicStatus({ commandCount: commands.size, waStatus: 'connected' });
  assert(statusSnapshot.bot.commands === commands.size, 'Status publik wajib memuat jumlah command');
  assert(typeof statusSnapshot.community.members === 'number', 'Status publik wajib memuat jumlah member');
  const statusHtml = publicStatus.renderStatusHtml(statusSnapshot);
  assert(statusHtml.includes('<!DOCTYPE html>') && statusHtml.includes('Cipi'), 'Halaman /status wajib berupa HTML valid');
  assert(!statusHtml.includes('PANEL_PASSWORD'), 'Halaman publik tidak boleh membocorkan rahasia');


  // 43. Gelombang 5A — Marketplace, Musim, Anti-Kasar & Absensi Event MC.
  const marketMod = require('../lib/marketplace');
  const seasonMod = require('../lib/season');
  const toxicMod = require('../lib/antitoxic');
  const attendanceMod = require('../lib/attendance');
  const { addBalance: addCoins, getEconomy: getWallet } = require('../lib/economy');

  // a) Marketplace escrow
  const sellerJid = '628911110001@s.whatsapp.net';
  const buyerJid = '628911110002@s.whatsapp.net';
  ensureUser(sellerJid, 'PenjualSmoke');
  ensureUser(buyerJid, 'PembeliSmoke');
  addCoins(buyerJid, 6000);

  const listing = marketMod.createListing({ sellerJid, itemName: 'Batang Oak x64', qty: 64, price: 1500 });
  assert(listing.ok && listing.id > 0, 'Listing marketplace wajib berhasil dibuat');
  assert.strictEqual(marketMod.createListing({ sellerJid, itemName: 'x', price: 10 }).reason, 'invalid_item', 'Nama item terlalu pendek wajib ditolak');
  assert.strictEqual(marketMod.createListing({ sellerJid, itemName: 'Diamond', price: 1 }).reason, 'price_too_low', 'Harga di bawah minimum wajib ditolak');

  const marketplaceOpen = marketMod.listOpenListings({ limit: 5 });
  assert(marketplaceOpen.some((l) => l.id === listing.id && l.status === 'open'), 'Listing wajib tampil di pasar');
  assert.strictEqual(marketMod.buyListing({ buyerJid: sellerJid, id: listing.id }).reason, 'own_listing', 'Tidak boleh membeli listing sendiri');

  const balanceBefore = getWallet(buyerJid).balance;
  const bought = marketMod.buyListing({ buyerJid, id: listing.id });
  assert(bought.ok, 'Pembelian escrow wajib sukses');
  assert.strictEqual(getWallet(buyerJid).balance, balanceBefore - 1500, 'Saldo pembeli wajib berkurang sesuai harga');
  assert(getWallet(sellerJid).balance >= 1500, 'Penjual wajib menerima koin');
  assert.strictEqual(marketMod.buyListing({ buyerJid, id: listing.id }).reason, 'not_open', 'Listing terjual tidak boleh dibeli dua kali');

  const expensive = marketMod.createListing({ sellerJid, itemName: 'Elytra', price: 999999 });
  assert.strictEqual(expensive.ok, false, 'Harga melebihi batas config wajib ditolak');

  const toCancel = marketMod.createListing({ sellerJid, itemName: 'Netherite x4', price: 3200 });
  assert(marketMod.cancelListing({ sellerJid: buyerJid, id: toCancel.id }).reason, 'not_owner', 'Hanya penjual yang boleh membatalkan');
  assert(marketMod.cancelListing({ sellerJid, id: toCancel.id }).ok, 'Penjual wajib bisa membatalkan listing');
  const cancelledListing = marketMod.getListing(toCancel.id);
  assert.strictEqual(cancelledListing.status, 'cancelled', 'Status listing batal wajib tersimpan');

  getDb().run('UPDATE market_listings SET expires_at = ? WHERE id = ?', [Date.now() - 1000, toCancel.id]);
  getDb().run("UPDATE market_listings SET status = 'open', expires_at = ? WHERE id = ?", [Date.now() - 1000, toCancel.id]);
  assert(marketMod.expireListings().expired >= 1, 'Listing lewat waktu wajib ditandai expired');
  assert(marketMod.getMarketStats().soldAllTime >= 1, 'Statistik marketplace wajib mencatat penjualan');

  // b) Musim & Hall of Fame
  const seasonStatus = seasonMod.getSeasonStatus();
  assert(seasonStatus.active && seasonStatus.active.daysLeft > 0, 'Musim aktif wajib tersedia otomatis');
  seasonMod.addPoints(sellerJid, { points: 140, messages: 20, commands: 4 });
  seasonMod.addPoints(buyerJid, { points: 90, messages: 12, commands: 2 });
  seasonMod.addPoints('628911110003@s.whatsapp.net', { points: 30 });

  const board = seasonMod.getLeaderboard(5);
  assert.strictEqual(board[0].jid, sellerJid, 'Poin tertinggi wajib berada di peringkat 1');
  const sellerRank = seasonMod.getRank(sellerJid);
  assert.strictEqual(sellerRank.rank, 1, 'Peringkat member wajib akurat');

  const sellerCoinsBeforeSeason = getWallet(sellerJid).balance;
  const closedSeason = seasonMod.closeSeason({ notify: false });
  assert(closedSeason.ok && closedSeason.top.length >= 3, 'Penutupan musim wajib mencatat peserta');
  assert.strictEqual(closedSeason.rewards[0], config.season.rewardTop1, 'Hadiah juara 1 wajib sesuai config');
  assert(getWallet(sellerJid).balance >= sellerCoinsBeforeSeason + config.season.rewardTop1, 'Koin hadiah musim wajib dikreditkan');
  assert(seasonMod.hallOfFame(10).some((h) => h.jid === sellerJid && h.rank === 1), 'Hall of Fame wajib menyimpan juara');
  assert.strictEqual(seasonMod.closeSeason({ notify: false }).ok, false, 'Musim yang sudah ditutup tidak bisa ditutup lagi');
  const nextSeason = seasonMod.getSeasonStatus();
  assert(nextSeason.active && nextSeason.active.name !== closedSeason.season, 'Musim baru wajib dibuat otomatis');

  // c) Anti-kasar
  const toxicGroup = '120363000000010@g.us';
  const toxicMember = '628911110004@s.whatsapp.net';
  ensureUser(toxicMember, 'AnggotaSmoke');
  const seeded = toxicMod.ensureSeedWords();
  assert(seeded.seeded >= 20 || toxicMod.listWords(50).length >= 20, 'Daftar kata kasar bawaan wajib terisi');

  assert(toxicMod.isEnabledForGroup(toxicGroup), 'Filter wajib aktif bawaan di grup');
  assert.strictEqual(toxicMod.scanMessage({ groupJid: toxicGroup, jid: toxicMember, body: 'halo kakak main yuk' }).violated, false, 'Pesan bersih tidak boleh dianggap pelanggaran');
  const toxicScan = toxicMod.scanMessage({ groupJid: toxicGroup, jid: toxicMember, body: 'dasar anjing kamu' });
  assert(toxicScan.violated && toxicScan.words.includes('anjing'), 'Kata kasar wajib terdeteksi');
  assert(toxicScan.warn && toxicScan.warn.count >= 1, 'Pelanggaran wajib menjadi warn otomatis');
  assert(toxicScan.shouldDelete, 'Pesan pelanggaran wajib ditandai untuk dihapus');
  assert(toxicMod.findMatches('k0nt0l banget').includes('kontol'), 'Obfuscation leet wajib tetap terdeteksi');
  assert.strictEqual(toxicMod.scanMessage({ groupJid: toxicGroup, jid: toxicMember, body: 'anjing', isAdmin: true }).violated, false, 'Admin grup wajib dikecualikan');
  toxicMod.setFlag(toxicGroup, 'antitoxic', false);
  assert(!toxicMod.isEnabledForGroup(toxicGroup), 'Flag grup off wajib mematikan filter');
  assert.strictEqual(toxicMod.scanMessage({ groupJid: toxicGroup, jid: toxicMember, body: 'anjing' }).reason, 'disabled', 'Filter mati tidak boleh memproses pesan');
  toxicMod.setFlag(toxicGroup, 'antitoxic', true);
  assert(toxicMod.getStats().hitsTotal >= 1, 'Statistik pelanggaran wajib tercatat');
  const customWord = toxicMod.addWord('smoketestkasar', { addedBy: sellerJid });
  assert(customWord.ok && toxicMod.findMatches('dasar smoketestkasar').length === 1, 'Kata tambahan wajib berfungsi');
  assert(toxicMod.removeWord('smoketestkasar').ok, 'Kata tambahan wajib bisa dihapus');

  // d) Absensi event MC
  const attendanceEvent = attendanceMod.openEvent({ title: 'Mabar Sabtu Smoke', minutes: 15, openedBy: sellerJid });
  assert(attendanceEvent.ok && /^EV-[A-Z0-9]{6}$/.test(attendanceEvent.code), 'Kode absensi wajib berformat EV-XXXXXX');
  assert(attendanceEvent.closesAt > Date.now(), 'Waktu tutup wajib di masa depan');
  assert(attendanceMod.getActiveEvents().some((e) => e.code === attendanceEvent.code), 'Event wajib tampil sebagai aktif');

  const checkLinked = attendanceMod.checkIn({ code: attendanceEvent.code, mcUsername: 'CelloSmoke', jid: buyerJid });
  assert(checkLinked.ok && checkLinked.linked, 'Check-in akun tertaut wajib sukses');
  assert(checkLinked.rewardCoins === config.attendance.rewardCoins, 'Hadiah koin check-in wajib sesuai config');
  assert.strictEqual(attendanceMod.checkIn({ code: attendanceEvent.code, mcUsername: 'CelloSmoke', jid: buyerJid }).reason, 'already_checked_in', 'Check-in ganda wajib ditolak');

  const checkUnlinked = attendanceMod.checkIn({ code: attendanceEvent.code, mcUsername: 'SteveSmoke' });
  assert(checkUnlinked.ok && !checkUnlinked.linked, 'Pemain tanpa tautan tetap wajib tercatat hadir');

  const mcCheckIn = attendanceMod.handleMinecraftMessage({ player: '.AlexBE', message: `hadir kak ${attendanceEvent.code}` });
  assert(mcCheckIn.ok, 'Kode event di chat Minecraft wajib membuat check-in otomatis');
  assert.strictEqual(attendanceMod.handleMinecraftMessage({ player: 'Steve', message: 'halo semua' }).reason, 'no_code', 'Chat tanpa kode tidak boleh diproses');

  const attendanceSummary = attendanceMod.getEventSummary(attendanceEvent.id);
  assert.strictEqual(attendanceSummary.participants, 3, 'Rekap peserta wajib sesuai jumlah check-in');
  assert.strictEqual(attendanceSummary.linked, 1, 'Rekap akun tertaut wajib akurat');
  assert(attendanceMod.getEventRecords(attendanceEvent.id).length === 3, 'Daftar peserta wajib bisa dibaca');
  assert(attendanceMod.closeEvent({ id: attendanceEvent.id }).ok, 'Event wajib bisa ditutup');
  assert.strictEqual(attendanceMod.checkIn({ code: attendanceEvent.code, mcUsername: 'Herobrine' }).reason, 'event_closed', 'Check-in setelah ditutup wajib ditolak');
  assert(attendanceMod.getStats().checkins >= 3, 'Statistik absensi wajib mencatat check-in');

  // =====================================================================
  // GELOMBANG 5B — Staff Panel, Broadcast Terjadwal, AI Tools, Misi Komunitas
  // =====================================================================
  const panelStaff = require('../lib/panel-staff');
  const bcSchedule = require('../lib/broadcast-schedule');
  const aiTools = require('../lib/ai-tools');
  const communityGoals = require('../lib/community-goals');
  const econ = require('../lib/economy');

  // a. Staff panel multi-user & role
  const seededRoles = panelStaff.ensureDefaults();
  assert.ok(seededRoles.seeded === 0 || seededRoles.seeded === 3, 'Tiga role sistem wajib ter-seed oleh migrasi/ensureDefaults');
  const roleNames = panelStaff.listRoles().map((r) => r.name).sort();
  assert.deepStrictEqual(roleNames, ['moderator', 'owner', 'viewer'], 'Role owner/moderator/viewer wajib tersedia');
  assert.strictEqual(panelStaff.getRole('owner').permissions.length, panelStaff.ALL_PERMISSIONS.length);

  const createdMod = panelStaff.createStaff({
    username: 'SmokeMod',
    password: 'SmokeModPass2026',
    role: 'moderator',
    displayName: 'Smoke Moderator',
    createdBy: 'smoke',
  });
  assert(createdMod.ok, 'Akun moderator wajib bisa dibuat');
  assert.strictEqual(createdMod.username, 'smokemod', 'Username wajib dinormalisasi lowercase');
  assert.strictEqual(panelStaff.createStaff({ username: 'smokemod', password: 'SmokeModPass2026' }).reason, 'duplicate');
  assert.strictEqual(panelStaff.createStaff({ username: 'abc', password: 'pendek' }).reason, 'weak_password');
  assert.strictEqual(panelStaff.createStaff({ username: 'admin', password: 'AdminPass2026' }).reason, 'username_reserved');

  assert.strictEqual(panelStaff.authenticate('smokemod', 'salah-sekali').reason, 'wrong_password');
  const modAuth = panelStaff.authenticate('smokemod', 'SmokeModPass2026');
  assert(modAuth.ok && modAuth.role === 'moderator', 'Login moderator wajib sukses');

  const modActor = panelStaff.resolveActor('smokemod');
  assert.strictEqual(panelStaff.hasPermission(modActor, 'view'), true);
  assert.strictEqual(panelStaff.hasPermission(modActor, 'users'), true);
  assert.strictEqual(panelStaff.hasPermission(modActor, 'vps'), false, 'Moderator tidak boleh akses VPS');
  assert.strictEqual(panelStaff.hasPermission(modActor, 'admin'), false, 'Moderator tidak boleh kelola staff');
  const builtInActor = panelStaff.resolveActor(require('../config').panel.username);
  assert(builtInActor && builtInActor.builtIn, 'Akun bawaan wajib jadi owner penuh');
  assert.strictEqual(panelStaff.hasPermission(builtInActor, 'vps'), true);

  const viewerAcc = panelStaff.createStaff({ username: 'smokeviewer', password: 'SmokeViewer2026', role: 'viewer' });
  assert(viewerAcc.ok);
  assert.strictEqual(panelStaff.hasPermission(panelStaff.resolveActor('smokeviewer'), 'broadcast'), false);
  assert.strictEqual(panelStaff.updateStaff({ username: 'smokeviewer', patch: { role: 'ngawur' } }).reason, 'invalid_role');

  const ownerCreated = panelStaff.createStaff({ username: 'smokeowner', password: 'SmokeOwner2026', role: 'owner', createdBy: 'smoke' });
  assert(ownerCreated.ok);
  assert.strictEqual(panelStaff.updateStaff({ username: 'smokeowner', patch: { role: 'viewer' } }).ok, true, 'Owner bisa diturunkan bila masih ada owner lain');
  assert.strictEqual(panelStaff.deleteStaff('admin').reason, 'builtin_protected', 'Akun bawaan tidak boleh dihapus');
  assert.strictEqual(panelStaff.deleteStaff('smokemod').ok, true);
  assert.strictEqual(panelStaff.resolveActor('smokemod'), null, 'Akun terhapus wajib tidak bisa dipakai');

  // b. Broadcast terjadwal & tersegmentasi
  const bcTarget = '628120000777@s.whatsapp.net';
  ensureUser(bcTarget, 'SmokeBcTarget');
  getDb().run(
    "INSERT OR REPLACE INTO links (jid, mc_username, mc_normalized, mc_uuid, is_bedrock, status, verify_code, verify_expires_at, linked_at, updated_at) VALUES (?, ?, ?, NULL, 0, 'verified', NULL, NULL, ?, ?)",
    [bcTarget, 'SmokeSteve', 'smokesteve', Date.now(), Date.now()]
  );

  const scheduled = bcSchedule.createScheduledBroadcast({
    message: 'Smoke test: event mabar malam ini!',
    audience: 'linked_mc',
    scheduledAt: Date.now() + 5 * 60 * 1000,
    createdBy: 'smoke',
  });
  assert(scheduled.ok, 'Broadcast terjadwal wajib dibuat');
  assert.strictEqual(scheduled.audience, 'linked_mc');
  assert.strictEqual(bcSchedule.createScheduledBroadcast({ message: 'Halo dunia', audience: 'ngawur', scheduledAt: Date.now() + 60000 }).reason, 'invalid_audience');
  assert.strictEqual(bcSchedule.createScheduledBroadcast({ message: 'Halo dunia', scheduledAt: Date.now() + 1000 }).reason, 'time_too_soon');
  assert.strictEqual(bcSchedule.createScheduledBroadcast({ message: '', scheduledAt: Date.now() + 60000 }).reason, 'invalid_message');
  assert(bcSchedule.resolveAudience('linked_mc').some((r) => r.jid === bcTarget), 'Segmen linked_mc wajib memuat akun tertaut');
  assert.strictEqual(bcSchedule.resolveAudience('level10').length, 0, 'Segmen level10 wajib kosong untuk member baru');

  getDb().run('UPDATE scheduled_broadcasts SET scheduled_at = ? WHERE id = ?', [Date.now() - 500, scheduled.id]);
  const delivered = [];
  const runResult = await bcSchedule.runDueBroadcasts({
    sock: { sendMessage: async (jid, payload) => delivered.push({ jid, text: payload.text }) },
  });
  assert(runResult.processed >= 1, 'Broadcast jatuh tempo wajib diproses');
  assert(delivered.some((d) => d.jid === bcTarget), 'Pesan wajib terkirim ke audiens terpilih');
  const sentRow = getDb().get('SELECT status, delivered FROM scheduled_broadcasts WHERE id = ?', [scheduled.id]);
  assert.strictEqual(sentRow.status, 'sent');
  assert(sentRow.delivered >= 1);

  const queuedBroadcast = bcSchedule.createScheduledBroadcast({
    message: 'Pesan yang akan dibatalkan',
    audience: 'all',
    scheduledAt: Date.now() + 30 * 60 * 1000,
  });
  assert(queuedBroadcast.ok);
  assert(bcSchedule.cancelScheduledBroadcast(queuedBroadcast.id, 'smoke').ok, 'Broadcast menunggu wajib bisa dibatalkan');
  assert.strictEqual(bcSchedule.cancelScheduledBroadcast(queuedBroadcast.id).reason, 'not_pending');
  assert(bcSchedule.getScheduledStats().sent >= 1);

  // c. AI translate & OCR
  assert.strictEqual(aiTools.normalizeLanguage('jp'), 'Jepang');
  assert.strictEqual(aiTools.normalizeLanguage('EN'), 'Inggris');
  assert.strictEqual(aiTools.normalizeLanguage(''), null);
  const fakeGemini = async () => ({ candidates: [{ content: { parts: [{ text: 'Hello, adventurer!' }] } }] });
  const translated = await aiTools.translateText({ text: 'Halo, petualang!', targetLang: 'en', fetchImpl: fakeGemini, apiKey: 'smoke-key' });
  assert(translated.ok, 'Terjemahan wajib berhasil dengan respons AI valid');
  assert.strictEqual(translated.text, 'Hello, adventurer!');
  assert.strictEqual(translated.targetLang, 'Inggris');

  const fakeOpenAi = async (url, opts) => {
    const body = JSON.parse(opts.body);
    assert.strictEqual(url.includes('chat/completions'), true);
    assert(Array.isArray(body.messages[0].content), 'OCR provider OpenAI wajib mengirim content multimodal');
    return { choices: [{ message: { content: 'Harga: 1500 koin' } }] };
  };
  const ocrSaved = { provider: require('../config').ai.provider, baseUrl: require('../config').ai.baseUrl };
  require('../config').ai.provider = 'openai';
  require('../config').ai.baseUrl = 'https://api.openai.com/v1';
  const ocr = await aiTools.ocrImage({ buffer: Buffer.from('smoke-image'), mime: 'image/png', fetchImpl: fakeOpenAi, apiKey: 'smoke-key' });
  assert(ocr.ok && ocr.text === 'Harga: 1500 koin', 'OCR wajib mengembalikan teks hasil AI');
  require('../config').ai.provider = ocrSaved.provider;
  require('../config').ai.baseUrl = ocrSaved.baseUrl;

  assert.strictEqual((await aiTools.ocrImage({ buffer: Buffer.alloc(0) })).reason, 'empty_image');
  assert.strictEqual((await aiTools.translateText({ text: '   ' })).reason, 'empty_text');
  const noKey = await aiTools.translateText({ text: 'halo', apiKey: '' });
  assert(noKey.ok || noKey.reason === 'missing_key', 'Tanpa API key wajib gagal dengan alasan missing_key');
  assert.strictEqual(typeof aiTools.getAiToolsStatus().hasKey, 'boolean');

  // d. Misi komunitas mingguan
  const weekKey = communityGoals.getWeekKey();
  assert(/^\d{4}-W\d{2}$/.test(weekKey), 'Kunci minggu wajib berformat YYYY-Www');
  assert.strictEqual(communityGoals.getWeekKey(new Date('2026-01-01T00:00:00+07:00')), '2026-W01');

  const goalSummary = communityGoals.getGoalSummary();
  assert.strictEqual(goalSummary.goals.length, 3, 'Tiga misi mingguan wajib tersedia');
  const goalChat = goalSummary.goals.find((g) => g.code === 'chat');
  assert(goalChat.target > 0 && goalChat.rewardCoins > 0);

  const goalUser = '628120000888@s.whatsapp.net';
  ensureUser(goalUser, 'SmokeGoalPlayer');
  const beforeBalance = econ.getEconomy(goalUser).balance;
  assert(communityGoals.recordProgress('chat', goalUser, 3).ok, 'Progress misi chat wajib tercatat');
  getDb().run("UPDATE community_goals SET target = 2, progress = 0 WHERE week_key = ? AND code = 'chat'", [weekKey]);
  const finished = communityGoals.recordProgress('chat', goalUser, 2);
  assert(finished.completed, 'Misi wajib selesai setelah target tercapai');
  const goalRow = getDb().get('SELECT status FROM community_goals WHERE week_key = ? AND code = ?', [weekKey, 'chat']);
  assert.strictEqual(goalRow.status, 'completed');
  assert(econ.getEconomy(goalUser).balance > beforeBalance, 'Reward misi wajib menambah saldo kontributor');
  assert(communityGoals.recordProgress('chat', goalUser, 1).skipped, 'Misi selesai tidak boleh menambah progres lagi');
  assert(communityGoals.getTopContributors(finished.goalId, 3).length >= 1);

  // =====================================================================
  // GELOMBANG 6 — KEAMANAN LANJUTAN
  // =====================================================================
  const auditIntegrity = require('../lib/audit-integrity');
  const guard = require('../lib/panel-guard');
  const lockdownMod = require('../lib/lockdown');
  const backupCrypto = require('../lib/backup-crypto');
  const securityAudit = require('../lib/security-audit');

  // a. Rantai audit tamper-evident
  addAuditLog({ level: 'warn', category: 'smoke', actorJid: 'smoke', target: 'chain', action: 'chain_probe', details: { n: 1 } });
  const chainOk = auditIntegrity.verifyChain({ limit: 5000 });
  assert(chainOk.ok, 'Rantai audit baru wajib utuh');
  assert(chainOk.verified >= 1, 'Minimal satu entri rantai wajib terverifikasi');

  const targetLog = getDb().get(
    'SELECT l.id, l.details_json FROM logs l JOIN audit_chain c ON c.log_id = l.id ORDER BY l.id ASC LIMIT 1'
  );
  getDb().run('UPDATE logs SET details_json = ? WHERE id = ?', ['{"dirusak":true}', targetLog.id]);
  const chainBroken = auditIntegrity.verifyChain({ limit: 5000 });
  assert(!chainBroken.ok, 'Perubahan log wajib membuat rantai terdeteksi rusak');
  assert.strictEqual(chainBroken.reason, 'hash_mismatch');
  getDb().run('UPDATE logs SET details_json = ? WHERE id = ?', [targetLog.details_json, targetLog.id]);
  assert(auditIntegrity.verifyChain({ limit: 5000 }).ok, 'Rantai wajib kembali utuh setelah data dipulihkan');

  const chainStatus = auditIntegrity.getIntegrityStatus();
  assert(chainStatus.entries >= 1 && chainStatus.head.length >= 32, 'Status rantai wajib punya head hash');
  assert(Array.isArray(auditIntegrity.getRecentEntries(3)));

  // b. Panel guard: allowlist, lockout, eskalasi, sesi
  const configMod = require('../config');
  const savedAllow = configMod.security.panelAllowlist;
  configMod.security.panelAllowlist = '10.10.0.0/16';
  assert(guard.isIpAllowed('10.10.5.4').allowed, 'CIDR allowlist wajib cocok');
  assert(!guard.isIpAllowed('172.16.0.1').allowed, 'IP luar allowlist wajib ditolak');
  configMod.security.panelAllowlist = savedAllow;

  guard.clearAllLocks('smoke');
  for (let i = 0; i < 5; i++) guard.registerFailure({ ip: '203.0.113.77', username: 'smokeprobe' });
  const lockState = guard.checkLogin({ ip: '203.0.113.77', username: 'smokeprobe' });
  assert(!lockState.allowed && lockState.reason === 'locked', 'Lockout wajib aktif setelah ambang batas');
  assert(lockState.retryAfterSec > 0);
  guard.registerFailure({ ip: '203.0.113.77', username: 'smokeprobe' });
  const escalatedLock = guard.getGuardStatus().activeLocks.find((l) => l.key === 'ip:203.0.113.77');
  assert(escalatedLock.strikes >= 2, 'Durasi lockout wajib meningkat (strikes)');
  assert(guard.clearAllLocks('smoke').cleared >= 1, 'Lockout wajib bisa dibersihkan');
  assert(guard.getGuardStatus().failures24h >= 5, 'Riwayat kegagalan wajib tercatat');

  // c. Lockdown darurat
  const lockdownOn = lockdownMod.enable({ actor: 'smoke', reason: 'uji smoke', minutes: 5 });
  assert(lockdownOn.active, 'Lockdown wajib aktif');
  const blockedMember = lockdownMod.guardCommand({ isOwner: false, commandName: 'saldo', senderJid: '628999@s.whatsapp.net' });
  assert(blockedMember.blocked, 'Command member wajib diblokir saat lockdown');
  assert(!lockdownMod.guardCommand({ isOwner: true, commandName: 'lockdown' }).blocked, 'Owner tetap boleh menjalankan command');
  const heldBroadcast = await bcSchedule.runDueBroadcasts({ sock: { sendMessage: async () => {} } });
  assert.strictEqual(heldBroadcast.held, true, 'Broadcast terjadwal wajib ditahan saat lockdown');
  lockdownMod.disable({ actor: 'smoke' });
  assert.strictEqual(lockdownMod.isActive(), false, 'Lockdown wajib bisa dimatikan');

  // d. Postur keamanan
  const posture = securityAudit.runSecurityAudit();
  assert(posture.checks.length >= 12, 'Audit keamanan wajib memeriksa minimal 12 aspek');
  assert(posture.score >= 0 && posture.score <= 100, 'Skor keamanan wajib 0-100');
  assert(['A', 'B', 'C', 'D'].includes(posture.grade), 'Grade wajib A-D');
  assert(Array.isArray(posture.suggestions));
  const failedChecks = posture.checks.filter((c) => c.status === 'fail').map((c) => c.id);
  assert(posture.totals.pass + posture.totals.warn + posture.totals.fail === posture.checks.length);

  // e. Enkripsi backup AES-256-GCM
  const plain = Buffer.from('SQLite format 3' + String.fromCharCode(0).repeat(40));
  const encrypted = backupCrypto.encryptBuffer(plain, { key: 'smoke-key-32-characters-panjang!!' });
  assert(encrypted.ok && encrypted.buffer.subarray(0, 6).toString() === 'CPENC1', 'Header enkripsi wajib CPENC1');
  const decrypted = backupCrypto.decryptBuffer(encrypted.buffer, { key: 'smoke-key-32-characters-panjang!!' });
  assert(decrypted.ok && decrypted.buffer.equals(plain), 'Dekripsi wajib mengembalikan data identik');
  assert.strictEqual(backupCrypto.decryptBuffer(encrypted.buffer, { key: 'kunci-salah' }).reason, 'bad_key_or_tampered');
  const tamperedCipher = Buffer.from(encrypted.buffer);
  tamperedCipher[tamperedCipher.length - 1] ^= 0x01;
  assert.strictEqual(backupCrypto.decryptBuffer(tamperedCipher, { key: 'smoke-key-32-characters-panjang!!' }).reason, 'bad_key_or_tampered');
  assert.strictEqual(backupCrypto.decryptBuffer(Buffer.from('bukan-terenkripsi'), { key: 'x' }).reason, 'invalid_payload');

  // f. Regresi audit menyeluruh 2026-12 (bug fungsional yang ditemukan)
  // f1. Broadcast terjadwal saat socket offline harus DITAHAN, bukan "sent"
  const notifierMod = require('../lib/notifier');
  notifierMod.detachSock();
  const drySaved = configMod.dryRun;
  configMod.dryRun = false;
  const offlineBc = bcSchedule.createScheduledBroadcast({
    message: 'Uji tahan socket offline',
    audience: 'linked_mc',
    scheduledAt: Date.now() + 5 * 60 * 1000,
    createdBy: 'smoke',
  });
  assert(offlineBc.ok, 'Jadwal uji offline wajib dibuat');
  getDb().run('UPDATE scheduled_broadcasts SET scheduled_at = ? WHERE id = ?', [Date.now() - 1000, offlineBc.id]);
  const offlineRun = await bcSchedule.runDueBroadcasts();
  assert.strictEqual(offlineRun.deferred, 1, 'Broadcast tanpa socket wajib dilaporkan deferred');
  const offlineRow = getDb().get('SELECT status, delivered, message_note FROM scheduled_broadcasts WHERE id = ?', [offlineBc.id]);
  assert.strictEqual(offlineRow.status, 'scheduled', 'Status wajib tetap scheduled agar dicoba ulang');
  assert.strictEqual(offlineRow.delivered, 0);
  assert(/Menunggu socket/.test(offlineRow.message_note), 'Catatan wajib menjelaskan penundaan');
  // Retry berikutnya tidak boleh membanjiri WhatsApp (dibatasi 5 menit)
  assert.strictEqual((await bcSchedule.runDueBroadcasts()).processed, 0, 'Retry wajib dibatasi 5 menit');
  getDb().run('UPDATE scheduled_broadcasts SET last_attempt_at = ? WHERE id = ?', [Date.now() - 6 * 60 * 1000, offlineBc.id]);
  const failingSock = { sendMessage: async () => { throw new Error('uji gagal kirim'); } };
  await bcSchedule.runDueBroadcasts({ sock: failingSock });
  const failedRow = getDb().get('SELECT status FROM scheduled_broadcasts WHERE id = ?', [offlineBc.id]);
  assert.strictEqual(failedRow.status, 'failed', 'Semua pengiriman gagal wajib berstatus failed, bukan sent');
  // Batas waktu cepat: `.jadwal 1m` harus diterima
  assert(bcSchedule.createScheduledBroadcast({ message: 'Uji 1 menit', audience: 'all', scheduledAt: Date.now() + 60000 }).ok,
    'Jadwal 1 menit wajib diterima');
  configMod.dryRun = drySaved;

  // f2. Hadiah misi komunitas tidak boleh melebihi pool
  const capWeek = communityGoals.getWeekKey();
  communityGoals.getGoalSummary();
  getDb().run("UPDATE community_goals SET target = 100, progress = 0, reward_coins = 2500, status = 'active' WHERE week_key = ? AND code = 'command'", [capWeek]);
  const capJids = [];
  for (let i = 0; i < 41; i++) {
    const jid = `62812${String(300000 + i)}@s.whatsapp.net`;
    ensureUser(jid, `CapPlayer${i}`);
    capJids.push(jid);
    communityGoals.recordProgress('command', jid, 1);
  }
  const capLast = '628129999001@s.whatsapp.net';
  ensureUser(capLast, 'CapLast');
  const capBefore = {};
  for (const jid of [...capJids, capLast]) capBefore[jid] = econ.getEconomy(jid).balance;
  getDb().run("UPDATE community_goals SET target = 41 WHERE week_key = ? AND code = 'command'", [capWeek]);
  const capDone = communityGoals.recordProgress('command', capLast, 1);
  assert(capDone.completed, 'Misi uji cap wajib selesai');
  let paidTotal = 0;
  let paidUsers = 0;
  for (const jid of [...capJids, capLast]) {
    const delta = econ.getEconomy(jid).balance - capBefore[jid];
    if (delta > 0) { paidTotal += delta; paidUsers += 1; }
  }
  assert(paidUsers > 0, 'Minimal satu kontributor wajib dibayar');
  assert(paidTotal <= 2500, `Total hadiah (${paidTotal}) tidak boleh melebihi pool 2500`);

  // f3. Allowlist IP tidak valid harus fail-closed + tercatat
  const savedAllowlist = configMod.security.panelAllowlist;
  configMod.security.panelAllowlist = '10.0.0.0/99';
  assert.strictEqual(guard.isAllowlistEnabled(), true, 'Allowlist berisi entri wajib dianggap aktif');
  assert.strictEqual(guard.isIpAllowed('8.8.8.8').allowed, false, 'Entri CIDR tidak valid wajib menolak IP luar');
  assert.strictEqual(guard.isIpAllowed('127.0.0.1').allowed, true, 'Loopback tetap diizinkan untuk akses lokal');
  assert.deepStrictEqual(guard.getInvalidAllowlistEntries(), ['10.0.0.0/99']);
  configMod.security.panelAllowlist = '';

  // f4. Upload backup terbaru harus menemukan snapshot terenkripsi (.enc)
  const cloudBackupMod = require('../lib/cloud-backup');
  const encDir = '/tmp/cipismp-smoke/cloud-enc';
  fs.mkdirSync(encDir, { recursive: true });
  fs.writeFileSync(path.join(encDir, 'cipismp-backup-20260101-000000-secure.db.enc'), 'CPENC1-smoke');
  const savedBackupDir = configMod.paths.backupsDir;
  const savedCloud = { ...configMod.cloudBackup };
  const savedDryRun = configMod.dryRun;
  configMod.paths.backupsDir = encDir;
  configMod.cloudBackup = { ...configMod.cloudBackup, enabled: true, remote: 'gdrive:smoke', uploadAfterBackup: true };
  configMod.dryRun = true;
  const encUpload = await cloudBackupMod.uploadLatestBackup();
  assert(encUpload.ok && encUpload.file.endsWith('.db.enc'), 'Upload terbaru wajib memilih snapshot .enc saat plaintext tidak ada');
  configMod.paths.backupsDir = savedBackupDir;
  configMod.cloudBackup = savedCloud;
  configMod.dryRun = savedDryRun;

  // =====================================================================
  // GELOMBANG 7 — OPERASIONAL: RETENSI LOG & RESTORE TERENKRIPSI
  // =====================================================================
  const logRetention = require('../lib/log-retention');

  // g1. Retensi log: pratinjau tidak menghapus, eksekusi memangkas
  //     log+rantai secara berpasangan dan menyisakan anchor yang valid.
  const realDateNow = Date.now;
  const oldBase = realDateNow() - 20 * 86400000;
  try {
    let clock = oldBase;
    Date.now = () => clock;
    for (let i = 0; i < 30; i++) {
      clock = oldBase + i * 1000;
      addAuditLog({
        level: 'info',
        category: 'retention-smoke',
        actorJid: 'smoke',
        target: `old-${i}`,
        action: 'retention_probe',
        details: { i },
      });
    }
  } finally {
    Date.now = realDateNow;
  }
  assert(auditIntegrity.verifyChain({ limit: 0 }).ok, 'Rantai wajib utuh sebelum pemangkasan');

  assert.strictEqual(logRetention.pruneLogs({ days: 0 }).skipped, true, 'Retensi 0 hari wajib nonaktif');

  const retentionPreview = logRetention.pruneLogs({ days: 5, minKeep: 10, dryRun: true });
  assert(retentionPreview.removableLogs >= 30, 'Pratinjau wajib menemukan log lama');
  assert(retentionPreview.removableChain >= 30, 'Pratinjau wajib menemukan entri rantai lama');
  assert.strictEqual(retentionPreview.removedLogs, 0, 'Pratinjau tidak boleh menghapus log');
  assert(getDb().get("SELECT COUNT(*) AS c FROM logs WHERE category = 'retention-smoke'").c === 30,
    'Pratinjau tidak boleh mengubah isi tabel logs');

  const pruned = logRetention.pruneLogs({ days: 5, minKeep: 10 });
  assert(pruned.ok && !pruned.dryRun);
  assert(pruned.removedLogs >= 30, `Log lama wajib terpangkas (${pruned.removedLogs})`);
  assert(pruned.removedChain >= 30, `Rantai lama wajib terpangkas (${pruned.removedChain})`);
  assert.strictEqual(
    getDb().get('SELECT COUNT(*) AS c FROM logs WHERE created_at < ?', [pruned.cutoff]).c,
    0,
    'Tidak boleh ada log lebih tua dari cutoff yang tersisa'
  );
  assert.strictEqual(
    getDb().get(
      `SELECT COUNT(*) AS c FROM audit_chain ch
        LEFT JOIN logs l ON l.id = ch.log_id
       WHERE l.id IS NULL OR l.created_at < ?`,
      [pruned.cutoff]
    ).c,
    0,
    'Tidak boleh ada entri rantai yatim/terlalu tua yang tersisa'
  );
  assert(pruned.anchor && String(pruned.anchor.hash).length >= 32, 'Anchor hash wajib tersimpan');
  assert.strictEqual(logRetention.getChainAnchor().hash, pruned.anchor.hash, 'Anchor wajib persisten di settings');

  const chainAfterPrune = auditIntegrity.verifyChain({ limit: 0 });
  assert(chainAfterPrune.ok, `Rantai wajib tetap valid lewat anchor (${chainAfterPrune.reason || 'ok'})`);
  assert.ok(chainAfterPrune.anchor && chainAfterPrune.anchor.hash, 'Status anchor wajib tersedia');
  assert.strictEqual(chainAfterPrune.anchorUsed, false,
    'Anchor di luar batas rantai tidak boleh dipakai sebagai titik awal');
  const prunedAgain = logRetention.pruneLogs({ days: 5, minKeep: 10 });
  assert.strictEqual(prunedAgain.removedLogs, 0, 'Pemangkasan kedua tidak boleh menghapus apa pun');

  // g1b. Skenario normal retensi: awalan rantai dipangkas, entri pertama yang
  //      tersisa merujuk ke hash anchor, dan tamper setelahnya tetap terdeteksi.
  const prefixRows = getDb().all('SELECT id, log_id, hash FROM audit_chain ORDER BY id ASC LIMIT 5');
  assert.strictEqual(prefixRows.length, 5, 'Butuh 5 entri rantai untuk uji awalan');
  const prefixIds = prefixRows.map((r) => r.id);
  const prefixLogIds = prefixRows.map((r) => r.log_id);
  getDb().run(`DELETE FROM audit_chain WHERE id IN (${prefixIds.map(() => '?').join(',')})`, prefixIds);
  getDb().run(
    `DELETE FROM logs WHERE id IN (${prefixLogIds.map(() => '?').join(',')})
       AND NOT EXISTS (SELECT 1 FROM audit_chain c WHERE c.log_id = logs.id)`,
    prefixLogIds
  );
  logRetention.setChainAnchor({
    hash: prefixRows[prefixRows.length - 1].hash,
    at: Date.now(),
    removedChain: prefixIds.length,
    removedLogs: prefixLogIds.length,
    untilLogId: prefixLogIds[prefixLogIds.length - 1],
  });
  const prefixVerify = auditIntegrity.verifyChain({ limit: 0 });
  assert(prefixVerify.ok, `Rantai wajib valid setelah awalan dipangkas (${prefixVerify.reason || 'ok'})`);
  assert.strictEqual(prefixVerify.anchorUsed, true, 'Verifikasi penuh wajib dimulai dari anchor');

  const tamperTarget = getDb().get(
    'SELECT l.id, l.details_json FROM logs l JOIN audit_chain c ON c.log_id = l.id ORDER BY l.id DESC LIMIT 1'
  );
  getDb().run('UPDATE logs SET details_json = ? WHERE id = ?', ['{"retention_tamper":true}', tamperTarget.id]);
  const tamperedAfterAnchor = auditIntegrity.verifyChain({ limit: 0 });
  assert.strictEqual(tamperedAfterAnchor.ok, false, 'Tamper setelah anchor wajib terdeteksi');
  assert.strictEqual(tamperedAfterAnchor.reason, 'hash_mismatch');
  getDb().run('UPDATE logs SET details_json = ? WHERE id = ?', [tamperTarget.details_json, tamperTarget.id]);
  assert(auditIntegrity.verifyChain({ limit: 0 }).ok, 'Rantai wajib pulih setelah data dikembalikan');

  // g2. Backup terenkripsi: tampil di daftar, terunduh, dan bisa direstore
  //     (dekripsi ke temp + validasi header SQLite, tanpa menyentuh DB aktif).
  const backupLib = require('../lib/backup');
  const secSaved = {
    enabled: configMod.security.backupEncryptEnabled,
    key: configMod.security.backupEncryptKey,
    removePlain: configMod.security.backupEncryptRemovePlain,
  };
  configMod.security.backupEncryptEnabled = true;
  configMod.security.backupEncryptKey = 'smoke-restore-key-32-characters-ok!';
  configMod.security.backupEncryptRemovePlain = false;
  try {
    const encCreate = await createBackup('smoke-enc');
    assert(encCreate.encrypted && encCreate.encryptedFile, 'Backup wajib menghasilkan salinan .enc');
    const encName = encCreate.encryptedFile;
    assert(backupLib.isEncryptedBackupName(encName), 'Nama file .enc wajib dikenali');
    assert(!backupLib.listBackups().some((f) => f.encrypted), 'Daftar default wajib tanpa .enc');
    assert(backupLib.listBackups({ includeEncrypted: true }).some((f) => f.fileName === encName),
      'Daftar lengkap wajib memuat .enc');
    assert(backupLib.getBackupByName(encName)?.encrypted === true, 'getBackupByName wajib menerima .enc');

    const encRestore = await backupLib.restoreBackup(encName, { simulate: true, restart: false, actorJid: 'smoke' });
    assert(encRestore.ok && encRestore.encryptedSource === true, 'Restore simulasi dari .enc wajib sukses');
    assert(encRestore.simulated === true && encRestore.needsRestart === false);

    configMod.security.backupEncryptKey = 'kunci-yang-salah-sekali-32-char!';
    const wrongKey = await backupLib.restoreBackup(encName, { simulate: true, restart: false, actorJid: 'smoke' });
    assert.strictEqual(wrongKey.ok, false, 'Kunci salah wajib menolak restore');
    assert.strictEqual(wrongKey.reason, 'decrypt_failed');
    const tempLeft = fs.readdirSync(configMod.paths.backupsDir).filter((f) => f.startsWith('.restore-'));
    assert.strictEqual(tempLeft.length, 0, 'File temp dekripsi wajib dibersihkan');
  } finally {
    configMod.security.backupEncryptEnabled = secSaved.enabled;
    configMod.security.backupEncryptKey = secSaved.key;
    configMod.security.backupEncryptRemovePlain = secSaved.removePlain;
  }

  // =====================================================================
  // GELOMBANG 8 — GAME CHAT: DUEL ESCROW, TEBAK KATA & TURNAMEN
  // =====================================================================
  const games = require('../lib/games');

  // g3. Kamus & penilaian tebak kata
  assert(games.WORDS.length >= 100, 'Kamus wajib berisi minimal 100 kata');
  assert(games.WORDS.every((w) => /^[a-z]{5}$/.test(w)), 'Semua kata wajib 5 huruf a-z');
  assert.strictEqual(new Set(games.WORDS).size, games.WORDS.length, 'Kamus tidak boleh duplikat');
  assert.deepStrictEqual(games.scoreGuess('bunga', 'bunga'), ['correct', 'correct', 'correct', 'correct', 'correct']);
  assert.deepStrictEqual(games.scoreGuess('bunga', 'bango'), ['correct', 'present', 'correct', 'correct', 'absent']);
  assert.deepStrictEqual(games.scoreGuess('bunga', 'xxxxx'), ['absent', 'absent', 'absent', 'absent', 'absent']);

  // g4. Duel PvP: escrow hanya saat diterima, pemenang dapat pot, tanpa bayar ganda
  const duelA = '628770000001@s.whatsapp.net';
  const duelB = '628770000002@s.whatsapp.net';
  addBalance(duelA, 5000);
  addBalance(duelB, 5000);
  const duelChat = 'duel-smoke@g.us';
  const createdDuel = games.createDuel({
    chatJid: duelChat,
    challengerJid: duelA,
    challengerName: 'Penantang',
    opponentJid: duelB,
    opponentName: 'Lawan',
    bet: 500,
  });
  assert(createdDuel.ok && createdDuel.duel.status === 'pending');
  assert.strictEqual(createdDuel.duel.pot, 0, 'Pot duel pending wajib kosong');
  assert.strictEqual(econ.getEconomy(duelA).balance, 5500, 'Koin belum boleh dipotong saat pending');
  assert.strictEqual(econ.getEconomy(duelB).balance, 5500, 'Koin lawan belum boleh dipotong saat pending');
  assert.strictEqual(games.createDuel({
    chatJid: duelChat,
    challengerJid: duelA,
    opponentJid: duelB,
    bet: 100,
  }).reason, 'chat_busy', 'Duel ganda di satu chat wajib ditolak');

  const acceptedDuel = games.acceptDuel({ chatJid: duelChat, actorJid: duelB, question: { question: '7 + 5', answer: 12 } });
  assert(acceptedDuel.ok && acceptedDuel.duel.status === 'active');
  assert.strictEqual(acceptedDuel.duel.pot, 1000, 'Pot wajib 2x taruhan setelah escrow');
  assert.strictEqual(econ.getEconomy(duelA).balance, 5000);
  assert.strictEqual(econ.getEconomy(duelB).balance, 5000);

  const outsider = games.answerDuel(duelChat, '628770000009@s.whatsapp.net', '12');
  assert.strictEqual(outsider.matched, false);
  assert.strictEqual(outsider.outsider, true, 'Pemain luar tidak boleh mencuri jawaban');
  assert.strictEqual(games.answerDuel(duelChat, duelA, '11').wrong, true, 'Jawaban salah wajib ditandai');

  const duelWin = games.answerDuel(duelChat, duelA, ' 12 ');
  assert(duelWin.matched && duelWin.outcome === 'correct');
  assert.strictEqual(duelWin.payout, 1000, 'Pemenang wajib menerima seluruh pot');
  assert.strictEqual(econ.getEconomy(duelA).balance, 6000);
  assert.strictEqual(econ.getEconomy(duelB).balance, 5000, 'Saldo lawan tidak berubah setelah kalah');
  assert.strictEqual(games.settleDuel(createdDuel.duel.id, duelA), null, 'Pembayaran ganda wajib ditolak');
  assert.strictEqual(games.answerDuel(duelChat, duelA, '12').matched, false, 'Duel selesai tidak bisa dijawab lagi');

  // Pending kedaluwarsa: tidak boleh mencetak koin baru
  const expiredDuel = games.createDuel({
    chatJid: 'duel-expired@g.us',
    challengerJid: duelA,
    opponentJid: duelB,
    bet: 300,
  });
  assert(expiredDuel.ok);
  getDb().run('UPDATE duels SET expires_at = ? WHERE id = ?', [Date.now() - 1000, expiredDuel.duel.id]);
  const expiredAccept = games.acceptDuel({ chatJid: 'duel-expired@g.us', actorJid: duelB });
  assert.strictEqual(expiredAccept.ok, false);
  assert.strictEqual(expiredAccept.reason, 'expired');
  assert.strictEqual(econ.getEconomy(duelA).balance, 6000, 'Duel pending kedaluwarsa tidak boleh menambah saldo');
  assert.strictEqual(econ.getEconomy(duelB).balance, 5000, 'Duel pending kedaluwarsa tidak boleh menambah saldo');

  // Restart bot: escrow duel aktif wajib dikembalikan
  const beforeRestartA = econ.getEconomy(duelA).balance;
  const beforeRestartB = econ.getEconomy(duelB).balance;
  const restartDuel = games.createDuel({
    chatJid: 'duel-restart@g.us',
    challengerJid: duelA,
    opponentJid: duelB,
    bet: 400,
  });
  assert(restartDuel.ok);
  assert(games.acceptDuel({ chatJid: 'duel-restart@g.us', actorJid: duelB }).ok);
  const recovered = games.recoverGames();
  assert(recovered.refundedDuels >= 1, 'Duel aktif wajib di-refund saat pemulihan');
  assert.strictEqual(econ.getEconomy(duelA).balance, beforeRestartA, 'Escrow penantang wajib kembali');
  assert.strictEqual(econ.getEconomy(duelB).balance, beforeRestartB, 'Escrow lawan wajib kembali');
  assert.strictEqual(
    getDb().get('SELECT status FROM duels WHERE id = ?', [restartDuel.duel.id]).status,
    'cancelled',
    'Duel yang diinterupsi wajib ditandai cancelled'
  );

  // g5. Tebak kata: validasi, warna, hadiah, gagal & nyerah
  const wordChat = 'wordle-smoke@g.us';
  const wordA = '628770000001@s.whatsapp.net';
  const startedWordle = games.startWordle({ chatJid: wordChat, playerJid: wordA, playerName: 'Penantang', word: 'bunga' });
  assert(startedWordle.ok && startedWordle.game.attemptsLeft === 6);
  assert.strictEqual(games.startWordle({ chatJid: wordChat, playerJid: wordA }).reason, 'chat_busy');
  assert.strictEqual(
    games.guessWordle({ chatJid: wordChat, playerJid: wordA, guess: 'abc' }).reason,
    'invalid_guess',
    'Tebakan bukan 5 huruf wajib ditolak'
  );
  const wrongGuess = games.guessWordle({ chatJid: wordChat, playerJid: wordA, guess: 'bango' });
  assert(wrongGuess.ok && wrongGuess.solved === false);
  assert.deepStrictEqual(wrongGuess.marks, ['correct', 'present', 'correct', 'correct', 'absent']);
  assert.strictEqual(wrongGuess.attemptsLeft, 5);
  const balanceBeforeSolved = econ.getEconomy(wordA).balance;
  const solvedWordle = games.guessWordle({ chatJid: wordChat, playerJid: wordA, guess: 'bunga' });
  assert(solvedWordle.solved === true);
  assert.strictEqual(solvedWordle.rewardCoins, 350, 'Hadiah wajib berkurang 50 per kesempatan terpakai');
  assert.strictEqual(econ.getEconomy(wordA).balance, balanceBeforeSolved + 350);
  assert.strictEqual(games.guessWordle({ chatJid: wordChat, playerJid: wordA, guess: 'bunga' }).reason, 'no_game');

  assert(games.startWordle({ chatJid: wordChat, playerJid: wordA, word: 'kadal' }).ok);
  const forfeited = games.forfeitWordle({ chatJid: wordChat, playerJid: wordA });
  assert(forfeited.ok && forfeited.word === 'kadal');

  assert(games.startWordle({ chatJid: wordChat, playerJid: wordA, word: 'bunga' }).ok);
  getDb().run("UPDATE wordle_games SET expires_at = ? WHERE chat_jid = ? AND status = 'playing'", [
    Date.now() - 1000,
    wordChat,
  ]);
  const expiredWordle = games.guessWordle({ chatJid: wordChat, playerJid: wordA, guess: 'bunga' });
  assert.strictEqual(expiredWordle.reason, 'expired', 'Permainan kedaluwarsa wajib menampilkan kata');
  assert.strictEqual(expiredWordle.word, 'bunga');

  assert(games.startWordle({ chatJid: wordChat, playerJid: wordA, word: 'bunga' }).ok);
  let lastFail = null;
  for (let i = 0; i < 6; i += 1) {
    lastFail = games.guessWordle({ chatJid: wordChat, playerJid: wordA, guess: 'xxxxx' });
  }
  assert(lastFail.failed === true, 'Enam tebakan salah wajib menggagalkan permainan');
  assert.strictEqual(lastFail.word, 'bunga');
  assert.strictEqual(
    getDb().get("SELECT status FROM wordle_games WHERE chat_jid = ? ORDER BY id DESC LIMIT 1", [wordChat]).status,
    'failed'
  );

  // g6. Turnamen: biaya escrow, pembagian pot, pembatalan & refund
  const turnHost = '628770000011@s.whatsapp.net';
  const turnP1 = '628770000012@s.whatsapp.net';
  const turnP2 = '628770000013@s.whatsapp.net';
  const turnPoor = '628770000014@s.whatsapp.net';
  addBalance(turnHost, 5000);
  addBalance(turnP1, 5000);
  addBalance(turnP2, 5000);
  econ.deductBalance(turnPoor, econ.getEconomy(turnPoor).balance);
  const turnChat = 'turnamen-smoke@g.us';

  const tCreated = games.createTournament({
    chatJid: turnChat,
    hostJid: turnHost,
    hostName: 'Tuan Rumah',
    entryFee: 200,
    minutes: 5,
  });
  assert(tCreated.ok && tCreated.tournament.pot === 200, 'Tuan rumah wajib otomatis ikut & membayar biaya');
  const joinP1 = games.joinTournament({ chatJid: turnChat, playerJid: turnP1, playerName: 'Pemain Satu' });
  assert(joinP1.ok && joinP1.tournament.pot === 400);
  assert.strictEqual(
    games.joinTournament({ chatJid: turnChat, playerJid: turnP1 }).reason,
    'already_joined'
  );
  assert.strictEqual(games.joinTournament({ chatJid: turnChat, playerJid: turnPoor }).reason, 'insufficient_balance');
  assert(games.startTournamentWord({ chatJid: turnChat, playerJid: turnHost }).ok);
  assert(games.startTournamentWord({ chatJid: turnChat, playerJid: turnP1 }).ok);
  assert.strictEqual(games.startTournamentWord({ chatJid: turnChat, playerJid: turnP1 }).reason, 'already_started');
  const hostTourWord = getDb().get(
    'SELECT word FROM tournament_entries WHERE tournament_id = ? AND jid = ?',
    [tCreated.tournament.id, turnHost]
  ).word;
  const p1TourWord = getDb().get(
    'SELECT word FROM tournament_entries WHERE tournament_id = ? AND jid = ?',
    [tCreated.tournament.id, turnP1]
  ).word;
  const hostGuess = games.guessTournamentWord({ chatJid: turnChat, playerJid: turnHost, guess: hostTourWord });
  assert(hostGuess.ok && hostGuess.solved === true);
  const p1Wrong = games.guessTournamentWord({ chatJid: turnChat, playerJid: turnP1, guess: 'xxxxx' });
  assert(p1Wrong.ok && p1Wrong.solved === false && p1Wrong.attemptsLeft === 5);
  const p1Guess = games.guessTournamentWord({ chatJid: turnChat, playerJid: turnP1, guess: p1TourWord });
  assert(p1Guess.solved === true);

  const balanceBeforeSettle = econ.getEconomy(turnHost).balance;
  const settledTurn = games.settleTournament(tCreated.tournament.id);
  assert(settledTurn.ok && !settledTurn.cancelled);
  assert.strictEqual(settledTurn.winners.length, 2, 'Dua peserta berarti dua penerima hadiah');
  assert.deepStrictEqual(
    settledTurn.winners.map((w) => w.amount),
    [280, 120],
    'Pembagian pot 70/30 wajib tepat'
  );
  assert.strictEqual(econ.getEconomy(turnHost).balance, balanceBeforeSettle + 280);
  assert.strictEqual(
    getDb().get('SELECT status FROM tournaments WHERE id = ?', [tCreated.tournament.id]).status,
    'finished'
  );
  assert.strictEqual(games.settleTournament(tCreated.tournament.id).ok, false, 'Turnamen tidak boleh diselesaikan dua kali');

  const tRefund = games.createTournament({
    chatJid: 'turnamen-refund@g.us',
    hostJid: turnHost,
    hostName: 'Tuan Rumah',
    entryFee: 300,
    minutes: 5,
  });
  assert(tRefund.ok);
  assert(games.joinTournament({ chatJid: 'turnamen-refund@g.us', playerJid: turnP2 }).ok);
  const hostBeforeCancel = econ.getEconomy(turnHost).balance;
  const p2BeforeCancel = econ.getEconomy(turnP2).balance;
  const cancelledTurn = games.cancelTournament({ chatJid: 'turnamen-refund@g.us', actorJid: turnHost });
  assert(cancelledTurn.ok && cancelledTurn.refundedEach === 300);
  assert.strictEqual(econ.getEconomy(turnHost).balance, hostBeforeCancel + 300, 'Biaya tuan rumah wajib kembali');
  assert.strictEqual(econ.getEconomy(turnP2).balance, p2BeforeCancel + 300, 'Biaya peserta wajib kembali');
  assert.strictEqual(
    games.cancelTournament({ chatJid: 'turnamen-refund@g.us', actorJid: turnP2 }).reason,
    'no_tournament',
    'Setelah dibatalkan tidak ada turnamen tersisa'
  );

  const tSolo = games.createTournament({
    chatJid: 'turnamen-solo@g.us',
    hostJid: turnHost,
    hostName: 'Tuan Rumah',
    entryFee: 0,
    minutes: 5,
  });
  assert(tSolo.ok);
  const soloSettle = games.settleTournament(tSolo.tournament.id);
  assert(soloSettle.ok && soloSettle.cancelled === true, 'Peserta < 2 wajib dibatalkan');
  assert.strictEqual(soloSettle.reason, 'not_enough_players');

  games.stopGames();

  stopKawaiiSchedulers();
  stopCommunitySchedulers();
  closeDatabase();
  fs.rmSync('/tmp/cipismp-smoke', { recursive: true, force: true });

  console.log('│ ✅ [31/45] Regresi Live Bugfix (@lid Mention, Button contextInfo, Anti-Spam, .toko, .event & .tiket) lulus');
  console.log('│ ✅ [32/45] Regresi Gelombang 2 (Member 100->99, Saldo Tidak Cukup, UI Chat Berwarna, & Reply Bridge) lulus');
  console.log('│ ✅ [33/45] Proteksi Ketat Tag Massal (.tagall/.hidetag Khusus Owner, Admin & Member Ditolak) lulus');
  console.log('│ ✅ [34/45] Antilink Pintar (Bypass Aman .tt/.ig/.yt/.dl & Anti-Penyelundupan Link) lulus');
  console.log('│ ✅ [35/45] Sistem Tautan Akun MC 26.3 (.link <PIN>, .link kirim, Ranked Chat & Offline Refund) lulus');
  console.log('│ ✅ [36/45] Fitur Baru Stiker Lokal (.qc, .brat) & Sistem .afk Grup Otomatis lulus');
  console.log('│ ✅ [37/45] Paket Khas Minecraft SMP (.ach/.sach, .skin 3D/Pixel + UUID, & .poll WA Asli) lulus');
  console.log('│ ✅ [38/45] Sandi Pintar .ecode & .dcode (Auto-Detect Base64/Hex/Biner/Morse + Anti-Link Smuggling) lulus');
  console.log('│ ✅ [39/45] JS Deobfuscator v4 (.dcode Hoisted _0x String Array, Crockford IIFE, Multi-Alias & _0x Humanizer) lulus');
  console.log('│ ✅ [40/45] Kontrol VPS & Terminal (.vps, .sh, $ Shortcut Khusus Owner + CWD Persisten & Anti-rm-rf) lulus');
  console.log('│ ✅ [41/45] Gelombang 3 (Auto-whitelist, Watchdog, Anti-Scam Link, SLA/Rating Tiket, Audit Terminal, 2FA, Raport & Restore) lulus');
  console.log('│ ✅ [42/45] Gelombang 4 (Warn & Auto-Mute, Anti-Raid, FAQ Auto-Responder, Voucher, Referral, Statistik Command, Cloud Backup & Doctor) lulus');
  console.log('│ ✅ [43/45] Gelombang 5A (Marketplace Escrow, Musim & Hall of Fame, Anti-Kasar + Warn, Absensi Event MC) lulus');
  console.log('│ ✅ [44/45] Gelombang 5B (Staff Panel Multi-User, Broadcast Terjadwal, AI Translate + OCR, Misi Komunitas) lulus');
  console.log('│ ✅ [45/45] Gelombang 6 (Panel Guard, Lockdown Darurat, Rantai Audit Tamper-Evident, Postur Keamanan & Enkripsi Backup) lulus');
  console.log('│ ✅ [46/46] Gelombang 7 (Retensi Audit Log Ber-anchor & Restore Backup Terenkripsi) lulus');
  console.log('│ ✅ [47/47] Gelombang 8 (Duel PvP Escrow, Tebak Kata Wordle & Turnamen Berpot) lulus');
  console.log('╰─❖ Semua pengujian Fase 1 s/d Fase 9 + Fitur Baru LULUS sempurna! 🌸♡ ❖');
}

run().catch((err) => {
  console.error('❌ Smoke test gagal:', err);
  process.exit(1);
});
