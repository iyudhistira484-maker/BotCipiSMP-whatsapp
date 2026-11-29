/**
 * Marketplace antar pemain (escrow Sakura Coin).
 *
 * Penjual membuat listing (item in-game + harga total), pembeli membayar koin
 * lebih dulu; koin langsung diteruskan ke penjual (dikurangi fee opsional) dan
 * listing ditandai `sold`. Listing kedaluwarsa otomatis setelah
 * `config.market.expireHours`.
 */
const config = require('../config');
const { getDb, normalizeUserJid, addAuditLog, extractPhoneFromJid } = require('./database');
const { addBalance, deductBalance } = require('./economy');
const { logger } = require('./logger');

function nowMs() {
  return Date.now();
}

function sanitizeItemName(raw) {
  return String(raw || '')
    .replace(/[\r\n\t]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 60);
}

function expireListings() {
  const res = getDb().run(
    "UPDATE market_listings SET status = 'expired' WHERE status = 'open' AND expires_at < ?",
    [nowMs()]
  );
  return { expired: Number(res?.changes || 0) };
}

function countActiveListings(sellerJid) {
  expireListings();
  const row = getDb().get(
    "SELECT COUNT(*) AS total FROM market_listings WHERE seller_jid = ? AND status = 'open'",
    [normalizeUserJid(sellerJid)]
  );
  return Number(row?.total || 0);
}

function createListing({ sellerJid, itemName, qty = 1, price, note = '' }) {
  if (!config.market.enabled) return { ok: false, reason: 'disabled' };
  const seller = normalizeUserJid(sellerJid);
  const name = sanitizeItemName(itemName);
  const amount = Math.floor(Number(String(price).replace(/[^0-9]/g, '')) || 0);
  const qtyNum = Math.max(1, Math.floor(Number(qty) || 1));

  if (!seller) return { ok: false, reason: 'invalid_seller' };
  if (name.length < 3) return { ok: false, reason: 'invalid_item' };
  if (amount < config.market.minPrice) return { ok: false, reason: 'price_too_low' };
  if (amount > config.market.maxPrice) return { ok: false, reason: 'price_too_high' };
  if (countActiveListings(seller) >= config.market.maxActivePerUser) return { ok: false, reason: 'too_many_active' };

  const createdAt = nowMs();
  const expiresAt = createdAt + config.market.expireHours * 3600 * 1000;
  const info = getDb().run(
    `INSERT INTO market_listings (seller_jid, item_name, qty, price, note, status, created_at, expires_at)
     VALUES (?, ?, ?, ?, ?, 'open', ?, ?)`,
    [seller, name, qtyNum, amount, String(note || '').slice(0, 120), createdAt, expiresAt]
  );

  addAuditLog({
    level: 'info',
    category: 'economy',
    actorJid: seller,
    target: `market#${info.lastInsertRowid}`,
    action: 'market_listing_created',
    details: { itemName: name, qty: qtyNum, price: amount },
  });

  return {
    ok: true,
    id: Number(info.lastInsertRowid || 0),
    itemName: name,
    qty: qtyNum,
    price: amount,
    expiresAt,
  };
}

function listOpenListings({ limit = 10, sellerJid = null } = {}) {
  expireListings();
  const db = getDb();
  if (sellerJid) {
    return db.all(
      `SELECT l.*, COALESCE(u.name,'') AS seller_name FROM market_listings l
       LEFT JOIN users u ON u.jid = l.seller_jid
       WHERE l.seller_jid = ? AND l.status IN ('open','sold')
       ORDER BY l.created_at DESC LIMIT ?`,
      [normalizeUserJid(sellerJid), Math.max(1, Number(limit) || 10)]
    );
  }
  return db.all(
    `SELECT l.*, COALESCE(u.name,'') AS seller_name FROM market_listings l
     LEFT JOIN users u ON u.jid = l.seller_jid
     WHERE l.status = 'open' ORDER BY l.created_at DESC LIMIT ?`,
    [Math.max(1, Number(limit) || 10)]
  );
}

function getListing(id) {
  expireListings();
  return getDb().get('SELECT * FROM market_listings WHERE id = ?', [Math.floor(Number(id) || 0)]);
}

