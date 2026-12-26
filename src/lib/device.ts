const DEVICE_STORAGE_KEY = 'tf_device_id';
const ACTIVE_KEY_STORAGE = 'ag_active_key_code';
const IDB_NAME = 'auragrid_security_v1';
const IDB_STORE = 'meta';

function openMetaDb(): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    try {
      if (typeof indexedDB === 'undefined') {
        resolve(null);
        return;
      }
      const req = indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function idbGet(key: string): Promise<string | null> {
  const db = await openMetaDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const req = tx.objectStore(IDB_STORE).get(key);
      req.onsuccess = () => resolve(typeof req.result === 'string' ? req.result : null);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    } finally {
      window.setTimeout(() => {
        try { db.close(); } catch { /* ignore */ }
      }, 250);
    }
  });
}

async function idbSet(key: string, val: string): Promise<void> {
  const db = await openMetaDb();
  if (!db) return;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).put(val, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    } finally {
      window.setTimeout(() => {
        try { db.close(); } catch { /* ignore */ }
      }, 250);
    }
  });
}

function generateDeviceId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `dev_${crypto.randomUUID().replace(/-/g, '')}`;
  }
  const bytes = new Uint8Array(16);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes);
    return `dev_${Array.from(bytes).map((b) => b.toString(16).padStart(2, '0')).join('')}`;
  }
  return `dev_${Math.random().toString(36).slice(2)}${Date.now().toString(36)}`;
}

/**
 * Dual-persists a stable device ID across localStorage and IndexedDB
 * so clearing just one cache cannot bypass the 1-device-per-key lock.
 */
export async function getOrCreatePersistentDeviceId(): Promise<string> {
  let lsVal: string | null = null;
  try {
    lsVal = window.localStorage.getItem(DEVICE_STORAGE_KEY);
  } catch {
    // ignore storage restriction
  }
  const idbVal = await idbGet(DEVICE_STORAGE_KEY);

  const chosen =
    idbVal && idbVal.length >= 12
      ? idbVal
      : lsVal && lsVal.length >= 12
        ? lsVal
        : generateDeviceId();

  const clean = chosen.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 128);
  try {
    window.localStorage.setItem(DEVICE_STORAGE_KEY, clean);
  } catch {
    // ignore
  }
  if (idbVal !== clean) {
    await idbSet(DEVICE_STORAGE_KEY, clean);
  }
  return clean;
}

/**
 * Produces a stable, non-PII SHA-256 device fingerprint hash from hardware & browser traits
 * to enforce the strict 1-device-per-key lock even across incognito windows.
 */
export async function getDeviceFingerprint(): Promise<string> {
  const nav = navigator as Navigator & { deviceMemory?: number; maxTouchPoints?: number };
  const parts = [
    nav.platform || '',
    nav.language || '',
    String(screen.width || 0),
    String(screen.height || 0),
    String(screen.colorDepth || 0),
    String(window.devicePixelRatio || 1),
    String(nav.hardwareConcurrency || 0),
    String(nav.deviceMemory || 0),
    String(nav.maxTouchPoints || 0),
    Intl.DateTimeFormat().resolvedOptions().timeZone || '',
    nav.userAgent || '',
  ].join('|');

  try {
    if (window.crypto?.subtle) {
      const data = new TextEncoder().encode(parts);
      const buf = await window.crypto.subtle.digest('SHA-256', data);
      return Array.from(new Uint8Array(buf))
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('')
        .slice(0, 64);
    }
  } catch {
    // fallback below
  }

  let hash = 2166136261;
  for (let i = 0; i < parts.length; i++) {
    hash ^= parts.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `fp_${(hash >>> 0).toString(16).padStart(8, '0')}`;
}

/**
 * Only stores the key code string — NEVER stores or trusts a client-side expiry timestamp.
 * Every load and heartbeat re-verifies directly against Firestore using server time.
 */
export function getStoredActiveKey(): string | null {
  try {
    const val = window.localStorage.getItem(ACTIVE_KEY_STORAGE);
    if (!val) return null;
    const clean = val.trim().toUpperCase();
    return /^[A-Z0-9_-]{4,64}$/.test(clean) ? clean : null;
  } catch {
    return null;
  }
}

export function setStoredActiveKey(code: string): void {
  try {
    const clean = code.trim().toUpperCase();
    if (/^[A-Z0-9_-]{4,64}$/.test(clean)) {
      window.localStorage.setItem(ACTIVE_KEY_STORAGE, clean);
    }
  } catch {
    // ignore
  }
}

export function clearStoredActiveKey(): void {
  try {
    window.localStorage.removeItem(ACTIVE_KEY_STORAGE);
  } catch {
    // ignore
  }
}

/**
 * Reads the HTTP Date header from a lightweight same-origin HEAD request
 * to sync against real UTC server time (prevents device clock rollback cheating).
 */
export async function fetchTrustedServerTimeMs(): Promise<number | null> {
  try {
    const res = await fetch(`/?_t=${Date.now()}`, {
      method: 'HEAD',
      cache: 'no-store',
    });
    const dateHeader = res.headers.get('date');
    if (dateHeader) {
      const parsed = Date.parse(dateHeader);
      if (Number.isFinite(parsed) && parsed > 1_000_000_000_000) {
        return parsed;
      }
    }
  } catch {
    // ignore network error
  }
  return null;
}

export function shortDeviceId(deviceId?: string | null): string {
  if (!deviceId) return 'Unbound';
  const clean = deviceId.replace(/^dev_/, '');
  if (clean.length <= 10) return clean.toUpperCase();
  return `${clean.slice(0, 5)}…${clean.slice(-4)}`.toUpperCase();
}
