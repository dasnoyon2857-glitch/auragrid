import Database from 'better-sqlite3';
import crypto from 'node:crypto';
import path from 'node:path';
import type {
  ActivationKeyRecord,
  AdminReferralRecord,
  AdminUserSummary,
  AuditLogRecord,
  AuthUser,
  BrowserFingerprint,
  BrowserTabRecord,
  ContactLinks,
  DiscountTier,
  PaymentMethod,
  PaymentNumbers,
  PaymentOrderRecord,
  PricingDurationUnit,
  PricingPlan,
  ProxyPoolRecord,
  ReferralInviteItem,
  ReferralSummary,
  UserAgentPoolRecord,
  UserRole,
  UserStatus,
  WorkspaceSettings,
} from '../shared/types.ts';
import {
  config,
  DEFAULT_CONTACT_LINKS,
  DEFAULT_DISCOUNT_TIERS,
  DEFAULT_PAYMENT_NUMBERS,
  DEFAULT_PRICING_PLANS,
  DEFAULT_WORKSPACE_SETTINGS,
} from './config.ts';

const dbPath = path.join(config.dataDir, 'tabforge.db');
export const db = new Database(dbPath);
db.pragma('journal_mode = WAL');
db.pragma('synchronous = FULL');
db.pragma('wal_autocheckpoint = 100');
db.pragma('busy_timeout = 5000');
db.pragma('foreign_keys = ON');

export function checkpointDatabase() {
  try {
    db.pragma('wal_checkpoint(TRUNCATE)');
  } catch {
    // ignore transient busy checkpoint
  }
}

export const SUPPORTED_COUNTRY_LABELS: Record<string, string> = {
  US: 'United States',
  GB: 'United Kingdom',
  CA: 'Canada',
  DE: 'Germany',
  FR: 'France',
  NL: 'Netherlands',
  SG: 'Singapore',
  JP: 'Japan',
  AU: 'Australia',
  IN: 'India',
  BD: 'Bangladesh',
  BR: 'Brazil',
  KR: 'South Korea',
  IT: 'Italy',
  ES: 'Spain',
  SE: 'Sweden',
};

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return `scrypt$${salt}$${hash}`;
}

export function verifyPasswordHash(password: string, stored: string): boolean {
  const parts = stored.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, salt, hexHash] = parts;
  try {
    const derived = crypto.scryptSync(password, salt, 64);
    const expected = Buffer.from(hexHash, 'hex');
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

export function normalizeCountryCode(raw?: string | null): string {
  const s = (raw || '').trim().toUpperCase();
  if (!s || s === 'RANDOM' || s === 'ALL' || s === 'AUTO') return 'RANDOM';
  if (/^[A-Z]{2}$/.test(s)) return s;
  const entry = Object.entries(SUPPORTED_COUNTRY_LABELS).find(
    ([, name]) => name.toUpperCase() === s
  );
  return entry ? entry[0] : 'RANDOM';
}

export function normalizePublicHttpUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) {
    throw new Error('URL cannot be empty.');
  }
  const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  let parsed: URL;
  try {
    parsed = new URL(withScheme);
  } catch {
    throw new Error('Invalid URL format.');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Only http:// and https:// URLs are allowed.');
  }
  const host = parsed.hostname.toLowerCase();
  if (
    !host ||
    host === 'localhost' ||
    host === '0.0.0.0' ||
    host === '::1' ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    /^127\./.test(host) ||
    /^10\./.test(host) ||
    /^169\.254\./.test(host) ||
    /^192\.168\./.test(host) ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(host) ||
    /^\[?(?:fe80|fc00|fd00):/i.test(host)
  ) {
    throw new Error('Private network or localhost URLs are blocked for security.');
  }
  return parsed.toString();
}

