/**
 * =====================================================================
 *  ✿ GAMES — Duel PvP (escrow koin), Tebak Kata (Wordle) & Turnamen ✿
 * =====================================================================
 * Modul permainan chat yang aman untuk ekonomi:
 *  - `.duel`      : tantangan 1 lawan 1, koin kedua pemain di-escrow dulu,
 *                   pemenang (jawaban matematika tercepat/tepat) mengambil pot.
 *  - `.tebakkata` : Wordle 5 huruf, 6 kesempatan, hadiah koin + XP.
 *  - `.turnamen`  : turnamen tebak kata berbayar, pot dibagi ke juara.
 *
 * Prinsip keamanan:
 *  - Koin hanya berpindah lewat `deductBalance`/`addBalance` dengan guard
 *    status (pending/active/finished) agar tidak ada pembayaran ganda.
 *  - Semua perubahan status memakai `WHERE status = ?` sehingga idempoten.
 *  - Bila bot restart saat duel aktif, `recoverGames()` mengembalikan escrow.
 */
const crypto = require('crypto');
const config = require('../config');
const { logger } = require('./logger');
const {
  getDb,
  addAuditLog,
  addXp,
  normalizeUserJid,
  getUserProfile,
} = require('./database');
const { getEconomy, addBalance, deductBalance } = require('./economy');

// =====================================================================
// 1. KONFIGURASI PERMAINAN
// =====================================================================
const DUEL = Object.freeze({
  minBet: 100,
  maxBet: 5000,
  pendingMs: 120 * 1000,
  activeMs: 45 * 1000,
  winnerXp: 40,
});

const WORDLE = Object.freeze({
  wordLength: 5,
  maxAttempts: 6,
  timeoutMs: 5 * 60 * 1000,
  baseReward: 400,
  perAttemptPenalty: 50,
  minReward: 100,
  rewardXp: 60,
});

const TOURNAMENT = Object.freeze({
  minFee: 0,
  maxFee: 5000,
  minMinutes: 3,
  maxMinutes: 120,
  defaultMinutes: 15,
  maxAttempts: 6,
  splits: { 2: [0.7, 0.3], 3: [0.6, 0.3, 0.1] },
});

/**
 * Daftar kata 5 huruf (tanpa aksen) untuk Tebak Kata & Turnamen.
 * Semua huruf kecil a-z agar pencocokan tidak ambigu.
 */
const WORDS = Object.freeze([
  'bunga', 'dunia', 'rumah', 'kawan', 'bulan', 'hujan', 'tanah', 'warna',
  'suara', 'malam', 'siang', 'tahun', 'waktu', 'kerja', 'pasar', 'harga',
  'pulau', 'jalan', 'kelas', 'teman', 'kakak', 'cinta', 'rindu', 'mimpi',
  'tidur', 'makan', 'minum', 'sayur', 'jeruk', 'salak', 'sedih', 'marah',
  'damai', 'sehat', 'sakit', 'pintu', 'kursi', 'lampu', 'embun', 'kabut',
  'salju', 'sawah', 'kebun', 'pohon', 'pasir', 'perak', 'kartu', 'catur',
  'kalah', 'huruf', 'angka', 'jawab', 'benar', 'salah', 'juara', 'piala',
  'bonus', 'kubus', 'bioma', 'hutan', 'bukit', 'gajah', 'bebek', 'macan',
  'singa', 'badak', 'zebra', 'domba', 'tikus', 'kadal', 'katak', 'lebah',
  'semut', 'cicak', 'garam', 'jajan', 'bakso', 'bubur', 'badai', 'angin',
  'danau', 'ombak', 'rimba', 'taman', 'mulut', 'lutut', 'perut', 'darah',
  'bibir', 'pergi', 'duduk', 'mandi', 'masak', 'bayar', 'ambil', 'buang',
  'bantu', 'besar', 'kecil', 'lebar', 'berat', 'cepat', 'buruk', 'rajin',
  'malas', 'bodoh', 'ramah', 'sabar', 'jujur', 'susah', 'takut', 'pekan',
  'detik', 'menit', 'murid', 'tugas', 'ujian', 'nilai', 'sains', 'armor',
  'sihir', 'paman', 'nenek', 'kakek', 'bidak', 'papan', 'bijak',
]);

const activeTimers = new Map();
let tablesReady = false;
let activeWaSock = null;

// =====================================================================
// 2. UTILITAS
// =====================================================================
function ensureTables() {
  if (tablesReady) return;
  const db = getDb();
  db.run(`CREATE TABLE IF NOT EXISTS duels (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    chat_jid TEXT NOT NULL,
    challenger_jid TEXT NOT NULL,
    challenger_name TEXT,
    opponent_jid TEXT NOT NULL,
    opponent_name TEXT,
    bet INTEGER NOT NULL,
    pot INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL,
    question TEXT,
    answer INTEGER,
    winner_jid TEXT,
    reason TEXT,
    created_at INTEGER NOT NULL,
    accepted_at INTEGER,
    expires_at INTEGER,
    settled_at INTEGER
  )`);
  db.run('CREATE INDEX IF NOT EXISTS idx_duels_status ON duels(status)');
  db.run('CREATE INDEX IF NOT EXISTS idx_duels_chat ON duels(chat_jid, status)');

  db.run(`CREATE TABLE IF NOT EXISTS wordle_games (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    chat_jid TEXT NOT NULL,
    player_jid TEXT NOT NULL,
    player_name TEXT,
    word TEXT NOT NULL,
    status TEXT NOT NULL,
    attempts_json TEXT NOT NULL DEFAULT '[]',
    started_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL,
    finished_at INTEGER
  )`);
  db.run('CREATE INDEX IF NOT EXISTS idx_wordle_chat ON wordle_games(chat_jid, status)');

  db.run(`CREATE TABLE IF NOT EXISTS tournaments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    chat_jid TEXT NOT NULL,
    host_jid TEXT NOT NULL,
    host_name TEXT,
    entry_fee INTEGER NOT NULL DEFAULT 0,
    pot INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    ends_at INTEGER NOT NULL,
    settled_at INTEGER,
    prizes_json TEXT,
    reason TEXT
  )`);
  db.run('CREATE INDEX IF NOT EXISTS idx_tournaments_chat ON tournaments(chat_jid, status)');

  db.run(`CREATE TABLE IF NOT EXISTS tournament_entries (
    tournament_id INTEGER NOT NULL,
    jid TEXT NOT NULL,
    name TEXT,
    paid INTEGER NOT NULL DEFAULT 1,
    word TEXT,
    attempts_json TEXT NOT NULL DEFAULT '[]',
    solved INTEGER NOT NULL DEFAULT 0,
    started_at INTEGER,
    finished_at INTEGER,
    PRIMARY KEY (tournament_id, jid)
  )`);

  tablesReady = true;
}

