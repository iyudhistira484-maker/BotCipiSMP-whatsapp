const path = require('path');
const dotenv = require('dotenv');

const ENV_PATH = path.resolve(__dirname, '.env');
dotenv.config({ path: ENV_PATH });

// Kredensial server wajib mengikuti .env, bukan variabel lingkungan warisan (PM2 / PTY
// Cipi Panel yang masih menyimpan nilai lama). Kunci lain tetap mendahulukan process.env
// agar test harness & deployment berbasis environment tidak terganggu.
const ENV_FORCED_KEYS = [
  'PTERO_PANEL_URL',
  'PTERO_CLIENT_API_KEY',
  'PTERO_SERVER_ID',
  'RCON_HOST',
  'RCON_PORT',
  'RCON_PASSWORD',
  'MC_HOST',
  'MC_PORT',
  'MC_BEDROCK_HOST',
  'MC_BEDROCK_PORT',
];
try {
  const fs = require('fs');
  const parsed = dotenv.parse(fs.readFileSync(ENV_PATH));
  for (const key of ENV_FORCED_KEYS) {
    if (parsed[key] !== undefined) process.env[key] = parsed[key];
  }
} catch {
  // .env belum ada — biarkan environment apa adanya
}

// Pastikan seluruh proses berjalan pada zona waktu WIB (Asia/Jakarta)
process.env.TZ = process.env.TZ || 'Asia/Jakarta';

/**
 * Normalisasi daftar nomor telepon dari string env menjadi array digit bersih
 * @param {string} raw
 * @returns {string[]}
 */
function parsePhoneList(raw = '') {
  return String(raw)
    .split(',')
    .map((item) => item.replace(/[^0-9]/g, '').trim())
    .filter(Boolean);
}

/**
 * Konversi string boolean env dengan default aman
 * @param {string|undefined} val
 * @param {boolean} fallback
 * @returns {boolean}
 */
function parseBool(val, fallback = false) {
  if (val === undefined || val === null || val === '') return fallback;
  const normalized = String(val).trim().toLowerCase();
  if (['true', '1', 'yes', 'y', 'on'].includes(normalized)) return true;
  if (['false', '0', 'no', 'n', 'off'].includes(normalized)) return false;
  return fallback;
}

const ROOT_DIR = __dirname;
const ownerNumbers = parsePhoneList(process.env.OWNER_NUMBERS || '');

