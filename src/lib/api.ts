import { handleFirebaseApiRequest, isFirebaseHandledRoute } from './firebaseBackend.ts';
import { auth, isBootstrappedAdminEmail } from './firebase.ts';

const ENV_API_BASE = (import.meta.env.VITE_API_BASE_URL || import.meta.env.VITE_API_URL || '')
  .trim()
  .replace(/\/+$/, '');
const BACKEND_URL_CACHE_KEY = 'auragrid_backend_url';
const DEVICE_KEY = 'tf_device_id';

export function sanitizeBackendUrl(raw: string | null | undefined): string {
  const trimmed = String(raw || '').trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    const isLocal =
      parsed.hostname === 'localhost' ||
      parsed.hostname === '127.0.0.1' ||
      parsed.hostname === '[::1]';
    if (parsed.protocol === 'https:' || (parsed.protocol === 'http:' && isLocal)) {
      return `${parsed.origin}${parsed.pathname.replace(/\/+$/, '')}`;
    }
    return '';
  } catch {
    return '';
  }
}

let runtimeApiBaseOverride: string | null = (() => {
  try {
    if (typeof window === 'undefined') return null;
    const cached = sanitizeBackendUrl(window.localStorage.getItem(BACKEND_URL_CACHE_KEY));
    return cached || null;
  } catch {
    return null;
  }
})();

// Session Bearer token kept strictly in JS memory (persistent reload auth uses HttpOnly cookies)
let inMemoryToken: string | null = null;
let serverClockOffsetMs = 0;
let expressBackendPromise: Promise<boolean> | null = null;
let lastExpressLive: boolean | null = null;
let lastExpressCheckedAt = 0;

export function syncServerTime(serverTime: unknown) {
  const num = Number(serverTime);
  if (Number.isFinite(num) && num > 1_000_000_000_000) {
    serverClockOffsetMs = num - Date.now();
  }
}

export function getSyncedNow(): number {
  return Date.now() + serverClockOffsetMs;
}

export function getStoredToken(): string | null {
  return inMemoryToken;
}

export function setStoredToken(token: string) {
  inMemoryToken = token || null;
}

export function clearStoredToken() {
  inMemoryToken = null;
}

export function getApiBase(): string {
  return ENV_API_BASE || runtimeApiBaseOverride || '';
}

export function isExpressBackendKnownOffline(): boolean {
  return lastExpressLive === false;
}

export function resetExpressBackendCheck() {
  expressBackendPromise = null;
  lastExpressLive = null;
  lastExpressCheckedAt = 0;
}

export function setApiBaseOverride(rawUrl: string | null | undefined): boolean {
  const clean = sanitizeBackendUrl(rawUrl);
  const next = clean || null;
  if (next === runtimeApiBaseOverride) return false;
  runtimeApiBaseOverride = next;
  try {
    if (typeof window !== 'undefined') {
      if (next) {
        window.localStorage.setItem(BACKEND_URL_CACHE_KEY, next);
      } else {
        window.localStorage.removeItem(BACKEND_URL_CACHE_KEY);
      }
    }
  } catch {
    // ignore storage restrictions
  }
  resetExpressBackendCheck();
  return true;
}

function isCrossOriginBase(base: string): boolean {
  if (!base || typeof window === 'undefined') return false;
  try {
    return new URL(base).origin !== window.location.origin;
  } catch {
    return false;
  }
}