/** Reset cache tabel (dipakai unit test saat database diganti). */
function resetGamesCache() {
  tablesReady = false;
  for (const timer of activeTimers.values()) clearTimeout(timer);
  activeTimers.clear();
}

function schedule(key, fn, delayMs) {
  clearGameTimer(key);
  const timer = setTimeout(() => {
    activeTimers.delete(key);
    try {
      fn();
    } catch (err) {
      logger.error('GAMES', `Timer ${key} gagal`, err);
    }
  }, Math.max(0, Math.floor(Number(delayMs) || 0)));
  if (typeof timer.unref === 'function') timer.unref();
  activeTimers.set(key, timer);
  return timer;
}

function clearGameTimer(key) {
  const timer = activeTimers.get(key);
  if (timer) {
    clearTimeout(timer);
    activeTimers.delete(key);
  }
}

function stopGames() {
  for (const timer of activeTimers.values()) clearTimeout(timer);
  activeTimers.clear();
}

function safeName(jid, fallback = '') {
  if (fallback) return String(fallback).slice(0, 40);
  try {
    return getUserProfile(jid).name || 'Sahabat Cipi';
  } catch {
    return 'Sahabat Cipi';
  }
}

function mapDuel(row) {
  if (!row) return null;
  return {
    id: Number(row.id),
    chatJid: row.chat_jid,
    challengerJid: row.challenger_jid,
    challengerName: row.challenger_name || 'Penantang',
    opponentJid: row.opponent_jid,
    opponentName: row.opponent_name || 'Lawan',
    bet: Number(row.bet),
    pot: Number(row.pot),
    status: row.status,
    question: row.question,
    answer: row.answer === null || row.answer === undefined ? null : Number(row.answer),
    winnerJid: row.winner_jid,
    reason: row.reason,
    createdAt: Number(row.created_at),
    acceptedAt: row.accepted_at ? Number(row.accepted_at) : null,
    expiresAt: row.expires_at ? Number(row.expires_at) : null,
  };
}

function mapWordle(row) {
  if (!row) return null;
  let attempts = [];
  try {
    attempts = JSON.parse(row.attempts_json || '[]');
  } catch {
    attempts = [];
  }
  return {
    id: Number(row.id),
    chatJid: row.chat_jid,
    playerJid: row.player_jid,
    playerName: row.player_name || 'Pemain',
    status: row.status,
    attempts,
    attemptsUsed: attempts.length,
    attemptsLeft: Math.max(0, WORDLE.maxAttempts - attempts.length),
    startedAt: Number(row.started_at),
    expiresAt: Number(row.expires_at),
    word: row.word,
  };
}

// =====================================================================
// 3. DUEL PVP (ESCROW)
// =====================================================================
function makeMathQuestion() {
  const a = 11 + crypto.randomInt(0, 39);
  const b = 3 + crypto.randomInt(0, 17);
  const isMultiply = crypto.randomInt(0, 2) === 1;
  return {
    question: `${a} ${isMultiply ? '×' : '+'} ${b}`,
    answer: isMultiply ? a * b : a + b,
  };
}

function findOpenDuelInChat(chatJid) {
  return getDb().get(
    "SELECT * FROM duels WHERE chat_jid = ? AND status IN ('pending','active') ORDER BY id DESC LIMIT 1",
    [chatJid]
  );
}

function findOpenDuelForPlayer(jid) {
  const player = normalizeUserJid(jid);
  return getDb().get(
    "SELECT * FROM duels WHERE status IN ('pending','active') AND (challenger_jid = ? OR opponent_jid = ?) ORDER BY id DESC LIMIT 1",
    [player, player]
  );
}

function createDuel({ chatJid, challengerJid, challengerName, opponentJid, opponentName, bet }) {
  ensureTables();
  const db = getDb();
  const challenger = normalizeUserJid(challengerJid);
  const opponent = normalizeUserJid(opponentJid);
  const cleanBet = Math.floor(Number(bet));

  if (!challenger || !opponent || challenger === opponent) {
    return { ok: false, reason: 'invalid_opponent' };
  }
  if (!Number.isFinite(cleanBet) || cleanBet < DUEL.minBet) {
    return { ok: false, reason: 'bet_too_low', minBet: DUEL.minBet };
  }
  if (cleanBet > DUEL.maxBet) {
    return { ok: false, reason: 'bet_too_high', maxBet: DUEL.maxBet };
  }

  expireDuels();

  const chatBusy = findOpenDuelInChat(chatJid);
  if (chatBusy) return { ok: false, reason: 'chat_busy', duel: mapDuel(chatBusy) };
  const playerBusy = findOpenDuelForPlayer(challenger) || findOpenDuelForPlayer(opponent);
  if (playerBusy) return { ok: false, reason: 'player_busy', duel: mapDuel(playerBusy) };

  const challengerBalance = getEconomy(challenger).balance;
  if (challengerBalance < cleanBet) {
    return { ok: false, reason: 'insufficient_balance', who: 'challenger', bet: cleanBet, balance: challengerBalance };
  }
  const opponentBalance = getEconomy(opponent).balance;
  if (opponentBalance < cleanBet) {
    return { ok: false, reason: 'insufficient_balance', who: 'opponent', bet: cleanBet, balance: opponentBalance };
  }

  const now = Date.now();
  const res = db.run(
    `INSERT INTO duels
      (chat_jid, challenger_jid, challenger_name, opponent_jid, opponent_name, bet, pot, status, created_at, expires_at)
     VALUES (?,?,?,?,?,?,?,?,?,?)`,
    [
      chatJid,
      challenger,
      safeName(challenger, challengerName),
      opponent,
      safeName(opponent, opponentName),
      cleanBet,
      0,
      'pending',
      now,
      now + DUEL.pendingMs,
    ]
  );
  const id = Number(res?.lastInsertRowid || db.get('SELECT last_insert_rowid() AS id').id);
  schedule(`duel:${id}`, () => expireDuels(), DUEL.pendingMs);
  const duel = mapDuel(db.get('SELECT * FROM duels WHERE id = ?', [id]));
  addAuditLog({
    level: 'info',
    category: 'games',
    actorJid: challenger,
    target: opponent,
    action: 'duel_created',
    details: { id, bet: cleanBet, chatJid },
  });
  return { ok: true, duel };
}

