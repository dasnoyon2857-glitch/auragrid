import 'dotenv/config';
import cookieParser from 'cookie-parser';
import crypto from 'node:crypto';
import express from 'express';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { WebSocketServer, WebSocket } from 'ws';
import type {
  AuthUser,
  PaymentMethod,
  PricingDurationUnit,
  UserAgentCategory,
  UserStatus,
  WorkspaceSettings,
  WorkspaceSnapshot,
} from './shared/types.ts';
import { browserManager, parseProxyUrl, type RemoteInputEvent } from './server/browserManager.ts';
import { config } from './server/config.ts';
import {
  activateKeyOnDevice,
  addBulkProxies,
  addBulkUserAgents,
  approvePaymentOrder,
  authenticateUserWithDevice,
  calculateOrderQuote,
  checkKeySessionOnDevice,
  checkpointDatabase,
  claimReferralBonusHour,
  clearAllProxies,
  clearUserAgentPool,
  createActivationKeys,
  createAdminBootstrap,
  createPaymentOrder,
  deleteActivationKey,
  deleteErrorProxies,
  deleteProxyRow,
  deleteUserAgentPoolRow,
  exportDatabaseBackup,
  getBrowserTab,
  getReferralSummary,
  getSessionActorById,
  getSettings,
  getUnseenIssuedKeyOrdersForUser,
  getUserAgentPoolCount,
  getUserById,
  grantAdminReferralBonus,
  hasAdminAccount,
  importDatabaseBackup,
  incrementUserCounter,
  initDatabase,
  isUserLicenseActive,
  listActivationKeys,
  listAllOrdersForAdmin,
  listAllUsersForAdmin,
  listAuditLogs,
  listBrowserTabs,
  listOrdersForUser,
  listProxies,
  listReferralsForAdmin,
  listUserAgentPool,
  logAuditEvent,
  markOrderKeyPopupSeen,
  normalizeBrowserInputUrl,
  normalizeCountryCode,
  redeemActivationKey,
  registerUserAccount,
  rejectPaymentOrder,
  resetActivationKeyDevice,
  resetUserDeviceLock,
  revokeActivationKey,
  sanitizeContactLinks,
  sanitizeDiscountTiers,
  sanitizePaymentNumbers,
  sanitizePricingPlans,
  saveSettings,
  setUserStatus,
  touchUserLastSeen,
  updateProxyCountry,
  updateUserPasswordById,
  upsertUserFromFirebase,
} from './server/db.ts';
import { eventBus } from './server/events.ts';
import { getUserAgentPresets } from './server/fingerprints.ts';

initDatabase();

const COOKIE_NAME = 'tcc_session';
let cachedServerIp: { ip: string | null; country: string | null; countryCode: string | null } = {
  ip: null,
  country: null,
  countryCode: null,
};

function signSessionToken(userId: string, role: string): string {
  const exp = Date.now() + 30 * 24 * 60 * 60 * 1000;
  const payload = `${userId}:${role}:${exp}`;
  const sig = crypto.createHmac('sha256', config.sessionSecret).update(payload).digest('hex');
  return `${payload}.${sig}`;
}

function verifySessionToken(token: string | undefined): { userId: string; role: string } | null {
  if (!token) return null;
  const idx = token.lastIndexOf('.');
  if (idx === -1) return null;
  const payload = token.slice(0, idx);
  const sig = token.slice(idx + 1);
  const expectedSig = crypto
    .createHmac('sha256', config.sessionSecret)
    .update(payload)
    .digest('hex');
  try {
    if (sig.length !== expectedSig.length) return null;
    if (!crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expectedSig))) return null;
  } catch {
    return null;
  }
  const parts = payload.split(':');
  if (parts.length !== 3) return null;
  const [userId, role, expStr] = parts;
  const exp = Number(expStr);
  if (!userId || !Number.isFinite(exp) || exp <= Date.now()) return null;
  return { userId, role };
}

function parseCookiesFromHeader(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const k = part.slice(0, idx).trim();
    const v = decodeURIComponent(part.slice(idx + 1).trim());
    out[k] = v;
  }
  return out;
}

function extractRequestToken(req: {
  cookies?: Record<string, string>;
  headers: http.IncomingHttpHeaders;
  query?: Record<string, unknown>;
  url?: string;
}): string | undefined {
  const auth = req.headers.authorization;
  if (typeof auth === 'string' && auth.startsWith('Bearer ')) {
    return auth.slice(7).trim();
  }
  if (req.cookies?.[COOKIE_NAME]) return req.cookies[COOKIE_NAME];
  if (typeof req.query?.token === 'string' && req.query.token) {
    return req.query.token;
  }
  if (req.url && req.url.includes('token=')) {
    try {
      const parsed = new URL(req.url, 'http://localhost');
      return parsed.searchParams.get('token') || undefined;
    } catch {
      return undefined;
    }
  }
  return undefined;
}

function setSessionCookie(req: express.Request, res: express.Response, token: string) {
  const isHttps = req.secure || req.headers['x-forwarded-proto'] === 'https';
  if (isHttps) {
    res.setHeader(
      'Set-Cookie',
      `${COOKIE_NAME}=${encodeURIComponent(token)}; Path=/; HttpOnly; Secure; SameSite=None; Partitioned; Max-Age=${30 * 24 * 60 * 60}`
    );
  } else {
    res.cookie(COOKIE_NAME, token, {
      httpOnly: true,
      sameSite: 'lax',
      secure: false,
      maxAge: 30 * 24 * 60 * 60 * 1000,
    });
  }
}

function clearSessionCookie(req: express.Request, res: express.Response) {
  const isHttps = req.secure || req.headers['x-forwarded-proto'] === 'https';
  if (isHttps) {
    res.setHeader(
      'Set-Cookie',
      `${COOKIE_NAME}=; Path=/; HttpOnly; Secure; SameSite=None; Partitioned; Max-Age=0`
    );
  } else {
    res.clearCookie(COOKIE_NAME, { sameSite: 'lax', secure: false });
  }
}

function resolveUserFromRequest(req: {
  cookies?: Record<string, string>;
  headers: http.IncomingHttpHeaders;
  query?: Record<string, unknown>;
  url?: string;
}): AuthUser | null {
  const fbUid = typeof req.headers['x-firebase-uid'] === 'string' ? req.headers['x-firebase-uid'] : null;
  const rawEmail = typeof req.headers['x-firebase-email'] === 'string' ? req.headers['x-firebase-email'].trim().toLowerCase() : null;
  if (fbUid || rawEmail) {
    const isBootstrap = Boolean(rawEmail && ['dasnoyon2857@gmail.com', 'anupdebnath2344@gmail.com'].includes(rawEmail));
    const fbName = typeof req.headers['x-firebase-name'] === 'string' ? req.headers['x-firebase-name'] : isBootstrap ? 'Admin' : 'User';
    const fbRole = isBootstrap ? 'admin' : (typeof req.headers['x-firebase-role'] === 'string' ? req.headers['x-firebase-role'] : 'user');
    const rawStatus = typeof req.headers['x-firebase-status'] === 'string' ? req.headers['x-firebase-status'] : undefined;
    const rawLic = typeof req.headers['x-firebase-license-expires'] === 'string' ? Number(req.headers['x-firebase-license-expires']) : NaN;
    const licenseExpiresAt = Number.isFinite(rawLic) && rawLic > 0 ? rawLic : undefined;
    return upsertUserFromFirebase({
      uid: fbUid || `admin_${Date.now()}`,
      email: rawEmail || 'admin@auragrid.io',
      name: fbName,
      role: fbRole,
      status: rawStatus,
      licenseExpiresAt,
    });
  }

  const verified = verifySessionToken(extractRequestToken(req));
  if (verified) {
    const user = getSessionActorById(verified.userId);
    if (user) return user;
  }
  return null;
}

function getClientIp(req: express.Request): string | null {
  const xff = req.headers['x-forwarded-for'];
  if (typeof xff === 'string' && xff.trim()) {
    return xff.split(',')[0].trim().slice(0, 80);
  }
  const remote = req.socket?.remoteAddress || req.ip || '';
  return remote ? String(remote).replace(/^::ffff:/, '').slice(0, 80) : null;
}