export function buildWsUrl(token?: string | null): string {
  const resolved = token || inMemoryToken;
  const apiBase = getApiBase();
  if (apiBase) {
    const wsBase = apiBase.replace(/^http/i, 'ws');
    return `${wsBase}/ws${resolved ? `?token=${encodeURIComponent(resolved)}` : ''}`;
  }
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${window.location.host}/ws${resolved ? `?token=${encodeURIComponent(resolved)}` : ''}`;
}

export function getOrCreateDeviceId(): string {
  try {
    const existing = window.localStorage.getItem(DEVICE_KEY);
    if (existing && existing.length >= 16) return existing;
    const raw =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? `dev_${crypto.randomUUID()}`
        : `dev_${Math.random().toString(36).slice(2)}_${Date.now().toString(36)}`;
    window.localStorage.setItem(DEVICE_KEY, raw);
    return raw;
  } catch {
    return `dev_fallback_${Date.now().toString(36)}`;
  }
}

export async function testBackendUrl(
  rawUrl: string
): Promise<{ ok: boolean; serverTime?: number; error?: string }> {
  const clean = rawUrl.trim() === '' ? '' : sanitizeBackendUrl(rawUrl);
  if (rawUrl.trim() !== '' && !clean) {
    return { ok: false, error: 'Please enter a valid https:// server URL (e.g. https://your-backend.up.railway.app).' };
  }
  const target = clean ? `${clean}/api/health` : '/api/health';
  try {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 5000);
    const res = await fetch(target, {
      cache: 'no-store',
      signal: controller.signal,
    });
    window.clearTimeout(timer);
    const ct = res.headers.get('content-type') || '';
    if (!res.ok || !ct.includes('application/json')) {
      return {
        ok: false,
        error: 'This URL did not respond as a live Playwright browser server (received HTML instead of JSON).',
      };
    }
    const data = (await res.json().catch(() => null)) as {
      ok?: boolean;
      backend?: string;
      serverTime?: number;
    } | null;
    if (data?.ok && data?.backend === 'express') {
      return { ok: true, serverTime: data.serverTime };
    }
    return {
      ok: false,
      error: 'Server responded, but it is not running the Express + Playwright engine.',
    };
  } catch {
    return {
      ok: false,
      error: 'Could not reach server. Confirm it is online and allows CORS from this domain.',
    };
  }
}

export function detectExpressBackend(force = false): Promise<boolean> {
  const now = Date.now();
  if (!force && expressBackendPromise) {
    // Retry offline checks after 30s so recovering servers reconnect automatically
    if (lastExpressLive !== false || now - lastExpressCheckedAt < 30_000) {
      return expressBackendPromise;
    }
  }
  const apiBase = getApiBase();
  const healthUrl = apiBase ? `${apiBase}/api/health` : '/api/health';
  expressBackendPromise = (async () => {
    try {
      const controller = new AbortController();
      const timer = window.setTimeout(() => controller.abort(), 4000);
      const res = await fetch(healthUrl, {
        cache: 'no-store',
        signal: controller.signal,
      });
      window.clearTimeout(timer);
      const ct = res.headers.get('content-type') || '';
      if (!res.ok || !ct.includes('application/json')) {
        lastExpressLive = false;
        lastExpressCheckedAt = Date.now();
        return false;
      }
      const data = (await res.json().catch(() => null)) as { ok?: boolean; backend?: string } | null;
      const ok = Boolean(data?.ok && data?.backend === 'express');
      lastExpressLive = ok;
      lastExpressCheckedAt = Date.now();
      return ok;
    } catch {
      lastExpressLive = false;
      lastExpressCheckedAt = Date.now();
      return false;
    }
  })();
  return expressBackendPromise;
}

const OFFLINE_ENGINE_MESSAGE =
  'ব্রাউজার সার্ভারটি এই মুহূর্তে চালু নেই। কিছুক্ষণ পর আবার চেষ্টা করুন।';

let cachedLicenseExpiresAt: number | null = null;
let cachedUserStatus: string | null = null;

export function setApiLicenseExpiresAt(expiresAt: number | null | undefined) {
  cachedLicenseExpiresAt = typeof expiresAt === 'number' && Number.isFinite(expiresAt) ? expiresAt : null;
}

export function setApiUserStatus(status: string | null | undefined) {
  cachedUserStatus = status || null;
}

function buildApiHeaders(existing?: HeadersInit): Headers {
  const headers = new Headers(existing || {});
  if (inMemoryToken && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${inMemoryToken}`);
  }
  if (!headers.has('X-Requested-With')) {
    headers.set('X-Requested-With', 'AuraGrid');
  }
  const fbUser = auth.currentUser;
  if (fbUser) {
    headers.set('X-Firebase-Uid', fbUser.uid);
    if (fbUser.email) headers.set('X-Firebase-Email', fbUser.email);
    if (fbUser.displayName) headers.set('X-Firebase-Name', fbUser.displayName);
    const isBootstrap = isBootstrappedAdminEmail(fbUser.email);
    headers.set('X-Firebase-Role', isBootstrap ? 'admin' : 'user');
    if (cachedUserStatus) {
      headers.set('X-Firebase-Status', isBootstrap ? 'active' : cachedUserStatus);
    }
    if (cachedLicenseExpiresAt !== null) {
      headers.set('X-Firebase-License-Expires', String(cachedLicenseExpiresAt));
    }
  }
  return headers;
}

function resolveCredentials(apiBase: string): RequestCredentials {
  if (isCrossOriginBase(apiBase) && !inMemoryToken) return 'omit';
  return 'include';
}

/** Sends a request directly to the Express Playwright backend, bypassing Firebase route interception. */
export async function apiFetchExpress(input: string, init: RequestInit = {}): Promise<Response> {
  const expressLive = await detectExpressBackend();
  if (!expressLive) {
    return new Response(
      JSON.stringify({ error: OFFLINE_ENGINE_MESSAGE, code: 'BACKEND_OFFLINE' }),
      { status: 503, headers: { 'Content-Type': 'application/json' } }
    );
  }
  const apiBase = getApiBase();
  const url = /^https?:\/\//i.test(input) ? input : `${apiBase}${input}`;
  const headers = buildApiHeaders(init.headers);
  return fetch(url, { ...init, credentials: resolveCredentials(apiBase), headers });
}

export async function apiFetch(input: string, init: RequestInit = {}): Promise<Response> {
  const isAbsolute = /^https?:\/\//i.test(input);
  let targetInput = input;
  let effectiveInit: RequestInit = { ...init };

  if (!isAbsolute) {
    const parsed = new URL(input, 'http://localhost');
    if (isFirebaseHandledRoute(parsed.pathname)) {
      return handleFirebaseApiRequest(input, init);
    }

    const expressLive = await detectExpressBackend();
    if (!expressLive) {
      return new Response(
        JSON.stringify({ error: OFFLINE_ENGINE_MESSAGE, code: 'BACKEND_OFFLINE' }),
        { status: 503, headers: { 'Content-Type': 'application/json' } }
      );
    }
  }

  const apiBase = getApiBase();
  const url = isAbsolute ? targetInput : `${apiBase}${targetInput}`;
  const headers = buildApiHeaders(effectiveInit.headers);
  const opts: RequestInit = {
    ...effectiveInit,
    credentials: resolveCredentials(apiBase),
    headers,
  };
  const method = (opts.method || 'GET').toUpperCase();
  let res: Response;
  try {
    res = await fetch(url, opts);
  } catch (err) {
    if (method === 'GET') {
      await new Promise((r) => setTimeout(r, 450));
      res = await fetch(url, opts);
    } else {
      throw err;
    }
  }

  return res;
}