function refundEscrow(duel, reason, nextStatus) {
  const db = getDb();
  const guard = db.run(
    'UPDATE duels SET status = ?, reason = ?, settled_at = ? WHERE id = ? AND status = ?',
    [nextStatus, reason, Date.now(), duel.id, duel.status]
  );
  if (!Number(guard?.changes || 0)) return null;
  // Hanya duel berstatus aktif yang koinnya sudah dipotong. Duel pending belum
  // pernah di-escrow, jadi tidak boleh di-refund (bisa mencetak koin baru).
  const bet = duel.status === 'active' ? Number(duel.bet || 0) : 0;
  if (bet > 0) {
    addBalance(duel.challenger_jid, bet);
    addBalance(duel.opponent_jid, bet);
  }
  addAuditLog({
    level: 'info',
    category: 'games',
    actorJid: 'system',
    target: `duel:${duel.id}`,
    action: 'duel_refunded',
    details: { reason, bet },
  });
  return { duelId: Number(duel.id), refundedEach: bet };
}

function acceptDuel({ chatJid, actorJid, question }) {
  ensureTables();
  const db = getDb();
  const actor = normalizeUserJid(actorJid);
  const row = findOpenDuelInChat(chatJid);
  if (!row) return { ok: false, reason: 'no_duel' };
  if (row.status === 'active') return { ok: false, reason: 'already_active', duel: mapDuel(row) };
  if (row.opponent_jid !== actor) return { ok: false, reason: 'not_opponent', duel: mapDuel(row) };
  if (Date.now() > Number(row.expires_at || 0)) {
    refundEscrow(row, 'pending_timeout', 'expired');
    return { ok: false, reason: 'expired' };
  }

  const bet = Number(row.bet);
  const challengerPay = deductBalance(row.challenger_jid, bet);
  if (!challengerPay.ok) {
    return { ok: false, reason: 'insufficient_balance', who: 'challenger', bet, balance: challengerPay.balance };
  }
  const opponentPay = deductBalance(row.opponent_jid, bet);
  if (!opponentPay.ok) {
    addBalance(row.challenger_jid, bet);
    return { ok: false, reason: 'insufficient_balance', who: 'opponent', bet, balance: opponentPay.balance };
  }

  const generated = question?.question && Number.isFinite(Number(question?.answer))
    ? { question: String(question.question), answer: Number(question.answer) }
    : makeMathQuestion();
  const now = Date.now();
  const guard = db.run(
    `UPDATE duels
        SET status = 'active', question = ?, answer = ?, pot = ?, accepted_at = ?, expires_at = ?
      WHERE id = ? AND status = 'pending'`,
    [generated.question, generated.answer, bet * 2, now, now + DUEL.activeMs, row.id]
  );
  if (!Number(guard?.changes || 0)) {
    addBalance(row.challenger_jid, bet);
    addBalance(row.opponent_jid, bet);
    return { ok: false, reason: 'race_lost' };
  }

  schedule(`duel:${row.id}`, () => expireDuels(), DUEL.activeMs);
  const duel = mapDuel(db.get('SELECT * FROM duels WHERE id = ?', [row.id]));
  addAuditLog({
    level: 'info',
    category: 'games',
    actorJid: actor,
    target: `duel:${row.id}`,
    action: 'duel_accepted',
    details: { bet, pot: duel.pot },
  });
  return { ok: true, duel };
}

function settleDuel(id, winnerJid, reason = 'correct') {
  const db = getDb();
  const row = db.get('SELECT * FROM duels WHERE id = ?', [id]);
  if (!row || row.status !== 'active') return null;
  const winner = normalizeUserJid(winnerJid);
  if (winner !== row.challenger_jid && winner !== row.opponent_jid) return null;

  const guard = db.run(
    "UPDATE duels SET status = 'finished', winner_jid = ?, reason = ?, settled_at = ? WHERE id = ? AND status = 'active'",
    [winner, reason, Date.now(), id]
  );
  if (!Number(guard?.changes || 0)) return null;

  const pot = Number(row.pot || 0);
  if (pot > 0) addBalance(winner, pot);
  const xp = addXp(winner, DUEL.winnerXp);
  addAuditLog({
    level: 'info',
    category: 'games',
    actorJid: winner,
    target: `duel:${id}`,
    action: 'duel_settled',
    details: { pot, reason, bet: Number(row.bet) },
  });
  return {
    duel: mapDuel({ ...row, status: 'finished', winner_jid: winner, reason, settled_at: Date.now() }),
    winnerJid: winner,
    payout: pot,
    xp,
    newBalance: getEconomy(winner).balance,
  };
}

function declineDuel({ chatJid, actorJid }) {
  ensureTables();
  const db = getDb();
  const actor = normalizeUserJid(actorJid);
  const row = findOpenDuelInChat(chatJid);
  if (!row) return { ok: false, reason: 'no_duel' };
  if (row.opponent_jid !== actor) return { ok: false, reason: 'not_opponent', duel: mapDuel(row) };
  const guard = db.run(
    "UPDATE duels SET status = 'declined', reason = 'declined', settled_at = ? WHERE id = ? AND status = 'pending'",
    [Date.now(), row.id]
  );
  if (!Number(guard?.changes || 0)) return { ok: false, reason: 'already_active', duel: mapDuel(row) };
  clearGameTimer(`duel:${row.id}`);
  addAuditLog({
    level: 'info',
    category: 'games',
    actorJid: actor,
    target: `duel:${row.id}`,
    action: 'duel_declined',
    details: { bet: Number(row.bet) },
  });
  return { ok: true, duel: mapDuel(db.get('SELECT * FROM duels WHERE id = ?', [row.id])) };
}