function cancelListing({ sellerJid, id }) {
  const seller = normalizeUserJid(sellerJid);
  const listing = getListing(id);
  if (!listing) return { ok: false, reason: 'not_found' };
  if (listing.seller_jid !== seller) return { ok: false, reason: 'not_owner' };
  if (listing.status !== 'open') return { ok: false, reason: 'not_open' };

  const res = getDb().run("UPDATE market_listings SET status = 'cancelled' WHERE id = ? AND status = 'open'", [
    listing.id,
  ]);
  if (!res?.changes) return { ok: false, reason: 'not_open' };
  return { ok: true, listing };
}

function buyListing({ buyerJid, id }) {
  if (!config.market.enabled) return { ok: false, reason: 'disabled' };
  const buyer = normalizeUserJid(buyerJid);
  const db = getDb();
  const listing = getListing(id);

  if (!listing) return { ok: false, reason: 'not_found' };
  if (listing.seller_jid === buyer) return { ok: false, reason: 'own_listing' };
  if (listing.status !== 'open') return { ok: false, reason: 'not_open' };
  if (Number(listing.expires_at) <= nowMs()) return { ok: false, reason: 'expired' };

  const price = Number(listing.price || 0);
  const fee = Math.floor((price * (config.market.feePct || 0)) / 100);
  const sellerGain = Math.max(0, price - fee);

  const result = db.transaction(() => {
    const fresh = db.get("SELECT * FROM market_listings WHERE id = ? AND status = 'open'", [listing.id]);
    if (!fresh) return { ok: false, reason: 'not_open' };

    const paid = deductBalance(buyer, price);
    if (!paid.ok) return { ok: false, reason: 'insufficient_funds', balance: paid.balance };

    db.run(
      "UPDATE market_listings SET status = 'sold', buyer_jid = ?, sold_at = ? WHERE id = ? AND status = 'open'",
      [buyer, nowMs(), listing.id]
    );
    addBalance(listing.seller_jid, sellerGain);
    return { ok: true, sellerGain, fee };
  });

  if (!result.ok) return result;

  addAuditLog({
    level: 'info',
    category: 'economy',
    actorJid: buyer,
    target: `market#${listing.id}`,
    action: 'market_listing_sold',
    details: { sellerJid: listing.seller_jid, price, fee },
  });

  return {
    ok: true,
    listing,
    price,
    fee,
    sellerGain: result.sellerGain,
    sellerJid: listing.seller_jid,
    sellerName: extractPhoneFromJid(listing.seller_jid) || listing.seller_jid.split('@')[0],
  };
}

function getMarketStats() {
  expireListings();
  const db = getDb();
  const open = db.get("SELECT COUNT(*) AS total FROM market_listings WHERE status = 'open'");
  const sold = db.get(
    "SELECT COUNT(*) AS total, COALESCE(SUM(price),0) AS volume FROM market_listings WHERE status = 'sold' AND sold_at >= ?",
    [nowMs() - 24 * 3600 * 1000]
  );
  const allSold = db.get("SELECT COUNT(*) AS total, COALESCE(SUM(price),0) AS volume FROM market_listings WHERE status = 'sold'");
  return {
    enabled: Boolean(config.market.enabled),
    open: Number(open?.total || 0),
    sold24h: Number(sold?.total || 0),
    volume24h: Number(sold?.volume || 0),
    soldAllTime: Number(allSold?.total || 0),
    volumeAllTime: Number(allSold?.volume || 0),
    feePct: config.market.feePct,
    expireHours: config.market.expireHours,
  };
}

function sweepMarketplace() {
  try {
    const res = expireListings();
    if (res.expired) logger.info('MARKET', `${res.expired} listing kedaluwarsa ditandai`);
    return res;
  } catch (err) {
    logger.warn('MARKET', `Sweep marketplace gagal: ${err.message}`);
    return { expired: 0 };
  }
}

let sweepTimer = null;

function register() {
  if (sweepTimer) return;
  sweepTimer = setInterval(sweepMarketplace, 10 * 60 * 1000);
  if (typeof sweepTimer.unref === 'function') sweepTimer.unref();
  logger.info('MARKET', 'Marketplace pemain aktif (escrow koin + auto-expire listing)');
}

function stop() {
  if (sweepTimer) {
    clearInterval(sweepTimer);
    sweepTimer = null;
  }
}

module.exports = {
  register,
  stop,
  createListing,
  listOpenListings,
  getListing,
  buyListing,
  cancelListing,
  expireListings,
  getMarketStats,
  sweepMarketplace,
};