export function normalizeBrowserInputUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) {
    throw new Error('URL or search query cannot be empty.');
  }
  const hasExplicitScheme = /^https?:\/\//i.test(trimmed);
  const looksLikeDomain =
    !hasExplicitScheme &&
    !/\s/.test(trimmed) &&
    /^[a-zA-Z0-9-]+(\.[a-zA-Z0-9-]+)+([/:?#].*)?$/.test(trimmed);

  if (hasExplicitScheme || looksLikeDomain) {
    return normalizePublicHttpUrl(trimmed);
  }
  return `https://duckduckgo.com/?q=${encodeURIComponent(trimmed)}`;
}

function safeAddColumn(table: string, columnDef: string) {
  try {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${columnDef}`);
  } catch {
    // column already exists
  }
}

export function initDatabase() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      email TEXT UNIQUE NOT NULL,
      name TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'user',
      status TEXT NOT NULL DEFAULT 'active',
      device_id TEXT UNIQUE,
      license_expires_at INTEGER,
      clear_count INTEGER NOT NULL DEFAULT 0,
      cookie_copy_count INTEGER NOT NULL DEFAULT 0,
      last_seen_at INTEGER NOT NULL,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS activation_keys (
      id TEXT PRIMARY KEY,
      code TEXT UNIQUE NOT NULL,
      duration_days INTEGER NOT NULL,
      duration_hours INTEGER,
      duration_unit TEXT NOT NULL DEFAULT 'days',
      status TEXT NOT NULL DEFAULT 'unused',
      note TEXT,
      created_by_user_id TEXT,
      redeemed_by_user_id TEXT,
      redeemed_at INTEGER,
      expires_at INTEGER,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS app_settings (
      key TEXT PRIMARY KEY,
      value_json TEXT NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS browser_tabs (
      id TEXT PRIMARY KEY,
      owner_user_id TEXT,
      slot_index INTEGER NOT NULL DEFAULT 1,
      label TEXT NOT NULL,
      url TEXT NOT NULL,
      proxy_url TEXT,
      resolved_ip TEXT,
      resolved_country TEXT,
      resolved_country_code TEXT,
      preferred_country TEXT NOT NULL DEFAULT 'RANDOM',
      user_agent TEXT NOT NULL,
      fingerprint_json TEXT NOT NULL,
      profile_dir TEXT NOT NULL,
      hibernated INTEGER NOT NULL DEFAULT 0,
      auto_rotate_ua INTEGER NOT NULL DEFAULT 1,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS proxy_pool (
      id TEXT PRIMARY KEY,
      raw_url TEXT UNIQUE NOT NULL,
      protocol TEXT NOT NULL,
      host TEXT NOT NULL,
      port TEXT NOT NULL,
      username TEXT,
      label TEXT,
      last_ip TEXT,
      last_country TEXT,
      country_code TEXT,
      status TEXT NOT NULL DEFAULT 'ready',
      assigned_count INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS user_agent_pool (
      id TEXT PRIMARY KEY,
      user_agent TEXT UNIQUE NOT NULL,
      short_ua TEXT NOT NULL,
      platform TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT 'Desktop',
      assigned_count INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'ready',
      created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS orders (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      plan_label TEXT NOT NULL,
      duration_value INTEGER NOT NULL,
      duration_unit TEXT NOT NULL,
      duration_hours INTEGER NOT NULL,
      base_price INTEGER NOT NULL,
      discount_percent INTEGER NOT NULL DEFAULT 0,
      discount_amount INTEGER NOT NULL DEFAULT 0,
      final_price INTEGER NOT NULL,
      currency TEXT NOT NULL DEFAULT '৳',
      payment_method TEXT NOT NULL,
      sender_number TEXT NOT NULL,
      trx_id TEXT UNIQUE NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      admin_note TEXT,
      created_at INTEGER NOT NULL,
      reviewed_at INTEGER
    );

    CREATE TABLE IF NOT EXISTS referrals (
      id TEXT PRIMARY KEY,
      referrer_user_id TEXT NOT NULL,
      referred_user_id TEXT NOT NULL,
      order_id TEXT UNIQUE NOT NULL,
      bonus_hours INTEGER NOT NULL DEFAULT 1,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS audit_logs (
      id TEXT PRIMARY KEY,
      actor_user_id TEXT,
      actor_email TEXT,
      action TEXT NOT NULL,
      target_type TEXT,
      target_id TEXT,
      details TEXT,
      ip TEXT,
      created_at INTEGER NOT NULL
    );
  `);

  safeAddColumn('browser_tabs', 'owner_user_id TEXT');
  safeAddColumn('browser_tabs', 'slot_index INTEGER NOT NULL DEFAULT 1');
  safeAddColumn('browser_tabs', 'resolved_country TEXT');
  safeAddColumn('browser_tabs', 'resolved_country_code TEXT');
  safeAddColumn('browser_tabs', "preferred_country TEXT NOT NULL DEFAULT 'RANDOM'");
  safeAddColumn('proxy_pool', 'last_country TEXT');
  safeAddColumn('proxy_pool', 'country_code TEXT');
  safeAddColumn('user_agent_pool', "category TEXT NOT NULL DEFAULT 'Desktop'");
  safeAddColumn('activation_keys', 'duration_hours INTEGER');
  safeAddColumn('activation_keys', 'duration_minutes INTEGER');
  safeAddColumn('activation_keys', "duration_unit TEXT NOT NULL DEFAULT 'days'");
  safeAddColumn('activation_keys', 'target_user_id TEXT');
  safeAddColumn('activation_keys', 'order_id TEXT');
  safeAddColumn('activation_keys', 'bound_device_id TEXT');
  safeAddColumn('activation_keys', 'bound_device_fingerprint TEXT');
  safeAddColumn('activation_keys', 'mismatch_attempts INTEGER NOT NULL DEFAULT 0');
  safeAddColumn('activation_keys', 'last_mismatch_at INTEGER');
  safeAddColumn('activation_keys', 'last_seen_at INTEGER');
  safeAddColumn('activation_keys', 'clear_count INTEGER NOT NULL DEFAULT 0');
  safeAddColumn('activation_keys', 'cookie_copy_count INTEGER NOT NULL DEFAULT 0');
  safeAddColumn('proxy_pool', 'https_verified INTEGER NOT NULL DEFAULT 0');
  safeAddColumn('orders', 'generated_key_id TEXT');
  safeAddColumn('orders', 'generated_key_code TEXT');
  safeAddColumn('orders', 'key_popup_seen INTEGER NOT NULL DEFAULT 0');
  safeAddColumn('users', 'device_fingerprint TEXT');
  safeAddColumn('users', 'signup_ip TEXT');
  safeAddColumn('users', 'last_ip TEXT');
  safeAddColumn('users', 'mismatch_attempts INTEGER NOT NULL DEFAULT 0');
  safeAddColumn('users', 'referral_code TEXT');
  safeAddColumn('users', 'referred_by_user_id TEXT');
  safeAddColumn('users', 'referral_bonus_available INTEGER NOT NULL DEFAULT 0');
  safeAddColumn('users', 'referral_bonus_claimed INTEGER NOT NULL DEFAULT 0');

  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_audit_logs_created ON audit_logs(created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_orders_user ON orders(user_id);
    CREATE INDEX IF NOT EXISTS idx_orders_status ON orders(status);
    CREATE INDEX IF NOT EXISTS idx_users_ref_by ON users(referred_by_user_id);
    CREATE INDEX IF NOT EXISTS idx_keys_status ON activation_keys(status);
  `);

  // Reset legacy proxies marked "active" before strict HTTPS TLS verification existed
  db.prepare("UPDATE proxy_pool SET status = 'ready' WHERE status = 'active' AND https_verified = 0").run();

  // Ensure every existing user has a unique referral code
  const missingRefUsers = db
    .prepare("SELECT id FROM users WHERE referral_code IS NULL OR referral_code = ''")
    .all() as Array<{ id: string }>;
  for (const u of missingRefUsers) {
    const code = generateReferralCode();
    try {
      db.prepare('UPDATE users SET referral_code = ? WHERE id = ?').run(code, u.id);
    } catch {
      db.prepare('UPDATE users SET referral_code = ? WHERE id = ?').run(generateReferralCode(), u.id);
    }
  }

  // Env-configured Admin account takes precedence and stays in sync
  if (config.adminEmail && config.adminPassword) {
    const existing = db
      .prepare('SELECT id FROM users WHERE email = ?')
      .get(config.adminEmail) as { id: string } | undefined;
    const now = Date.now();
    const hash = hashPassword(config.adminPassword);
    if (existing) {
      db.prepare(
        "UPDATE users SET password_hash = ?, role = 'admin', status = 'active', last_seen_at = ? WHERE id = ?"
      ).run(hash, now, existing.id);
    } else {
      const id = `usr_${crypto.randomBytes(6).toString('hex')}`;
      db.prepare(
        `INSERT INTO users (id, email, name, password_hash, role, status, device_id, license_expires_at, clear_count, cookie_copy_count, last_seen_at, created_at)
         VALUES (?, ?, ?, ?, 'admin', 'active', NULL, NULL, 0, 0, ?, ?)`
      ).run(id, config.adminEmail, 'Admin', hash, now, now);
    }
  }

  const settingsRow = db.prepare('SELECT value_json FROM app_settings WHERE key = ?').get('workspace') as
    | { value_json: string }
    | undefined;
  if (!settingsRow) {
    saveSettings(DEFAULT_WORKSPACE_SETTINGS);
  } else {
    try {
      const parsed = JSON.parse(settingsRow.value_json) as Partial<WorkspaceSettings>;
      saveSettings({
        defaultStartUrl: parsed.defaultStartUrl || DEFAULT_WORKSPACE_SETTINGS.defaultStartUrl,
        defaultCountry: normalizeCountryCode(parsed.defaultCountry),
        autoRotateUaOnRefresh: parsed.autoRotateUaOnRefresh ?? true,
        autoRotateProxyOnRefresh: parsed.autoRotateProxyOnRefresh ?? false,
        autoAssignProxy: parsed.autoAssignProxy ?? false,
        globalProxyUrl: parsed.globalProxyUrl ?? null,
        userPortalUrl: parsed.userPortalUrl || DEFAULT_WORKSPACE_SETTINGS.userPortalUrl,
        pricingPlans: sanitizePricingPlans(parsed.pricingPlans),
        discountTiers: sanitizeDiscountTiers(parsed.discountTiers),
        paymentNumbers: sanitizePaymentNumbers(parsed.paymentNumbers),
        contactLinks: sanitizeContactLinks(parsed.contactLinks),
        referralsEnabled: parsed.referralsEnabled !== false,
      });
    } catch {
      saveSettings(DEFAULT_WORKSPACE_SETTINGS);
    }
  }
}

// --- Users & Auth Helpers ---

interface RawUserRow {
  id: string;
  email: string;
  name: string;
  password_hash: string;
  role: UserRole;
  status: UserStatus;
  device_id: string | null;
  device_fingerprint: string | null;
  signup_ip: string | null;
  last_ip: string | null;
  mismatch_attempts: number;
  referral_code: string | null;
  referred_by_user_id: string | null;
  referral_bonus_available: number;
  referral_bonus_claimed: number;
  license_expires_at: number | null;
  clear_count: number;
  cookie_copy_count: number;
  last_seen_at: number;
  created_at: number;
}

function generateReferralCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let out = 'AG-';
  for (let i = 0; i < 6; i++) {
    out += chars[crypto.randomInt(0, chars.length)];
  }
  return out;
}

function toAuthUser(row: RawUserRow): AuthUser {
  const isBootstrap = ['dasnoyon2857@gmail.com', 'anupdebnath2344@gmail.com'].includes((row.email || '').toLowerCase().trim());
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    role: isBootstrap ? 'admin' : row.role,
    status: isBootstrap ? 'active' : row.status,
    deviceId: isBootstrap ? null : (row.device_id ?? null),
    deviceFingerprint: isBootstrap ? null : (row.device_fingerprint ?? null),
    signupIp: row.signup_ip ?? null,
    lastIp: row.last_ip ?? null,
    mismatchAttempts: row.mismatch_attempts ?? 0,
    referralCode: row.referral_code ?? null,
    referredByUserId: row.referred_by_user_id ?? null,
    referralBonusAvailable: row.referral_bonus_available ?? 0,
    referralBonusClaimed: row.referral_bonus_claimed ?? 0,
    licenseExpiresAt: row.license_expires_at ?? null,
    clearCount: row.clear_count ?? 0,
    cookieCopyCount: row.cookie_copy_count ?? 0,
    lastSeenAt: row.last_seen_at,
    createdAt: row.created_at,
  };
}

export function hasAdminAccount(): boolean {
  const row = db
    .prepare("SELECT id FROM users WHERE role = 'admin' LIMIT 1")
    .get() as { id: string } | undefined;
  return Boolean(row);
}

export function getFirstAdminId(): string | null {
  const row = db
    .prepare("SELECT id FROM users WHERE role = 'admin' ORDER BY created_at ASC LIMIT 1")
    .get() as { id: string } | undefined;
  return row?.id ?? null;
}

export function getUserById(id: string): AuthUser | null {
  const row = db.prepare('SELECT * FROM users WHERE id = ?').get(id) as RawUserRow | undefined;
  return row ? toAuthUser(row) : null;
}

export function upsertUserFromFirebase(params: {
  uid: string;
  email: string;
  name?: string;
  role?: string;
  status?: string;
  licenseExpiresAt?: number | null;
}): AuthUser {
  const now = Date.now();
  const email = (params.email || '').trim().toLowerCase();
  const name = (params.name || email.split('@')[0] || 'User').trim();
  const isBootstrap = ['dasnoyon2857@gmail.com', 'anupdebnath2344@gmail.com'].includes(email) || params.role === 'admin';
  const role = isBootstrap ? 'admin' : 'user';
  const nextStatus =
    isBootstrap
      ? 'active'
      : params.status && ['active', 'blocked', 'banned'].includes(params.status)
        ? params.status
        : undefined;
  const nextLicense =
    typeof params.licenseExpiresAt === 'number' && Number.isFinite(params.licenseExpiresAt)
      ? params.licenseExpiresAt
      : undefined;

  if (isBootstrap) {
    db.prepare(
      `UPDATE users SET email = ?, name = ?, role = 'admin', status = 'active', device_id = NULL, device_fingerprint = NULL, last_seen_at = ? WHERE id = ? OR email = ?`
    ).run(email, name, now, params.uid, email);
  }

  const existingById = getUserById(params.uid);
  const existingByEmail = email ? getUserRowByEmail(email) : null;
  if (existingById) {
    db.prepare(
      `UPDATE users SET email = ?, name = ?, role = ?, status = COALESCE(?, status), license_expires_at = COALESCE(?, license_expires_at), last_seen_at = ? WHERE id = ?`
    ).run(email, name, role, nextStatus ?? null, nextLicense ?? null, now, params.uid);
    return getUserById(params.uid)!;
  }

  if (existingByEmail) {
    db.prepare(
      `UPDATE users SET id = ?, name = ?, role = ?, status = COALESCE(?, status), license_expires_at = COALESCE(?, license_expires_at), last_seen_at = ? WHERE email = ?`
    ).run(params.uid, name, role, nextStatus ?? null, nextLicense ?? null, now, email);
    return getUserById(params.uid)!;
  }

  const refCode = generateReferralCode();
  try {
    db.prepare(
      `INSERT INTO users (id, email, name, password_hash, role, status, device_id, referral_code, license_expires_at, clear_count, cookie_copy_count, last_seen_at, created_at)
       VALUES (?, ?, ?, 'firebase_auth', ?, 'active', NULL, ?, ?, 0, 0, ?, ?)`
    ).run(params.uid, email, name, role, refCode, nextLicense ?? null, now, now);
  } catch {
    db.prepare(
      `UPDATE users SET name = ?, role = ?, license_expires_at = COALESCE(?, license_expires_at), last_seen_at = ? WHERE email = ?`
    ).run(name, role, nextLicense ?? null, now, email);
  }
  return getUserById(params.uid)!;
}

export function getSessionActorById(id: string): AuthUser | null {
  if (id.startsWith('key_')) {
    const code = id.slice(4).trim().toUpperCase();
    if (!code) return null;
    const keyRow = db
      .prepare('SELECT * FROM activation_keys WHERE code = ?')
      .get(code) as ActivationKeyRecord | undefined;
    if (!keyRow || keyRow.status !== 'redeemed') return null;
    return buildKeySessionUser(keyRow, Date.now());
  }
  return getUserById(id);
}

export function getUserRowByEmail(email: string): RawUserRow | null {
  const normalized = email.trim().toLowerCase();
  const row = db.prepare('SELECT * FROM users WHERE email = ?').get(normalized) as
    | RawUserRow
    | undefined;
  return row ?? null;
}

const ALLOWED_OWNER_EMAILS = ['dasnoyon2857@gmail.com', 'anupdebnath2344@gmail.com'];

export function createAdminBootstrap(params: {
  email: string;
  name: string;
  password: string;
}): AuthUser {
  const tx = db.transaction(() => {
    if (hasAdminAccount()) {
      throw new Error('Control account is already configured.');
    }
    const email = params.email.trim().toLowerCase();
    if (!email || !email.includes('@')) {
      throw new Error('Enter a valid email address.');
    }
    if (!ALLOWED_OWNER_EMAILS.includes(email)) {
      throw new Error('This email is not authorized for control access.');
    }
    if (params.password.length < 6) {
      throw new Error('Password must be at least 6 characters.');
    }
    const now = Date.now();
    const id = `usr_${crypto.randomBytes(6).toString('hex')}`;
    const hash = hashPassword(params.password);
    const refCode = generateReferralCode();
    db.prepare(
      `INSERT INTO users (id, email, name, password_hash, role, status, device_id, referral_code, license_expires_at, clear_count, cookie_copy_count, last_seen_at, created_at)
       VALUES (?, ?, ?, ?, 'admin', 'active', NULL, ?, NULL, 0, 0, ?, ?)`
    ).run(id, email, params.name.trim() || 'Owner', hash, refCode, now, now);
    return getUserById(id)!;
  });
  return tx();
}

export function registerUserAccount(params: {
  email: string;
  name: string;
  password: string;
  deviceId: string;
  deviceFingerprint?: string | null;
  signupIp?: string | null;
  referralCode?: string | null;
}): AuthUser {
  const email = params.email.trim().toLowerCase();
  const name = params.name.trim() || email.split('@')[0];
  const deviceId = params.deviceId.trim();
  const deviceFingerprint = (params.deviceFingerprint || '').trim().slice(0, 128) || null;
  const signupIp = (params.signupIp || '').trim().slice(0, 80) || null;

  if (!email || !email.includes('@') || email.length > 160) {
    throw new Error('Enter a valid email address.');
  }
  if (params.password.length < 6) {
    throw new Error('Password must be at least 6 characters.');
  }
  if (!deviceId || deviceId.length < 8 || deviceId.length > 128) {
    throw new Error('Device verification ID is missing. Please refresh and try again.');
  }

  const emailTaken = db.prepare('SELECT id FROM users WHERE email = ?').get(email);
  if (emailTaken) {
    throw new Error('An account with this email already exists.');
  }

  const deviceTaken = db
    .prepare("SELECT id, email FROM users WHERE device_id = ? AND role = 'user'")
    .get(deviceId) as { id: string; email: string } | undefined;
  if (deviceTaken) {
    throw new Error(
      'This device already has an account registered. Only one account is allowed per mobile/device.'
    );
  }

  let referredByUserId: string | null = null;
  const incomingRef = (params.referralCode || '').trim().toUpperCase();
  if (incomingRef && getSettings().referralsEnabled) {
    const refOwner = db
      .prepare('SELECT id FROM users WHERE referral_code = ?')
      .get(incomingRef) as { id: string } | undefined;
    if (refOwner) {
      referredByUserId = refOwner.id;
    }
  }

  const now = Date.now();
  const id = `usr_${crypto.randomBytes(6).toString('hex')}`;
  const hash = hashPassword(params.password);
  const myRefCode = generateReferralCode();
  db.prepare(
    `INSERT INTO users (
      id, email, name, password_hash, role, status, device_id, device_fingerprint,
      signup_ip, last_ip, mismatch_attempts, referral_code, referred_by_user_id,
      referral_bonus_available, referral_bonus_claimed, license_expires_at,
      clear_count, cookie_copy_count, last_seen_at, created_at
    ) VALUES (?, ?, ?, ?, 'user', 'active', ?, ?, ?, ?, 0, ?, ?, 0, 0, NULL, 0, 0, ?, ?)`
  ).run(
    id,
    email,
    name,
    hash,
    deviceId,
    deviceFingerprint,
    signupIp,
    signupIp,
    myRefCode,
    referredByUserId,
    now,
    now
  );

  checkpointDatabase();
  return getUserById(id)!;
}

export function authenticateUserWithDevice(params: {
  email: string;
  password: string;
  deviceId?: string | null;
  deviceFingerprint?: string | null;
  clientIp?: string | null;
}): { ok: true; user: AuthUser } | { ok: false; code: 'INVALID_CREDS' | 'DISABLED' | 'DEVICE_MISMATCH'; error: string } {
  const row = getUserRowByEmail(params.email);
  if (!row || !verifyPasswordHash(params.password, row.password_hash)) {
    return { ok: false, code: 'INVALID_CREDS', error: 'Invalid email or password.' };
  }
  if (row.status === 'blocked' || row.status === 'banned') {
    return {
      ok: false,
      code: 'DISABLED',
      error:
        row.status === 'banned'
          ? 'Your account has been banned by admin.'
          : 'Your account is temporarily blocked by admin.',
    };
  }

  const clientIp = (params.clientIp || '').trim().slice(0, 80) || null;
  const incomingDev = (params.deviceId || '').trim().slice(0, 128) || null;
  const incomingFp = (params.deviceFingerprint || '').trim().slice(0, 128) || null;

  // Strict 1-device-per-account lock for regular users
  if (row.role === 'user') {
    if (!incomingDev) {
      return {
        ok: false,
        code: 'DEVICE_MISMATCH',
        error: 'Device verification failed. Please refresh and sign in from your original device.',
      };
    }
    if (row.device_id && row.device_id !== incomingDev) {
      db.prepare('UPDATE users SET mismatch_attempts = mismatch_attempts + 1, last_ip = ? WHERE id = ?').run(
        clientIp,
        row.id
      );
      return {
        ok: false,
        code: 'DEVICE_MISMATCH',
        error:
          'Security Block: This account is locked to the original phone/device where it was created. Logging in from another device is not allowed. Contact admin on Telegram if you changed phones.',
      };
    }
    // Bind device on legacy account that had no device_id yet
    if (!row.device_id) {
      db.prepare('UPDATE users SET device_id = ?, device_fingerprint = COALESCE(device_fingerprint, ?) WHERE id = ?').run(
        incomingDev,
        incomingFp,
        row.id
      );
    }
  }

  db.prepare('UPDATE users SET last_seen_at = ?, last_ip = COALESCE(?, last_ip) WHERE id = ?').run(
    Date.now(),
    clientIp,
    row.id
  );
  return { ok: true, user: getUserById(row.id)! };
}

export function resetUserDeviceLock(userId: string): AuthUser | null {
  const user = getUserById(userId);
  if (!user || user.role === 'admin') return null;
  db.prepare('UPDATE users SET device_id = NULL, device_fingerprint = NULL, mismatch_attempts = 0 WHERE id = ?').run(
    userId
  );
  return getUserById(userId);
}

export function touchUserLastSeen(userId: string) {
  if (userId.startsWith('key_')) {
    db.prepare('UPDATE activation_keys SET last_seen_at = ? WHERE code = ?').run(
      Date.now(),
      userId.slice(4)
    );
    return;
  }
  db.prepare('UPDATE users SET last_seen_at = ? WHERE id = ?').run(Date.now(), userId);
}

export function updateUserPasswordById(userId: string, newPassword: string) {
  if (newPassword.length < 6) {
    throw new Error('Password must be at least 6 characters.');
  }
  const hash = hashPassword(newPassword);
  db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(hash, userId);
}

export function setUserStatus(userId: string, status: UserStatus): AuthUser | null {
  const user = getUserById(userId);
  if (!user || user.role === 'admin') return null;
  db.prepare('UPDATE users SET status = ? WHERE id = ?').run(status, userId);
  return getUserById(userId);
}

export function incrementUserCounter(userId: string, field: 'clear_count' | 'cookie_copy_count') {
  if (userId.startsWith('key_')) {
    incrementKeyCounter(userId.slice(4), field);
    return;
  }
  if (field === 'clear_count') {
    db.prepare('UPDATE users SET clear_count = clear_count + 1, last_seen_at = ? WHERE id = ?').run(
      Date.now(),
      userId
    );
  } else {
    db.prepare(
      'UPDATE users SET cookie_copy_count = cookie_copy_count + 1, last_seen_at = ? WHERE id = ?'
    ).run(Date.now(), userId);
  }
}

export function listAllUsersForAdmin(
  isAliveFn: (tabId: string) => boolean
): AdminUserSummary[] {
  const rows = db
    .prepare('SELECT * FROM users ORDER BY role ASC, created_at DESC')
    .all() as RawUserRow[];
  const now = Date.now();
  return rows.map((row) => {
    const userTabs = db
      .prepare('SELECT id FROM browser_tabs WHERE owner_user_id = ?')
      .all(row.id) as Array<{ id: string }>;
    const refRow = db
      .prepare('SELECT COUNT(*) as cnt FROM users WHERE referred_by_user_id = ?')
      .get(row.id) as { cnt: number };
    const liveTabCount = userTabs.filter((t) => isAliveFn(t.id)).length;
    const licenseActive =
      row.role === 'admin' ||
      (row.license_expires_at !== null && row.license_expires_at > now);
    return {
      ...toAuthUser(row),
      tabCount: userTabs.length,
      liveTabCount,
      licenseActive,
      referredCount: refRow?.cnt ?? 0,
    };
  });
}

// --- Activation Keys ---

function generateKeyCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const group = () => {
    let out = '';
    for (let i = 0; i < 4; i++) {
      out += chars[crypto.randomInt(0, chars.length)];
    }
    return out;
  };
  return `AG-${group()}-${group()}-${group()}`;
}

export function createActivationKeys(params: {
  durationDays?: number;
  durationValue?: number;
  durationUnit?: PricingDurationUnit;
  count: number;
  note?: string;
  createdByUserId: string;
}): ActivationKeyRecord[] {
  const unit: PricingDurationUnit =
    params.durationUnit === 'minutes'
      ? 'minutes'
      : params.durationUnit === 'hours'
        ? 'hours'
        : 'days';
  const rawVal =
    params.durationValue !== undefined
      ? Number(params.durationValue)
      : Number(params.durationDays ?? 7);
  const clampedVal =
    unit === 'minutes'
      ? Math.max(1, Math.min(10080, Math.floor(rawVal || 10)))
      : unit === 'hours'
        ? Math.max(1, Math.min(720, Math.floor(rawVal || 1)))
        : Math.max(1, Math.min(365, Math.floor(rawVal || 1)));
  const durationMinutes =
    unit === 'minutes' ? clampedVal : unit === 'hours' ? clampedVal * 60 : clampedVal * 24 * 60;
  const durationHours =
    unit === 'minutes'
      ? Math.max(0.02, Math.round((clampedVal / 60) * 100) / 100)
      : unit === 'hours'
        ? clampedVal
        : clampedVal * 24;
  const durationDaysCompat =
    unit === 'minutes' ? 0 : Math.max(1, Math.ceil(durationHours / 24));
  const count = Math.max(1, Math.min(20, Math.floor(params.count)));
  const now = Date.now();
  const created: ActivationKeyRecord[] = [];
  const stmt = db.prepare(
    `INSERT INTO activation_keys (id, code, duration_days, duration_hours, duration_minutes, duration_unit, status, note, created_by_user_id, mismatch_attempts, clear_count, cookie_copy_count, created_at)
     VALUES (?, ?, ?, ?, ?, ?, 'unused', ?, ?, 0, 0, 0, ?)`
  );

  for (let i = 0; i < count; i++) {
    const id = `key_${crypto.randomBytes(5).toString('hex')}`;
    let code = generateKeyCode();
    try {
      stmt.run(
        id,
        code,
        durationDaysCompat,
        durationHours,
        durationMinutes,
        unit,
        params.note?.trim() || null,
        params.createdByUserId,
        now
      );
    } catch {
      code = generateKeyCode();
      stmt.run(
        id,
        code,
        durationDaysCompat,
        durationHours,
        durationMinutes,
        unit,
        params.note?.trim() || null,
        params.createdByUserId,
        now
      );
    }
    const row = db
      .prepare('SELECT * FROM activation_keys WHERE id = ?')
      .get(id) as ActivationKeyRecord;
    created.push(row);
  }
  return created;
}

export function listActivationKeys(): ActivationKeyRecord[] {
  const rows = db
    .prepare(
      `SELECT k.*, u.email AS redeemed_by_email, tu.email AS target_user_email
       FROM activation_keys k
       LEFT JOIN users u ON u.id = k.redeemed_by_user_id
       LEFT JOIN users tu ON tu.id = k.target_user_id
       ORDER BY k.created_at DESC
       LIMIT 300`
    )
    .all() as ActivationKeyRecord[];
  const now = Date.now();
  const rank = (k: ActivationKeyRecord) => {
    if (k.status === 'redeemed' && k.expires_at && k.expires_at > now) return 0;
    if (k.status === 'unused') return 1;
    return 2;
  };
  return rows.sort((a, b) => {
    const ra = rank(a);
    const rb = rank(b);
    if (ra !== rb) return ra - rb;
    if (ra === 0) return (a.expires_at || 0) - (b.expires_at || 0);
    return b.created_at - a.created_at;
  });
}

export function revokeActivationKey(keyId: string): boolean {
  const res = db
    .prepare("UPDATE activation_keys SET status = 'revoked' WHERE id = ? OR code = ?")
    .run(keyId, keyId);
  return res.changes > 0;
}

export function resetActivationKeyDevice(keyId: string): boolean {
  const res = db
    .prepare(
      'UPDATE activation_keys SET bound_device_id = NULL, bound_device_fingerprint = NULL, mismatch_attempts = 0 WHERE id = ? OR code = ?'
    )
    .run(keyId, keyId);
  return res.changes > 0;
}

export function deleteActivationKey(keyId: string): boolean {
  const res = db
    .prepare('DELETE FROM activation_keys WHERE id = ? OR code = ?')
    .run(keyId, keyId);
  return res.changes > 0;
}

export function buildKeySessionUser(key: ActivationKeyRecord, nowMs = Date.now()): AuthUser {
  return {
    id: `key_${key.code}`,
    email: `key+${key.code.toLowerCase()}@auragrid.device`,
    name: `Device Key (${key.code.slice(-9)})`,
    role: 'user',
    status: key.status === 'revoked' ? 'blocked' : 'active',
    deviceId: key.bound_device_id || null,
    deviceFingerprint: key.bound_device_fingerprint || null,
    signupIp: null,
    lastIp: null,
    mismatchAttempts: Number(key.mismatch_attempts || 0),
    referralCode: null,
    referredByUserId: null,
    referralBonusAvailable: 0,
    referralBonusClaimed: 0,
    licenseExpiresAt: key.expires_at ?? null,
    activeKeyCode: key.code,
    clearCount: Number(key.clear_count || 0),
    cookieCopyCount: Number(key.cookie_copy_count || 0),
    lastSeenAt: Number(key.last_seen_at || nowMs),
    createdAt: key.created_at,
  };
}

export function getKeyDurationMs(key: ActivationKeyRecord): {
  durationMs: number;
  durationLabel: string;
} {
  if (key.duration_minutes && key.duration_minutes > 0 && key.duration_unit === 'minutes') {
    const mins = Number(key.duration_minutes);
    return { durationMs: mins * 60_000, durationLabel: `${mins} Min` };
  }
  const hrs =
    key.duration_hours && key.duration_hours > 0
      ? Number(key.duration_hours)
      : Math.max(1, Number(key.duration_days || 1)) * 24;
  if (key.duration_unit === 'hours' || hrs < 24) {
    return { durationMs: hrs * 3_600_000, durationLabel: `${hrs}h` };
  }
  const days = Math.max(1, Math.round(hrs / 24));
  return { durationMs: hrs * 3_600_000, durationLabel: `${days}d` };
}

export function activateKeyOnDevice(params: {
  code: string;
  deviceId: string;
  deviceFingerprint: string;
}):
  | { ok: true; user: AuthUser; expiresAt: number; durationLabel: string; key: ActivationKeyRecord }
  | { ok: false; status: number; code: string; error: string } {
  const cleanCode = params.code.trim().toUpperCase();
  const deviceId = params.deviceId.trim().slice(0, 128);
  const fp = params.deviceFingerprint.trim().slice(0, 200);
  if (!cleanCode || cleanCode.length < 4 || cleanCode.length > 64) {
    return { ok: false, status: 400, code: 'INVALID_KEY', error: 'Invalid activation key format.' };
  }
  if (!deviceId || deviceId.length < 8) {
    return { ok: false, status: 400, code: 'DEVICE_REQUIRED', error: 'Device verification failed. Refresh and try again.' };
  }

  const tx = db.transaction(() => {
    const key = db
      .prepare('SELECT * FROM activation_keys WHERE code = ? OR id = ?')
      .get(cleanCode, cleanCode) as ActivationKeyRecord | undefined;
    if (!key) {
      return { ok: false as const, status: 404, code: 'KEY_NOT_FOUND', error: 'Activation key not found. Check your key and try again.' };
    }
    if (key.status === 'revoked') {
      return { ok: false as const, status: 403, code: 'KEY_REVOKED', error: 'This activation key has been stopped.' };
    }
    const now = Date.now();
    const { durationMs, durationLabel } = getKeyDurationMs(key);

    if (key.status === 'unused') {
      const expiresAt = now + durationMs;
      db.prepare(
        `UPDATE activation_keys
         SET status = 'redeemed',
             bound_device_id = ?,
             bound_device_fingerprint = ?,
             redeemed_at = ?,
             expires_at = ?,
             last_seen_at = ?,
             mismatch_attempts = 0
         WHERE id = ?`
      ).run(deviceId, fp, now, expiresAt, now, key.id);
      const updated = db.prepare('SELECT * FROM activation_keys WHERE id = ?').get(key.id) as ActivationKeyRecord;
      return { ok: true as const, user: buildKeySessionUser(updated, now), expiresAt, durationLabel, key: updated };
    }

    // Redeemed key -> check expiry + strict 1-device lock
    if (!key.expires_at || key.expires_at <= now) {
      return { ok: false as const, status: 403, code: 'KEY_EXPIRED', error: 'This activation key has expired. Get a new key to continue.' };
    }
    if (!key.bound_device_id) {
      db.prepare(
        'UPDATE activation_keys SET bound_device_id = ?, bound_device_fingerprint = ?, last_seen_at = ? WHERE id = ?'
      ).run(deviceId, fp, now, key.id);
      const updated = db.prepare('SELECT * FROM activation_keys WHERE id = ?').get(key.id) as ActivationKeyRecord;
      return { ok: true as const, user: buildKeySessionUser(updated, now), expiresAt: key.expires_at, durationLabel, key: updated };
    }
    const fpMatch = !key.bound_device_fingerprint || !fp || key.bound_device_fingerprint === fp;
    if (key.bound_device_id !== deviceId || !fpMatch) {
      db.prepare(
        'UPDATE activation_keys SET mismatch_attempts = mismatch_attempts + 1, last_mismatch_at = ? WHERE id = ?'
      ).run(now, key.id);
      return {
        ok: false as const,
        status: 403,
        code: 'DEVICE_MISMATCH',
        error: 'Security Block: This key is already locked to another device and cannot be used here.',
      };
    }

    db.prepare('UPDATE activation_keys SET last_seen_at = ? WHERE id = ?').run(now, key.id);
    const updated = db.prepare('SELECT * FROM activation_keys WHERE id = ?').get(key.id) as ActivationKeyRecord;
    return { ok: true as const, user: buildKeySessionUser(updated, now), expiresAt: key.expires_at, durationLabel, key: updated };
  });

  return tx();
}

export function checkKeySessionOnDevice(params: {
  code: string;
  deviceId: string;
  deviceFingerprint: string;
}):
  | { active: true; user: AuthUser; expiresAt: number }
  | { active: false; expired?: boolean; code: string; error: string } {
  const cleanCode = params.code.trim().toUpperCase();
  const deviceId = params.deviceId.trim().slice(0, 128);
  const fp = params.deviceFingerprint.trim().slice(0, 200);
  if (!cleanCode || !deviceId) {
    return { active: false, code: 'NO_KEY', error: 'Activation key required.' };
  }
  const key = db
    .prepare('SELECT * FROM activation_keys WHERE code = ? OR id = ?')
    .get(cleanCode, cleanCode) as ActivationKeyRecord | undefined;
  if (!key) {
    return { active: false, code: 'KEY_NOT_FOUND', error: 'Activation key not found.' };
  }
  if (key.status === 'revoked') {
    return { active: false, code: 'KEY_REVOKED', error: 'This activation key was stopped.' };
  }
  const now = Date.now();
  if (key.status !== 'redeemed' || !key.expires_at || key.expires_at <= now) {
    return { active: false, expired: true, code: 'KEY_EXPIRED', error: 'Your activation key time has ended.' };
  }
  const fpMatch = !key.bound_device_fingerprint || !fp || key.bound_device_fingerprint === fp;
  if (!key.bound_device_id || key.bound_device_id !== deviceId || !fpMatch) {
    return { active: false, code: 'DEVICE_MISMATCH', error: 'Device lock mismatch.' };
  }
  db.prepare('UPDATE activation_keys SET last_seen_at = ? WHERE id = ?').run(now, key.id);
  const updated = db.prepare('SELECT * FROM activation_keys WHERE id = ?').get(key.id) as ActivationKeyRecord;
  return { active: true, user: buildKeySessionUser(updated, now), expiresAt: key.expires_at };
}

export function incrementKeyCounter(code: string, field: 'clear_count' | 'cookie_copy_count') {
  const clean = code.trim().toUpperCase();
  if (field === 'clear_count') {
    db.prepare('UPDATE activation_keys SET clear_count = clear_count + 1, last_seen_at = ? WHERE code = ?').run(
      Date.now(),
      clean
    );
  } else {
    db.prepare('UPDATE activation_keys SET cookie_copy_count = cookie_copy_count + 1, last_seen_at = ? WHERE code = ?').run(
      Date.now(),
      clean
    );
  }
}

export function redeemActivationKey(userId: string, rawCode: string): {
  user: AuthUser;
  key: ActivationKeyRecord;
  durationDays: number;
  durationHours: number;
  durationUnit: PricingDurationUnit;
  durationValue: number;
  expiresAt: number;
} {
  const code = rawCode.trim().toUpperCase();
  if (!code) {
    throw new Error('Please enter an activation key.');
  }

  const tx = db.transaction(() => {
    const userRow = db.prepare('SELECT * FROM users WHERE id = ?').get(userId) as
      | RawUserRow
      | undefined;
    if (!userRow) throw new Error('Account not found.');
    if (userRow.status !== 'active') {
      throw new Error(`Your account is ${userRow.status}. Contact admin.`);
    }

    const key = db.prepare('SELECT * FROM activation_keys WHERE code = ?').get(code) as
      | ActivationKeyRecord
      | undefined;
    if (!key) throw new Error('Invalid activation key.');
    if (key.status === 'redeemed') throw new Error('This activation key has already been used.');
    if (key.status === 'revoked') throw new Error('This activation key has been revoked by admin.');
    if (key.target_user_id && key.target_user_id !== userId) {
      throw new Error('This activation key was issued exclusively to another account.');
    }

    const durationHours =
      key.duration_hours && key.duration_hours > 0
        ? key.duration_hours
        : Math.max(1, key.duration_days) * 24;
    const durationUnit: PricingDurationUnit =
      key.duration_unit === 'hours' ? 'hours' : 'days';
    const durationValue =
      durationUnit === 'hours'
        ? durationHours
        : Math.max(1, Math.round(durationHours / 24));

    const now = Date.now();
    const baseTime =
      userRow.license_expires_at && userRow.license_expires_at > now
        ? userRow.license_expires_at
        : now;
    const expiresAt = baseTime + durationHours * 3_600_000;

    db.prepare(
      "UPDATE activation_keys SET status = 'redeemed', redeemed_by_user_id = ?, redeemed_at = ?, expires_at = ? WHERE id = ?"
    ).run(userId, now, expiresAt, key.id);

    if (key.order_id) {
      db.prepare('UPDATE orders SET key_popup_seen = 1 WHERE id = ?').run(key.order_id);
    }

    db.prepare('UPDATE users SET license_expires_at = ?, last_seen_at = ? WHERE id = ?').run(
      expiresAt,
      now,
      userId
    );

    const updatedKey = db
      .prepare('SELECT * FROM activation_keys WHERE id = ?')
      .get(key.id) as ActivationKeyRecord;
    return {
      user: getUserById(userId)!,
      key: updatedKey,
      durationDays: key.duration_days,
      durationHours,
      durationUnit,
      durationValue,
      expiresAt,
    };
  });

  return tx();
}

export function isUserLicenseActive(user: AuthUser): boolean {
  if (user.role === 'admin') return true;
  if (user.status !== 'active') return false;
  return Boolean(user.licenseExpiresAt && user.licenseExpiresAt > Date.now());
}

// --- Settings ---

export function sanitizePricingPlans(raw: unknown): PricingPlan[] {
  if (!Array.isArray(raw)) {
    return DEFAULT_PRICING_PLANS.map((p) => ({ ...p }));
  }
  const cleaned: PricingPlan[] = [];
  for (const item of raw.slice(0, 12)) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Partial<PricingPlan>;
    const durationUnit: PricingDurationUnit =
      rec.durationUnit === 'hours' ? 'hours' : 'days';
    const maxDur = durationUnit === 'hours' ? 720 : 365;
    const durationValue = Math.max(
      1,
      Math.min(maxDur, Math.floor(Number(rec.durationValue) || 1))
    );
    const price = Math.max(0, Math.min(1_000_000, Math.round(Number(rec.price) || 0)));
    const label = String(rec.label || `${durationValue} ${durationUnit === 'hours' ? 'Hours' : 'Days'}`)
      .trim()
      .slice(0, 48);
    if (!label) continue;
    const currency = String(rec.currency || '৳').trim().slice(0, 6) || '৳';
    const id =
      typeof rec.id === 'string' && /^[a-zA-Z0-9_-]{2,40}$/.test(rec.id)
        ? rec.id
        : `plan_${crypto.randomBytes(4).toString('hex')}`;
    cleaned.push({ id, label, durationValue, durationUnit, price, currency });
  }
  return cleaned.length > 0 ? cleaned : DEFAULT_PRICING_PLANS.map((p) => ({ ...p }));
}

export function sanitizeDiscountTiers(raw: unknown): DiscountTier[] {
  if (!Array.isArray(raw)) return DEFAULT_DISCOUNT_TIERS.map((d) => ({ ...d }));
  const cleaned: DiscountTier[] = [];
  for (const item of raw.slice(0, 8)) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Partial<DiscountTier>;
    const minDays = Math.max(1, Math.min(365, Math.floor(Number(rec.minDays) || 1)));
    const percentOff = Math.max(0, Math.min(60, Math.round(Number(rec.percentOff) || 0)));
    cleaned.push({ minDays, percentOff });
  }
  cleaned.sort((a, b) => a.minDays - b.minDays);
  return cleaned.length > 0 ? cleaned : DEFAULT_DISCOUNT_TIERS.map((d) => ({ ...d }));
}

export function sanitizePaymentNumbers(raw: unknown): PaymentNumbers {
  const rec = (raw && typeof raw === 'object' ? raw : {}) as Partial<PaymentNumbers>;
  return {
    bkash: String(rec.bkash ?? DEFAULT_PAYMENT_NUMBERS.bkash).trim().slice(0, 40),
    nagad: String(rec.nagad ?? DEFAULT_PAYMENT_NUMBERS.nagad).trim().slice(0, 40),
    note: String(rec.note ?? DEFAULT_PAYMENT_NUMBERS.note).trim().slice(0, 220),
  };
}

function sanitizeSafeHttpsUrl(raw: unknown, fallback: string): string {
  const s = String(raw ?? '').trim().slice(0, 200);
  if (!s) return '';
  try {
    const u = new URL(s.startsWith('http') ? s : `https://${s}`);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return fallback;
    return u.toString();
  } catch {
    return fallback;
  }
}

export function sanitizeContactLinks(raw: unknown): ContactLinks {
  const rec = (raw && typeof raw === 'object' ? raw : {}) as Partial<ContactLinks>;
  const tgUser = String(rec.telegramUsername ?? DEFAULT_CONTACT_LINKS.telegramUsername)
    .trim()
    .slice(0, 64);
  const waNum = String(rec.whatsappNumber ?? DEFAULT_CONTACT_LINKS.whatsappNumber)
    .replace(/[^\d+]/g, '')
    .slice(0, 24);
  return {
    telegramChannelUrl:
      rec.telegramChannelUrl !== undefined
        ? sanitizeSafeHttpsUrl(rec.telegramChannelUrl, '')
        : DEFAULT_CONTACT_LINKS.telegramChannelUrl,
    telegramUsername: tgUser,
    whatsappNumber: waNum,
    whatsappChannelUrl:
      rec.whatsappChannelUrl !== undefined
        ? sanitizeSafeHttpsUrl(rec.whatsappChannelUrl, '')
        : DEFAULT_CONTACT_LINKS.whatsappChannelUrl,
  };
}

export function getSettings(): WorkspaceSettings {
  const row = db.prepare('SELECT value_json FROM app_settings WHERE key = ?').get('workspace') as
    | { value_json: string }
    | undefined;
  if (!row) return DEFAULT_WORKSPACE_SETTINGS;
  try {
    const parsed = JSON.parse(row.value_json) as Partial<WorkspaceSettings>;
    return {
      defaultStartUrl: parsed.defaultStartUrl || DEFAULT_WORKSPACE_SETTINGS.defaultStartUrl,
      defaultCountry: normalizeCountryCode(parsed.defaultCountry),
      autoRotateUaOnRefresh: parsed.autoRotateUaOnRefresh ?? true,
      autoRotateProxyOnRefresh: parsed.autoRotateProxyOnRefresh ?? false,
      autoAssignProxy: parsed.autoAssignProxy ?? false,
      globalProxyUrl: parsed.globalProxyUrl ?? null,
      userPortalUrl: parsed.userPortalUrl || DEFAULT_WORKSPACE_SETTINGS.userPortalUrl,
      pricingPlans: sanitizePricingPlans(parsed.pricingPlans),
      discountTiers: sanitizeDiscountTiers(parsed.discountTiers),
      paymentNumbers: sanitizePaymentNumbers(parsed.paymentNumbers),
      contactLinks: sanitizeContactLinks(parsed.contactLinks),
      referralsEnabled: parsed.referralsEnabled !== false,
    };
  } catch {
    return DEFAULT_WORKSPACE_SETTINGS;
  }
}

export function saveSettings(next: WorkspaceSettings): WorkspaceSettings {
  const merged: WorkspaceSettings = {
    defaultStartUrl: next.defaultStartUrl || DEFAULT_WORKSPACE_SETTINGS.defaultStartUrl,
    defaultCountry: normalizeCountryCode(next.defaultCountry),
    autoRotateUaOnRefresh: Boolean(next.autoRotateUaOnRefresh),
    autoRotateProxyOnRefresh: Boolean(next.autoRotateProxyOnRefresh),
    autoAssignProxy: Boolean(next.autoAssignProxy),
    globalProxyUrl: next.globalProxyUrl ? next.globalProxyUrl.trim() : null,
    userPortalUrl: next.userPortalUrl || DEFAULT_WORKSPACE_SETTINGS.userPortalUrl,
    pricingPlans: sanitizePricingPlans(next.pricingPlans),
    discountTiers: sanitizeDiscountTiers(next.discountTiers),
    paymentNumbers: sanitizePaymentNumbers(next.paymentNumbers),
    contactLinks: sanitizeContactLinks(next.contactLinks),
    referralsEnabled: next.referralsEnabled !== false,
  };
  db.prepare(
    `INSERT INTO app_settings (key, value_json, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at`
  ).run('workspace', JSON.stringify(merged), Date.now());
  checkpointDatabase();
  return merged;
}

// --- Payment Orders & Discount Calculator ---

export function calculateOrderQuote(params: {
  durationValue: number;
  durationUnit: PricingDurationUnit;
  planId?: string | null;
}): {
  planLabel: string;
  durationValue: number;
  durationUnit: PricingDurationUnit;
  durationHours: number;
  basePrice: number;
  discountPercent: number;
  discountAmount: number;
  finalPrice: number;
  currency: string;
} {
  const settings = getSettings();
  const unit: PricingDurationUnit = params.durationUnit === 'hours' ? 'hours' : 'days';
  const maxDur = unit === 'hours' ? 720 : 365;
  const val = Math.max(1, Math.min(maxDur, Math.floor(Number(params.durationValue) || 1)));
  const durationHours = unit === 'hours' ? val : val * 24;
  const approxDays = durationHours / 24;

  const exactPlan = params.planId
    ? settings.pricingPlans.find((p) => p.id === params.planId)
    : settings.pricingPlans.find((p) => p.durationUnit === unit && p.durationValue === val);

  const currency = exactPlan?.currency || settings.pricingPlans[0]?.currency || '৳';
  let basePrice = 0;
  let planLabel = '';

  if (exactPlan) {
    basePrice = exactPlan.price;
    planLabel = exactPlan.label;
  } else {
    // Derive rate from 24h/1d plan or lowest hourly plan
    const dayPlan = settings.pricingPlans.find((p) => p.durationUnit === 'days' && p.durationValue === 1);
    const hrPlan = settings.pricingPlans.find((p) => p.durationUnit === 'hours');
    const hourlyRate = hrPlan
      ? hrPlan.price / Math.max(1, hrPlan.durationValue)
      : dayPlan
        ? dayPlan.price / 24
        : 5;
    basePrice = Math.max(10, Math.round(hourlyRate * durationHours));
    planLabel = `${val} ${unit === 'hours' ? (val === 1 ? 'Hour' : 'Hours') : val === 1 ? 'Day' : 'Days'}`;
  }

  let discountPercent = 0;
  for (const tier of settings.discountTiers) {
    if (approxDays >= tier.minDays && tier.percentOff > discountPercent) {
      discountPercent = tier.percentOff;
    }
  }
  const discountAmount = Math.round((basePrice * discountPercent) / 100);
  const finalPrice = Math.max(0, basePrice - discountAmount);

  return {
    planLabel,
    durationValue: val,
    durationUnit: unit,
    durationHours,
    basePrice,
    discountPercent,
    discountAmount,
    finalPrice,
    currency,
  };
}

export function createPaymentOrder(params: {
  userId: string;
  planId?: string | null;
  durationValue: number;
  durationUnit: PricingDurationUnit;
  paymentMethod: PaymentMethod;
  senderNumber: string;
  trxId: string;
}): PaymentOrderRecord {
  const method = params.paymentMethod;
  if (!['bkash', 'nagad'].includes(method)) {
    throw new Error('Choose a valid payment method (bKash or Nagad).');
  }
  const rawSender = (params.senderNumber || '').trim().replace(/[^\d+]/g, '').slice(0, 20);
  const senderNumber = rawSender.length >= 5 ? rawSender : 'TRX-ONLY';
  const trxId = params.trxId.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '').slice(0, 48);
  if (trxId.length < 4) {
    throw new Error('Enter a valid Transaction ID (TrxID).');
  }

  const dup = db.prepare('SELECT id FROM orders WHERE trx_id = ?').get(trxId);
  if (dup) {
    throw new Error('This Transaction ID (TrxID) has already been submitted.');
  }

  const quote = calculateOrderQuote({
    durationValue: params.durationValue,
    durationUnit: params.durationUnit,
    planId: params.planId,
  });

  const id = `ord_${crypto.randomBytes(5).toString('hex')}`;
  const now = Date.now();
  db.prepare(
    `INSERT INTO orders (
      id, user_id, plan_label, duration_value, duration_unit, duration_hours,
      base_price, discount_percent, discount_amount, final_price, currency,
      payment_method, sender_number, trx_id, status, admin_note, created_at, reviewed_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', NULL, ?, NULL)`
  ).run(
    id,
    params.userId,
    quote.planLabel,
    quote.durationValue,
    quote.durationUnit,
    quote.durationHours,
    quote.basePrice,
    quote.discountPercent,
    quote.discountAmount,
    quote.finalPrice,
    quote.currency,
    method,
    senderNumber,
    trxId,
    now
  );

  return db.prepare('SELECT * FROM orders WHERE id = ?').get(id) as PaymentOrderRecord;
}