function cancelDuel({ chatJid, actorJid }) {
  ensureTables();
  const db = getDb();
  const actor = normalizeUserJid(actorJid);
  const row = findOpenDuelInChat(chatJid);
  if (!row) return { ok: false, reason: 'no_duel' };
  if (row.challenger_jid !== actor) return { ok: false, reason: 'not_challenger', duel: mapDuel(row) };
  const guard = db.run(
    "UPDATE duels SET status = 'cancelled', reason = 'cancelled_by_host', settled_at = ? WHERE id = ? AND status = 'pending'",
    [Date.now(), row.id]
  );
  if (!Number(guard?.changes || 0)) return { ok: false, reason: 'already_active', duel: mapDuel(row) };
  clearGameTimer(`duel:${row.id}`);
  addAuditLog({
    level: 'info',
    category: 'games',
    actorJid: actor,
    target: `duel:${row.id}`,
    action: 'duel_cancelled',
    details: { bet: Number(row.bet) },
  });
  return { ok: true, duel: mapDuel(db.get('SELECT * FROM duels WHERE id = ?', [row.id])) };
}

function expireDuels() {
  ensureTables();
  const db = getDb();
  const now = Date.now();
  const expiredActive = db.all(
    "SELECT * FROM duels WHERE status = 'active' AND expires_at <= ?",
    [now]
  );
  const refunded = [];
  for (const row of expiredActive) {
    const res = refundEscrow(row, 'timeout', 'expired');
    if (res) refunded.push(res);
  }
  db.run("UPDATE duels SET status = 'expired', reason = 'pending_timeout', settled_at = ? WHERE status = 'pending' AND expires_at <= ?", [
    now,
    now,
  ]);
  return refunded;
}

/**
 * Jawaban duel dikirim langsung di chat (tanpa prefix).
 * @returns {{matched:boolean, outcome?:string, ...}}
 */
function answerDuel(chatJid, senderJid, rawText, opts = {}) {
  ensureTables();
  const db = getDb();
  const row = db.get(
    "SELECT * FROM duels WHERE chat_jid = ? AND status = 'active' ORDER BY id DESC LIMIT 1",
    [chatJid]
  );
  if (!row) return { matched: false };

  const sender = normalizeUserJid(senderJid);
  if (sender !== row.challenger_jid && sender !== row.opponent_jid) {
    return { matched: false, outsider: true };
  }
  if (Date.now() > Number(row.expires_at || 0)) {
    const refund = refundEscrow(row, 'timeout', 'expired');
    return { matched: false, expired: true, refund };
  }

  const cleaned = String(rawText || '').replace(/[^0-9]/g, '');
  if (!cleaned) return { matched: false };
  const value = Number(cleaned);
  if (!Number.isFinite(value) || value < 0) return { matched: false };

  if (value !== Number(row.answer)) {
    return {
      matched: false,
      wrong: true,
      senderJid: sender,
      attemptsLeft: Math.max(0, Math.floor((Number(row.expires_at) - Date.now()) / 1000)),
    };
  }

  const settled = settleDuel(row.id, sender, 'correct');
  if (!settled) return { matched: true, outcome: 'already_settled' };
  return { matched: true, outcome: 'correct', ...settled };
}

// =====================================================================
// 4. TEBAK KATA (WORDLE)
// =====================================================================
function pickWord() {
  return WORDS[crypto.randomInt(0, WORDS.length)];
}

/**
 * Hitung warna tiap huruf: correct (hijau), present (kuning), absent (abu).
 * Mengikuti aturan Wordle: jumlah huruf duplikat dibatasi.
 */
function scoreGuess(word, guess) {
  const target = String(word || '').toLowerCase();
  const attempt = String(guess || '').toLowerCase();
  const result = new Array(target.length).fill('absent');
  const remaining = {};

  for (let i = 0; i < target.length; i += 1) {
    if (attempt[i] === target[i]) {
      result[i] = 'correct';
    } else {
      remaining[target[i]] = (remaining[target[i]] || 0) + 1;
    }
  }
  for (let i = 0; i < target.length; i += 1) {
    if (result[i] === 'correct') continue;
    const ch = attempt[i];
    if (remaining[ch] > 0) {
      result[i] = 'present';
      remaining[ch] -= 1;
    }
  }
  return result;
}

function normalizeGuess(raw) {
  return String(raw || '').toLowerCase().replace(/[^a-z]/g, '');
}

function findActiveWordle(chatJid) {
  return getDb().get(
    "SELECT * FROM wordle_games WHERE chat_jid = ? AND status = 'playing' ORDER BY id DESC LIMIT 1",
    [chatJid]
  );
}

function startWordle({ chatJid, playerJid, playerName, word, timeoutMs }) {
  ensureTables();
  const db = getDb();
  const player = normalizeUserJid(playerJid);
  const existing = findActiveWordle(chatJid);
  if (existing) {
    if (Number(existing.expires_at) <= Date.now()) {
      db.run("UPDATE wordle_games SET status = 'expired' WHERE id = ?", [existing.id]);
    } else {
      return { ok: false, reason: 'chat_busy', game: mapWordle(existing) };
    }
  }
  const tournamentBusy = db.get(
    "SELECT * FROM tournaments WHERE chat_jid = ? AND status = 'open' ORDER BY id DESC LIMIT 1",
    [chatJid]
  );
  if (tournamentBusy) return { ok: false, reason: 'tournament_active', tournamentId: Number(tournamentBusy.id) };

  const selected = normalizeGuess(word || '') || pickWord();
  if (selected.length !== WORDLE.wordLength) return { ok: false, reason: 'invalid_word' };

  const now = Date.now();
  const res = db.run(
    `INSERT INTO wordle_games (chat_jid, player_jid, player_name, word, status, attempts_json, started_at, expires_at)
     VALUES (?,?,?,?,?,?,?,?)`,
    [chatJid, player, safeName(player, playerName), selected, 'playing', '[]', now, now + Number(timeoutMs || WORDLE.timeoutMs)]
  );
  const id = Number(res?.lastInsertRowid || db.get('SELECT last_insert_rowid() AS id').id);
  schedule(`wordle:${id}`, () => {
    const db2 = getDb();
    db2.run(
      "UPDATE wordle_games SET status = 'expired', finished_at = ? WHERE id = ? AND status = 'playing'",
      [Date.now(), id]
    );
  }, Number(timeoutMs || WORDLE.timeoutMs));
  return { ok: true, game: mapWordle(db.get('SELECT * FROM wordle_games WHERE id = ?', [id])) };
}