function buildSnapshotForUser(user: AuthUser): WorkspaceSnapshot {
  const settings = getSettings();
  const isAdmin = user.role === 'admin';
  const licenseOk = isUserLicenseActive(user);

  const visibleTabs = isAdmin
    ? listBrowserTabs()
    : licenseOk
      ? listBrowserTabs(user.id)
      : [];

  const hydratedTabs = visibleTabs.map((tab) => ({
    ...tab,
    alive: browserManager.isBrowserAlive(tab.id),
    url: browserManager.isBrowserAlive(tab.id) ? browserManager.getCurrentUrl(tab.id) : tab.url,
  }));

  if (isAdmin) {
    return {
      user,
      tabs: hydratedTabs,
      proxies: listProxies(),
      userAgentPool: listUserAgentPool(500),
      userAgentPoolCount: getUserAgentPoolCount(),
      userAgentPresets: getUserAgentPresets(),
      settings,
      adminUsers: listAllUsersForAdmin((id) => browserManager.isBrowserAlive(id)),
      activationKeys: listActivationKeys(),
      orders: listAllOrdersForAdmin(),
      referrals: listReferralsForAdmin(),
      auditLogs: listAuditLogs(120),
      serverIpInfo: cachedServerIp,
      serverTime: Date.now(),
    };
  }

  return {
    user,
    tabs: hydratedTabs,
    proxies: [],
    userAgentPool: [],
    userAgentPoolCount: 0,
    userAgentPresets: [],
    orders: listOrdersForUser(user.id),
    issuedKeyOrders: getUnseenIssuedKeyOrdersForUser(user.id),
    serverTime: Date.now(),
    settings: {
      defaultStartUrl: settings.userPortalUrl,
      defaultCountry: 'RANDOM',
      autoRotateUaOnRefresh: true,
      autoRotateProxyOnRefresh: false,
      autoAssignProxy: false,
      globalProxyUrl: null,
      userPortalUrl: settings.userPortalUrl,
      pricingPlans: settings.pricingPlans,
      discountTiers: settings.discountTiers,
      paymentNumbers: settings.paymentNumbers,
      contactLinks: settings.contactLinks,
      referralsEnabled: settings.referralsEnabled !== false,
    },
  };
}

function canAccessTab(user: AuthUser, tabId: string): boolean {
  const tab = getBrowserTab(tabId);
  if (!tab) return false;
  if (user.role === 'admin') return true;
  if (user.status !== 'active' || !isUserLicenseActive(user)) return false;
  return tab.owner_user_id === user.id;
}