export function listOrdersForUser(userId: string): PaymentOrderRecord[] {
  return db
    .prepare('SELECT * FROM orders WHERE user_id = ? ORDER BY created_at DESC LIMIT 50')
    .all(userId) as PaymentOrderRecord[];
}

export function listAllOrdersForAdmin(): PaymentOrderRecord[] {
  return db
    .prepare(
      `SELECT o.*, u.email AS user_email, u.name AS user_name
       FROM orders o
       LEFT JOIN users u ON u.id = o.user_id
       ORDER BY CASE WHEN o.status = 'pending' THEN 0 ELSE 1 END, o.created_at DESC
       LIMIT 200`
    )
    .all() as PaymentOrderRecord[];
}

export function approvePaymentOrder(orderId: string, adminUserId: string, adminNote?: string): {
  order: PaymentOrderRecord;
  generatedKey: ActivationKeyRecord;
  user: AuthUser;
  rewardedReferrerId: string | null;
} {
  const tx = db.transaction(() => {
    const order = db.prepare('SELECT * FROM orders WHERE id = ?').get(orderId) as
      | PaymentOrderRecord
      | undefined;
    if (!order) throw new Error('Order not found.');
    if (order.status !== 'pending') {
      throw new Error(`Order is already ${order.status}.`);
    }
    const userRow = db.prepare('SELECT * FROM users WHERE id = ?').get(order.user_id) as
      | RawUserRow
      | undefined;
    if (!userRow) throw new Error('User account not found.');

    const now = Date.now();
    const durationHours = Math.max(1, order.duration_hours || 24);
    const durationUnit: PricingDurationUnit = order.duration_unit === 'hours' ? 'hours' : 'days';
    const durationDaysCompat = Math.max(1, Math.ceil(durationHours / 24));

    // Auto-generate a unique Activation Key locked to the ordering user
    const keyId = `key_${crypto.randomBytes(5).toString('hex')}`;
    let keyCode = generateKeyCode();
    const note = `Order ${order.trx_id} (${userRow.email})`;
    const insertKey = db.prepare(
      `INSERT INTO activation_keys (
        id, code, duration_days, duration_hours, duration_unit, status, note,
        created_by_user_id, target_user_id, order_id, created_at
      ) VALUES (?, ?, ?, ?, ?, 'unused', ?, ?, ?, ?, ?)`
    );
    try {
      insertKey.run(
        keyId,
        keyCode,
        durationDaysCompat,
        durationHours,
        durationUnit,
        note,
        adminUserId,
        userRow.id,
        order.id,
        now
      );
    } catch {
      keyCode = generateKeyCode();
      insertKey.run(
        keyId,
        keyCode,
        durationDaysCompat,
        durationHours,
        durationUnit,
        note,
        adminUserId,
        userRow.id,
        order.id,
        now
      );
    }

    db.prepare(
      "UPDATE orders SET status = 'approved', admin_note = ?, generated_key_id = ?, generated_key_code = ?, key_popup_seen = 0, reviewed_at = ? WHERE id = ?"
    ).run(adminNote?.trim() || null, keyId, keyCode, now, order.id);

    // Grant 1-hour claimable bonus to referrer if referrals are enabled and this user was referred
    let rewardedReferrerId: string | null = null;
    if (
      getSettings().referralsEnabled &&
      userRow.referred_by_user_id &&
      userRow.referred_by_user_id !== userRow.id
    ) {
      const refId = `ref_${crypto.randomBytes(5).toString('hex')}`;
      try {
        db.prepare(
          'INSERT INTO referrals (id, referrer_user_id, referred_user_id, order_id, bonus_hours, created_at) VALUES (?, ?, ?, ?, 1, ?)'
        ).run(refId, userRow.referred_by_user_id, userRow.id, order.id, now);
        db.prepare(
          'UPDATE users SET referral_bonus_available = referral_bonus_available + 1 WHERE id = ?'
        ).run(userRow.referred_by_user_id);
        rewardedReferrerId = userRow.referred_by_user_id;
      } catch {
        // already rewarded for this order
      }
    }

    const updatedOrder = db
      .prepare('SELECT * FROM orders WHERE id = ?')
      .get(order.id) as PaymentOrderRecord;
    const generatedKey = db
      .prepare('SELECT * FROM activation_keys WHERE id = ?')
      .get(keyId) as ActivationKeyRecord;
    return {
      order: updatedOrder,
      generatedKey,
      user: getUserById(userRow.id)!,
      rewardedReferrerId,
    };
  });
  return tx();
}