function guessWordle({ chatJid, playerJid, guess }) {
  ensureTables();
  const db = getDb();
  const row = findActiveWordle(chatJid);
  if (!row) return { ok: false, reason: 'no_game' };
  const player = normalizeUserJid(playerJid);
  if (row.player_jid !== player) return { ok: false, reason: 'not_your_game', game: mapWordle(row) };

  if (Date.now() > Number(row.expires_at)) {
    db.run("UPDATE wordle_games SET status = 'expired', finished_at = ? WHERE id = ? AND status = 'playing'", [
      Date.now(),
      row.id,
    ]);
    return { ok: false, reason: 'expired', word: row.word };
  }

  const attempt = normalizeGuess(guess);
  if (attempt.length !== WORDLE.wordLength) {
    return { ok: false, reason: 'invalid_guess', game: mapWordle(row) };
  }

  const marks = scoreGuess(row.word, attempt);
  const attempts = mapWordle(row).attempts;
  attempts.push({ guess: attempt, marks });
  const solved = attempt === row.word;
  const exhausted = !solved && attempts.length >= WORDLE.maxAttempts;

  if (solved || exhausted) {
    const status = solved ? 'solved' : 'failed';
    const guard = db.run(
      'UPDATE wordle_games SET status = ?, attempts_json = ?, finished_at = ? WHERE id = ? AND status = ?',
      [status, JSON.stringify(attempts), Date.now(), row.id, 'playing']
    );
    if (!Number(guard?.changes || 0)) return { ok: false, reason: 'race_lost' };
  } else {
    db.run('UPDATE wordle_games SET attempts_json = ? WHERE id = ? AND status = ?', [
      JSON.stringify(attempts),
      row.id,
      'playing',
    ]);
  }

  const result = {
    ok: true,
    gameId: Number(row.id),
    guess: attempt,
    marks,
    attempts,
    attemptsLeft: Math.max(0, WORDLE.maxAttempts - attempts.length),
    solved,
    failed: exhausted,
    word: solved || exhausted ? row.word : null,
    rewardCoins: 0,
    rewardXp: 0,
    newBalance: null,
  };

  if (solved) {
    const reward = Math.max(
      WORDLE.minReward,
      WORDLE.baseReward - (attempts.length - 1) * WORDLE.perAttemptPenalty
    );
    addBalance(player, reward);
    addXp(player, WORDLE.rewardXp);
    result.rewardCoins = reward;
    result.rewardXp = WORDLE.rewardXp;
    result.newBalance = getEconomy(player).balance;
    addAuditLog({
      level: 'info',
      category: 'games',
      actorJid: player,
      target: `wordle:${row.id}`,
      action: 'wordle_solved',
      details: { attempts: attempts.length, reward },
    });
  } else if (exhausted) {
    addAuditLog({
      level: 'info',
      category: 'games',
      actorJid: player,
      target: `wordle:${row.id}`,
      action: 'wordle_failed',
      details: { attempts: attempts.length },
    });
  }
  return result;
}

function forfeitWordle({ chatJid, playerJid }) {
  ensureTables();
  const db = getDb();
  const row = findActiveWordle(chatJid);
  if (!row) return { ok: false, reason: 'no_game' };
  const player = normalizeUserJid(playerJid);
  if (row.player_jid !== player) return { ok: false, reason: 'not_your_game' };
  const guard = db.run(
    "UPDATE wordle_games SET status = 'forfeited', finished_at = ? WHERE id = ? AND status = 'playing'",
    [Date.now(), row.id]
  );
  if (!Number(guard?.changes || 0)) return { ok: false, reason: 'race_lost' };
  return { ok: true, word: row.word, attempts: mapWordle(row).attempts };
}

// =====================================================================
// 5. TURNAMEN TEBAK KATA
// =====================================================================
function mapTournament(row) {
  if (!row) return null;
  let prizes = [];
  try {
    prizes = JSON.parse(row.prizes_json || '[]');
  } catch {
    prizes = [];
  }
  return {
    id: Number(row.id),
    chatJid: row.chat_jid,
    hostJid: row.host_jid,
    hostName: row.host_name || 'Tuan Rumah',
    entryFee: Number(row.entry_fee),
    pot: Number(row.pot),
    status: row.status,
    createdAt: Number(row.created_at),
    endsAt: Number(row.ends_at),
    settledAt: row.settled_at ? Number(row.settled_at) : null,
    prizes,
    reason: row.reason || null,
  };
}

function findOpenTournament(chatJid) {
  return getDb().get(
    "SELECT * FROM tournaments WHERE chat_jid = ? AND status = 'open' ORDER BY id DESC LIMIT 1",
    [chatJid]
  );
}

function mapEntry(row) {
  if (!row) return null;
  let attempts = [];
  try {
    attempts = JSON.parse(row.attempts_json || '[]');
  } catch {
    attempts = [];
  }
  return {
    jid: row.jid,
    name: row.name || 'Pemain',
    paid: Boolean(row.paid),
    hasWord: Boolean(row.word),
    solved: Boolean(row.solved),
    attempts,
    attemptsUsed: attempts.length,
    attemptsLeft: Math.max(0, TOURNAMENT.maxAttempts - attempts.length),
    finishedAt: row.finished_at ? Number(row.finished_at) : null,
  };
}

function listEntries(tournamentId) {
  return getDb()
    .all('SELECT * FROM tournament_entries WHERE tournament_id = ?', [tournamentId])
    .map(mapEntry);
}

function rankEntries(entries) {
  return [...entries].sort((a, b) => {
    if (a.solved !== b.solved) return a.solved ? -1 : 1;
    if (a.solved && b.solved) {
      if (a.attemptsUsed !== b.attemptsUsed) return a.attemptsUsed - b.attemptsUsed;
      return Number(a.finishedAt || 0) - Number(b.finishedAt || 0);
    }
    if (a.hasWord !== b.hasWord) return a.hasWord ? -1 : 1;
    return a.attemptsUsed - b.attemptsUsed;
  });
}