const config = {
  // 1. Identitas & Tema Kawaii
  botName: process.env.BOT_NAME || 'CipiSMP Bot',
  botShortName: process.env.BOT_SHORT_NAME || 'CipiBot',
  footer: process.env.BOT_FOOTER || '✦ ᴄɪᴘɪsᴍᴘ ᴋᴀᴡᴀɪɪ ʙᴏᴛ ♡',
  prefix: process.env.PREFIX || '.',
  timezone: 'Asia/Jakarta',
  locale: 'id-ID',

  // Owner
  ownerNumbers,
  ownerName: process.env.OWNER_NAME || 'Owner CipiSMP',
  pairingNumber: (process.env.PAIRING_NUMBER || '').replace(/[^0-9]/g, ''),

  // Mode fitur utama
  useButtons: parseBool(process.env.USE_BUTTONS, true),
  dryRun: parseBool(process.env.DRY_RUN, false),
  enableOwnerEval: parseBool(process.env.ENABLE_OWNER_EVAL, false),
  logLevel: process.env.LOG_LEVEL || 'info',

  // Tautan komunitas
  links: {
    discord: process.env.DISCORD_INVITE_URL || 'https://discord.gg/cipismp',
    waGroup: process.env.WA_GROUP_URL || 'https://chat.whatsapp.com/invitecode',
    website: process.env.WEBSITE_URL || 'https://cipismp.my.id',
  },

  // Palet warna & simbol kawaii dominan pink pastel
  theme: {
    emojis: {
      star: '✦',
      diamond: '❖',
      dot: '◦',
      heart: '♡',
      flower: '✿',
      loading: '⏳',
      success: '✅',
      error: '❌',
    },
    colors: {
      bgStart: '#FFE4EF',
      bgMid: '#FFC8DF',
      bgEnd: '#FFF3F8',
      cardGlass: 'rgba(255, 255, 255, 0.86)',
      cardGlassSoft: 'rgba(255, 245, 250, 0.78)',
      borderPink: '#FF8FB8',
      borderDeep: '#F06292',
      accentPrimary: '#FF5C97',
      accentSecondary: '#FF85B3',
      accentGold: '#FFB74D',
      textPrimary: '#4A2538',
      textSecondary: '#7D4B63',
      textMuted: '#A8768E',
      barTrack: '#FAD2E2',
      barFillStart: '#FF6FA5',
      barFillEnd: '#FF9EC4',
      rarity: {
        N: { bg: '#B0BEC5', border: '#78909C', text: '#263238', glow: '#CFD8DC' },
        R: { bg: '#81D4FA', border: '#29B6F6', text: '#01579B', glow: '#B3E5FC' },
        SR: { bg: '#CE93D8', border: '#AB47BC', text: '#4A148C', glow: '#E1BEE7' },
        SSR: { bg: '#FFD54F', border: '#FFA000', text: '#4E342E', glow: '#FFECB3' },
      },
    },
  },

  // Pengaturan Kartu Canvas
  card: {
    width: 1024,
    height: 620,
    maxDimension: 1080,
    format: 'jpeg', // 'jpeg' | 'webp'
    quality: 88,
    cacheTtlMs: 8000, // Cache kartu identik selama 8 detik
    avatarTimeoutMs: 4500,
  },

  // Pengaturan Tombol Interaktif
  buttons: {
    expireMs: 5 * 60 * 1000, // Tombol kedaluwarsa setelah 5 menit
    maxTracked: 2000,
    aiModePrivate: false,
  },

  // Pengaturan Cooldown, Rate Limit & Limit Harian
  cooldown: {
    defaultSec: Number(process.env.DEFAULT_COOLDOWN_SEC || 4),
    premiumMultiplier: 0.5, // Premium mendapat cooldown 50% lebih singkat
    rateLimitWindowMs: 10000,
    rateLimitMaxCommands: 7, // Maks 7 command per 10 detik per user
    broadcastDelayMs: 1200, // Delay aman antar pengiriman pesan massal
  },

  limits: {
    free: {
      ai: Number(process.env.FREE_AI_LIMIT || 15),
      downloader: Number(process.env.FREE_DOWNLOADER_LIMIT || 15),
      ai_tools: Number(process.env.FREE_AI_TOOLS_LIMIT || 20),
    },
    premium: {
      ai: Number(process.env.PREMIUM_AI_LIMIT || 100),
      downloader: Number(process.env.PREMIUM_DOWNLOADER_LIMIT || 100),
      ai_tools: Number(process.env.PREMIUM_AI_TOOLS_LIMIT || 150),
    },
  },

  // Ekonomi, Level & Gacha (disiapkan konsisten untuk semua fase)
  economy: {
    currencyName: 'Sakura Coin',
    currencySymbol: '✿',
    startingBalance: 500,
    dailyReward: 350,
    weeklyReward: 2500,
    workMin: 120,
    workMax: 420,
    workCooldownMs: Number(process.env.WORK_COOLDOWN_MIN || 30) * 60 * 1000,
    minTransfer: 10,
    xpPerMessageMin: 6,
    xpPerMessageMax: 14,
    xpCooldownMs: 25000,
    levelUpNotify: parseBool(process.env.LEVELUP_NOTIFY, true),
    premiumBonusMultiplier: 1.25, // Bonus +25% koin/XP untuk member Sakura VIP
  },

  // Pengaturan Stiker & Proteksi Grup (Fase 2)
  sticker: {
    packName: process.env.STICKER_PACK_NAME || 'CipiSMP Kawaii Pack ✿',
    author: process.env.STICKER_AUTHOR || 'CipiSMP Bot ♡',
    maxVideoSeconds: 7,
    maxMediaBytes: 12 * 1024 * 1024, // Maks 12 MB input media
  },

  moderation: {
    spamWindowMs: Number(process.env.SPAM_WINDOW_MS || 6000),
    spamMaxMessages: Number(process.env.SPAM_MAX_MESSAGES || 10), // Maks 10 pesan non-command dalam 6 detik sebelum terdeteksi banjir
    spamDuplicateMax: Number(process.env.SPAM_DUPLICATE_MAX || 5), // Maks 5 pesan panjang identik beruntun dalam 10 detik
    warnCooldownMs: Number(process.env.WARN_COOLDOWN_MS || 15000),
    // false = anti-spam hanya menghapus pesan tanpa menambah warn (tidak ada mute/kick)
    antispamWarn: parseBool(process.env.ANTISPAM_WARN, true),
  },

  gacha: {
    pullCost: 250,
    rates: {
      SSR: 3, // 3%
      SR: 15, // 15%
      R: 37, // 37%
      N: 45, // 45%
    },
    duplicateShards: {
      N: 5,
      R: 15,
      SR: 45,
      SSR: 120,
    },
  },

  // Minecraft & Geyser (Pemain Bedrock)
  minecraft: {
    host: process.env.MC_HOST || 'cipismp.my.id',
    port: Number(process.env.MC_PORT || 25565),
    // Alamat Bedrock/Geyser bisa beda domain dari Java (SRV record terpisah)
    bedrockHost: process.env.MC_BEDROCK_HOST || 'bedrock.cipismp.my.id',
    bedrockPort: Number(process.env.MC_BEDROCK_PORT || 19132),
    bedrockPrefix: process.env.MC_BEDROCK_PREFIX || '.',
    // Mode pengiriman pesan ke server Minecraft: 'say' (paling stabil di semua versi/26.3) atau 'tellraw'
    broadcastMode: (process.env.MC_BROADCAST_MODE || 'say').toLowerCase(),
    // Regex console chat & join/leave mendukung Minecraft 26.3 ("System chat: ..."), Java lama, & Geyser Bedrock (awalan "." dan spasi)
    chatRegex:
      /\]: (?:System chat:\s*)?(?:\[[^\]]*\]\s*)*<([A-Za-z0-9_. ]{2,36})>\s+(.+)$/,
    joinRegex:
      /\]: (?:System chat:\s*)?([A-Za-z0-9_. ]{2,36}) joined the game/,
    leaveRegex:
      /\]: (?:System chat:\s*)?([A-Za-z0-9_. ]{2,36}) left the game/,
    // Beberapa setup Geyser+Floodgate butuh awalan titik pada `whitelist add .Nama`
    whitelistBedrockPrefix: parseBool(process.env.MC_WHITELIST_BEDROCK_PREFIX, false),
    verifyCodeTtlMs: 10 * 60 * 1000, // Masa berlaku kode verifikasi .link (10 menit)
    dailyRewardLimit: Number(process.env.MC_DAILY_REWARD_LIMIT || 3),
    rewards: {
      roti_kit: {
        cost: 250,
        command: 'give {player} bread 32',
        label: '32x Roti Petualang',
        description: 'Bekal kenyang menjelajah dunia CipiSMP',
      },
      iron_kit: {
        cost: 500,
        command: 'give {player} iron_ingot 16',
        label: '16x Iron Ingot',
        description: 'Bahan peralatan besi siap pakai',
      },
      xp_kit: {
        cost: 800,
        command: 'give {player} experience_bottle 24',
        label: '24x Bottle o\' Enchanting',
        description: 'Suntikan XP instan untuk enchant gear',
      },
      gapple: {
        cost: 1200,
        command: 'give {player} golden_apple 4',
        label: '4x Golden Apple',
        description: 'Apel emas penyelamat saat PvE/Boss',
      },
      diamond_kit: {
        cost: 1500,
        command: 'give {player} diamond 5',
        label: '5x Diamond',
        description: 'Permata berkilau favorit warga CipiSMP',
      },
    },
    consoleWhitelist: [
      'list',
      'tps',
      'mspt',
      'seed',
      'save-all',
      'version',
      'ver',
      'plugins',
      'pl',
      'spark tps',
      'geyser list',
      'difficulty',
      'whitelist list',
      'whitelist on',
      'whitelist off',
      'whitelist reload',
      'time query daytime',
      'time query gametime',
      'weather clear',
      'weather rain',
      'weather thunder',
    ],
    consoleParameterizedPrefixes: ['say ', 'whitelist add ', 'whitelist remove '],
  },

  // Pengaturan Jembatan Chat 2 Arah WA <-> Minecraft <-> Discord (Fase 4)
  bridge: {
    waGroupJids: String(process.env.WA_BRIDGE_GROUP_JIDS || '')
      .split(',')
      .map((s) => s.trim())
      .filter((s) => s.endsWith('@g.us')),
    notifyJoinLeave: parseBool(process.env.BRIDGE_NOTIFY_JOIN_LEAVE, true),
    notifyStatus: parseBool(process.env.BRIDGE_NOTIFY_STATUS, true),
    maxMessageLength: 220,
    rateLimitWindowMs: 6000,
    rateLimitMax: 4,
    statusPollIntervalMs: 60 * 1000,
  },

  // Pterodactyl & RCON (diambil dari .env)
  pterodactyl: {
    panelUrl: (process.env.PTERO_PANEL_URL || '').replace(/\/+$/, ''),
    clientApiKey: process.env.PTERO_CLIENT_API_KEY || '',
    serverId: process.env.PTERO_SERVER_ID || '',
    timeoutMs: 10000,
  },

  // Pairing WhatsApp: kode negara default untuk nomor yang diawali 0 (mis. 0812... → 62812...)
  pairingCountryCode: String(process.env.PAIRING_COUNTRY_CODE || '62').replace(/[^0-9]/g, '') || '62',

  // Versi WhatsApp Web yang dipakai Baileys. Bisa dipaksa lewat WA_WEB_VERSION=2,3000,1043857760
  waWebVersion: (() => {
    const raw = String(process.env.WA_WEB_VERSION || '').trim();
    if (!raw) return null;
    const parts = raw.split(/[.,\s]+/).map((n) => Number(n)).filter((n) => Number.isFinite(n));
    return parts.length === 3 ? parts : null;
  })(),

  // Whitelist grup: hanya grup terdaftar yang boleh memakai bot saat mode ini aktif
  groupWhitelist: {
    enabled: parseBool(process.env.GROUP_WHITELIST_ENABLED, false),
    seed: String(process.env.GROUP_WHITELIST || '')
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean),
  },

  rcon: {
    host: process.env.RCON_HOST || '127.0.0.1',
    port: Number(process.env.RCON_PORT || 25575),
    password: process.env.RCON_PASSWORD || '',
    timeoutMs: 8000,
  },

  // Discord (diambil dari .env)
  discord: {
    webhookUrl: process.env.DISCORD_WEBHOOK_URL || '',
    botToken: process.env.DISCORD_BOT_TOKEN || '',
    bridgeChannelId: process.env.DISCORD_BRIDGE_CHANNEL_ID || '',
    statusChannelId: process.env.DISCORD_STATUS_CHANNEL_ID || '',
    ticketChannelId: process.env.DISCORD_TICKET_CHANNEL_ID || '',
    adminRoleId: process.env.DISCORD_ADMIN_ROLE_ID || '',
  },

  // AI Provider (diambil dari .env)
  ai: {
    provider: (process.env.AI_PROVIDER || 'gemini').toLowerCase(),
    apiKey: process.env.AI_API_KEY || '',
    model: process.env.AI_MODEL || 'gemini-2.0-flash',
    baseUrl: (process.env.AI_BASE_URL || '').replace(/\/+$/, ''),
    timeoutMs: 25000,
  },

  // Downloader & Gambar Anime dengan Fallback Antar API (Fase 3)
  downloader: {
    cobaltApiUrl: (process.env.COBALT_API_URL || '').replace(/\/+$/, ''),
    apiKey: process.env.DOWNLOADER_API_KEY || '',
    timeoutMs: Math.max(5000, Number(process.env.DOWNLOADER_TIMEOUT_MS || 20000)),
    // Batas ukuran file; video HD lebih besar, jadi bisa dinaikkan lewat .env
    maxDownloadBytes: Math.max(8, Number(process.env.DOWNLOAD_MAX_MB || 64)) * 1024 * 1024,
    // Kualitas unduhan: 'hd' (default) memprioritaskan 1080p / tanpa watermark HD
    preferHd: String(process.env.DOWNLOAD_QUALITY || 'hd').toLowerCase() !== 'sd',
    maxHeightHd: Math.max(480, Number(process.env.DOWNLOAD_MAX_HEIGHT || 1080)),
    // API key / endpoint khusus per platform (opsional, dicoba lebih dulu)
    tiktokApiUrl: (process.env.TIKTOK_API_URL || '').trim(),
    tiktokApiKey: (process.env.TIKTOK_API_KEY || '').trim(),
    instagramApiUrl: (process.env.IG_API_URL || '').trim(),
    instagramApiKey: (process.env.IG_API_KEY || '').trim(),
    // File cookies Netscape (opsional) untuk video yang butuh login
    ytdlpCookiesFile: (process.env.YTDLP_COOKIES_FILE || '').trim(),
  },

  // Pengaturan Broadcast Multi-Platform (Fase 3)
  broadcast: {
    maxLength: 300, // Maksimal 300 karakter sesuai spesifikasi
    confirmTimeoutMs: 30 * 1000, // Wajib konfirmasi dalam 30 detik
    cooldownMs: 60 * 1000, // Cooldown 60 detik antar broadcast
  },

  // Backup Otomatis Database
  backup: {
    cronSchedule: '5 0 * * *', // Tiap 00:05 WIB (24 jam sekali)
    keepLast: 7, // Simpan 7 backup terakhir
  },

  // Watchdog server Minecraft: deteksi mati/lag/high-RAM & auto-restart + lapor Owner
  watchdog: {
    enabled: parseBool(process.env.MC_WATCHDOG_ENABLED, true),
    intervalMs: Math.max(30000, Number(process.env.MC_WATCHDOG_INTERVAL_MS || 60000)),
    memoryAlertPct: Number(process.env.MC_WATCHDOG_MEM_PCT || 90),
    autoRestart: parseBool(process.env.MC_WATCHDOG_AUTO_RESTART, true),
    restartCooldownMs: Number(process.env.MC_WATCHDOG_RESTART_COOLDOWN_MS || 10 * 60 * 1000),
    notifyOwner: parseBool(process.env.MC_WATCHDOG_NOTIFY, true),
    // Butuh 3 strike beruntun (state eksplisit stopped/offline) sebelum restart.
    offlineStrikes: Math.max(1, Number(process.env.MC_WATCHDOG_OFFLINE_STRIKES || 3)),
    // Batas auto-restart per jam agar tidak terjadi restart-loop.
    maxRestartsPerHour: Math.max(1, Number(process.env.MC_WATCHDOG_MAX_RESTARTS_PER_HOUR || 3)),
    // auto = hanya baca /list lewat RCON (tanpa fallback console);
    // on = paksa (boleh lewat console), off = jangan pernah query /list.
    playerList: ['auto', 'on', 'off'].includes(String(process.env.MC_WATCHDOG_PLAYER_LIST || '').toLowerCase())
      ? String(process.env.MC_WATCHDOG_PLAYER_LIST).toLowerCase()
      : 'auto',
    listIntervalMs: Math.max(60000, Number(process.env.MC_WATCHDOG_LIST_INTERVAL_MS || 5 * 60 * 1000)),
  },

  // Pemindai tautan penipuan (shortlink, domain judi/phishing, IP literal, punycode)
  antiscam: {
    enabled: parseBool(process.env.ANTISCAM_ENABLED, true),
    resolveShortlinks: parseBool(process.env.ANTISCAM_RESOLVE, true),
    resolveTimeoutMs: Number(process.env.ANTISCAM_RESOLVE_TIMEOUT_MS || 4000),
    maxResolveHops: 5,
    blockedHosts: String(process.env.ANTISCAM_BLOCKED_HOSTS || '')
      .split(',')
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean),
  },

  // Tiket: SLA, eskalasi, auto-close, dan rating pelapor
  tickets: {
    slaHours: Number(process.env.TICKET_SLA_HOURS || 24),
    autoCloseHours: Number(process.env.TICKET_AUTOCLOSE_HOURS || 72),
    ratingEnabled: parseBool(process.env.TICKET_RATING_ENABLED, true),
    sweepIntervalMs: Number(process.env.TICKET_SWEEP_INTERVAL_MS || 10 * 60 * 1000),
  },

  // Raport mingguan otomatis (WA + panel)
  report: {
    enabled: parseBool(process.env.WEEKLY_REPORT_ENABLED, true),
    weeklyCron: process.env.WEEKLY_REPORT_CRON || '0 8 * * 1', // Senin 08:00 WIB
  },

  // Peringatan bertingkat (warn) + mute terkelola
  warn: {
    muteThreshold: Math.max(1, Number(process.env.WARN_MUTE_THRESHOLD || 3)),
    muteHours: Math.max(1, Number(process.env.WARN_MUTE_HOURS || 6)),
    kickThreshold: Math.max(0, Number(process.env.WARN_KICK_THRESHOLD || 0)), // 0 = nonaktif
    expiryDays: Math.max(1, Number(process.env.WARN_EXPIRY_DAYS || 30)),
  },

  // Anti-raid: deteksi lonjakan member join per grup
  raidGuard: {
    enabled: parseBool(process.env.RAID_GUARD_ENABLED, true),
    windowSec: Math.max(10, Number(process.env.RAID_WINDOW_SEC || 90)),
    threshold: Math.max(3, Number(process.env.RAID_JOIN_THRESHOLD || 8)),
    autoKick: parseBool(process.env.RAID_AUTO_KICK, false),
    notifyOwner: parseBool(process.env.RAID_NOTIFY, true),
    cooldownMs: Math.max(60000, Number(process.env.RAID_COOLDOWN_MS || 10 * 60 * 1000)),
  },

  // Auto-responder FAQ berbasis kata kunci
  faq: {
    enabled: parseBool(process.env.FAQ_ENABLED, true),
    cooldownMs: Math.max(5000, Number(process.env.FAQ_COOLDOWN_MS || 60000)),
    maxAnswersPerMessage: 1,
    minKeywordLength: Math.max(3, Number(process.env.FAQ_MIN_KEYWORD || 3)),
  },

  // Voucher / kode promo
  voucher: {
    enabled: parseBool(process.env.VOUCHER_ENABLED, true),
    codePrefix: process.env.VOUCHER_PREFIX || 'CP',
    defaultQuota: Math.max(1, Number(process.env.VOUCHER_DEFAULT_QUOTA || 10)),
    maxCoins: Math.max(1, Number(process.env.VOUCHER_MAX_COINS || 100000)),
  },

  // Referral / undang teman
  referral: {
    enabled: parseBool(process.env.REFERRAL_ENABLED, true),
    inviterBonus: Math.max(0, Number(process.env.REFERRAL_INVITER_BONUS || 1500)),
    invitedBonus: Math.max(0, Number(process.env.REFERRAL_INVITED_BONUS || 750)),
    newAccountDays: Math.max(1, Number(process.env.REFERRAL_NEW_ACCOUNT_DAYS || 7)),
  },

  // Statistik pemakaian command
  commandStats: {
    enabled: parseBool(process.env.COMMAND_STATS_ENABLED, true),
    retentionDays: Math.max(7, Number(process.env.COMMAND_STATS_RETENTION_DAYS || 90)),
  },

  // Backup cloud (Google Drive via rclone)
  cloudBackup: {
    enabled: parseBool(process.env.BACKUP_CLOUD_ENABLED, false),
    remote: process.env.BACKUP_CLOUD_REMOTE || '', // contoh: gdrive:CipiSMP-Backup
    rcloneBin: process.env.RCLONE_BIN || 'rclone',
    timeoutMs: Number(process.env.BACKUP_CLOUD_TIMEOUT_MS || 120000),
    uploadAfterBackup: parseBool(process.env.BACKUP_CLOUD_AUTO, true),
  },

  // Marketplace antar pemain (escrow Sakura Coin)
  market: {
    enabled: parseBool(process.env.MARKET_ENABLED, true),
    maxActivePerUser: Math.max(1, Number(process.env.MARKET_MAX_ACTIVE || 5)),
    expireHours: Math.max(1, Number(process.env.MARKET_EXPIRE_HOURS || 48)),
    minPrice: Math.max(1, Number(process.env.MARKET_MIN_PRICE || 10)),
    maxPrice: Math.max(100, Number(process.env.MARKET_MAX_PRICE || 500000)),
    feePct: Math.max(0, Number(process.env.MARKET_FEE_PCT || 0)), // 0 = tanpa biaya
  },

  // Musim (season) + Hall of Fame
  season: {
    enabled: parseBool(process.env.SEASON_ENABLED, true),
    lengthDays: Math.max(7, Number(process.env.SEASON_LENGTH_DAYS || 30)),
    pointsPerMessage: Math.max(0, Number(process.env.SEASON_POINT_MESSAGE || 1)),
    pointsPerCommand: Math.max(0, Number(process.env.SEASON_POINT_COMMAND || 2)),
    pointsPerMinecraftLink: Math.max(0, Number(process.env.SEASON_POINT_MC_LINK || 25)),
    rewardTop1: Math.max(0, Number(process.env.SEASON_REWARD_TOP1 || 10000)),
    rewardTop2: Math.max(0, Number(process.env.SEASON_REWARD_TOP2 || 6000)),
    rewardTop3: Math.max(0, Number(process.env.SEASON_REWARD_TOP3 || 3000)),
    hallOfFameSize: Math.max(3, Number(process.env.SEASON_HOF_SIZE || 10)),
  },

  // Anti-kasar (antitoxic) terintegrasi sistem warn
  antitoxic: {
    enabled: parseBool(process.env.ANTITOXIC_ENABLED, true),
    defaultGroupEnabled: parseBool(process.env.ANTITOXIC_DEFAULT_ON, true),
    warnPerViolation: parseBool(process.env.ANTITOXIC_WARN, true),
    deleteMessage: parseBool(process.env.ANTITOXIC_DELETE, true),
    maxSnippet: Math.max(20, Number(process.env.ANTITOXIC_SNIPPET || 120)),
  },

  // Absensi event Minecraft (check-in via chat in-game)
  attendance: {
    enabled: parseBool(process.env.ATTENDANCE_ENABLED, true),
    defaultMinutes: Math.max(1, Number(process.env.ATTENDANCE_MINUTES || 30)),
    rewardCoins: Math.max(0, Number(process.env.ATTENDANCE_REWARD_COINS || 500)),
    rewardXp: Math.max(0, Number(process.env.ATTENDANCE_REWARD_XP || 60)),
    maxOpenEvents: Math.max(1, Number(process.env.ATTENDANCE_MAX_OPEN || 3)),
  },

  // Panel staff multi-user & role
  staff: {
    enabled: parseBool(process.env.PANEL_STAFF_ENABLED, true),
    maxAccounts: Math.max(1, Number(process.env.PANEL_STAFF_MAX || 10)),
    revokeOnRoleChange: parseBool(process.env.PANEL_STAFF_REVOKE_ON_ROLE, true),
  },

  // Broadcast terjadwal
  scheduledBroadcast: {
    enabled: parseBool(process.env.BC_SCHEDULE_ENABLED, true),
    maxPending: Math.max(1, Number(process.env.BC_SCHEDULE_MAX_PENDING || 20)),
    maxRecipients: Math.max(10, Number(process.env.BC_SCHEDULE_MAX_RECIPIENTS || 500)),
    maxDaysAhead: Math.max(1, Number(process.env.BC_SCHEDULE_MAX_DAYS || 30)),
  },

  // AI tools (translate & OCR)
  aiTools: {
    enabled: parseBool(process.env.AI_TOOLS_ENABLED, true),
    maxOcrBytes: Math.max(1024, Number(process.env.AI_OCR_MAX_BYTES || 6 * 1024 * 1024)),
    timeoutMs: Math.max(5000, Number(process.env.AI_TOOLS_TIMEOUT_MS || 30000)),
  },

  // Misi komunitas mingguan
  communityGoals: {
    enabled: parseBool(process.env.COMMUNITY_GOALS_ENABLED, true),
    targets: {
      chat: Math.max(10, Number(process.env.GOAL_CHAT_TARGET || 500)),
      command: Math.max(10, Number(process.env.GOAL_COMMAND_TARGET || 300)),
      mc_link: Math.max(1, Number(process.env.GOAL_MC_LINK_TARGET || 15)),
    },
    rewards: {
      chat: Math.max(0, Number(process.env.GOAL_CHAT_REWARD || 1500)),
      command: Math.max(0, Number(process.env.GOAL_COMMAND_REWARD || 1500)),
      mc_link: Math.max(0, Number(process.env.GOAL_MC_LINK_REWARD || 2500)),
    },
    minContributorReward: Math.max(0, Number(process.env.GOAL_MIN_REWARD || 100)),
  },

  // Cipi Panel (Web Control Dashboard bergaya Pterodactyl)
  panel: {
    enabled: parseBool(process.env.PANEL_ENABLED, true),
    host: process.env.PANEL_HOST || '0.0.0.0',
    port: Number(process.env.PANEL_PORT || process.env.PORT || 3000),
    username: process.env.PANEL_USERNAME || 'admin',
    password: process.env.PANEL_PASSWORD || '',
    sessionSecret: process.env.PANEL_SESSION_SECRET || '',
    sessionTtlMs: 12 * 60 * 60 * 1000, // 12 jam
    require2fa: parseBool(process.env.PANEL_2FA_REQUIRED, false),
  },

  // Keamanan lanjutan (Gelombang 6)
  security: {
    // Allowlist IP panel (dipisah koma, mendukung CIDR IPv4). Kosong = nonaktif.
    panelAllowlist: String(process.env.PANEL_IP_ALLOWLIST || '').trim(),
    lockoutThreshold: Math.max(1, Number(process.env.PANEL_LOCKOUT_THRESHOLD || 5)),
    lockoutWindowMinutes: Math.max(1, Number(process.env.PANEL_LOCKOUT_WINDOW_MIN || 15)),
    lockoutMinutes: Math.max(1, Number(process.env.PANEL_LOCKOUT_MINUTES || 15)),
    lockoutMaxMinutes: Math.max(1, Number(process.env.PANEL_LOCKOUT_MAX_MINUTES || 1440)),
    bindSessionIp: parseBool(process.env.PANEL_BIND_SESSION_IP, false),
    maxSessions: Math.max(1, Number(process.env.PANEL_MAX_SESSIONS || 5)),
    notifyLogins: parseBool(process.env.PANEL_LOGIN_ALERT, true),
    lockdownDefaultMinutes: Math.max(5, Number(process.env.LOCKDOWN_MINUTES || 60)),
    backupEncryptEnabled: parseBool(process.env.BACKUP_ENCRYPT_ENABLED, false),
    backupEncryptKey: process.env.BACKUP_ENCRYPT_KEY || '',
    backupEncryptRemovePlain: parseBool(process.env.BACKUP_ENCRYPT_REMOVE_PLAIN, false),
  },

  // Retensi audit log (mencegah database & backup membengkak)
  logRetention: {
    // 0 = nonaktif. Default 90 hari, tetap menyimpan N entri terbaru.
    days: Math.max(0, Number(process.env.LOG_RETENTION_DAYS || 90)),
    minKeep: Math.max(0, Number(process.env.LOG_RETENTION_MIN_KEEP || 2000)),
  },

  // Path Direktori
  paths: (() => {
    const dbFile = process.env.DB_PATH
      ? path.resolve(ROOT_DIR, process.env.DB_PATH)
      : path.resolve(ROOT_DIR, './database/cipismp.db');
    return {
      root: ROOT_DIR,
      session: path.resolve(ROOT_DIR, process.env.SESSION_DIR || './session'),
      databaseDir: path.dirname(dbFile),
      databaseFile: dbFile,
      backupsDir: path.resolve(ROOT_DIR, process.env.BACKUP_DIR || './backups'),
      assetsDir: path.resolve(ROOT_DIR, './assets'),
      fontsDir: path.resolve(ROOT_DIR, './assets/fonts'),
      backgroundsDir: path.resolve(ROOT_DIR, './assets/backgrounds'),
      gachaDir: path.resolve(ROOT_DIR, './assets/gacha'),
      commandsDir: path.resolve(ROOT_DIR, './commands'),
      logsDir: path.resolve(ROOT_DIR, process.env.LOG_DIR || './logs'),
    };
  })(),
};

module.exports = config;