export function getUnseenIssuedKeyOrdersForUser(userId: string): PaymentOrderRecord[] {
  return db
    .prepare(
      `SELECT * FROM orders
       WHERE user_id = ?
         AND status = 'approved'
         AND generated_key_code IS NOT NULL
         AND key_popup_seen = 0
       ORDER BY reviewed_at DESC, created_at DESC
       LIMIT 10`
    )
    .all(userId) as PaymentOrderRecord[];
}

export function markOrderKeyPopupSeen(userId: string, orderId: string): boolean {
  const res = db
    .prepare('UPDATE orders SET key_popup_seen = 1 WHERE id = ? AND user_id = ?')
    .run(orderId, userId);
  return res.changes > 0;
}

export function rejectPaymentOrder(orderId: string, adminNote?: string): PaymentOrderRecord {
  const order = db.prepare('SELECT * FROM orders WHERE id = ?').get(orderId) as
    | PaymentOrderRecord
    | undefined;
  if (!order) throw new Error('Order not found.');
  if (order.status !== 'pending') {
    throw new Error(`Order is already ${order.status}.`);
  }
  db.prepare(
    "UPDATE orders SET status = 'rejected', admin_note = ?, reviewed_at = ? WHERE id = ?"
  ).run(adminNote?.trim() || null, Date.now(), order.id);
  return db.prepare('SELECT * FROM orders WHERE id = ?').get(order.id) as PaymentOrderRecord;
}

