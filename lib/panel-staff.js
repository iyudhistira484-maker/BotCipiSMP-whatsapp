/**
 * Staff panel multi-user dengan role & permission matrix.
 *
 * Akun bawaan (`PANEL_USERNAME`, default `admin`) tetap berperan sebagai owner
 * dengan seluruh permission. Akun tambahan disimpan di `panel_staff` dan bisa
 * dibatasi (moderator / viewer) tanpa perlu mengubah file `.env`.
 */
const crypto = require('crypto');
const config = require('../config');
const { getDb, addAuditLog } = require('./database');
const { logger } = require('./logger');

const ALL_PERMISSIONS = [
  'view',
  'console',
  'vps',
  'minecraft',
  'users',
  'broadcast',
  'backup',
  'security',
  'admin',
];

const DEFAULT_ROLES = [
  {
    name: 'owner',
    label: 'Owner (akses penuh)',
    permissions: ALL_PERMISSIONS,
  },
  {
    name: 'moderator',
    label: 'Moderator (operasional, tanpa keamanan)',
    permissions: ['view', 'console', 'minecraft', 'users', 'broadcast', 'backup'],
  },
  {
    name: 'viewer',
    label: 'Viewer (hanya baca)',
    permissions: ['view'],
  },
];

function nowMs() {
  return Date.now();
}

function ensureDefaults() {
  const db = getDb();
  const existing = db.get('SELECT COUNT(*) AS total FROM panel_roles');
  if (Number(existing?.total || 0) > 0) return { seeded: 0 };
  db.transaction(() => {
    for (const role of DEFAULT_ROLES) {
      db.run('INSERT OR IGNORE INTO panel_roles (name, label, permissions_json, is_system, updated_at) VALUES (?, ?, ?, 1, ?)', [
        role.name,
        role.label,
        JSON.stringify(role.permissions),
        nowMs(),
      ]);
    }
    return true;
  });
  return { seeded: DEFAULT_ROLES.length };
}

function listRoles() {
  ensureDefaults();
  return getDb().all('SELECT * FROM panel_roles ORDER BY name ASC').map((row) => ({
    name: row.name,
    label: row.label,
    permissions: safeParse(row.permissions_json, []),
    isSystem: Boolean(row.is_system),
  }));
}

function getRole(name) {
  ensureDefaults();
  const row = getDb().get('SELECT * FROM panel_roles WHERE name = ?', [String(name || '').toLowerCase()]);
  if (!row) return null;
  return { name: row.name, label: row.label, permissions: safeParse(row.permissions_json, []), isSystem: Boolean(row.is_system) };
}

function safeParse(raw, fallback) {
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : fallback;
  } catch {
    return fallback;
  }
}

function normalizeUsername(raw) {
  return String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]/g, '')
    .slice(0, 24);
}

function hashPassword(password, salt = crypto.randomBytes(16).toString('hex')) {
  const hash = crypto.scryptSync(String(password), salt, 64).toString('hex');
  return { hash, salt };
}

function verifyPassword(password, salt, expectedHash) {
  try {
    const hash = crypto.scryptSync(String(password), String(salt), 64);
    const expected = Buffer.from(String(expectedHash), 'hex');
    if (expected.length !== hash.length) return false;
    return crypto.timingSafeEqual(hash, expected);
  } catch {
    return false;
  }
}

function isBuiltInUsername(username) {
  return String(username || '').toLowerCase() === String(config.panel.username || 'admin').toLowerCase();
}

function listStaff() {
  ensureDefaults();
  return getDb()
    .all('SELECT username, display_name, role, active, created_by, created_at, updated_at, last_login_at FROM panel_staff ORDER BY created_at ASC')
    .map((row) => ({
      username: row.username,
      displayName: row.display_name,
      role: row.role,
      active: Boolean(row.active),
      createdBy: row.created_by,
      createdAt: Number(row.created_at),
      updatedAt: Number(row.updated_at),
      lastLoginAt: row.last_login_at ? Number(row.last_login_at) : null,
    }));
}

/**
 * Jumlah owner aktif. Akun bawaan panel (`PANEL_USERNAME`) selalu owner,
 * jadi dihitung sebagai 1 agar owner staff terakhir tetap bisa diturunkan
 * tanpa mengunci akses panel.
 */
function countOwners(excludeUsername = '') {
  const row = getDb().get(
    "SELECT COUNT(*) AS total FROM panel_staff WHERE role = 'owner' AND active = 1 AND username <> ?",
    [String(excludeUsername || '')]
  );
  return Number(row?.total || 0) + 1;
}

function createStaff({ username, password, role = 'viewer', displayName = '', createdBy = 'system' }) {
  role = String(role || 'viewer').toLowerCase();
  if (!config.staff.enabled) return { ok: false, reason: 'disabled' };
  const user = normalizeUsername(username);
  if (user.length < 3) return { ok: false, reason: 'invalid_username' };
  if (isBuiltInUsername(user)) return { ok: false, reason: 'username_reserved' };
  if (String(password || '').length < 8) return { ok: false, reason: 'weak_password' };
  if (!getRole(role)) return { ok: false, reason: 'invalid_role' };

  const db = getDb();
  if (db.get('SELECT username FROM panel_staff WHERE username = ?', [user])) {
    return { ok: false, reason: 'duplicate' };
  }
  const total = db.get('SELECT COUNT(*) AS total FROM panel_staff');
  if (Number(total?.total || 0) >= config.staff.maxAccounts) return { ok: false, reason: 'max_accounts' };

  const { hash, salt } = hashPassword(password);
  db.run(
    `INSERT INTO panel_staff (username, display_name, password_hash, password_salt, role, active, created_by, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?)`,
    [user, String(displayName || user).slice(0, 48), hash, salt, role, String(createdBy || 'system'), nowMs(), nowMs()]
  );

  addAuditLog({
    level: 'info',
    category: 'panel_staff',
    actorJid: `panel:${createdBy}`,
    target: user,
    action: 'staff_created',
    details: { role },
  });

  logger.info('STAFF', `Akun panel ${user} (${role}) dibuat oleh ${createdBy}`);
  return { ok: true, username: user, role };
}