function settleTournament(tournamentId, { reason = 'time_up' } = {}) {
  ensureTables();
  const db = getDb();
  const row = db.get('SELECT * FROM tournaments WHERE id = ?', [tournamentId]);
  if (!row || row.status !== 'open') return { ok: false, reason: 'not_open' };

  const guard = db.run(
    "UPDATE tournaments SET status = 'settling', settled_at = ? WHERE id = ? AND status = 'open'",
    [Date.now(), tournamentId]
  );
  if (!Number(guard?.changes || 0)) return { ok: false, reason: 'race_lost' };
  clearGameTimer(`tournament:${tournamentId}`);

  const entries = listEntries(tournamentId);
  const fee = Number(row.entry_fee);

  if (entries.length < 2) {
    for (const entry of entries) {
      if (fee > 0) addBalance(entry.jid, fee);
    }
    db.run(
      "UPDATE tournaments SET status = 'cancelled', reason = ?, pot = 0 WHERE id = ?",
      ['not_enough_players', tournamentId]
    );
    addAuditLog({
      level: 'info',
      category: 'games',
      actorJid: 'system',
      target: `tournament:${tournamentId}`,
      action: 'tournament_cancelled',
      details: { reason: 'not_enough_players', refunded: entries.length * fee },
    });
    return {
      ok: true,
      cancelled: true,
      reason: 'not_enough_players',
      tournament: mapTournament(db.get('SELECT * FROM tournaments WHERE id = ?', [tournamentId])),
      winners: [],
      refundedEach: fee,
    };
  }

  const ranked = rankEntries(entries);
  const pot = Number(row.pot || 0);
  const splitKey = ranked.length >= 3 ? 3 : 2;
  const split = TOURNAMENT.splits[splitKey];
  const winners = [];
  let distributed = 0;
  for (let i = 0; i < split.length && i < ranked.length; i += 1) {
    const amount = i === split.length - 1
      ? Math.max(0, pot - distributed)
      : Math.floor(pot * split[i]);
    distributed += amount;
    winners.push({ jid: ranked[i].jid, name: ranked[i].name, amount, solved: ranked[i].solved });
    if (amount > 0) addBalance(ranked[i].jid, amount);
  }

  db.run(
    "UPDATE tournaments SET status = 'finished', reason = ?, pot = 0, prizes_json = ? WHERE id = ?",
    [reason, JSON.stringify(winners), tournamentId]
  );
  addAuditLog({
    level: 'info',
    category: 'games',
    actorJid: 'system',
    target: `tournament:${tournamentId}`,
    action: 'tournament_settled',
    details: { pot, participants: entries.length, winners: winners.map((w) => ({ jid: w.jid, amount: w.amount })) },
  });
  return {
    ok: true,
    cancelled: false,
    tournament: mapTournament(db.get('SELECT * FROM tournaments WHERE id = ?', [tournamentId])),
    ranked,
    winners,
    pot,
  };
}

function createTournament({ chatJid, hostJid, hostName, entryFee = 0, minutes = TOURNAMENT.defaultMinutes }) {
  ensureTables();
  const db = getDb();
  const host = normalizeUserJid(hostJid);
  const fee = Math.max(0, Math.floor(Number(entryFee) || 0));
  const duration = Math.min(
    TOURNAMENT.maxMinutes,
    Math.max(TOURNAMENT.minMinutes, Math.floor(Number(minutes) || TOURNAMENT.defaultMinutes))
  );

  if (fee > TOURNAMENT.maxFee) return { ok: false, reason: 'fee_too_high', maxFee: TOURNAMENT.maxFee };
  if (fee > 0 && fee < 100) return { ok: false, reason: 'fee_too_low', minFee: 100 };

  settleExpiredTournaments(chatJid);
  const existing = findOpenTournament(chatJid);
  if (existing) return { ok: false, reason: 'already_open', tournament: mapTournament(existing) };
  const busyWordle = findActiveWordle(chatJid);
  if (busyWordle) return { ok: false, reason: 'wordle_active' };

  if (fee > 0) {
    const balance = getEconomy(host).balance;
    if (balance < fee) return { ok: false, reason: 'insufficient_balance', bet: fee, balance, who: 'host' };
  }

  const now = Date.now();
  const res = db.run(
    `INSERT INTO tournaments (chat_jid, host_jid, host_name, entry_fee, pot, status, created_at, ends_at)
     VALUES (?,?,?,?,?,?,?,?)`,
    [chatJid, host, safeName(host, hostName), fee, 0, 'open', now, now + duration * 60000]
  );
  const id = Number(res?.lastInsertRowid || db.get('SELECT last_insert_rowid() AS id').id);
  const joined = joinTournament({ chatJid, playerJid: host, playerName: hostName });
  if (!joined.ok) {
    db.run('DELETE FROM tournaments WHERE id = ?', [id]);
    return joined;
  }
  schedule(`tournament:${id}`, () => {
    try {
      settleTournament(id, { reason: 'time_up' });
    } catch (err) {
      logger.error('GAMES', 'Gagal menutup turnamen otomatis', err);
    }
  }, duration * 60000);

  addAuditLog({
    level: 'info',
    category: 'games',
    actorJid: host,
    target: `tournament:${id}`,
    action: 'tournament_created',
    details: { fee, minutes: duration, chatJid },
  });
  return {
    ok: true,
    tournament: mapTournament(db.get('SELECT * FROM tournaments WHERE id = ?', [id])),
    entry: joined.entry,
  };
}