// --- Referral Bonus System ---

function maskEmail(email: string): string {
  const [local, domain] = email.split('@');
  if (!local || !domain) return '***';
  const shown = local.slice(0, Math.min(2, local.length));
  return `${shown}***@${domain}`;
}

export function getReferralSummary(userId: string): ReferralSummary {
  const userRow = db.prepare('SELECT * FROM users WHERE id = ?').get(userId) as
    | RawUserRow
    | undefined;
  if (!userRow) {
    throw new Error('Account not found.');
  }
  let code = userRow.referral_code;
  if (!code) {
    code = generateReferralCode();
    db.prepare('UPDATE users SET referral_code = ? WHERE id = ?').run(code, userId);
  }
  const invitedRows = db
    .prepare(
      `SELECT u.id, u.name, u.email, u.created_at,
              COALESCE(SUM(r.bonus_hours), 0) AS bonus_hours
       FROM users u
       LEFT JOIN referrals r ON r.referred_user_id = u.id AND r.referrer_user_id = ?
       WHERE u.referred_by_user_id = ?
       GROUP BY u.id
       ORDER BY u.created_at DESC
       LIMIT 100`
    )
    .all(userId, userId) as Array<{
    id: string;
    name: string;
    email: string;
    created_at: number;
    bonus_hours: number;
  }>;

  const invitedUsers: ReferralInviteItem[] = invitedRows.map((row) => ({
    id: row.id,
    name: row.name,
    maskedEmail: maskEmail(row.email),
    joinedAt: row.created_at,
    qualified: row.bonus_hours > 0,
    bonusHours: row.bonus_hours,
  }));

  const qualifiedCount = invitedUsers.filter((i) => i.qualified).length;
  return {
    referralCode: code,
    totalInvited: invitedUsers.length,
    qualifiedCount,
    bonusAvailable: userRow.referral_bonus_available ?? 0,
    bonusClaimedTotal: userRow.referral_bonus_claimed ?? 0,
    invitedUsers,
  };
}