function updateStaff({ username, patch = {}, actor = 'system' }) {
  const user = normalizeUsername(username);
  const db = getDb();
  const row = db.get('SELECT * FROM panel_staff WHERE username = ?', [user]);
  if (!row) return { ok: false, reason: 'not_found' };

  const nextRole = patch.role ? String(patch.role).toLowerCase() : row.role;
  if (patch.role && !getRole(nextRole)) return { ok: false, reason: 'invalid_role' };
  if (row.role === 'owner' && nextRole !== 'owner' && countOwners(user) === 0) {
    return { ok: false, reason: 'last_owner' };
  }
  const nextActive = patch.active !== undefined ? (patch.active ? 1 : 0) : Number(row.active);
  if (row.role === 'owner' && nextActive === 0 && countOwners(user) === 0) {
    return { ok: false, reason: 'last_owner' };
  }

  const fields = [];
  const params = [];
  fields.push('role = ?');
  params.push(nextRole);
  fields.push('active = ?');
  params.push(nextActive);
  if (patch.displayName !== undefined) {
    fields.push('display_name = ?');
    params.push(String(patch.displayName || user).slice(0, 48));
  }
  if (patch.password) {
    if (String(patch.password).length < 8) return { ok: false, reason: 'weak_password' };
    const { hash, salt } = hashPassword(patch.password);
    fields.push('password_hash = ?', 'password_salt = ?');
    params.push(hash, salt);
  }
  fields.push('updated_at = ?');
  params.push(nowMs());
  params.push(user);
  db.run(`UPDATE panel_staff SET ${fields.join(', ')} WHERE username = ?`, params);

  if (config.staff.revokeOnRoleChange && (patch.role || patch.active === 0 || patch.password)) {
    require('./panel-2fa').revokeUserSessions(user, actor);
  }

  addAuditLog({
    level: 'info',
    category: 'panel_staff',
    actorJid: `panel:${actor}`,
    target: user,
    action: 'staff_updated',
    details: { role: nextRole, active: Boolean(nextActive), passwordChanged: Boolean(patch.password) },
  });

  return { ok: true, username: user, role: nextRole, active: Boolean(nextActive) };
}

function deleteStaff(username, actor = 'system') {
  const user = normalizeUsername(username);
  if (isBuiltInUsername(user)) return { ok: false, reason: 'builtin_protected' };
  const db = getDb();
  const row = db.get('SELECT * FROM panel_staff WHERE username = ?', [user]);
  if (!row) return { ok: false, reason: 'not_found' };
  if (row.role === 'owner' && countOwners(user) === 0) return { ok: false, reason: 'last_owner' };

  db.run('DELETE FROM panel_staff WHERE username = ?', [user]);
  require('./panel-2fa').revokeUserSessions(user, actor);
  addAuditLog({
    level: 'warn',
    category: 'panel_staff',
    actorJid: `panel:${actor}`,
    target: user,
    action: 'staff_deleted',
  });
  return { ok: true, username: user };
}

function authenticate(username, password) {
  if (!config.staff.enabled) return { ok: false, reason: 'disabled' };
  const user = normalizeUsername(username);
  const row = getDb().get('SELECT * FROM panel_staff WHERE username = ?', [user]);
  if (!row) return { ok: false, reason: 'not_found' };
  if (!Number(row.active)) return { ok: false, reason: 'inactive' };
  if (!verifyPassword(password, row.password_salt, row.password_hash)) return { ok: false, reason: 'wrong_password' };
  getDb().run('UPDATE panel_staff SET last_login_at = ? WHERE username = ?', [nowMs(), user]);
  return { ok: true, username: user, role: row.role, displayName: row.display_name };
}

/** Resolve aktor panel: akun bawaan selalu owner penuh. */
function resolveActor(username) {
  const user = String(username || '').toLowerCase();
  if (!user) return null;
  if (isBuiltInUsername(user)) {
    return {
      username: user,
      displayName: 'Built-in Admin',
      role: 'owner',
      permissions: ALL_PERMISSIONS.slice(),
      builtIn: true,
    };
  }
  ensureDefaults();
  const row = getDb().get('SELECT * FROM panel_staff WHERE username = ?', [user]);
  if (!row || !Number(row.active)) return null;
  const role = getRole(row.role) || { permissions: [] };
  return {
    username: user,
    displayName: row.display_name,
    role: row.role,
    permissions: role.permissions,
    builtIn: false,
  };
}

function hasPermission(actor, permission) {
  if (!actor) return false;
  if (actor.builtIn) return true;
  if (!permission) return true;
  if (permission === 'view') return true;
  return Array.isArray(actor.permissions) && actor.permissions.includes(permission);
}

module.exports = {
  ALL_PERMISSIONS,
  DEFAULT_ROLES,
  ensureDefaults,
  listRoles,
  getRole,
  listStaff,
  createStaff,
  updateStaff,
  deleteStaff,
  authenticate,
  resolveActor,
  hasPermission,
  hashPassword,
  verifyPassword,
  normalizeUsername,
};