function joinTournament({ chatJid, playerJid, playerName }) {
  ensureTables();
  const db = getDb();
  const player = normalizeUserJid(playerJid);
  settleExpiredTournaments(chatJid);
  const row = findOpenTournament(chatJid);
  if (!row) return { ok: false, reason: 'no_tournament' };
  const exists = db.get('SELECT * FROM tournament_entries WHERE tournament_id = ? AND jid = ?', [row.id, player]);
  if (exists) return { ok: false, reason: 'already_joined', entry: mapEntry(exists) };

  const fee = Number(row.entry_fee);
  if (fee > 0) {
    const pay = deductBalance(player, fee);
    if (!pay.ok) return { ok: false, reason: 'insufficient_balance', bet: fee, balance: pay.balance, who: 'player' };
  }
  db.run(
    'INSERT OR REPLACE INTO tournament_entries (tournament_id, jid, name, paid) VALUES (?,?,?,?)',
    [row.id, player, safeName(player, playerName), fee > 0 ? 1 : 0]
  );
  db.run('UPDATE tournaments SET pot = pot + ? WHERE id = ?', [fee, row.id]);
  addAuditLog({
    level: 'info',
    category: 'games',
    actorJid: player,
    target: `tournament:${row.id}`,
    action: 'tournament_joined',
    details: { fee },
  });
  return {
    ok: true,
    tournament: mapTournament(db.get('SELECT * FROM tournaments WHERE id = ?', [row.id])),
    entry: mapEntry(db.get('SELECT * FROM tournament_entries WHERE tournament_id = ? AND jid = ?', [row.id, player])),
  };
}

function startTournamentWord({ chatJid, playerJid }) {
  ensureTables();
  const db = getDb();
  const player = normalizeUserJid(playerJid);
  settleExpiredTournaments(chatJid);
  const row = findOpenTournament(chatJid);
  if (!row) return { ok: false, reason: 'no_tournament' };
  const entry = db.get('SELECT * FROM tournament_entries WHERE tournament_id = ? AND jid = ?', [row.id, player]);
  if (!entry) return { ok: false, reason: 'not_joined' };
  if (entry.word) return { ok: false, reason: 'already_started', entry: mapEntry(entry) };
  if (entry.solved) return { ok: false, reason: 'already_finished' };

  const word = pickWord();
  db.run('UPDATE tournament_entries SET word = ?, started_at = ? WHERE tournament_id = ? AND jid = ?', [
    word,
    Date.now(),
    row.id,
    player,
  ]);
  return {
    ok: true,
    tournament: mapTournament(row),
    entry: mapEntry(db.get('SELECT * FROM tournament_entries WHERE tournament_id = ? AND jid = ?', [row.id, player])),
    wordLength: WORDLE.wordLength,
    attemptsLeft: TOURNAMENT.maxAttempts,
  };
}

function guessTournamentWord({ chatJid, playerJid, guess }) {
  ensureTables();
  const db = getDb();
  const player = normalizeUserJid(playerJid);
  settleExpiredTournaments(chatJid);
  const row = findOpenTournament(chatJid);
  if (!row) return { ok: false, reason: 'no_tournament' };
  const entry = db.get('SELECT * FROM tournament_entries WHERE tournament_id = ? AND jid = ?', [row.id, player]);
  if (!entry) return { ok: false, reason: 'not_joined' };
  if (!entry.word) return { ok: false, reason: 'not_started' };
  if (entry.solved) return { ok: false, reason: 'already_solved' };
  const mapped = mapEntry(entry);
  if (mapped.attemptsLeft <= 0) return { ok: false, reason: 'no_attempts_left', entry: mapped };

  const attempt = normalizeGuess(guess);
  if (attempt.length !== WORDLE.wordLength) return { ok: false, reason: 'invalid_guess', entry: mapped };

  const marks = scoreGuess(entry.word, attempt);
  const attempts = [...mapped.attempts, { guess: attempt, marks }];
  const solved = attempt === entry.word;
  const finished = solved || attempts.length >= TOURNAMENT.maxAttempts;
  db.run(
    'UPDATE tournament_entries SET attempts_json = ?, solved = ?, finished_at = ? WHERE tournament_id = ? AND jid = ?',
    [JSON.stringify(attempts), solved ? 1 : 0, finished ? Date.now() : null, row.id, player]
  );

  return {
    ok: true,
    guess: attempt,
    marks,
    attempts,
    attemptsLeft: Math.max(0, TOURNAMENT.maxAttempts - attempts.length),
    solved,
    failed: !solved && finished,
    word: finished ? entry.word : null,
    tournament: mapTournament(row),
    entry: mapEntry(db.get('SELECT * FROM tournament_entries WHERE tournament_id = ? AND jid = ?', [row.id, player])),
  };
}

function settleExpiredTournaments(chatJid) {
  ensureTables();
  const db = getDb();
  const rows = chatJid
    ? db.all("SELECT * FROM tournaments WHERE status = 'open' AND chat_jid = ? AND ends_at <= ?", [chatJid, Date.now()])
    : db.all("SELECT * FROM tournaments WHERE status = 'open' AND ends_at <= ?", [Date.now()]);
  for (const row of rows) {
    try {
      settleTournament(row.id, { reason: 'time_up' });
    } catch (err) {
      logger.error('GAMES', `Gagal menutup turnamen #${row.id}`, err);
    }
  }
  return rows.length;
}

function getTournamentStatus(chatJid) {
  ensureTables();
  settleExpiredTournaments(chatJid);
  const row = findOpenTournament(chatJid);
  if (!row) {
    const last = getDb().get(
      "SELECT * FROM tournaments WHERE chat_jid = ? AND status IN ('finished','cancelled') ORDER BY id DESC LIMIT 1",
      [chatJid]
    );
    return { active: false, last: mapTournament(last) };
  }
  const entries = listEntries(row.id);
  return {
    active: true,
    tournament: mapTournament(row),
    entries,
    ranked: rankEntries(entries),
    remainingMs: Math.max(0, Number(row.ends_at) - Date.now()),
  };
}

function cancelTournament({ chatJid, actorJid }) {
  ensureTables();
  const db = getDb();
  const row = findOpenTournament(chatJid);
  if (!row) return { ok: false, reason: 'no_tournament' };
  const actor = normalizeUserJid(actorJid);
  const isHost = actor === row.host_jid;
  const isOwner = (config.ownerNumbers || []).some(
    (num) => normalizeUserJid(`${num}@s.whatsapp.net`) === actor || String(num) === actor.replace(/\D/g, '')
  );
  if (!isHost && !isOwner) return { ok: false, reason: 'not_host' };

  const guard = db.run(
    "UPDATE tournaments SET status = 'cancelled' WHERE id = ? AND status = 'open'",
    [row.id]
  );
  if (!Number(guard?.changes || 0)) return { ok: false, reason: 'race_lost' };
  clearGameTimer(`tournament:${row.id}`);
  const entries = listEntries(row.id);
  const fee = Number(row.entry_fee);
  if (fee > 0) {
    for (const entry of entries) addBalance(entry.jid, fee);
  }
  db.run("UPDATE tournaments SET pot = 0, reason = 'cancelled_by_host', settled_at = ? WHERE id = ?", [
    Date.now(),
    row.id,
  ]);
  addAuditLog({
    level: 'info',
    category: 'games',
    actorJid: actor,
    target: `tournament:${row.id}`,
    action: 'tournament_cancelled',
    details: { refundedEach: fee, participants: entries.length },
  });
  return {
    ok: true,
    refundedEach: fee,
    participants: entries.length,
    tournament: mapTournament(db.get('SELECT * FROM tournaments WHERE id = ?', [row.id])),
  };
}