export function listReferralsForAdmin(): AdminReferralRecord[] {
  const rows = db
    .prepare(
      `SELECT
         u.id AS referred_user_id,
         u.name AS referred_name,
         u.email AS referred_email,
         u.device_id AS referred_device_id,
         u.signup_ip AS referred_signup_ip,
         u.created_at AS referred_joined_at,
         p.id AS referrer_user_id,
         p.name AS referrer_name,
         p.email AS referrer_email,
         p.referral_code AS referrer_code,
         (SELECT COUNT(*) FROM orders o WHERE o.user_id = u.id) AS order_count,
         (SELECT COUNT(*) FROM orders o WHERE o.user_id = u.id AND o.status = 'approved') AS approved_order_count,
         (SELECT o.status FROM orders o WHERE o.user_id = u.id ORDER BY o.created_at DESC LIMIT 1) AS latest_order_status,
         (SELECT o.generated_key_code FROM orders o WHERE o.user_id = u.id AND o.generated_key_code IS NOT NULL ORDER BY o.reviewed_at DESC LIMIT 1) AS latest_key_code,
         COALESCE((SELECT SUM(r.bonus_hours) FROM referrals r WHERE r.referred_user_id = u.id AND r.referrer_user_id = p.id), 0) AS bonus_awarded_hours,
         (SELECT MAX(r.created_at) FROM referrals r WHERE r.referred_user_id = u.id AND r.referrer_user_id = p.id) AS bonus_awarded_at
       FROM users u
       INNER JOIN users p ON p.id = u.referred_by_user_id
       ORDER BY u.created_at DESC
       LIMIT 300`
    )
    .all() as Array<{
    referred_user_id: string;
    referred_name: string;
    referred_email: string;
    referred_device_id: string | null;
    referred_signup_ip: string | null;
    referred_joined_at: number;
    referrer_user_id: string;
    referrer_name: string;
    referrer_email: string;
    referrer_code: string | null;
    order_count: number;
    approved_order_count: number;
    latest_order_status: PaymentOrderRecord['status'] | null;
    latest_key_code: string | null;
    bonus_awarded_hours: number;
    bonus_awarded_at: number | null;
  }>;

  return rows.map((r) => ({
    referredUserId: r.referred_user_id,
    referredName: r.referred_name,
    referredEmail: r.referred_email,
    referredDeviceId: r.referred_device_id ?? null,
    referredSignupIp: r.referred_signup_ip ?? null,
    referredJoinedAt: r.referred_joined_at,
    referrerUserId: r.referrer_user_id,
    referrerName: r.referrer_name,
    referrerEmail: r.referrer_email,
    referrerCode: r.referrer_code ?? null,
    orderCount: r.order_count ?? 0,
    approvedOrderCount: r.approved_order_count ?? 0,
    latestOrderStatus: r.latest_order_status ?? null,
    latestKeyCode: r.latest_key_code ?? null,
    bonusAwardedHours: r.bonus_awarded_hours ?? 0,
    bonusAwardedAt: r.bonus_awarded_at ?? null,
  }));
}