function matchesAllowedOrigin(origin: string, patterns: string[]): boolean {
  const normalized = origin.replace(/\/+$/, '');
  if (!normalized) return false;
  for (const pat of patterns) {
    if (pat === '*') return true;
    if (pat === normalized) return true;
    if (pat.includes('*')) {
      try {
        const parsedOrigin = new URL(normalized);
        const wildcardHost = pat.replace(/^https?:\/\//i, '').replace(/^\*\./, '').toLowerCase();
        const patProto = pat.startsWith('https://') ? 'https:' : pat.startsWith('http://') ? 'http:' : null;
        if (patProto && parsedOrigin.protocol !== patProto) continue;
        const h = parsedOrigin.hostname.toLowerCase();
        if (h === wildcardHost || h.endsWith(`.${wildcardHost}`)) return true;
      } catch {
        // ignore invalid pattern
      }
    }
  }
  return false;
}

const ALLOWED_FRONTEND_ORIGINS = (process.env.FRONTEND_ORIGIN || '')
  .split(',')
  .map((o) => o.trim().replace(/\/+$/, ''))
  .filter(Boolean);

function verifyMutationOrigin(req: express.Request): boolean {
  const auth = req.headers.authorization;
  if (typeof auth === 'string' && auth.startsWith('Bearer ')) return true;
  if (req.headers['x-requested-with']) return true;
  const origin = req.headers.origin;
  if (!origin) return true;
  const normalizedOrigin = origin.replace(/\/+$/, '');
  if (ALLOWED_FRONTEND_ORIGINS.length > 0 && matchesAllowedOrigin(normalizedOrigin, ALLOWED_FRONTEND_ORIGINS)) {
    return true;
  }
  const host = (req.headers['x-forwarded-host'] || req.headers.host || '') as string;
  try {
    const originHost = new URL(origin).host;
    return originHost === host || originHost.startsWith('localhost') || originHost.startsWith('127.0.0.1');
  } catch {
    return false;
  }
}

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  const server = http.createServer(app);
  server.keepAliveTimeout = 65_000;
  server.headersTimeout = 66_000;
  server.requestTimeout = 120_000;

  server.on('clientError', (_err, socket) => {
    try {
      if (!socket.destroyed) socket.end('HTTP/1.1 400 Bad Request\r\n\r\n');
    } catch {
      // ignore
    }
  });

  app.use(express.json({ limit: '25mb' }));
  app.use(cookieParser());

  // Cross-origin support for split Netlify frontend -> persistent Node/Playwright backend
  const CORS_ALLOW_HEADERS =
    'Content-Type, Authorization, X-Requested-With, X-Firebase-Uid, X-Firebase-Email, X-Firebase-Name, X-Firebase-Role, X-Firebase-Status, X-Firebase-License-Expires';
  app.use((req, res, next) => {
    const origin = typeof req.headers.origin === 'string' ? req.headers.origin.replace(/\/+$/, '') : '';
    const isHealthProbe = req.path === '/api/health';
    const isWildcard = ALLOWED_FRONTEND_ORIGINS.includes('*');
    const allowed =
      origin &&
      (ALLOWED_FRONTEND_ORIGINS.length > 0
        ? matchesAllowedOrigin(origin, ALLOWED_FRONTEND_ORIGINS)
        : isHealthProbe);
    if (allowed) {
      if (isWildcard && !isHealthProbe) {
        res.setHeader('Access-Control-Allow-Origin', '*');
      } else {
        res.setHeader('Access-Control-Allow-Origin', origin);
        res.setHeader('Vary', 'Origin');
        if (!isHealthProbe || (ALLOWED_FRONTEND_ORIGINS.length > 0 && !isWildcard)) {
          res.setHeader('Access-Control-Allow-Credentials', 'true');
        }
      }
      res.setHeader('Access-Control-Allow-Headers', CORS_ALLOW_HEADERS);
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, PUT, DELETE, OPTIONS');
      res.setHeader('Access-Control-Max-Age', '86400');
    } else if (isHealthProbe) {
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.setHeader('Access-Control-Allow-Headers', CORS_ALLOW_HEADERS);
      res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
    }
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });

  // --- Health & Auth ---

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, app: 'auragrid', backend: 'express', serverTime: Date.now() });
  });

  app.get('/api/public/pricing', (_req, res) => {
    const settings = getSettings();
    res.json({ ok: true, pricingPlans: settings.pricingPlans });
  });

  app.get('/api/public/config', (_req, res) => {
    const settings = getSettings();
    res.json({
      ok: true,
      pricingPlans: settings.pricingPlans,
      discountTiers: settings.discountTiers,
      paymentNumbers: settings.paymentNumbers,
      contactLinks: settings.contactLinks,
      referralsEnabled: settings.referralsEnabled !== false,
      serverTime: Date.now(),
    });
  });

  app.get('/api/auth/me', (req, res) => {
    const user = resolveUserFromRequest(req);
    res.json({
      authenticated: Boolean(user),
      user,
      needsAdminSetup: !hasAdminAccount(),
      licenseActive: user ? isUserLicenseActive(user) : false,
      serverTime: Date.now(),
    });
  });

  // One-time admin bootstrap when ADMIN_EMAIL/ADMIN_PASSWORD env vars are not set yet
  app.post('/api/auth/admin-setup', (req, res) => {
    try {
      if (hasAdminAccount()) {
        res.status(403).json({ error: 'Admin account is already configured.' });
        return;
      }
      const email = String(req.body?.email || '');
      const name = String(req.body?.name || 'Admin');
      const password = String(req.body?.password || '');
      const admin = createAdminBootstrap({ email, name, password });
      const token = signSessionToken(admin.id, admin.role);
      setSessionCookie(req, res, token);
      logAuditEvent({
        action: 'admin_setup',
        details: 'Admin account initialized',
        actorUserId: admin.id,
        actorEmail: admin.email,
      });
      res.json({ ok: true, token, user: admin, licenseActive: true, serverTime: Date.now() });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Admin setup failed.' });
    }
  });

  app.post('/api/auth/register', (req, res) => {
    try {
      const email = String(req.body?.email || '');
      const name = String(req.body?.name || '');
      const password = String(req.body?.password || '');
      const deviceId = String(req.body?.deviceId || '');
      const deviceFingerprint = typeof req.body?.deviceFingerprint === 'string' ? req.body.deviceFingerprint : null;
      const referralCode = typeof req.body?.referralCode === 'string' ? req.body.referralCode : null;
      const signupIp = getClientIp(req);
      const user = registerUserAccount({
        email,
        name,
        password,
        deviceId,
        deviceFingerprint,
        signupIp,
        referralCode,
      });
      const token = signSessionToken(user.id, user.role);
      setSessionCookie(req, res, token);
      logAuditEvent({
        action: 'user_register',
        details: `New user signed up (${user.email})${user.referredByUserId ? ` [ref:${user.referredByUserId}]` : ''}`,
        actorUserId: user.id,
        actorEmail: user.email,
        ip: signupIp,
      });
      eventBus.emitEvent({
        type: 'snapshot:update',
        payload: { reason: 'user_registered', userId: user.id },
      });
      res.json({
        ok: true,
        token,
        user,
        isNewSignup: true,
        licenseActive: isUserLicenseActive(user),
        serverTime: Date.now(),
      });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Registration failed.' });
    }
  });

  app.post('/api/auth/login', (req, res) => {
    const email = String(req.body?.email || '').trim().toLowerCase();
    const password = String(req.body?.password || '');
    const deviceId = typeof req.body?.deviceId === 'string' ? req.body.deviceId : null;
    const deviceFingerprint = typeof req.body?.deviceFingerprint === 'string' ? req.body.deviceFingerprint : null;
    const clientIp = getClientIp(req);

    const authResult = authenticateUserWithDevice({
      email,
      password,
      deviceId,
      deviceFingerprint,
      clientIp,
    });
    if (!authResult.ok) {
      const status = authResult.code === 'INVALID_CREDS' ? 401 : 403;
      if (authResult.code === 'DEVICE_MISMATCH') {
        logAuditEvent({
          action: 'device_mismatch',
          details: `Blocked login from new device for ${email}`,
          actorEmail: email,
          ip: clientIp,
        });
        eventBus.emitEvent({
          type: 'snapshot:update',
          payload: { reason: 'device_mismatch_attempt' },
        });
      }
      res.status(status).json({ error: authResult.error, code: authResult.code });
      return;
    }

    const token = signSessionToken(authResult.user.id, authResult.user.role);
    setSessionCookie(req, res, token);
    logAuditEvent({
      action: 'user_login',
      details: `${authResult.user.role} logged in`,
      actorUserId: authResult.user.id,
      actorEmail: authResult.user.email,
      ip: clientIp,
    });
    res.json({
      ok: true,
      token,
      user: authResult.user,
      licenseActive: isUserLicenseActive(authResult.user),
      serverTime: Date.now(),
    });
  });

  app.post('/api/auth/logout', (req, res) => {
    clearSessionCookie(req, res);
    res.json({ ok: true });
  });

  // --- Zero-Login Device-Locked Activation Key Endpoints ---

  app.post('/api/key/activate', async (req, res) => {
    const code = String(req.body?.code || '');
    const deviceId = String(req.body?.deviceId || '');
    const deviceFingerprint = String(req.body?.deviceFingerprint || '');
    const result = activateKeyOnDevice({ code, deviceId, deviceFingerprint });
    if (!result.ok) {
      if (result.code === 'DEVICE_MISMATCH') {
        eventBus.emitEvent({ type: 'snapshot:update', payload: { reason: 'device_mismatch_attempt' } });
      }
      res.status(result.status).json({ error: result.error, code: result.code });
      return;
    }
    const token = signSessionToken(result.user.id, 'user');
    setSessionCookie(req, res, token);
    await browserManager.ensureUserTwoTabs(result.user.id, true).catch(() => null);
    eventBus.emitEvent({
      type: 'snapshot:update',
      payload: { reason: 'key_activated', ownerUserId: result.user.id },
    });
    res.json({
      ok: true,
      token,
      user: result.user,
      expiresAt: result.expiresAt,
      durationLabel: result.durationLabel,
      serverTime: Date.now(),
    });
  });

  const handleKeySessionCheck = (req: express.Request, res: express.Response) => {
    const codeFromReq =
      typeof req.body?.code === 'string'
        ? req.body.code
        : typeof req.query?.code === 'string'
          ? req.query.code
          : '';
    const deviceId =
      typeof req.body?.deviceId === 'string'
        ? req.body.deviceId
        : typeof req.query?.deviceId === 'string'
          ? req.query.deviceId
          : '';
    const deviceFingerprint =
      typeof req.body?.deviceFingerprint === 'string'
        ? req.body.deviceFingerprint
        : typeof req.query?.deviceFingerprint === 'string'
          ? req.query.deviceFingerprint
          : '';

    let code = codeFromReq.trim().toUpperCase();
    if (!code) {
      const actor = resolveUserFromRequest(req);
      if (actor?.activeKeyCode) code = actor.activeKeyCode;
    }
    if (!code) {
      res.json({ active: false, code: 'NO_KEY', serverTime: Date.now() });
      return;
    }
    const status = checkKeySessionOnDevice({ code, deviceId, deviceFingerprint });
    if (!status.active) {
      clearSessionCookie(req, res);
      res.json({
        active: false,
        expired: Boolean(status.expired),
        code: status.code,
        error: status.error,
        serverTime: Date.now(),
      });
      return;
    }
    const token = signSessionToken(status.user.id, 'user');
    setSessionCookie(req, res, token);
    res.json({
      active: true,
      token,
      user: status.user,
      expiresAt: status.expiresAt,
      serverTime: Date.now(),
    });
  };

  app.get('/api/key/session', handleKeySessionCheck);
  app.post('/api/key/session', handleKeySessionCheck);

  app.post('/api/key/heartbeat', (req, res) => {
    const code = String(req.body?.code || '').trim().toUpperCase();
    const deviceId = String(req.body?.deviceId || '');
    const deviceFingerprint = String(req.body?.deviceFingerprint || '');
    const status = checkKeySessionOnDevice({ code, deviceId, deviceFingerprint });
    if (!status.active) {
      clearSessionCookie(req, res);
      res.status(403).json({
        active: false,
        expired: Boolean(status.expired),
        code: status.code,
        error: status.error,
        serverTime: Date.now(),
      });
      return;
    }
    res.json({
      active: true,
      user: status.user,
      expiresAt: status.expiresAt,
      serverTime: Date.now(),
    });
  });

  app.post('/api/key/logout', (req, res) => {
    clearSessionCookie(req, res);
    res.json({ ok: true });
  });

  // --- Authenticated API Gate ---

  app.use('/api', (req, res, next) => {
    if (
      req.path === '/health' ||
      req.path === '/public/pricing' ||
      req.path === '/public/config' ||
      req.path === '/auth/me' ||
      req.path === '/auth/login' ||
      req.path === '/auth/register' ||
      req.path === '/auth/logout' ||
      req.path === '/auth/admin-setup' ||
      req.path === '/key/activate' ||
      req.path === '/key/session' ||
      req.path === '/key/heartbeat' ||
      req.path === '/key/logout'
    ) {
      next();
      return;
    }

    if (
      ['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method) &&
      !verifyMutationOrigin(req)
    ) {
      res.status(403).json({ error: 'Invalid request origin.' });
      return;
    }

    const user = resolveUserFromRequest(req);
    if (!user) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    if (user.status === 'blocked' || user.status === 'banned') {
      res.status(403).json({
        error: `Account is ${user.status}. Please contact admin.`,
        code: 'ACCOUNT_DISABLED',
      });
      return;
    }
    touchUserLastSeen(user.id);
    (req as express.Request & { user: AuthUser }).user = user;
    next();
  });

  const getReqUser = (req: express.Request): AuthUser =>
    (req as express.Request & { user: AuthUser }).user;

  const requireAdmin: express.RequestHandler = (req, res, next) => {
    const user = getReqUser(req);
    if (user.role !== 'admin') {
      res.status(403).json({ error: 'Admin access required.' });
      return;
    }
    next();
  };

  app.post('/api/auth/password', (req, res) => {
    try {
      const user = getReqUser(req);
      const newPassword = String(req.body?.password || '').trim();
      updateUserPasswordById(user.id, newPassword);
      res.json({ ok: true });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Password update failed.' });
    }
  });

  app.post('/api/auth/activate-key', async (req, res) => {
    try {
      const user = getReqUser(req);
      const code = String(req.body?.code || '');
      const result = redeemActivationKey(user.id, code);
      // Pre-create & warm up user's 2 isolated Android browser sessions
      await browserManager.ensureUserTwoTabs(user.id, true).catch(() => null);
      eventBus.emitEvent({
        type: 'snapshot:update',
        payload: { reason: 'key_redeemed', ownerUserId: user.id },
      });
      logAuditEvent({
        action: 'key_redeemed',
        details: `Redeemed key ${code.slice(0, 10)}... (${result.durationHours}h)`,
        actorUserId: user.id,
        actorEmail: user.email,
      });
      res.json({
        ok: true,
        user: result.user,
        durationDays: result.durationDays,
        durationHours: result.durationHours,
        durationUnit: result.durationUnit,
        durationValue: result.durationValue,
        expiresAt: result.expiresAt,
        licenseActive: true,
        serverTime: Date.now(),
      });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Activation failed.' });
    }
  });

  // --- Snapshot (User gets minimal data; Admin gets full data) ---

  app.get('/api/snapshot', async (req, res) => {
    const user = getReqUser(req);
    if (user.role === 'user' && isUserLicenseActive(user)) {
      const existing = listBrowserTabs(user.id);
      if (existing.length < 2) {
        await browserManager.ensureUserTwoTabs(user.id, true).catch(() => null);
      }
    }
    res.json(buildSnapshotForUser(user));
  });

  // --- User Direct Orders (bKash / Nagad) & Referrals ---

  app.post('/api/orders/quote', (req, res) => {
    try {
      const durationUnit: PricingDurationUnit =
        req.body?.durationUnit === 'hours' ? 'hours' : 'days';
      const durationValue = Number(req.body?.durationValue || 1);
      const planId = typeof req.body?.planId === 'string' ? req.body.planId : null;
      const quote = calculateOrderQuote({ durationValue, durationUnit, planId });
      res.json({ ok: true, quote });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Quote failed.' });
    }
  });

  app.get('/api/orders/me', (req, res) => {
    const user = getReqUser(req);
    res.json({ ok: true, orders: listOrdersForUser(user.id) });
  });

  app.post('/api/orders', (req, res) => {
    try {
      const user = getReqUser(req);
      const durationUnit: PricingDurationUnit =
        req.body?.durationUnit === 'hours' ? 'hours' : 'days';
      const durationValue = Number(req.body?.durationValue || 1);
      const planId = typeof req.body?.planId === 'string' ? req.body.planId : null;
      const paymentMethod = String(req.body?.paymentMethod || '') as PaymentMethod;
      const senderNumber = String(req.body?.senderNumber || '');
      const trxId = String(req.body?.trxId || '');
      const order = createPaymentOrder({
        userId: user.id,
        planId,
        durationValue,
        durationUnit,
        paymentMethod,
        senderNumber,
        trxId,
      });
      eventBus.emitEvent({
        type: 'order:new',
        payload: {
          orderId: order.id,
          userName: user.name,
          userEmail: user.email,
          planLabel: order.plan_label,
          finalPrice: order.final_price,
          currency: order.currency,
          paymentMethod: order.payment_method,
          trxId: order.trx_id,
          createdAt: order.created_at,
        },
      });
      logAuditEvent({
        action: 'order_created',
        details: `Order ${order.plan_label} via ${order.payment_method} (${order.trx_id}) · ${order.currency}${order.final_price}`,
        actorUserId: user.id,
        actorEmail: user.email,
        targetType: 'order',
        targetId: order.id,
      });
      eventBus.emitEvent({
        type: 'snapshot:update',
        payload: { reason: 'order_created', ownerUserId: user.id },
      });
      res.json({ ok: true, order, orders: listOrdersForUser(user.id) });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Order failed.' });
    }
  });

  app.post('/api/orders/:id/key-popup-seen', (req, res) => {
    try {
      const user = getReqUser(req);
      markOrderKeyPopupSeen(user.id, req.params.id);
      res.json({ ok: true });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to update popup status.' });
    }
  });

  app.get('/api/referrals/me', (req, res) => {
    try {
      const user = getReqUser(req);
      const summary = getReferralSummary(user.id);
      res.json({ ok: true, summary });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Could not load referrals.' });
    }
  });

  app.post('/api/referrals/claim-bonus', async (req, res) => {
    try {
      const user = getReqUser(req);
      const claimed = claimReferralBonusHour(user.id);
      await browserManager.ensureUserTwoTabs(user.id, true).catch(() => null);
      eventBus.emitEvent({
        type: 'snapshot:update',
        payload: { reason: 'referral_bonus_claimed', ownerUserId: user.id },
      });
      res.json({
        ok: true,
        user: claimed.user,
        expiresAt: claimed.expiresAt,
        summary: claimed.summary,
        licenseActive: true,
      });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Could not claim bonus.' });
    }
  });

  // --- Admin Panel Routes ---

  app.get('/api/admin/overview', requireAdmin, (_req, res) => {
    res.json({
      ok: true,
      users: listAllUsersForAdmin((id) => browserManager.isBrowserAlive(id)),
      activationKeys: listActivationKeys(),
      orders: listAllOrdersForAdmin(),
      settings: getSettings(),
      serverIpInfo: cachedServerIp,
    });
  });

  app.post('/api/admin/users/:id/reset-device', requireAdmin, (req, res) => {
    const updated = resetUserDeviceLock(req.params.id);
    if (!updated) {
      res.status(404).json({ error: 'User not found or cannot reset admin device lock.' });
      return;
    }
    eventBus.emitEvent({
      type: 'snapshot:update',
      payload: { reason: 'device_lock_reset', userId: updated.id },
    });
    res.json({ ok: true, user: updated });
  });

  app.get('/api/admin/orders', requireAdmin, (_req, res) => {
    res.json({ ok: true, orders: listAllOrdersForAdmin() });
  });

  app.get('/api/admin/referrals', requireAdmin, (_req, res) => {
    res.json({ ok: true, referrals: listReferralsForAdmin() });
  });

  app.post('/api/admin/referrals/toggle', requireAdmin, (req, res) => {
    try {
      const admin = getReqUser(req);
      const enabled = Boolean(req.body?.enabled);
      const current = getSettings();
      const next = saveSettings({
        ...current,
        referralsEnabled: enabled,
      });
      logAuditEvent({
        action: 'referrals_toggled',
        details: `Referral program turned ${enabled ? 'ON' : 'OFF'}`,
        actorUserId: admin.id,
        actorEmail: admin.email,
      });
      eventBus.emitEvent({ type: 'snapshot:update', payload: { reason: 'referrals_toggled' } });
      res.json({ ok: true, referralsEnabled: next.referralsEnabled, settings: next });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to toggle referrals.' });
    }
  });

  app.get('/api/admin/audit-logs', requireAdmin, (_req, res) => {
    res.json({ ok: true, auditLogs: listAuditLogs(200) });
  });

  app.get('/api/admin/backup/export', requireAdmin, (req, res) => {
    try {
      const admin = getReqUser(req);
      const dump = exportDatabaseBackup();
      const dateStr = new Date().toISOString().slice(0, 10);
      logAuditEvent({
        action: 'db_backup_export',
        details: 'Exported database JSON backup',
        actorUserId: admin.id,
        actorEmail: admin.email,
      });
      res.setHeader('Content-Type', 'application/json');
      res.setHeader('Content-Disposition', `attachment; filename="auragrid-backup-${dateStr}.json"`);
      res.send(JSON.stringify(dump, null, 2));
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Backup export failed.' });
    }
  });

  app.post('/api/admin/backup/import', requireAdmin, (req, res) => {
    try {
      const admin = getReqUser(req);
      const summary = importDatabaseBackup(req.body);
      logAuditEvent({
        action: 'db_backup_import',
        details: `Restored backup (${Object.values(summary.restored).reduce((a, b) => a + b, 0)} rows)`,
        actorUserId: admin.id,
        actorEmail: admin.email,
      });
      eventBus.emitEvent({ type: 'snapshot:update', payload: { reason: 'backup_restored' } });
      res.json({ ok: true, summary });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Backup restore failed.' });
    }
  });

  app.post('/api/admin/users/:id/grant-bonus', requireAdmin, (req, res) => {
    try {
      const admin = getReqUser(req);
      const hours = Math.max(1, Math.min(24, Math.floor(Number(req.body?.hours) || 1)));
      const updated = grantAdminReferralBonus(req.params.id, hours);
      if (!updated) {
        res.status(404).json({ error: 'User not found.' });
        return;
      }
      logAuditEvent({
        action: 'bonus_granted',
        details: `Granted ${hours}h bonus to ${updated.email}`,
        actorUserId: admin.id,
        actorEmail: admin.email,
        targetType: 'user',
        targetId: updated.id,
      });
      eventBus.emitEvent({
        type: 'snapshot:update',
        payload: { reason: 'admin_bonus_granted', ownerUserId: updated.id },
      });
      res.json({
        ok: true,
        user: updated,
        users: listAllUsersForAdmin((id) => browserManager.isBrowserAlive(id)),
      });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Could not grant bonus.' });
    }
  });

  app.post('/api/admin/orders/:id/approve', requireAdmin, (req, res) => {
    try {
      const admin = getReqUser(req);
      const adminNote = typeof req.body?.adminNote === 'string' ? req.body.adminNote : undefined;
      const result = approvePaymentOrder(req.params.id, admin.id, adminNote);
      logAuditEvent({
        action: 'order_approved',
        details: `Approved order for ${result.user.email} (${result.order.plan_label} · ${result.order.trx_id})`,
        actorUserId: admin.id,
        actorEmail: admin.email,
        targetType: 'order',
        targetId: result.order.id,
      });
      eventBus.emitEvent({
        type: 'key:issued',
        payload: {
          ownerUserId: result.user.id,
          order: result.order,
          generatedKey: result.generatedKey,
        },
      });
      eventBus.emitEvent({
        type: 'snapshot:update',
        payload: { reason: 'order_approved', ownerUserId: result.user.id },
      });
      if (result.rewardedReferrerId) {
        eventBus.emitEvent({
          type: 'snapshot:update',
          payload: { reason: 'referral_rewarded', ownerUserId: result.rewardedReferrerId },
        });
      }
      res.json({
        ok: true,
        order: result.order,
        generatedKey: result.generatedKey,
        user: result.user,
        rewardedReferrerId: result.rewardedReferrerId,
        orders: listAllOrdersForAdmin(),
        activationKeys: listActivationKeys(),
        referrals: listReferralsForAdmin(),
      });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Could not approve order.' });
    }
  });

  app.post('/api/admin/orders/:id/reject', requireAdmin, (req, res) => {
    try {
      const admin = getReqUser(req);
      const adminNote = typeof req.body?.adminNote === 'string' ? req.body.adminNote : undefined;
      const order = rejectPaymentOrder(req.params.id, adminNote);
      logAuditEvent({
        action: 'order_rejected',
        details: `Rejected order ${order.trx_id}`,
        actorUserId: admin.id,
        actorEmail: admin.email,
        targetType: 'order',
        targetId: order.id,
      });
      eventBus.emitEvent({
        type: 'snapshot:update',
        payload: { reason: 'order_rejected', ownerUserId: order.user_id },
      });
      res.json({ ok: true, order, orders: listAllOrdersForAdmin() });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Could not reject order.' });
    }
  });

  app.post('/api/admin/site-config', requireAdmin, (req, res) => {
    try {
      const current = getSettings();
      const next = saveSettings({
        ...current,
        pricingPlans:
          req.body?.pricingPlans !== undefined
            ? sanitizePricingPlans(req.body.pricingPlans)
            : current.pricingPlans,
        discountTiers:
          req.body?.discountTiers !== undefined
            ? sanitizeDiscountTiers(req.body.discountTiers)
            : current.discountTiers,
        paymentNumbers:
          req.body?.paymentNumbers !== undefined
            ? sanitizePaymentNumbers(req.body.paymentNumbers)
            : current.paymentNumbers,
        contactLinks:
          req.body?.contactLinks !== undefined
            ? sanitizeContactLinks(req.body.contactLinks)
            : current.contactLinks,
        referralsEnabled:
          typeof req.body?.referralsEnabled === 'boolean'
            ? req.body.referralsEnabled
            : current.referralsEnabled,
      });
      eventBus.emitEvent({ type: 'snapshot:update', payload: { reason: 'site_config_updated' } });
      res.json({ ok: true, settings: next });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to save configuration.' });
    }
  });

  app.get('/api/admin/server-ip', requireAdmin, async (_req, res) => {
    const info = await browserManager.checkServerNativeIp();
    if (info.ip) cachedServerIp = info;
    res.json({ ok: true, ...info });
  });

  app.patch('/api/admin/users/:id/status', requireAdmin, async (req, res) => {
    const status = String(req.body?.status || '') as UserStatus;
    if (!['active', 'blocked', 'banned'].includes(status)) {
      res.status(400).json({ error: 'Invalid status value.' });
      return;
    }
    const updated = setUserStatus(req.params.id, status);
    if (!updated) {
      res.status(404).json({ error: 'User not found or cannot modify admin.' });
      return;
    }
    if (status !== 'active') {
      const userTabs = listBrowserTabs(updated.id);
      for (const t of userTabs) {
        await browserManager.hibernateTab(t.id).catch(() => null);
      }
    }
    eventBus.emitEvent({
      type: 'snapshot:update',
      payload: { reason: 'user_status_updated', userId: updated.id },
    });
    res.json({ ok: true, user: updated });
  });

  app.get('/api/admin/users/:id/tabs', requireAdmin, (req, res) => {
    const user = getUserById(req.params.id);
    if (!user) {
      res.status(404).json({ error: 'User not found.' });
      return;
    }
    const tabs = listBrowserTabs(user.id).map((tab) => ({
      ...tab,
      alive: browserManager.isBrowserAlive(tab.id),
      url: browserManager.isBrowserAlive(tab.id) ? browserManager.getCurrentUrl(tab.id) : tab.url,
      frame: browserManager.getLastFrame(tab.id),
    }));
    res.json({ ok: true, user, tabs });
  });

  app.post('/api/admin/keys', requireAdmin, (req, res) => {
    try {
      const admin = getReqUser(req);
      const durationUnit: PricingDurationUnit =
        req.body?.durationUnit === 'minutes'
          ? 'minutes'
          : req.body?.durationUnit === 'hours'
            ? 'hours'
            : 'days';
      const durationValue =
        req.body?.durationValue !== undefined
          ? Number(req.body.durationValue)
          : undefined;
      const durationDays = Number(req.body?.durationDays || 7);
      const count = Number(req.body?.count || 1);
      const note = typeof req.body?.note === 'string' ? req.body.note : undefined;
      const keys = createActivationKeys({
        durationDays,
        durationValue,
        durationUnit,
        count,
        note,
        createdByUserId: admin.id,
      });
      logAuditEvent({
        action: 'keys_created',
        details: `Generated ${keys.length} activation key(s) (${durationValue} ${durationUnit})`,
        actorUserId: admin.id,
        actorEmail: admin.email,
      });
      eventBus.emitEvent({ type: 'snapshot:update', payload: { reason: 'keys_created' } });
      res.json({ ok: true, keys, activationKeys: listActivationKeys() });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to create keys.' });
    }
  });

  app.post('/api/admin/pricing', requireAdmin, (req, res) => {
    try {
      const current = getSettings();
      const pricingPlans = sanitizePricingPlans(req.body?.pricingPlans);
      const next = saveSettings({
        ...current,
        pricingPlans,
      });
      eventBus.emitEvent({ type: 'snapshot:update', payload: { reason: 'pricing_updated' } });
      res.json({ ok: true, pricingPlans: next.pricingPlans, settings: next });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to save pricing plans.' });
    }
  });

  app.post('/api/admin/check-browserleaks', requireAdmin, async (req, res) => {
    try {
      const requestedProxy =
        typeof req.body?.proxyUrl === 'string'
          ? req.body.proxyUrl.trim()
          : undefined;
      const targetProxy =
        requestedProxy !== undefined
          ? requestedProxy || null
          : getSettings().globalProxyUrl;
      const result = await browserManager.checkBrowserLeaksPreview(targetProxy);
      if (result.ip && !targetProxy) {
        cachedServerIp = {
          ip: result.ip,
          country: result.country,
          countryCode: result.countryCode,
        };
      }
      res.json(result);
    } catch (err) {
      res.status(400).json({
        ok: false,
        error: err instanceof Error ? err.message : 'BrowserLeaks check failed.',
      });
    }
  });

  app.post('/api/admin/keys/:id/reset-device', requireAdmin, (req, res) => {
    resetActivationKeyDevice(req.params.id);
    eventBus.emitEvent({ type: 'snapshot:update', payload: { reason: 'key_device_reset' } });
    res.json({ ok: true, activationKeys: listActivationKeys() });
  });

  app.post('/api/admin/keys/:id/revoke', requireAdmin, (req, res) => {
    revokeActivationKey(req.params.id);
    eventBus.emitEvent({ type: 'snapshot:update', payload: { reason: 'key_revoked' } });
    res.json({ ok: true, activationKeys: listActivationKeys() });
  });

  app.delete('/api/admin/keys/:id', requireAdmin, (req, res) => {
    deleteActivationKey(req.params.id);
    eventBus.emitEvent({ type: 'snapshot:update', payload: { reason: 'key_deleted' } });
    res.json({ ok: true, activationKeys: listActivationKeys() });
  });

  app.post('/api/admin/global-proxy', requireAdmin, async (req, res) => {
    try {
      const proxyUrl = typeof req.body?.proxyUrl === 'string' ? req.body.proxyUrl.trim() : '';
      const applyNow = req.body?.applyNow !== false;
      if (proxyUrl) {
        parseProxyUrl(proxyUrl);
      }
      const current = getSettings();
      const next = saveSettings({
        ...current,
        globalProxyUrl: proxyUrl || null,
      });
      let updatedCount = 0;
      if (applyNow) {
        updatedCount = await browserManager.applyGlobalProxyToAllTabs(next.globalProxyUrl);
      }
      eventBus.emitEvent({ type: 'snapshot:update', payload: { reason: 'global_proxy_updated' } });
      res.json({ ok: true, settings: next, updatedCount });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid global proxy.' });
    }
  });

  // --- Admin-only Settings, Proxy Pool & User-Agent Pool ---

  app.get('/api/user-agents', requireAdmin, (_req, res) => {
    res.json({ ok: true, presets: getUserAgentPresets() });
  });

  app.post('/api/settings', requireAdmin, (req, res) => {
    try {
      const incoming = (req.body || {}) as Partial<WorkspaceSettings>;
      const current = getSettings();
      let defaultStartUrl = current.defaultStartUrl;
      if (typeof incoming.defaultStartUrl === 'string' && incoming.defaultStartUrl.trim()) {
        defaultStartUrl = normalizeBrowserInputUrl(incoming.defaultStartUrl);
      }
      let userPortalUrl = current.userPortalUrl;
      if (typeof incoming.userPortalUrl === 'string' && incoming.userPortalUrl.trim()) {
        userPortalUrl = normalizeBrowserInputUrl(incoming.userPortalUrl);
      }
      const next = saveSettings({
        defaultStartUrl,
        defaultCountry:
          typeof incoming.defaultCountry === 'string'
            ? normalizeCountryCode(incoming.defaultCountry)
            : current.defaultCountry,
        autoRotateUaOnRefresh:
          typeof incoming.autoRotateUaOnRefresh === 'boolean'
            ? incoming.autoRotateUaOnRefresh
            : current.autoRotateUaOnRefresh,
        autoRotateProxyOnRefresh:
          typeof incoming.autoRotateProxyOnRefresh === 'boolean'
            ? incoming.autoRotateProxyOnRefresh
            : current.autoRotateProxyOnRefresh,
        autoAssignProxy:
          typeof incoming.autoAssignProxy === 'boolean'
            ? incoming.autoAssignProxy
            : current.autoAssignProxy,
        globalProxyUrl:
          incoming.globalProxyUrl !== undefined
            ? incoming.globalProxyUrl
            : current.globalProxyUrl,
        userPortalUrl,
        pricingPlans:
          incoming.pricingPlans !== undefined
            ? sanitizePricingPlans(incoming.pricingPlans)
            : current.pricingPlans,
        discountTiers:
          incoming.discountTiers !== undefined
            ? sanitizeDiscountTiers(incoming.discountTiers)
            : current.discountTiers,
        paymentNumbers:
          incoming.paymentNumbers !== undefined
            ? sanitizePaymentNumbers(incoming.paymentNumbers)
            : current.paymentNumbers,
        contactLinks:
          incoming.contactLinks !== undefined
            ? sanitizeContactLinks(incoming.contactLinks)
            : current.contactLinks,
        referralsEnabled:
          typeof incoming.referralsEnabled === 'boolean'
            ? incoming.referralsEnabled
            : current.referralsEnabled,
      });
      eventBus.emitEvent({ type: 'snapshot:update', payload: { reason: 'settings_saved' } });
      res.json({ ok: true, settings: next });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid settings.' });
    }
  });

  // --- Browser Tabs (strict ownership + license checks) ---

  app.get('/api/tabs', (req, res) => {
    const user = getReqUser(req);
    const isAdmin = user.role === 'admin';
    const licenseOk = isAdmin || isUserLicenseActive(user);
    const rawTabs = isAdmin
      ? listBrowserTabs()
      : licenseOk
        ? listBrowserTabs(user.id)
        : [];
    const hydratedTabs = rawTabs.map((tab) => ({
      ...tab,
      alive: browserManager.isBrowserAlive(tab.id),
      url: browserManager.isBrowserAlive(tab.id) ? browserManager.getCurrentUrl(tab.id) : tab.url,
    }));
    res.json({ ok: true, tabs: hydratedTabs });
  });

  app.post('/api/tabs/ensure-user', async (req, res) => {
    const user = getReqUser(req);
    if (user.role === 'user' && !isUserLicenseActive(user)) {
      res.status(403).json({ error: 'Activation key required.', code: 'LICENSE_REQUIRED' });
      return;
    }
    const tabs = await browserManager.ensureUserTwoTabs(user.id, true);
    const frames: Record<string, string> = {};
    for (const t of tabs) {
      const f = browserManager.getLastFrame(t.id);
      if (f) frames[t.id] = f;
    }
    res.json({ ok: true, tabs, frames });
  });

  app.post('/api/tabs', requireAdmin, async (req, res) => {
    try {
      const admin = getReqUser(req);
      const { url, proxyUrl, userAgent, category, preferredCountry, label, useProxyPool } =
        (req.body || {}) as {
          url?: string;
          proxyUrl?: string | null;
          userAgent?: string | null;
          category?: UserAgentCategory | 'Random';
          preferredCountry?: string | null;
          label?: string;
          useProxyPool?: boolean;
        };
      const tab = await browserManager.createTab({
        ownerUserId: admin.id,
        url,
        proxyUrl,
        userAgent,
        category,
        preferredCountry,
        label,
        useProxyPool,
      });
      res.json({ ok: true, tab });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Could not create tab.' });
    }
  });

  app.post('/api/tabs/batch', requireAdmin, async (req, res) => {
    try {
      const { count, url, useProxyPool, category, preferredCountry } = (req.body || {}) as {
        count?: number;
        url?: string;
        useProxyPool?: boolean;
        category?: UserAgentCategory | 'Random';
        preferredCountry?: string | null;
      };
      const tabs = await browserManager.createBatchTabs(Number(count || 2), {
        url,
        useProxyPool,
        category,
        preferredCountry,
      });
      res.json({ ok: true, tabs });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Batch creation failed.' });
    }
  });

  app.patch('/api/tabs/:id', requireAdmin, async (req, res) => {
    try {
      const { label, autoRotateUa, preferredCountry } = (req.body || {}) as {
        label?: string;
        autoRotateUa?: boolean;
        preferredCountry?: string | null;
      };
      const tab = await browserManager.updateTabMeta(req.params.id, {
        label,
        autoRotateUa,
        preferredCountry,
      });
      res.json({ ok: true, tab });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to update tab.' });
    }
  });

  app.delete('/api/tabs/:id', requireAdmin, async (req, res) => {
    try {
      await browserManager.deleteTab(req.params.id);
      res.json({ ok: true });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to close tab.' });
    }
  });

  app.post('/api/tabs/:id/clear', async (req, res) => {
    const user = getReqUser(req);
    if (!canAccessTab(user, req.params.id)) {
      res.status(403).json({
        error: isUserLicenseActive(user) ? 'Access denied.' : 'Activation key required.',
        code: isUserLicenseActive(user) ? 'FORBIDDEN' : 'LICENSE_REQUIRED',
      });
      return;
    }
    try {
      const rotateUa = req.body?.rotateUa !== false;
      const tab = await browserManager.clearTabSession(req.params.id, rotateUa);
      incrementUserCounter(tab.owner_user_id || user.id, 'clear_count');
      eventBus.emitEvent({
        type: 'snapshot:update',
        payload: { reason: 'clear_count_updated', ownerUserId: tab.owner_user_id || user.id },
      });
      res.json({ ok: true, tab });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Could not clear browser session.',
      });
    }
  });

  app.get('/api/tabs/:id/cookies', async (req, res) => {
    const user = getReqUser(req);
    if (!canAccessTab(user, req.params.id)) {
      res.status(403).json({
        error: isUserLicenseActive(user) ? 'Access denied.' : 'Activation key required.',
        code: isUserLicenseActive(user) ? 'FORBIDDEN' : 'LICENSE_REQUIRED',
      });
      return;
    }
    try {
      const result = await browserManager.getTabCookies(req.params.id);
      const tab = getBrowserTab(req.params.id);
      incrementUserCounter(tab?.owner_user_id || user.id, 'cookie_copy_count');
      eventBus.emitEvent({
        type: 'snapshot:update',
        payload: { reason: 'cookie_count_updated', ownerUserId: tab?.owner_user_id || user.id },
      });
      res.json({ ok: true, ...result });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Could not read browser cookies.',
      });
    }
  });

  app.post('/api/tabs/:id/navigate', async (req, res) => {
    const user = getReqUser(req);
    if (!canAccessTab(user, req.params.id)) {
      res.status(403).json({ error: 'Access denied.' });
      return;
    }
    try {
      const { action, url } = (req.body || {}) as {
        action?: 'goto' | 'back' | 'forward' | 'reload' | 'home';
        url?: string;
      };
      // Regular users are locked strictly to the portal URL (cannot jump to arbitrary URLs)
      if (user.role !== 'admin') {
        const portalUrl = getSettings().userPortalUrl || 'https://www.instagram.com/';
        const finalUrl = await browserManager.navigate(
          req.params.id,
          action === 'reload' || action === 'back' || action === 'forward' ? action : 'goto',
          portalUrl
        );
        res.json({ ok: true, url: finalUrl });
        return;
      }
      const finalUrl = await browserManager.navigate(req.params.id, action || 'goto', url);
      res.json({ ok: true, url: finalUrl });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Navigation failed.' });
    }
  });

  app.post('/api/tabs/:id/rotate-ua', requireAdmin, async (req, res) => {
    try {
      const reload = Boolean(req.body?.reload);
      const category =
        typeof req.body?.category === 'string'
          ? (req.body.category as UserAgentCategory | 'Random')
          : undefined;
      const tab = await browserManager.rotateTabUserAgent(req.params.id, reload, category);
      res.json({ ok: true, tab });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Could not rotate UA.' });
    }
  });

  app.post('/api/tabs/:id/user-agent', requireAdmin, async (req, res) => {
    try {
      const userAgent = String(req.body?.userAgent || '').trim();
      const reload = req.body?.reload !== false;
      const tab = await browserManager.setTabUserAgent(req.params.id, userAgent, reload);
      res.json({ ok: true, tab });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid User-Agent.' });
    }
  });

  app.post('/api/tabs/:id/check-ip', requireAdmin, async (req, res) => {
    try {
      const result = await browserManager.checkTabIp(req.params.id);
      res.json({ ok: true, ...result });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'IP check failed.' });
    }
  });

  app.post('/api/tabs/:id/proxy', requireAdmin, async (req, res) => {
    try {
      const proxyUrl = typeof req.body?.proxyUrl === 'string' ? req.body.proxyUrl : null;
      const result = await browserManager.setTabProxy(req.params.id, proxyUrl);
      res.json({ ok: true, ...result });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Proxy update failed.' });
    }
  });

  app.post('/api/tabs/:id/rotate-proxy', requireAdmin, async (req, res) => {
    try {
      const country = typeof req.body?.country === 'string' ? req.body.country : undefined;
      const tab = await browserManager.rotateTabProxy(req.params.id, country);
      if (!tab) {
        res.status(400).json({
          error:
            country && normalizeCountryCode(country) !== 'RANDOM'
              ? `No working proxy tagged "${normalizeCountryCode(country)}" found in Proxy Pool.`
              : 'Add at least 1 working proxy to your Proxy Pool first.',
        });
        return;
      }
      res.json({ ok: true, tab });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Could not rotate proxy.' });
    }
  });

  app.post('/api/tabs/:id/hibernate', requireAdmin, async (req, res) => {
    try {
      await browserManager.hibernateTab(req.params.id);
      res.json({ ok: true });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Hibernate failed.' });
    }
  });

  app.post('/api/tabs/hibernate-idle', requireAdmin, async (req, res) => {
    try {
      const activeId = typeof req.body?.activeId === 'string' ? req.body.activeId : undefined;
      await browserManager.hibernateAllIdle(activeId);
      res.json({ ok: true });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to hibernate idle tabs.' });
    }
  });

  app.post('/api/tabs/:id/wake', async (req, res) => {
    const user = getReqUser(req);
    if (!canAccessTab(user, req.params.id)) {
      res.status(403).json({ error: 'Access denied.' });
      return;
    }
    try {
      await browserManager.wakeTab(req.params.id);
      res.json({ ok: true });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Wake failed.' });
    }
  });

  app.get('/api/tabs/:id/frame', async (req, res) => {
    const user = getReqUser(req);
    if (!canAccessTab(user, req.params.id)) {
      res.status(403).json({ error: 'Access denied.' });
      return;
    }
    const existing = browserManager.getLastFrame(req.params.id);
    if (existing) {
      res.json({ ok: true, data: existing, url: browserManager.getCurrentUrl(req.params.id) });
      return;
    }
    if (!browserManager.isBrowserAlive(req.params.id)) {
      res.json({ ok: true, data: null, url: browserManager.getCurrentUrl(req.params.id) });
      return;
    }
    const captured = await browserManager.captureSnapshotFrame(req.params.id).catch(() => null);
    res.json({ ok: true, data: captured, url: browserManager.getCurrentUrl(req.params.id) });
  });

  app.post('/api/tabs/:id/input', async (req, res) => {
    const user = getReqUser(req);
    if (!canAccessTab(user, req.params.id)) {
      res.status(403).json({ error: 'Access denied.' });
      return;
    }
    try {
      const input = req.body as RemoteInputEvent;
      const shouldReturnFrame = input?.type === 'click' || input?.type === 'wheel' || input?.type === 'up' || input?.type === 'type' || input?.type === 'keyup';
      const result = await browserManager.dispatchInput(req.params.id, input, shouldReturnFrame);
      res.json({ ok: true, frame: result.frame, url: result.url });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Input failed.' });
    }
  });

  app.post('/api/tabs/:id/filechooser', async (req, res) => {
    const user = getReqUser(req);
    if (!canAccessTab(user, req.params.id)) {
      res.status(403).json({ error: 'Access denied.' });
      return;
    }
    try {
      const { files, cancel } = (req.body || {}) as {
        files?: Array<{ name: string; dataBase64: string }>;
        cancel?: boolean;
      };
      if (cancel) {
        browserManager.cancelPendingFileChooser(req.params.id);
        res.json({ ok: true });
        return;
      }
      const filePaths: string[] = [];
      for (const f of files || []) {
        if (!f?.dataBase64) continue;
        const base64Clean = f.dataBase64.replace(/^data:[^;]+;base64,/, '');
        const safeName = `${Date.now()}_${crypto.randomBytes(3).toString('hex')}_${path
          .basename(f.name || 'upload.bin')
          .replace(/[^a-zA-Z0-9._-]/g, '_')}`;
        const outPath = path.resolve(config.uploadsDir, safeName);
        if (!outPath.startsWith(path.resolve(config.uploadsDir) + path.sep)) {
          continue;
        }
        fs.writeFileSync(outPath, Buffer.from(base64Clean, 'base64'));
        filePaths.push(outPath);
      }
      await browserManager.submitPendingFileChooser(req.params.id, filePaths);
      res.json({ ok: true });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'File upload failed.' });
    }
  });

  app.post('/api/browsers/focus', (req, res) => {
    const user = getReqUser(req);
    const ids = Array.isArray(req.body?.ids)
      ? (req.body.ids as unknown[]).filter(
          (x): x is string => typeof x === 'string' && canAccessTab(user, x)
        )
      : [];
    browserManager.setFocusedBrowsers(ids);
    res.json({ ok: true });
  });

  // --- Admin Proxy Pool Routes ---

  app.get('/api/proxies', requireAdmin, (_req, res) => {
    res.json({ ok: true, proxies: listProxies() });
  });

  const GITHUB_PROXY_COUNTRIES = new Set([
    'AE', 'AU', 'BD', 'BR', 'CA', 'CH', 'CO', 'DE', 'ES', 'FR', 'GB', 'HK',
    'HN', 'ID', 'IE', 'IL', 'IN', 'IQ', 'JP', 'KE', 'KG', 'KR', 'MX', 'MY',
    'PK', 'RU', 'SE', 'SG', 'SY', 'TW', 'US', 'VE', 'VN', 'ZA',
  ]);

  app.post('/api/proxies/sync-github', requireAdmin, async (req, res) => {
    try {
      const rawCountry = String(req.body?.country || 'ALL').trim().toUpperCase();
      const rawProtocol = String(req.body?.protocol || 'ALL').trim().toLowerCase();
      const rawSource = String(req.body?.source || (rawCountry !== 'ALL' && rawCountry !== 'RANDOM' ? 'iplocate' : 'monosans'))
        .trim()
        .toLowerCase();
      const limit = Math.max(10, Math.min(200, Math.floor(Number(req.body?.limit) || 60)));

      let sourceUrl: string;
      let countryTag: string | null = null;
      let defaultProto = rawProtocol !== 'all' ? rawProtocol : 'socks5';

      if (rawSource === 'monosans') {
        defaultProto = rawProtocol === 'http' || rawProtocol === 'https' ? 'http' : 'socks5';
        sourceUrl = `https://raw.githubusercontent.com/monosans/proxy-list/main/proxies/${defaultProto === 'http' ? 'http' : 'socks5'}.txt`;
      } else if (rawSource === 'thespeedx') {
        defaultProto = rawProtocol === 'http' || rawProtocol === 'https' ? 'http' : 'socks5';
        sourceUrl = `https://raw.githubusercontent.com/TheSpeedX/PROXY-List/master/${defaultProto === 'http' ? 'http' : 'socks5'}.txt`;
      } else if (rawCountry !== 'ALL' && rawCountry !== 'RANDOM') {
        if (!GITHUB_PROXY_COUNTRIES.has(rawCountry)) {
          res.status(400).json({ error: `Country ${rawCountry} is not available in the GitHub list.` });
          return;
        }
        countryTag = rawCountry;
        sourceUrl = `https://raw.githubusercontent.com/iplocate/free-proxy-list/main/countries/${rawCountry}/proxies.txt`;
      } else if (['http', 'https', 'socks5', 'socks4'].includes(rawProtocol)) {
        defaultProto = rawProtocol;
        sourceUrl = `https://raw.githubusercontent.com/iplocate/free-proxy-list/main/protocols/${rawProtocol}.txt`;
      } else {
        sourceUrl = 'https://raw.githubusercontent.com/iplocate/free-proxy-list/main/all-proxies.txt';
      }

      const ghRes = await fetch(sourceUrl, {
        headers: { 'User-Agent': 'AuraGrid-ProxySync' },
        signal: AbortSignal.timeout(12_000),
      });
      if (!ghRes.ok) {
        res.status(502).json({ error: `GitHub list returned HTTP ${ghRes.status}.` });
        return;
      }
      const text = await ghRes.text();
      let lines = text
        .split(/\r?\n/)
        .map((s) => s.trim())
        .filter((s) => s && !s.startsWith('#'));

      if (rawSource === 'iplocate' && rawCountry !== 'ALL' && ['http', 'https', 'socks5', 'socks4'].includes(rawProtocol)) {
        lines = lines.filter((l) => l.toLowerCase().startsWith(`${rawProtocol}://`));
      }

      lines = lines.map((l) => (l.includes('://') ? l : `${defaultProto}://${l}`));

      const selected = lines.slice(0, limit);
      if (selected.length === 0) {
        res.json({
          ok: true,
          added: 0,
          skipped: 0,
          totalAvailable: 0,
          sourceUrl,
          proxies: listProxies(),
        });
        return;
      }

      const result = addBulkProxies(selected.join('\n'), countryTag);
      eventBus.emitEvent({ type: 'snapshot:update', payload: { reason: 'proxies_synced_github' } });
      res.json({
        ok: true,
        ...result,
        totalAvailable: lines.length,
        sourceUrl,
        proxies: listProxies(),
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to sync GitHub proxy list.',
      });
    }
  });

  app.post('/api/proxies/auto-find-online', requireAdmin, async (req, res) => {
    try {
      const source = typeof req.body?.source === 'string' ? req.body.source : 'all';
      const country = typeof req.body?.country === 'string' ? req.body.country : null;
      const result = await browserManager.autoSyncAndFindWorkingProxies(source, country);
      res.json({ ...result, proxiesPool: listProxies() });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Auto-find HTTPS proxies failed.',
      });
    }
  });

  app.post('/api/proxies/bulk', requireAdmin, (req, res) => {
    const rawText = String(req.body?.rawText || '');
    const defaultCountry =
      typeof req.body?.defaultCountry === 'string' ? req.body.defaultCountry : null;
    if (!rawText.trim()) {
      res.status(400).json({ error: 'Paste at least one proxy line.' });
      return;
    }
    const result = addBulkProxies(rawText, defaultCountry);
    eventBus.emitEvent({ type: 'snapshot:update', payload: { reason: 'proxies_added' } });
    res.json({ ok: true, ...result, proxies: listProxies() });
  });

  app.patch('/api/proxies/:id', requireAdmin, (req, res) => {
    const countryCode =
      typeof req.body?.countryCode === 'string' ? req.body.countryCode : null;
    const updated = updateProxyCountry(req.params.id, countryCode);
    eventBus.emitEvent({ type: 'snapshot:update', payload: { reason: 'proxy_updated' } });
    res.json({ ok: true, proxy: updated });
  });

  app.post('/api/proxies/:id/check', requireAdmin, async (req, res) => {
    try {
      const result = await browserManager.checkProxyHealth(req.params.id);
      eventBus.emitEvent({ type: 'snapshot:update', payload: { reason: 'proxy_checked' } });
      res.json({ ...result, proxies: listProxies() });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Check failed.' });
    }
  });

  app.post('/api/proxies/check-all', requireAdmin, async (_req, res) => {
    try {
      const results = await browserManager.checkAllProxies();
      res.json({ ok: true, results, proxies: listProxies() });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Check failed.' });
    }
  });

  app.post('/api/proxies/find-working', requireAdmin, async (req, res) => {
    try {
      const preferredCountry =
        typeof req.body?.country === 'string' ? req.body.country : null;
      const result = await browserManager.findWorkingHttpsProxy(preferredCountry);
      res.json({ ...result, proxies: listProxies() });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Scan failed.' });
    }
  });

  app.delete('/api/proxies/errors', requireAdmin, (_req, res) => {
    const deleted = deleteErrorProxies();
    eventBus.emitEvent({ type: 'snapshot:update', payload: { reason: 'error_proxies_deleted' } });
    res.json({ ok: true, deleted, proxies: listProxies() });
  });

  app.delete('/api/proxies/:id', requireAdmin, (req, res) => {
    deleteProxyRow(req.params.id);
    eventBus.emitEvent({ type: 'snapshot:update', payload: { reason: 'proxy_deleted' } });
    res.json({ ok: true });
  });

  app.delete('/api/proxies', requireAdmin, (_req, res) => {
    clearAllProxies();
    eventBus.emitEvent({ type: 'snapshot:update', payload: { reason: 'proxies_cleared' } });
    res.json({ ok: true });
  });

  // --- Admin Bulk User-Agent Pool Routes ---

  app.get('/api/user-agents/pool', requireAdmin, (_req, res) => {
    res.json({
      ok: true,
      pool: listUserAgentPool(500),
      total: getUserAgentPoolCount(),
    });
  });

  app.post('/api/user-agents/bulk', requireAdmin, (req, res) => {
    const rawText = String(req.body?.rawText || '');
    if (!rawText.trim()) {
      res.status(400).json({ error: 'Paste or upload at least one User-Agent line.' });
      return;
    }
    const result = addBulkUserAgents(rawText);
    eventBus.emitEvent({ type: 'snapshot:update', payload: { reason: 'user_agents_added' } });
    res.json({ ok: true, ...result, pool: listUserAgentPool(500) });
  });

  app.delete('/api/user-agents/pool/:id', requireAdmin, (req, res) => {
    deleteUserAgentPoolRow(req.params.id);
    eventBus.emitEvent({ type: 'snapshot:update', payload: { reason: 'user_agent_deleted' } });
    res.json({ ok: true, total: getUserAgentPoolCount() });
  });

  app.delete('/api/user-agents/pool', requireAdmin, (_req, res) => {
    clearUserAgentPool();
    eventBus.emitEvent({ type: 'snapshot:update', payload: { reason: 'user_agents_cleared' } });
    res.json({ ok: true, total: 0 });
  });

  // --- WebSocket Live Browser Stream (Owner-Scoped + Admin Preview) ---

  const wss = new WebSocketServer({ noServer: true });
  const wsMeta = new WeakMap<WebSocket, { userId: string; role: string }>();

  server.on('upgrade', (request, socket, head) => {
    const urlPath = request.url || '/';
    if (!urlPath.startsWith('/ws')) {
      socket.destroy();
      return;
    }
    const cookies = parseCookiesFromHeader(request.headers.cookie);
    const user = resolveUserFromRequest({
      cookies,
      headers: request.headers,
      url: request.url,
    });
    if (!user || user.status !== 'active') {
      socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
      socket.destroy();
      return;
    }
    wss.handleUpgrade(request, socket, head, (ws) => {
      wsMeta.set(ws, { userId: user.id, role: user.role });
      wss.emit('connection', ws);
    });
  });

  wss.on('connection', (ws) => {
    const meta = wsMeta.get(ws);
    if (!meta) {
      ws.close();
      return;
    }
    ws.on('error', () => {
      // ignore disconnect noise
    });
    const pingTimer = setInterval(() => {
      if (ws.readyState === WebSocket.OPEN) {
        try {
          ws.ping();
        } catch {
          // ignore
        }
      }
    }, 20_000);
    ws.on('close', () => clearInterval(pingTimer));

    try {
      const freshUser = getSessionActorById(meta.userId);
      if (freshUser && ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: 'snapshot:init', payload: buildSnapshotForUser(freshUser) }));
      }
    } catch {
      // ignore
    }

    ws.on('message', async (raw) => {
      try {
        const msg = JSON.parse(raw.toString()) as {
          type: string;
          id?: string;
          input?: RemoteInputEvent;
        };
        if (msg.type === 'browser:input' && msg.id && msg.input) {
          const freshUser = getSessionActorById(meta.userId);
          if (!freshUser || freshUser.status !== 'active' || !isUserLicenseActive(freshUser)) return;
          if (!canAccessTab(freshUser, msg.id)) return;
          await browserManager.dispatchInput(msg.id, msg.input).catch(() => null);
        }
      } catch {
        // ignore malformed payload
      }
    });
  });

  eventBus.on('event', (evt: { type: string; payload?: Record<string, unknown> }) => {
    let targetOwnerId: string | null =
      typeof evt.payload?.ownerUserId === 'string' ? evt.payload.ownerUserId : null;
    if (!targetOwnerId && typeof evt.payload?.id === 'string') {
      const tab = getBrowserTab(evt.payload.id);
      targetOwnerId = tab?.owner_user_id ?? null;
    }
    const serialized = JSON.stringify(evt);
    for (const client of wss.clients) {
      if (client.readyState !== WebSocket.OPEN) continue;
      const meta = wsMeta.get(client);
      if (!meta) continue;
      const allowed =
        meta.role === 'admin' ||
        (evt.type !== 'order:new' &&
          ((evt.type === 'snapshot:update' && (!targetOwnerId || targetOwnerId === meta.userId)) ||
            (targetOwnerId !== null && targetOwnerId === meta.userId)));
      if (!allowed) continue;
      try {
        client.send(serialized);
      } catch {
        // ignore
      }
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  server.listen(config.port, '0.0.0.0', () => {
    console.log(`AuraGrid listening on http://0.0.0.0:${config.port}`);
    setTimeout(() => {
      browserManager.checkServerNativeIp().then((info) => {
        if (info.ip) cachedServerIp = info;
      });
      browserManager.restoreTabsOnStartup().catch(() => null);
    }, 1500);
    // Fast server-side license expiry sweep (every 5s): auto-hibernate live tabs immediately on expiry
    setInterval(() => {
      try {
        const allTabs = listBrowserTabs();
        for (const tab of allTabs) {
          if (!tab.owner_user_id || !browserManager.isBrowserAlive(tab.id)) continue;
          const owner = getSessionActorById(tab.owner_user_id);
          if (!owner || owner.role === 'admin') continue;
          if (owner.status !== 'active' || !isUserLicenseActive(owner)) {
            browserManager.hibernateTab(tab.id).catch(() => null);
            eventBus.emitEvent({
              type: 'snapshot:update',
              payload: { reason: 'license_expired', ownerUserId: owner.id },
            });
          }
        }
      } catch {
        // ignore periodic sweep error
      }
    }, 5_000);
  });

  const shutdown = async () => {
    checkpointDatabase();
    await Promise.race([
      browserManager.closeAll(),
      new Promise((resolve) => setTimeout(resolve, 1500)),
    ]);
    checkpointDatabase();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

process.on('unhandledRejection', (reason) => {
  console.error('[Process] Unhandled rejection:', reason);
});

process.on('uncaughtException', (err) => {
  console.error('[Process] Uncaught exception:', err);
});

startServer().catch((err) => {
  console.error('Fatal server error:', err);
  process.exit(1);
});