// =====================================================================
// 6. PEMULIHAN & HOOK PESAN
// =====================================================================
/**
 * Kembalikan escrow duel aktif bila bot mati/restart di tengah permainan.
 */
function recoverGames() {
  ensureTables();
  const db = getDb();
  const interrupted = db.all("SELECT * FROM duels WHERE status = 'active'");
  const refunds = [];
  for (const row of interrupted) {
    const res = refundEscrow(row, 'bot_restart', 'cancelled');
    if (res) refunds.push(res);
  }
  expireDuels();
  db.run("UPDATE tournaments SET status = 'open' WHERE status = 'settling' AND ends_at > ?", [Date.now()]);
  const staleWordle = db.run(
    "UPDATE wordle_games SET status = 'expired', finished_at = ? WHERE status = 'playing' AND expires_at <= ?",
    [Date.now(), Date.now()]
  );
  settleExpiredTournaments();
  if (refunds.length) logger.info('GAMES', `${refunds.length} duel aktif di-refund saat pemulihan`);
  return { refundedDuels: refunds.length, staleWordle: Number(staleWordle?.changes || 0) };
}

const MARK_EMOJI = Object.freeze({
  correct: '🟩',
  present: '🟨',
  absent: '⬛',
});

/** Render papan tebak kata dari daftar percobaan. */
function renderWordleBoard(attempts = []) {
  if (!Array.isArray(attempts) || attempts.length === 0) return 'Belum ada tebakan.';
  return attempts
    .map((row) => {
      const guess = String(row.guess || '').toUpperCase();
      const marks = Array.isArray(row.marks) ? row.marks : [];
      return `${guess.split('').join(' ')}\n${marks.map((m) => MARK_EMOJI[m] || '⬛').join(' ')}`;
    })
    .join('\n\n');
}

function register({ registerHook }) {
  ensureTables();
  recoverGames();

  if (typeof registerHook !== 'function') return;

  registerHook('onSocketReady', async (sock) => {
    activeWaSock = sock;
  });

  // Jawaban duel & tebakan lima huruf dikirim langsung tanpa prefix.
  registerHook('onMessagePreCommand', async ({ sock, msg, chatJid, senderJid, body, userRow }) => {
    if (!sock || msg?.key?.fromMe || !chatJid || !body || userRow?.is_banned) return;
    const trimmed = String(body).trim();
    if (!trimmed || trimmed.startsWith(config.prefix || '.')) return;

    // 1) Jawaban duel berupa angka.
    if (/^\d{1,6}$/.test(trimmed.replace(/\s/g, ''))) {
      const res = answerDuel(chatJid, senderJid, trimmed);
      if (res.matched && res.outcome === 'correct') {
        await sock
          .sendMessage(
            chatJid,
            {
              text: [
                '🎉 ᴅᴜᴇʟ sᴇʟᴇsᴀɪ!',
                `✦ Pemenang : ${res.winnerJid.split('@')[0]}`,
                `✦ Hadiah   : +${res.payout} ${config.economy.currencyName}`,
                `◦ Saldo Kini: ${res.newBalance} ${config.economy.currencyName}`,
              ].join('\n'),
              mentions: [res.winnerJid],
            },
            { quoted: msg }
          )
          .catch(() => {});
      } else if (res.expired && res.refund) {
        await sock
          .sendMessage(chatJid, { text: '⏳ Waktu duel habis. Koin kedua pemain dikembalikan.' })
          .catch(() => {});
      }
      return;
    }

    // 2) Tebakan tebak kata (5 huruf) untuk pemain yang punya sesi aktif.
    const active = findActiveWordle(chatJid);
    if (!active) return;
    const player = normalizeUserJid(senderJid);
    if (active.player_jid !== player) return;
    const guess = normalizeGuess(trimmed);
    if (guess.length !== WORDLE.wordLength) return;

    const res = guessWordle({ chatJid, playerJid: player, guess });
    if (!res.ok) return;
    const board = renderWordleBoard(res.attempts);
    let text = `${board}\n\n${res.solved ? '🎉 Kata benar!' : `${res.attemptsLeft} kesempatan tersisa.`}`;
    if (res.solved) {
      text += `\n✦ Hadiah: +${res.rewardCoins} ${config.economy.currencyName} & +${res.rewardXp} XP`;
    } else if (res.failed) {
      text += `\n✦ Katanya: ${String(res.word).toUpperCase()}`;
    }
    await sock.sendMessage(chatJid, { text }, { quoted: msg }).catch(() => {});
  });

  process.once('SIGINT', () => stopGames());
  process.once('SIGTERM', () => stopGames());

  logger.info('GAMES', 'Duel PvP, Tebak Kata & Turnamen CipiSMP aktif');
}

module.exports = {
  DUEL,
  WORDLE,
  TOURNAMENT,
  WORDS,
  MARK_EMOJI,
  ensureTables,
  resetGamesCache,
  stopGames,
  recoverGames,
  scoreGuess,
  renderWordleBoard,
  createDuel,
  acceptDuel,
  declineDuel,
  cancelDuel,
  settleDuel,
  expireDuels,
  answerDuel,
  findOpenDuelInChat,
  startWordle,
  guessWordle,
  forfeitWordle,
  findActiveWordle,
  createTournament,
  joinTournament,
  startTournamentWord,
  guessTournamentWord,
  settleTournament,
  settleExpiredTournaments,
  getTournamentStatus,
  cancelTournament,
  register,
};