export function grantAdminReferralBonus(userId: string, hours = 1): AuthUser | null {
  const user = getUserById(userId);
  if (!user) return null;
  const count = Math.max(1, Math.min(24, Math.floor(hours || 1)));
  db.prepare(
    'UPDATE users SET referral_bonus_available = referral_bonus_available + ? WHERE id = ?'
  ).run(count, userId);
  return getUserById(userId);
}

export function claimReferralBonusHour(userId: string): {
  user: AuthUser;
  expiresAt: number;
  summary: ReferralSummary;
} {
  if (!getSettings().referralsEnabled) {
    throw new Error('Referrals are currently unavailable (disabled by admin).');
  }
  const tx = db.transaction(() => {
    const userRow = db.prepare('SELECT * FROM users WHERE id = ?').get(userId) as
      | RawUserRow
      | undefined;
    if (!userRow) throw new Error('Account not found.');
    if (userRow.status !== 'active') {
      throw new Error(`Your account is ${userRow.status}.`);
    }
    if ((userRow.referral_bonus_available ?? 0) <= 0) {
      throw new Error('No free 1-hour bonus available to claim yet. Invite a friend who orders an activation key!');
    }

    const now = Date.now();
    const baseTime =
      userRow.license_expires_at && userRow.license_expires_at > now
        ? userRow.license_expires_at
        : now;
    const expiresAt = baseTime + 3_600_000;

    const res = db
      .prepare(
        'UPDATE users SET referral_bonus_available = referral_bonus_available - 1, referral_bonus_claimed = referral_bonus_claimed + 1, license_expires_at = ?, last_seen_at = ? WHERE id = ? AND referral_bonus_available > 0'
      )
      .run(expiresAt, now, userId);
    if (res.changes === 0) {
      throw new Error('No bonus available to claim.');
    }

    return {
      user: getUserById(userId)!,
      expiresAt,
      summary: getReferralSummary(userId),
    };
  });
  return tx();
}

// --- Browser Tabs ---

function hydrateTabRow(row: BrowserTabRecord): BrowserTabRecord {
  let fingerprint: BrowserFingerprint | undefined;
  try {
    fingerprint = JSON.parse(row.fingerprint_json) as BrowserFingerprint;
  } catch {
    fingerprint = undefined;
  }
  return {
    ...row,
    owner_user_id: row.owner_user_id ?? null,
    slot_index: row.slot_index ?? 1,
    resolved_country: row.resolved_country ?? null,
    resolved_country_code: row.resolved_country_code ?? null,
    preferred_country: normalizeCountryCode(row.preferred_country),
    fingerprint,
  };
}

export function listBrowserTabs(ownerUserId?: string | null): BrowserTabRecord[] {
  if (ownerUserId) {
    const rows = db
      .prepare('SELECT * FROM browser_tabs WHERE owner_user_id = ? ORDER BY slot_index ASC, created_at ASC')
      .all(ownerUserId) as BrowserTabRecord[];
    return rows.map(hydrateTabRow);
  }
  const rows = db
    .prepare('SELECT * FROM browser_tabs ORDER BY created_at ASC')
    .all() as BrowserTabRecord[];
  return rows.map(hydrateTabRow);
}

export function getBrowserTab(id: string): BrowserTabRecord | null {
  const row = db.prepare('SELECT * FROM browser_tabs WHERE id = ?').get(id) as
    | BrowserTabRecord
    | undefined;
  return row ? hydrateTabRow(row) : null;
}

export function upsertBrowserTab(tab: {
  id: string;
  ownerUserId?: string | null;
  slotIndex?: number;
  label: string;
  url: string;
  proxyUrl?: string | null;
  resolvedIp?: string | null;
  resolvedCountry?: string | null;
  resolvedCountryCode?: string | null;
  preferredCountry?: string | null;
  userAgent: string;
  fingerprint: BrowserFingerprint;
  profileDir: string;
  hibernated?: boolean;
  autoRotateUa?: boolean;
  createdAt?: number;
}): BrowserTabRecord {
  const now = Date.now();
  const createdAt = tab.createdAt || now;
  const preferredCountry = normalizeCountryCode(tab.preferredCountry);
  db.prepare(
    `INSERT INTO browser_tabs (
      id, owner_user_id, slot_index, label, url, proxy_url, resolved_ip, resolved_country, resolved_country_code, preferred_country,
      user_agent, fingerprint_json, profile_dir, hibernated, auto_rotate_ua, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      owner_user_id = COALESCE(excluded.owner_user_id, browser_tabs.owner_user_id),
      slot_index = excluded.slot_index,
      label = excluded.label,
      url = excluded.url,
      proxy_url = excluded.proxy_url,
      resolved_ip = excluded.resolved_ip,
      resolved_country = excluded.resolved_country,
      resolved_country_code = excluded.resolved_country_code,
      preferred_country = excluded.preferred_country,
      user_agent = excluded.user_agent,
      fingerprint_json = excluded.fingerprint_json,
      hibernated = excluded.hibernated,
      auto_rotate_ua = excluded.auto_rotate_ua,
      updated_at = excluded.updated_at`
  ).run(
    tab.id,
    tab.ownerUserId ?? null,
    tab.slotIndex ?? 1,
    tab.label,
    tab.url,
    tab.proxyUrl ?? null,
    tab.resolvedIp ?? null,
    tab.resolvedCountry ?? null,
    tab.resolvedCountryCode ?? null,
    preferredCountry,
    tab.userAgent,
    JSON.stringify(tab.fingerprint),
    tab.profileDir,
    tab.hibernated ? 1 : 0,
    tab.autoRotateUa === false ? 0 : 1,
    createdAt,
    now
  );
  return getBrowserTab(tab.id)!;
}

export function deleteBrowserTabRow(id: string) {
  db.prepare('DELETE FROM browser_tabs WHERE id = ?').run(id);
}

// --- Proxies ---

export function parseBulkProxyLine(rawLine: string): {
  rawUrl: string;
  protocol: string;
  host: string;
  port: string;
  username: string | null;
  label: string;
  countryCode: string | null;
} | null {
  let line = rawLine.trim();
  if (!line || line.startsWith('#')) return null;

  let countryCode: string | null = null;
  const tagMatch = /\s*[|#]\s*([A-Za-z]{2})\s*$/.exec(line);
  if (tagMatch) {
    countryCode = tagMatch[1].toUpperCase();
    line = line.slice(0, tagMatch.index).trim();
  }

  if (!line.includes('://') && line.split(':').length === 4) {
    const [host, port, user, pass] = line.split(':').map((s) => s.trim());
    if (host && /^\d+$/.test(port)) {
      const rawUrl = `http://${encodeURIComponent(user)}:${encodeURIComponent(pass)}@${host}:${port}`;
      return {
        rawUrl,
        protocol: 'http',
        host,
        port,
        username: user || null,
        label: `${host}:${port}`,
        countryCode,
      };
    }
  }

  const withScheme = /^[a-z0-9+.-]+:\/\//i.test(line) ? line : `http://${line}`;
  try {
    const u = new URL(withScheme);
    const proto = u.protocol.replace(':', '').toLowerCase();
    if (!['http', 'https', 'socks4', 'socks5'].includes(proto)) return null;
    if (!u.hostname || !u.port) return null;
    return {
      rawUrl: u.toString().replace(/\/$/, ''),
      protocol: proto,
      host: u.hostname,
      port: u.port,
      username: u.username ? decodeURIComponent(u.username) : null,
      label: `${u.hostname}:${u.port}`,
      countryCode,
    };
  } catch {
    return null;
  }
}

export function listProxies(): ProxyPoolRecord[] {
  return db
    .prepare('SELECT * FROM proxy_pool ORDER BY assigned_count ASC, created_at ASC')
    .all() as ProxyPoolRecord[];
}

export function getProxyById(id: string): ProxyPoolRecord | null {
  const row = db.prepare('SELECT * FROM proxy_pool WHERE id = ?').get(id) as
    | ProxyPoolRecord
    | undefined;
  return row ?? null;
}

export function addBulkProxies(rawText: string, defaultCountryTag?: string | null): {
  added: number;
  skipped: number;
} {
  const lines = rawText.split(/\r?\n|,/);
  let added = 0;
  let skipped = 0;
  const now = Date.now();
  const fallbackCountry =
    defaultCountryTag && normalizeCountryCode(defaultCountryTag) !== 'RANDOM'
      ? normalizeCountryCode(defaultCountryTag)
      : null;

  const stmt = db.prepare(
    `INSERT OR IGNORE INTO proxy_pool (
      id, raw_url, protocol, host, port, username, label, last_ip, last_country, country_code, status, assigned_count, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, 'ready', 0, ?)`
  );

  for (const line of lines) {
    const parsed = parseBulkProxyLine(line);
    if (!parsed) {
      if (line.trim()) skipped++;
      continue;
    }
    const cc = parsed.countryCode || fallbackCountry;
    const countryLabel = cc ? `${cc} · ${SUPPORTED_COUNTRY_LABELS[cc] || cc}` : null;
    const id = `px_${crypto.randomBytes(5).toString('hex')}`;
    const res = stmt.run(
      id,
      parsed.rawUrl,
      parsed.protocol,
      parsed.host,
      parsed.port,
      parsed.username,
      parsed.label,
      countryLabel,
      cc,
      now
    );
    if (res.changes > 0) added++;
    else skipped++;
  }
  return { added, skipped };
}

export function updateProxyCountry(id: string, countryCode: string | null) {
  const normalized = countryCode ? normalizeCountryCode(countryCode) : 'RANDOM';
  const cc = normalized === 'RANDOM' ? null : normalized;
  const countryLabel = cc ? `${cc} · ${SUPPORTED_COUNTRY_LABELS[cc] || cc}` : null;
  db.prepare('UPDATE proxy_pool SET country_code = ?, last_country = ? WHERE id = ?').run(
    cc,
    countryLabel,
    id
  );
  return getProxyById(id);
}

export function pickNextUnusedProxy(
  excludeUrls: Set<string>,
  preferredCountry?: string | null
): ProxyPoolRecord | null {
  let proxies = listProxies().filter((p) => p.status !== 'error');
  // Strongly prefer HTTPS-verified clean proxies
  const verified = proxies.filter((p) => p.https_verified === 1);
  if (verified.length > 0) proxies = verified;
  if (proxies.length === 0) return null;

  const wanted = normalizeCountryCode(preferredCountry);
  if (wanted !== 'RANDOM') {
    const matching = proxies.filter((p) => (p.country_code || '').toUpperCase() === wanted);
    if (matching.length > 0) {
      proxies = matching;
    } else {
      return null;
    }
  }

  const unused = proxies.filter((p) => !excludeUrls.has(p.raw_url));
  const pool = unused.length > 0 ? unused : proxies;
  const chosen = pool[crypto.randomInt(0, pool.length)];
  db.prepare('UPDATE proxy_pool SET assigned_count = assigned_count + 1 WHERE id = ?').run(
    chosen.id
  );
  return chosen;
}

export function pickRandomDifferentProxy(
  excludeProxy?: string | null,
  preferredCountry?: string | null
): ProxyPoolRecord | null {
  const wanted = normalizeCountryCode(preferredCountry);
  let pool = listProxies().filter((p) => p.status !== 'error');
  const verified = pool.filter((p) => p.https_verified === 1);
  if (verified.length > 0) pool = verified;
  if (pool.length === 0) return null;

  if (wanted !== 'RANDOM') {
    const countryMatches = pool.filter((p) => (p.country_code || '').toUpperCase() === wanted);
    if (countryMatches.length === 0) return null;
    pool = countryMatches;
  }

  const different = excludeProxy ? pool.filter((p) => p.raw_url !== excludeProxy) : pool;
  const candidates = different.length > 0 ? different : pool;
  const chosen = candidates[crypto.randomInt(0, candidates.length)];
  if (!chosen) return null;
  db.prepare('UPDATE proxy_pool SET assigned_count = assigned_count + 1 WHERE id = ?').run(
    chosen.id
  );
  return chosen;
}

export function deleteProxyRow(id: string) {
  db.prepare('DELETE FROM proxy_pool WHERE id = ?').run(id);
}

export function deleteErrorProxies(): number {
  const res = db.prepare("DELETE FROM proxy_pool WHERE status = 'error'").run();
  return res.changes;
}

export function clearAllProxies() {
  db.prepare('DELETE FROM proxy_pool').run();
}

// --- User-Agent Pool ---

function summarizeUaForPool(ua: string): { shortUa: string; platform: string; category: string } {
  const isSamsung = /SamsungBrowser|SM-[A-Z0-9]+/i.test(ua);
  const isIos = /iPhone|iPad|iPod/i.test(ua);
  const isAndroid = /Android/i.test(ua);
  const isMac = /Macintosh|Mac OS X/i.test(ua) && !isIos;
  const isLinux = /Linux|X11|Ubuntu|Fedora/i.test(ua) && !isAndroid;
  const isEdge = /Edg\/(\d+)/i.exec(ua);
  const isFirefox = /Firefox\/(\d+)/i.exec(ua);
  const isSamsungVer = /SamsungBrowser\/(\d+)/i.exec(ua);
  const chromeMatch = /Chrome\/(\d+)/i.exec(ua);

  const os = isIos ? 'iOS' : isAndroid ? 'Android' : isMac ? 'macOS' : isLinux ? 'Linux' : 'Windows';
  const platform = isIos
    ? 'iPhone'
    : isAndroid
      ? 'Linux armv8l'
      : isMac
        ? 'MacIntel'
        : isLinux
          ? 'Linux x86_64'
          : 'Win32';
  const category = isSamsung
    ? 'Samsung'
    : isIos
      ? 'iPhone'
      : isFirefox
        ? 'Firefox'
        : isAndroid
          ? 'Android'
          : 'Desktop';
  const br = isSamsungVer
    ? `Samsung ${isSamsungVer[1]}`
    : isEdge
      ? `Edge ${isEdge[1]}`
      : isFirefox
        ? `Firefox ${isFirefox[1]}`
        : chromeMatch
          ? `Chrome ${chromeMatch[1]}`
          : 'Browser';
  return { shortUa: `${br} · ${os}`, platform, category };
}

export function getUserAgentPoolCount(): number {
  const row = db.prepare('SELECT COUNT(*) as cnt FROM user_agent_pool').get() as { cnt: number };
  return row?.cnt ?? 0;
}

export function listUserAgentPool(limit = 500): UserAgentPoolRecord[] {
  return db
    .prepare('SELECT * FROM user_agent_pool ORDER BY assigned_count ASC, created_at DESC LIMIT ?')
    .all(limit) as UserAgentPoolRecord[];
}

export function addBulkUserAgents(rawText: string): { added: number; skipped: number; total: number } {
  const lines = rawText.split(/\r?\n/);
  const now = Date.now();
  const stmt = db.prepare(
    `INSERT OR IGNORE INTO user_agent_pool (id, user_agent, short_ua, platform, category, assigned_count, status, created_at)
     VALUES (?, ?, ?, ?, ?, 0, 'ready', ?)`
  );

  let added = 0;
  let skipped = 0;

  const insertMany = db.transaction((items: string[]) => {
    for (const raw of items) {
      const ua = raw.trim().replace(/^["']|["']$/g, '');
      if (!ua || ua.startsWith('#') || ua.length < 15 || !ua.includes('/')) {
        if (raw.trim()) skipped++;
        continue;
      }
      const { shortUa, platform, category } = summarizeUaForPool(ua);
      const id = `uap_${crypto.randomBytes(5).toString('hex')}`;
      const res = stmt.run(id, ua, shortUa, platform, category, now);
      if (res.changes > 0) added++;
      else skipped++;
    }
  });

  insertMany(lines.slice(0, 5000));
  return { added, skipped, total: getUserAgentPoolCount() };
}

export function pickNextPoolUserAgent(excludeUa?: string | null): UserAgentPoolRecord | null {
  let row: UserAgentPoolRecord | undefined;
  if (excludeUa) {
    row = db
      .prepare(
        'SELECT * FROM user_agent_pool WHERE user_agent != ? ORDER BY assigned_count ASC, RANDOM() LIMIT 1'
      )
      .get(excludeUa) as UserAgentPoolRecord | undefined;
  }
  if (!row) {
    row = db
      .prepare('SELECT * FROM user_agent_pool ORDER BY assigned_count ASC, RANDOM() LIMIT 1')
      .get() as UserAgentPoolRecord | undefined;
  }
  if (!row) return null;
  db.prepare("UPDATE user_agent_pool SET assigned_count = assigned_count + 1, status = 'active' WHERE id = ?").run(
    row.id
  );
  return row;
}

export function deleteUserAgentPoolRow(id: string) {
  db.prepare('DELETE FROM user_agent_pool WHERE id = ?').run(id);
}

export function clearUserAgentPool() {
  db.prepare('DELETE FROM user_agent_pool').run();
}

// --- Audit Logs ---

export function logAuditEvent(params: {
  actorUserId?: string | null;
  actorEmail?: string | null;
  action: string;
  targetType?: string | null;
  targetId?: string | null;
  details?: string | null;
  ip?: string | null;
}) {
  try {
    const id = `aud_${crypto.randomBytes(6).toString('hex')}`;
    db.prepare(
      `INSERT INTO audit_logs (id, actor_user_id, actor_email, action, target_type, target_id, details, ip, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      params.actorUserId || null,
      params.actorEmail || null,
      String(params.action).slice(0, 80),
      params.targetType || null,
      params.targetId || null,
      params.details ? String(params.details).slice(0, 500) : null,
      params.ip || null,
      Date.now()
    );
  } catch {
    // non-blocking audit log
  }
}

export function listAuditLogs(limit = 150): AuditLogRecord[] {
  return db
    .prepare('SELECT * FROM audit_logs ORDER BY created_at DESC LIMIT ?')
    .all(Math.max(10, Math.min(500, limit))) as AuditLogRecord[];
}

// --- Full Database Backup & Restore ---

export function exportDatabaseBackup() {
  checkpointDatabase();
  return {
    app: 'auragrid',
    version: 2,
    exportedAt: Date.now(),
    tables: {
      users: db.prepare('SELECT * FROM users').all(),
      activation_keys: db.prepare('SELECT * FROM activation_keys').all(),
      app_settings: db.prepare('SELECT * FROM app_settings').all(),
      orders: db.prepare('SELECT * FROM orders').all(),
      referrals: db.prepare('SELECT * FROM referrals').all(),
      proxy_pool: db.prepare('SELECT * FROM proxy_pool').all(),
      user_agent_pool: db.prepare('SELECT * FROM user_agent_pool').all(),
      audit_logs: db.prepare('SELECT * FROM audit_logs ORDER BY created_at DESC LIMIT 500').all(),
    },
  };
}

export function importDatabaseBackup(raw: unknown): { restored: Record<string, number> } {
  if (!raw || typeof raw !== 'object') {
    throw new Error('Invalid backup file format.');
  }
  const tables = (raw as { tables?: Record<string, unknown> }).tables;
  if (!tables || typeof tables !== 'object') {
    throw new Error('Backup JSON is missing "tables" section.');
  }

  const allowedCols: Record<string, string[]> = {
    users: [
      'id', 'email', 'name', 'password_hash', 'role', 'status', 'device_id',
      'device_fingerprint', 'signup_ip', 'last_ip', 'mismatch_attempts',
      'referral_code', 'referred_by_user_id', 'referral_bonus_available',
      'referral_bonus_claimed', 'license_expires_at', 'clear_count',
      'cookie_copy_count', 'last_seen_at', 'created_at',
    ],
    activation_keys: [
      'id', 'code', 'duration_days', 'duration_hours', 'duration_unit',
      'status', 'note', 'created_by_user_id', 'target_user_id', 'order_id',
      'redeemed_by_user_id', 'redeemed_at', 'expires_at', 'created_at',
    ],
    app_settings: ['key', 'value_json', 'updated_at'],
    orders: [
      'id', 'user_id', 'plan_label', 'duration_value', 'duration_unit',
      'duration_hours', 'base_price', 'discount_percent', 'discount_amount',
      'final_price', 'currency', 'payment_method', 'sender_number', 'trx_id',
      'status', 'admin_note', 'generated_key_id', 'generated_key_code',
      'key_popup_seen', 'created_at', 'reviewed_at',
    ],
    referrals: ['id', 'referrer_user_id', 'referred_user_id', 'order_id', 'bonus_hours', 'created_at'],
    proxy_pool: [
      'id', 'raw_url', 'protocol', 'host', 'port', 'username', 'label',
      'last_ip', 'last_country', 'country_code', 'status', 'https_verified',
      'assigned_count', 'created_at',
    ],
    user_agent_pool: [
      'id', 'user_agent', 'short_ua', 'platform', 'category',
      'assigned_count', 'status', 'created_at',
    ],
    audit_logs: [
      'id', 'actor_user_id', 'actor_email', 'action', 'target_type',
      'target_id', 'details', 'ip', 'created_at',
    ],
  };

  const restored: Record<string, number> = {};
  const tx = db.transaction(() => {
    for (const [table, cols] of Object.entries(allowedCols)) {
      const rows = tables[table];
      if (!Array.isArray(rows) || rows.length === 0) {
        restored[table] = 0;
        continue;
      }
      const placeholders = cols.map(() => '?').join(', ');
      const stmt = db.prepare(
        `INSERT OR REPLACE INTO ${table} (${cols.join(', ')}) VALUES (${placeholders})`
      );
      let count = 0;
      for (const row of rows) {
        if (!row || typeof row !== 'object') continue;
        const rec = row as Record<string, unknown>;
        const vals = cols.map((c) => (rec[c] === undefined ? null : rec[c]));
        stmt.run(...vals);
        count++;
      }
      restored[table] = count;
    }
  });
  tx();
  checkpointDatabase();
  return { restored };
}

