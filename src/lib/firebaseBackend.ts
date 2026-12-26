import {
  createUserWithEmailAndPassword,
  onAuthStateChanged,
  sendEmailVerification,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  updatePassword,
  updateProfile,
  type User,
} from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import type {
  ActivationKeyRecord,
  AdminReferralRecord,
  AdminUserSummary,
  AuditLogRecord,
  AuthUser,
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
  UserStatus,
  WorkspaceSettings,
  WorkspaceSnapshot,
} from '../../shared/types.ts';
import {
  auth,
  db,
  FIREBASE_PROJECT_ID,
  googleProvider,
  handleFirestoreError,
  isBootstrappedAdminEmail,
  isFirebaseBootstrappedAdmin,
  OperationType,
} from './firebase.ts';
import {
  clearStoredActiveKey,
  fetchTrustedServerTimeMs,
  getDeviceFingerprint,
  getOrCreatePersistentDeviceId,
  getStoredActiveKey,
  setStoredActiveKey,
} from './device.ts';

const DEFAULT_PRICING_PLANS: PricingPlan[] = [
  { id: 'plan_10h', label: '10 Hours', durationValue: 10, durationUnit: 'hours', price: 50, currency: '৳' },
  { id: 'plan_1d', label: '24 Hours (1 Day)', durationValue: 1, durationUnit: 'days', price: 100, currency: '৳' },
  { id: 'plan_7d', label: '7 Days', durationValue: 7, durationUnit: 'days', price: 400, currency: '৳' },
  { id: 'plan_15d', label: '15 Days', durationValue: 15, durationUnit: 'days', price: 750, currency: '৳' },
  { id: 'plan_30d', label: '30 Days (1 Month)', durationValue: 30, durationUnit: 'days', price: 1200, currency: '৳' },
];

const DEFAULT_DISCOUNT_TIERS: DiscountTier[] = [
  { minDays: 3, percentOff: 5 },
  { minDays: 7, percentOff: 10 },
  { minDays: 15, percentOff: 15 },
  { minDays: 30, percentOff: 20 },
];

const DEFAULT_PAYMENT_NUMBERS: PaymentNumbers = {
  bkash: '',
  nagad: '',
  note: 'Send Money to the selected number, then enter your sender number and Transaction ID (TrxID).',
};

const DEFAULT_CONTACT_LINKS: ContactLinks = {
  telegramChannelUrl: 'https://t.me/Sell_for_helping',
  telegramUsername: '@Rud_Admin',
  whatsappNumber: '',
  whatsappChannelUrl: '',
};

const DEFAULT_SETTINGS: WorkspaceSettings = {
  defaultStartUrl: 'https://www.instagram.com/',
  defaultCountry: 'RANDOM',
  autoRotateUaOnRefresh: true,
  autoRotateProxyOnRefresh: false,
  autoAssignProxy: false,
  globalProxyUrl: null,
  userPortalUrl: 'https://www.instagram.com/',
  pricingPlans: DEFAULT_PRICING_PLANS,
  discountTiers: DEFAULT_DISCOUNT_TIERS,
  paymentNumbers: DEFAULT_PAYMENT_NUMBERS,
  contactLinks: DEFAULT_CONTACT_LINKS,
  referralsEnabled: true,
};

function sanitizePaymentNumbersStrict(input: unknown): PaymentNumbers {
  const raw = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
  return {
    bkash: typeof raw.bkash === 'string' ? raw.bkash.slice(0, 40) : '',
    nagad: typeof raw.nagad === 'string' ? raw.nagad.slice(0, 40) : '',
    note:
      typeof raw.note === 'string'
        ? raw.note.slice(0, 500)
        : DEFAULT_PAYMENT_NUMBERS.note,
  };
}

function sanitizeContactLinksStrict(input: unknown): ContactLinks {
  const raw = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
  return {
    telegramChannelUrl:
      typeof raw.telegramChannelUrl === 'string'
        ? raw.telegramChannelUrl.slice(0, 300)
        : DEFAULT_CONTACT_LINKS.telegramChannelUrl,
    telegramUsername:
      typeof raw.telegramUsername === 'string'
        ? raw.telegramUsername.slice(0, 100)
        : DEFAULT_CONTACT_LINKS.telegramUsername,
    whatsappNumber: typeof raw.whatsappNumber === 'string' ? raw.whatsappNumber.slice(0, 40) : '',
    whatsappChannelUrl: typeof raw.whatsappChannelUrl === 'string' ? raw.whatsappChannelUrl.slice(0, 300) : '',
  };
}

function toFirestoreSettingsPayload(
  s: WorkspaceSettings,
  includeBackendUrl = false
): Record<string, unknown> {
  const payload: Record<string, unknown> = {
    defaultStartUrl: s.defaultStartUrl,
    defaultCountry: s.defaultCountry,
    autoRotateUaOnRefresh: Boolean(s.autoRotateUaOnRefresh),
    autoRotateProxyOnRefresh: Boolean(s.autoRotateProxyOnRefresh),
    autoAssignProxy: Boolean(s.autoAssignProxy),
    globalProxyUrl: s.globalProxyUrl || null,
    userPortalUrl: s.userPortalUrl,
    pricingPlans: Array.isArray(s.pricingPlans) ? s.pricingPlans.slice(0, 20) : DEFAULT_PRICING_PLANS,
    discountTiers: Array.isArray(s.discountTiers) ? s.discountTiers.slice(0, 20) : DEFAULT_DISCOUNT_TIERS,
    paymentNumbers: sanitizePaymentNumbersStrict(s.paymentNumbers),
    contactLinks: sanitizeContactLinksStrict(s.contactLinks),
    referralsEnabled: s.referralsEnabled !== false,
    updatedAt: serverTimestamp(),
  };
  if (includeBackendUrl) {
    payload.backendUrl = s.backendUrl || null;
  }
  return payload;
}

let authReadyPromise: Promise<User | null> | null = null;

export function waitForFirebaseAuth(): Promise<User | null> {
  if (!authReadyPromise) {
    authReadyPromise = new Promise((resolve) => {
      const unsub = onAuthStateChanged(auth, (user) => {
        unsub();
        resolve(user);
      });
    });
  }
  return authReadyPromise;
}

function tsToMs(val: unknown, fallback = Date.now()): number {
  if (val instanceof Timestamp) return val.toMillis();
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  if (val && typeof (val as { toMillis?: () => number }).toMillis === 'function') {
    return (val as { toMillis: () => number }).toMillis();
  }
  return fallback;
}

function makeId(prefix: string): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 16)
      : `${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36)}`;
  return `${prefix}_${rand}`.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);
}

function makeCode(prefix = 'AG', groups = 3): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const parts: string[] = [prefix];
  for (let g = 0; g < groups; g++) {
    let seg = '';
    for (let i = 0; i < 4; i++) {
      seg += chars[Math.floor(Math.random() * chars.length)];
    }
    parts.push(seg);
  }
  return parts.join('-');
}

function makeReferralCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let seg = '';
  for (let i = 0; i < 6; i++) {
    seg += chars[Math.floor(Math.random() * chars.length)];
  }
  return `AG-${seg}`;
}

function maskEmail(email: string): string {
  const [local, domain] = email.split('@');
  if (!domain) return '***';
  const visible = local.slice(0, 2);
  return `${visible}***@${domain}`;
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function parseJsonBody(init: RequestInit): Record<string, any> {
  if (!init.body || typeof init.body !== 'string') return {};
  try {
    return JSON.parse(init.body) as Record<string, any>;
  } catch {
    return {};
  }
}

function formatAuthError(err: unknown): { message: string; code?: string } {
  const code = (err as { code?: string })?.code || '';
  if (code === 'auth/email-already-in-use') {
    return { message: 'An account with this email already exists. Please Sign In.', code };
  }
  if (code === 'auth/invalid-credential' || code === 'auth/wrong-password' || code === 'auth/user-not-found') {
    return { message: 'Invalid email or password.', code };
  }
  if (code === 'auth/weak-password') {
    return { message: 'Password must be at least 6 characters.', code };
  }
  if (code === 'auth/operation-not-allowed') {
    return {
      message: 'Email/Password sign-in is turned off in Firebase Console. Enable Email/Password under Authentication → Sign-in method.',
      code,
    };
  }
  if (code === 'auth/popup-closed-by-user') {
    return { message: 'Google sign-in popup was closed.', code };
  }
  if (code === 'auth/popup-blocked') {
    return { message: 'Browser blocked the Google sign-in popup. Please allow popups for this site and try again.', code };
  }
  if (code === 'auth/unauthorized-domain') {
    const host = typeof window !== 'undefined' ? window.location.hostname : 'this domain';
    return {
      message: `Domain "${host}" is not authorized yet in Firebase Console → Authentication → Settings → Authorized domains.`,
      code,
    };
  }
  if (code === 'auth/network-request-failed') {
    return { message: 'Network error. Please check your internet connection.', code };
  }
  const msg = err instanceof Error ? err.message : 'Authentication failed.';
  if (
    code === 'permission-denied' ||
    code === 'firestore/permission-denied' ||
    /missing or insufficient permissions|permission[-_]denied/i.test(msg)
  ) {
    return {
      message: `Firestore Rules in Firebase project "${FIREBASE_PROJECT_ID}" are blocking access. Open Firestore Database → Rules in Firebase Console, paste the app's firestore.rules, and click Publish.`,
      code: 'FIRESTORE_RULES_REQUIRED',
    };
  }
  if (msg.trim().startsWith('{')) {
    try {
      const parsed = JSON.parse(msg) as { error?: string };
      if (parsed.error) {
        if (/missing or insufficient permissions|permission[-_]denied/i.test(parsed.error)) {
          return {
            message: `Firestore Rules in Firebase project "${FIREBASE_PROJECT_ID}" are blocking access. Open Firestore Database → Rules in Firebase Console, paste the app's firestore.rules, and click Publish.`,
            code: 'FIRESTORE_RULES_REQUIRED',
          };
        }
        return { message: `Could not save account to database: ${parsed.error}`, code };
      }
    } catch {
      // fall through
    }
  }
  return { message: msg, code };
}

function mapUserDoc(data: Record<string, any>, fallbackId: string): AuthUser {
  return {
    id: String(data.id || fallbackId),
    email: String(data.email || ''),
    name: String(data.name || 'User'),
    role: data.role === 'admin' ? 'admin' : 'user',
    status: (['active', 'blocked', 'banned'].includes(data.status) ? data.status : 'active') as UserStatus,
    deviceId: typeof data.deviceId === 'string' && data.deviceId ? data.deviceId : null,
    deviceFingerprint: typeof data.deviceFingerprint === 'string' ? data.deviceFingerprint : null,
    signupIp: null,
    lastIp: null,
    mismatchAttempts: Number(data.mismatchAttempts || 0),
    referralCode: typeof data.referralCode === 'string' ? data.referralCode : null,
    referredByUserId: typeof data.referredByUserId === 'string' ? data.referredByUserId : null,
    referralBonusAvailable: Number(data.referralBonusAvailable || 0),
    referralBonusClaimed: Number(data.referralBonusClaimed || 0),
    licenseExpiresAt: typeof data.licenseExpiresAt === 'number' ? data.licenseExpiresAt : null,
    clearCount: Number(data.clearCount || 0),
    cookieCopyCount: Number(data.cookieCopyCount || 0),
    lastSeenAt: tsToMs(data.lastSeenAt),
    createdAt: tsToMs(data.createdAt),
  };
}

function mapOrderDoc(data: Record<string, any>, id: string): PaymentOrderRecord {
  return {
    id,
    user_id: String(data.userId || ''),
    user_email: data.userEmail ? String(data.userEmail) : null,
    user_name: data.userName ? String(data.userName) : null,
    plan_label: String(data.planLabel || ''),
    duration_value: Number(data.durationValue || 1),
    duration_unit: (data.durationUnit === 'hours' ? 'hours' : 'days') as PricingDurationUnit,
    duration_hours: Number(data.durationHours || 24),
    base_price: Number(data.basePrice || 0),
    discount_percent: Number(data.discountPercent || 0),
    discount_amount: Number(data.discountAmount || 0),
    final_price: Number(data.finalPrice || 0),
    currency: String(data.currency || '৳'),
    payment_method: (['bkash', 'nagad'].includes(data.paymentMethod) ? data.paymentMethod : 'bkash') as PaymentMethod,
    sender_number: String(data.senderNumber || ''),
    trx_id: String(data.trxId || ''),
    status: (['pending', 'approved', 'rejected'].includes(data.status) ? data.status : 'pending') as 'pending' | 'approved' | 'rejected',
    admin_note: data.adminNote ? String(data.adminNote) : null,
    generated_key_id: data.generatedKeyId ? String(data.generatedKeyId) : null,
    generated_key_code: data.generatedKeyCode ? String(data.generatedKeyCode) : null,
    key_popup_seen: data.keyPopupSeen ? 1 : 0,
    created_at: tsToMs(data.createdAt),
    reviewed_at: data.reviewedAt ? tsToMs(data.reviewedAt) : null,
  };
}

function mapKeyDoc(data: Record<string, any>, id: string): ActivationKeyRecord {
  const unit: PricingDurationUnit =
    data.durationUnit === 'minutes' ? 'minutes' : data.durationUnit === 'hours' ? 'hours' : 'days';
  return {
    id,
    code: String(data.code || id),
    duration_days: Number(data.durationDays || 0),
    duration_hours: Number(data.durationHours || 24),
    duration_minutes: typeof data.durationMinutes === 'number' ? data.durationMinutes : null,
    duration_unit: unit,
    status: (['unused', 'redeemed', 'revoked'].includes(data.status) ? data.status : 'unused') as 'unused' | 'redeemed' | 'revoked',
    note: data.note ? String(data.note) : null,
    created_by_user_id: data.createdByUserId ? String(data.createdByUserId) : null,
    target_user_id: data.targetUserId ? String(data.targetUserId) : null,
    target_user_email: data.targetUserEmail ? String(data.targetUserEmail) : null,
    order_id: data.orderId ? String(data.orderId) : null,
    redeemed_by_user_id: data.redeemedByUserId ? String(data.redeemedByUserId) : null,
    redeemed_by_email: data.redeemedByEmail ? String(data.redeemedByEmail) : null,
    redeemed_at: data.redeemedAt ? tsToMs(data.redeemedAt) : null,
    expires_at: typeof data.expiresAtMs === 'number' ? data.expiresAtMs : null,
    bound_device_id: typeof data.boundDeviceId === 'string' && data.boundDeviceId ? data.boundDeviceId : null,
    bound_device_fingerprint: typeof data.boundDeviceFingerprint === 'string' && data.boundDeviceFingerprint ? data.boundDeviceFingerprint : null,
    mismatch_attempts: Number(data.mismatchAttempts || 0),
    last_mismatch_at: data.lastMismatchAt ? tsToMs(data.lastMismatchAt) : null,
    last_seen_at: data.lastSeenAt ? tsToMs(data.lastSeenAt) : null,
    clear_count: Number(data.clearCount || 0),
    cookie_copy_count: Number(data.cookieCopyCount || 0),
    created_at: tsToMs(data.createdAt),
  };
}

function formatKeyDurationLabel(data: Record<string, any>): string {
  if (typeof data.durationMinutes === 'number' && data.durationUnit === 'minutes') {
    const m = data.durationMinutes;
    return `${m} minute${m === 1 ? '' : 's'}`;
  }
  if (data.durationUnit === 'hours') {
    const h = Number(data.durationHours || 1);
    return `${h} hour${h === 1 ? '' : 's'}`;
  }
  const d = Number(data.durationDays || 1);
  return `${d} day${d === 1 ? '' : 's'}`;
}

function maskKeyCode(code: string): string {
  if (!code || code.length < 8) return code;
  return `${code.slice(0, 7)}-••••-${code.slice(-4)}`;
}

function makeKeySessionUser(k: ActivationKeyRecord, serverNow: number): AuthUser {
  return {
    id: `key_${k.code}`,
    email: maskKeyCode(k.code),
    name: `Key ${k.code.slice(-4)}`,
    role: 'user',
    status: k.status === 'revoked' ? 'blocked' : 'active',
    deviceId: k.bound_device_id || null,
    deviceFingerprint: k.bound_device_fingerprint || null,
    mismatchAttempts: k.mismatch_attempts || 0,
    licenseExpiresAt: k.expires_at || null,
    activeKeyCode: k.code,
    clearCount: k.clear_count || 0,
    cookieCopyCount: k.cookie_copy_count || 0,
    lastSeenAt: k.last_seen_at || serverNow,
    createdAt: k.created_at || serverNow,
  };
}

function mapProxyDoc(data: Record<string, any>, id: string): ProxyPoolRecord {
  return {
    id,
    raw_url: String(data.rawUrl || ''),
    protocol: String(data.protocol || 'http'),
    host: String(data.host || ''),
    port: String(data.port || ''),
    username: data.username ? String(data.username) : null,
    label: data.label ? String(data.label) : null,
    last_ip: data.lastIp ? String(data.lastIp) : null,
    last_country: data.lastCountry ? String(data.lastCountry) : null,
    country_code: data.countryCode ? String(data.countryCode) : null,
    status: (['ready', 'active', 'error'].includes(data.status) ? data.status : 'ready') as 'ready' | 'active' | 'error',
    https_verified: Number(data.httpsVerified || 0),
    assigned_count: Number(data.assignedCount || 0),
    created_at: tsToMs(data.createdAt),
  };
}

function mapUaDoc(data: Record<string, any>, id: string): UserAgentPoolRecord {
  return {
    id,
    user_agent: String(data.userAgent || ''),
    short_ua: String(data.shortUa || 'Custom UA'),
    platform: String(data.platform || 'Android'),
    category: data.category ? String(data.category) : 'Android',
    assigned_count: Number(data.assignedCount || 0),
    status: data.status === 'active' ? 'active' : 'ready',
    created_at: tsToMs(data.createdAt),
  };
}

function mapAuditDoc(data: Record<string, any>, id: string): AuditLogRecord {
  return {
    id,
    actor_user_id: data.actorUserId ? String(data.actorUserId) : null,
    actor_email: data.actorEmail ? String(data.actorEmail) : null,
    action: String(data.action || ''),
    target_type: data.targetType ? String(data.targetType) : null,
    target_id: data.targetId ? String(data.targetId) : null,
    details: data.details ? String(data.details) : null,
    ip: null,
    created_at: tsToMs(data.createdAt),
  };
}

function isLicenseActive(user: AuthUser): boolean {
  if (user.role === 'admin') return true;
  if (user.status !== 'active') return false;
  return Boolean(user.licenseExpiresAt && user.licenseExpiresAt > Date.now());
}

async function isCurrentUserAdmin(fbUser: User): Promise<boolean> {
  if (isFirebaseBootstrappedAdmin(fbUser.email, fbUser.emailVerified)) return true;
  try {
    const snap = await getDoc(doc(db, 'admins', fbUser.uid));
    return snap.exists();
  } catch {
    return false;
  }
}

async function loadSettings(): Promise<WorkspaceSettings> {
  try {
    const snap = await getDoc(doc(db, 'settings', 'workspace'));
    if (!snap.exists()) return { ...DEFAULT_SETTINGS };
    const d = snap.data() as Record<string, any>;
    return {
      defaultStartUrl: typeof d.defaultStartUrl === 'string' && d.defaultStartUrl ? d.defaultStartUrl : DEFAULT_SETTINGS.defaultStartUrl,
      defaultCountry: typeof d.defaultCountry === 'string' && d.defaultCountry ? d.defaultCountry : 'RANDOM',
      autoRotateUaOnRefresh: typeof d.autoRotateUaOnRefresh === 'boolean' ? d.autoRotateUaOnRefresh : true,
      autoRotateProxyOnRefresh: typeof d.autoRotateProxyOnRefresh === 'boolean' ? d.autoRotateProxyOnRefresh : false,
      autoAssignProxy: typeof d.autoAssignProxy === 'boolean' ? d.autoAssignProxy : false,
      globalProxyUrl: typeof d.globalProxyUrl === 'string' && d.globalProxyUrl ? d.globalProxyUrl : null,
      backendUrl: typeof d.backendUrl === 'string' && d.backendUrl ? d.backendUrl : null,
      userPortalUrl: typeof d.userPortalUrl === 'string' && d.userPortalUrl ? d.userPortalUrl : DEFAULT_SETTINGS.userPortalUrl,
      pricingPlans: Array.isArray(d.pricingPlans) && d.pricingPlans.length > 0 ? d.pricingPlans : DEFAULT_PRICING_PLANS,
      discountTiers: Array.isArray(d.discountTiers) ? d.discountTiers : DEFAULT_DISCOUNT_TIERS,
      paymentNumbers: sanitizePaymentNumbersStrict(d.paymentNumbers),
      contactLinks: sanitizeContactLinksStrict(d.contactLinks),
      referralsEnabled: d.referralsEnabled !== false,
    };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

async function writeAudit(action: string, details: string, targetType?: string, targetId?: string) {
  const fbUser = auth.currentUser;
  if (!fbUser) return;
  const id = makeId('log');
  try {
    await setDoc(doc(db, 'auditLogs', id), {
      id,
      actorUserId: fbUser.uid,
      actorEmail: (fbUser.email || '').slice(0, 160),
      action: action.slice(0, 80),
      targetType: targetType ? targetType.slice(0, 60) : null,
      targetId: targetId ? targetId.slice(0, 128) : null,
      details: details.slice(0, 500),
      createdAt: serverTimestamp(),
    });
  } catch {
    // non-fatal audit log write
  }
}

async function ensureUserProfile(
  fbUser: User,
  opts: {
    name?: string;
    deviceId?: string;
    deviceFingerprint?: string;
    referralCode?: string;
    isSignup?: boolean;
  } = {}
): Promise<{ user: AuthUser; isNew: boolean; error?: string; code?: string }> {
  const userRef = doc(db, 'users', fbUser.uid);
  const adminFlag = await isCurrentUserAdmin(fbUser);
  let snap;
  try {
    snap = await getDoc(userRef);
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `users/${fbUser.uid}`);
  }

  if (snap.exists()) {
    const existing = mapUserDoc(snap.data() as Record<string, any>, fbUser.uid);
    if (existing.status === 'banned' || existing.status === 'blocked') {
      return {
        user: existing,
        isNew: false,
        error: existing.status === 'banned' ? 'Your account has been banned.' : 'Your account is temporarily blocked.',
        code: 'ACCOUNT_BLOCKED',
      };
    }

    if (adminFlag) {
      existing.role = 'admin';
      existing.status = 'active';
      existing.deviceId = null;
      existing.deviceFingerprint = null;
      try {
        await updateDoc(userRef, {
          role: 'admin',
          status: 'active',
          deviceId: null,
          deviceFingerprint: null,
          lastSeenAt: serverTimestamp(),
        });
      } catch {
        // ignore if already synced
      }
    } else if (!adminFlag && existing.role !== 'user') {
      existing.role = 'user';
    } else if (opts.deviceId && !existing.deviceId && existing.role !== 'admin') {
      try {
        await updateDoc(userRef, {
          deviceId: opts.deviceId.slice(0, 128),
          deviceFingerprint: (opts.deviceFingerprint || '').slice(0, 200) || null,
          lastSeenAt: serverTimestamp(),
        });
        existing.deviceId = opts.deviceId;
      } catch {
        // ignore
      }
    } else if (
      opts.deviceId &&
      existing.deviceId &&
      existing.deviceId !== opts.deviceId &&
      existing.role !== 'admin'
    ) {
      try {
        await updateDoc(userRef, {
          mismatchAttempts: (existing.mismatchAttempts || 0) + 1,
          lastSeenAt: serverTimestamp(),
        });
      } catch {
        // ignore
      }
      return {
        user: existing,
        isNew: false,
        error: 'This account is locked to another device. Contact support to reset your device lock.',
        code: 'DEVICE_MISMATCH',
      };
    } else {
      updateDoc(userRef, { lastSeenAt: serverTimestamp() }).catch(() => null);
    }

    return { user: existing, isNew: false };
  }

  // Create new profile and register referral code / optional referrer link
  const displayName = (opts.name || fbUser.displayName || fbUser.email?.split('@')[0] || 'User')
    .trim()
    .slice(0, 80);
  const myRefCode = makeReferralCode();
  const email = (fbUser.email || '').trim().toLowerCase().slice(0, 160);
  const role: 'admin' | 'user' = adminFlag ? 'admin' : 'user';
  const nowMs = Date.now();
  const deviceId = opts.deviceId ? opts.deviceId.slice(0, 128) : null;
  const deviceFingerprint = opts.deviceFingerprint ? opts.deviceFingerprint.slice(0, 200) : null;

  let referredByUserId: string | null = null;
  let matchedRefCode: string | null = null;
  const candidateRefCode = opts.referralCode ? String(opts.referralCode).trim().toUpperCase() : '';
  if (!adminFlag && /^[A-Z0-9_-]{4,64}$/.test(candidateRefCode) && candidateRefCode !== myRefCode) {
    try {
      const refCodeSnap = await getDoc(doc(db, 'referralCodes', candidateRefCode));
      if (refCodeSnap.exists()) {
        const refCodeData = refCodeSnap.data() as Record<string, any>;
        const ownerUid = String(refCodeData.ownerUid || '');
        if (refCodeData.active !== false && ownerUid && ownerUid !== fbUser.uid) {
          referredByUserId = ownerUid;
          matchedRefCode = candidateRefCode;
        }
      }
    } catch {
      // ignore invalid or unreadable referral lookup
    }
  }

  const newUserData = {
    id: fbUser.uid,
    email,
    name: displayName || 'User',
    role,
    status: 'active' as const,
    deviceId,
    deviceFingerprint,
    referralCode: myRefCode,
    referredByUserId,
    referralBonusAvailable: 0,
    referralBonusClaimed: 0,
    licenseExpiresAt: null,
    lastRedeemedKeyCode: null,
    clearCount: 0,
    cookieCopyCount: 0,
    mismatchAttempts: 0,
    lastSeenAt: serverTimestamp(),
    createdAt: serverTimestamp(),
  };

  try {
    await setDoc(userRef, newUserData);
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `users/${fbUser.uid}`);
  }

  // Register shareable referral code mapping
  try {
    await setDoc(doc(db, 'referralCodes', myRefCode), {
      code: myRefCode,
      ownerUid: fbUser.uid,
      active: true,
      createdAt: serverTimestamp(),
    });
  } catch {
    // non-fatal
  }

  // Record referral attribution for admin & referrer dashboard
  if (referredByUserId && matchedRefCode) {
    try {
      await setDoc(doc(db, 'referrals', fbUser.uid), {
        id: fbUser.uid,
        referredUserId: fbUser.uid,
        referredName: (displayName || 'User').slice(0, 80),
        referredEmail: email,
        referrerUserId: referredByUserId,
        referrerCode: matchedRefCode,
        orderId: null,
        bonusAwardedHours: 0,
        bonusAwardedAt: null,
        createdAt: serverTimestamp(),
      });
    } catch {
      // non-fatal
    }
  }

  // Ensure default settings doc exists when admin logs in for the first time
  if (adminFlag) {
    try {
      const sSnap = await getDoc(doc(db, 'settings', 'workspace'));
      if (!sSnap.exists()) {
        await setDoc(doc(db, 'settings', 'workspace'), toFirestoreSettingsPayload(DEFAULT_SETTINGS, false));
      }
    } catch {
      // ignore
    }
  }

  return {
    user: mapUserDoc({ ...newUserData, lastSeenAt: nowMs, createdAt: nowMs }, fbUser.uid),
    isNew: true,
  };
}

function calculateQuote(
  settings: WorkspaceSettings,
  durationValueRaw: number,
  durationUnitRaw: string
) {
  const unit: PricingDurationUnit = durationUnitRaw === 'hours' ? 'hours' : 'days';
  const durationValue = Math.max(1, Math.min(365, Math.floor(Number(durationValueRaw) || 1)));
  const durationHours = unit === 'hours' ? durationValue : durationValue * 24;

  // Pick closest matching plan or scale linearly from 1-day / 10-hour base plan
  const exact = settings.pricingPlans.find(
    (p) => p.durationUnit === unit && p.durationValue === durationValue
  );
  const baseDayPlan =
    settings.pricingPlans.find((p) => p.durationUnit === 'days' && p.durationValue === 1) ||
    settings.pricingPlans[0] ||
    DEFAULT_PRICING_PLANS[1];
  const hourlyRate =
    baseDayPlan.durationUnit === 'days'
      ? baseDayPlan.price / Math.max(1, baseDayPlan.durationValue * 24)
      : baseDayPlan.price / Math.max(1, baseDayPlan.durationValue);

  const basePrice = exact ? exact.price : Math.max(1, Math.round(hourlyRate * durationHours));
  const totalDays = durationHours / 24;
  let discountPercent = 0;
  for (const tier of settings.discountTiers) {
    if (totalDays >= tier.minDays && tier.percentOff > discountPercent) {
      discountPercent = tier.percentOff;
    }
  }
  const discountAmount = Math.round((basePrice * discountPercent) / 100);
  const finalPrice = Math.max(0, basePrice - discountAmount);
  const currency = baseDayPlan.currency || '৳';
  const planLabel = exact
    ? exact.label
    : `${durationValue} ${unit === 'hours' ? (durationValue === 1 ? 'Hour' : 'Hours') : durationValue === 1 ? 'Day' : 'Days'}`;

  return {
    planLabel,
    durationValue,
    durationUnit: unit,
    durationHours,
    basePrice,
    discountPercent,
    discountAmount,
    finalPrice,
    currency,
  };
}

const MAX_REFERRAL_FREE_MINUTES = 10;

function getReferralTierMinutes(qualifiedCount: number): number {
  if (qualifiedCount <= 0) return 0;
  if (qualifiedCount === 1) return 5;
  if (qualifiedCount === 2) return 7;
  return MAX_REFERRAL_FREE_MINUTES;
}

async function computeReferralSummaryForUser(uid: string, u: {
  referralCode?: string | null;
  referralBonusAvailable?: number | null;
  referralBonusClaimed?: number | null;
}): Promise<ReferralSummary> {
  let invitedUsers: ReferralInviteItem[] = [];
  let qualifiedCount = 0;
  try {
    const rq = query(collection(db, 'referrals'), where('referrerUserId', '==', uid), limit(100));
    const rSnap = await getDocs(rq);
    invitedUsers = rSnap.docs
      .map((d) => {
        const data = d.data() as Record<string, any>;
        const bonusHours = Number(data.bonusAwardedHours || 0);
        if (bonusHours > 0) qualifiedCount++;
        return {
          id: d.id,
          name: String(data.referredName || 'User'),
          maskedEmail: maskEmail(String(data.referredEmail || '')),
          joinedAt: tsToMs(data.createdAt),
          qualified: bonusHours > 0,
          bonusHours,
        };
      })
      .sort((a, b) => b.joinedAt - a.joinedAt);
  } catch {
    // ignore if none
  }
  const claimedMinutes = Math.min(
    MAX_REFERRAL_FREE_MINUTES,
    Math.max(0, Math.floor(Number(u.referralBonusClaimed || 0)))
  );
  const tierMinutes = getReferralTierMinutes(qualifiedCount);
  const manualAvail = Math.max(0, Math.floor(Number(u.referralBonusAvailable || 0)));
  const remainingCap = Math.max(0, MAX_REFERRAL_FREE_MINUTES - claimedMinutes);
  const bonusAvailable = Math.min(
    remainingCap,
    Math.max(0, tierMinutes - claimedMinutes) + manualAvail
  );

  return {
    referralCode: u.referralCode || '',
    totalInvited: invitedUsers.length,
    qualifiedCount,
    bonusAvailable,
    bonusClaimedTotal: claimedMinutes,
    invitedUsers,
  };
}

function parseProxyLine(rawLine: string, defaultProto = 'http') {
  const line = rawLine.trim();
  if (!line || line.startsWith('#')) return null;
  const candidate = line.includes('://') ? line : `${defaultProto}://${line}`;
  try {
    const u = new URL(candidate);
    const protocol = u.protocol.replace(':', '').toLowerCase();
    if (!['http', 'https', 'socks4', 'socks5'].includes(protocol)) return null;
    if (!u.hostname || !u.port) return null;
    return {
      rawUrl: `${protocol}://${u.username ? `${u.username}:${u.password}@` : ''}${u.hostname}:${u.port}`.slice(0, 500),
      protocol: protocol.slice(0, 16),
      host: u.hostname.slice(0, 200),
      port: String(u.port).slice(0, 10),
      username: u.username ? u.username.slice(0, 120) : null,
    };
  } catch {
    return null;
  }
}

export function isFirebaseHandledRoute(pathname: string): boolean {
  if (
    pathname === '/api/health' ||
    pathname === '/api/snapshot' ||
    pathname === '/api/settings' ||
    pathname === '/api/orders' ||
    pathname === '/api/proxies' ||
    pathname.startsWith('/api/public/') ||
    pathname.startsWith('/api/key/') ||
    pathname.startsWith('/api/auth/') ||
    pathname.startsWith('/api/orders/') ||
    pathname.startsWith('/api/referrals/') ||
    pathname.startsWith('/api/admin/keys') ||
    pathname.startsWith('/api/admin/orders/') ||
    pathname.startsWith('/api/admin/users/') ||
    pathname.startsWith('/api/admin/referrals/') ||
    pathname.startsWith('/api/admin/backup/') ||
    pathname === '/api/admin/site-config' ||
    pathname === '/api/admin/global-proxy' ||
    pathname.startsWith('/api/user-agents/')
  ) {
    return true;
  }
  if (
    pathname === '/api/proxies/bulk' ||
    pathname === '/api/proxies/sync-github' ||
    pathname === '/api/proxies/errors' ||
    (/^\/api\/proxies\/[^/]+$/.test(pathname) &&
      !pathname.endsWith('/find-working') &&
      !pathname.endsWith('/check-all') &&
      !pathname.endsWith('/auto-find-online'))
  ) {
    return true;
  }
  return false;
}

export async function handleFirebaseApiRequest(
  rawInput: string,
  init: RequestInit = {}
): Promise<Response> {
  const parsed = new URL(rawInput, 'http://localhost');
  const pathname = parsed.pathname;
  const method = (init.method || 'GET').toUpperCase();
  const body = parseJsonBody(init);

  await waitForFirebaseAuth();

  // --- Health & Public Config ---
  if (pathname === '/api/health' && method === 'GET') {
    return jsonResponse({ ok: true, app: 'auragrid', mode: 'firebase', serverTime: Date.now() });
  }

  if (pathname === '/api/public/pricing' && method === 'GET') {
    const settings = await loadSettings();
    return jsonResponse({ ok: true, pricingPlans: settings.pricingPlans, serverTime: Date.now() });
  }

  if (pathname === '/api/public/config' && method === 'GET') {
    const settings = await loadSettings();
    return jsonResponse({
      ok: true,
      pricingPlans: settings.pricingPlans,
      discountTiers: settings.discountTiers,
      paymentNumbers: settings.paymentNumbers,
      contactLinks: settings.contactLinks,
      referralsEnabled: settings.referralsEnabled,
      backendUrl: settings.backendUrl || null,
      serverTime: Date.now(),
    });
  }

  // --- Key-Only Access (Zero Login Page — Strict 1-Device-Per-Key + Server Clock) ---
  async function getServerNow(): Promise<number> {
    const httpTime = await fetchTrustedServerTimeMs();
    return httpTime || Date.now();
  }

  if (pathname === '/api/key/session' && method === 'GET') {
    const storedCode = getStoredActiveKey();
    const serverNow = await getServerNow();
    if (!storedCode) {
      return jsonResponse({ active: false, expired: false, serverTime: serverNow });
    }
    const deviceId = await getOrCreatePersistentDeviceId();
    const deviceFingerprint = await getDeviceFingerprint();
    const keyRef = doc(db, 'activationKeys', storedCode);
    let snap;
    try {
      snap = await getDoc(keyRef);
    } catch {
      return jsonResponse({ active: false, expired: false, serverTime: serverNow });
    }
    if (!snap.exists()) {
      clearStoredActiveKey();
      return jsonResponse({
        active: false,
        expired: false,
        code: 'KEY_NOT_FOUND',
        error: 'Activation key not found or removed.',
        serverTime: serverNow,
      });
    }
    const raw = snap.data() as Record<string, any>;
    const mapped = mapKeyDoc(raw, storedCode);
    if (mapped.status === 'revoked') {
      clearStoredActiveKey();
      return jsonResponse({
        active: false,
        expired: false,
        code: 'KEY_REVOKED',
        error: 'This activation key has been stopped.',
        serverTime: serverNow,
      });
    }
    if (mapped.status !== 'redeemed') {
      clearStoredActiveKey();
      return jsonResponse({ active: false, expired: false, serverTime: serverNow });
    }
    const effectiveNow = Math.max(serverNow, mapped.last_seen_at || 0);
    if (!mapped.expires_at || mapped.expires_at <= effectiveNow) {
      clearStoredActiveKey();
      return jsonResponse({
        active: false,
        expired: true,
        code: 'KEY_EXPIRED',
        error: 'Your activation key has expired. Contact support to get a new key.',
        serverTime: effectiveNow,
      });
    }
    if (
      !mapped.bound_device_id ||
      mapped.bound_device_id !== deviceId ||
      (mapped.bound_device_fingerprint && mapped.bound_device_fingerprint !== deviceFingerprint)
    ) {
      clearStoredActiveKey();
      return jsonResponse({
        active: false,
        expired: false,
        code: 'DEVICE_MISMATCH',
        error: 'This activation key is locked to another device. 1 key works on 1 device only.',
        serverTime: effectiveNow,
      });
    }
    // Lightweight server timestamp sync heartbeat (never extends expiry)
    updateDoc(keyRef, { lastSeenAt: serverTimestamp() }).catch(() => null);
    return jsonResponse({
      active: true,
      expired: false,
      key: mapped,
      user: makeKeySessionUser(mapped, effectiveNow),
      serverTime: effectiveNow,
    });
  }

  if (pathname === '/api/key/activate' && method === 'POST') {
    const rawCode = String(body.code || '').trim().toUpperCase();
    if (!/^[A-Z0-9_-]{4,64}$/.test(rawCode)) {
      return jsonResponse({ error: 'Please enter a valid activation key (e.g. AG-XXXX-XXXX-XXXX).' }, 400);
    }
    const deviceId = String(body.deviceId || (await getOrCreatePersistentDeviceId())).slice(0, 128);
    const deviceFingerprint = String(body.deviceFingerprint || (await getDeviceFingerprint())).slice(0, 200);
    const serverNow = await getServerNow();
    const keyRef = doc(db, 'activationKeys', rawCode);
    let snap;
    try {
      snap = await getDoc(keyRef);
    } catch (err) {
      handleFirestoreError(err, OperationType.GET, `activationKeys/${rawCode}`);
    }
    if (!snap.exists()) {
      return jsonResponse({ error: 'Activation key not found. Please check the code carefully.' }, 404);
    }
    const raw = snap.data() as Record<string, any>;
    const mapped = mapKeyDoc(raw, rawCode);
    const effectiveNow = Math.max(serverNow, mapped.last_seen_at || 0);

    if (mapped.status === 'revoked') {
      return jsonResponse({
        error: 'This activation key has been stopped.',
        code: 'KEY_REVOKED',
      }, 403);
    }

    // Already redeemed
    if (mapped.status === 'redeemed') {
      if (!mapped.expires_at || mapped.expires_at <= effectiveNow) {
        return jsonResponse({
          error: 'This activation key has expired. Please message support to buy a new key.',
          code: 'KEY_EXPIRED',
        }, 403);
      }

      // Admin cleared device lock -> allow re-bind to this new device keeping SAME expiry countdown
      if (!mapped.bound_device_id) {
        try {
          await updateDoc(keyRef, {
            boundDeviceId: deviceId,
            boundDeviceFingerprint: deviceFingerprint,
            lastSeenAt: serverTimestamp(),
          });
        } catch (err) {
          handleFirestoreError(err, OperationType.UPDATE, `activationKeys/${rawCode}`);
        }
        const refreshed = await getDoc(keyRef);
        const updatedKey = mapKeyDoc((refreshed.data() || raw) as Record<string, any>, rawCode);
        const syncedNow = Math.max(effectiveNow, updatedKey.last_seen_at || 0);
        setStoredActiveKey(rawCode);
        return jsonResponse({
          ok: true,
          user: makeKeySessionUser(updatedKey, syncedNow),
          key: updatedKey,
          expiresAt: updatedKey.expires_at,
          durationLabel: formatKeyDurationLabel(raw),
          serverTime: syncedNow,
        });
      }

      // Same device returning -> restore session with live remaining countdown
      if (
        mapped.bound_device_id === deviceId &&
        (!mapped.bound_device_fingerprint || mapped.bound_device_fingerprint === deviceFingerprint)
      ) {
        updateDoc(keyRef, { lastSeenAt: serverTimestamp() }).catch(() => null);
        setStoredActiveKey(rawCode);
        return jsonResponse({
          ok: true,
          user: makeKeySessionUser(mapped, effectiveNow),
          key: mapped,
          expiresAt: mapped.expires_at,
          durationLabel: formatKeyDurationLabel(raw),
          serverTime: effectiveNow,
        });
      }

      // DIFFERENT device trying to reuse an already locked key -> STRICTLY REJECT & ALERT ADMIN!
      const nextMismatch = Math.min(10000, Number(raw.mismatchAttempts || 0) + 1);
      updateDoc(keyRef, {
        mismatchAttempts: nextMismatch,
        lastMismatchAt: serverTimestamp(),
      }).catch(() => null);
      return jsonResponse({
        error: 'Security Alert: This activation key is already locked to another device. Each key works on 1 device only.',
        code: 'DEVICE_MISMATCH',
      }, 403);
    }

    // First-time activation (status === 'unused') -> Lock to this device & start server countdown
    const durationMs =
      typeof raw.durationMinutes === 'number' && raw.durationMinutes > 0
        ? raw.durationMinutes * 60_000
        : Number(raw.durationHours || 24) * 3_600_000;
    const expiresAtMs = serverNow + durationMs;

    try {
      await updateDoc(keyRef, {
        status: 'redeemed',
        boundDeviceId: deviceId,
        boundDeviceFingerprint: deviceFingerprint,
        redeemedAt: serverTimestamp(),
        lastSeenAt: serverTimestamp(),
        expiresAtMs,
        mismatchAttempts: 0,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (/permission/i.test(msg)) {
        return jsonResponse({
          error: 'Could not activate key. Check your device clock is set to automatic date/time and try again.',
          code: 'ACTIVATION_DENIED',
        }, 403);
      }
      handleFirestoreError(err, OperationType.UPDATE, `activationKeys/${rawCode}`);
    }

    const refreshed = await getDoc(keyRef);
    const updatedKey = mapKeyDoc((refreshed.data() || raw) as Record<string, any>, rawCode);
    const syncedNow = Math.max(serverNow, updatedKey.last_seen_at || updatedKey.redeemed_at || serverNow);
    setStoredActiveKey(rawCode);
    return jsonResponse({
      ok: true,
      user: makeKeySessionUser(updatedKey, syncedNow),
      key: updatedKey,
      expiresAt: updatedKey.expires_at,
      durationLabel: formatKeyDurationLabel(raw),
      serverTime: syncedNow,
    });
  }

  if (pathname === '/api/key/heartbeat' && method === 'POST') {
    const code = String(body.code || getStoredActiveKey() || '').trim().toUpperCase();
    if (!code) {
      return jsonResponse({ active: false, code: 'NO_KEY' }, 401);
    }
    const deviceId = await getOrCreatePersistentDeviceId();
    const deviceFingerprint = await getDeviceFingerprint();
    const serverNow = await getServerNow();
    const keyRef = doc(db, 'activationKeys', code);
    const snap = await getDoc(keyRef).catch(() => null);
    if (!snap || !snap.exists()) {
      clearStoredActiveKey();
      return jsonResponse({ active: false, code: 'KEY_NOT_FOUND', error: 'Key removed.' }, 403);
    }
    const raw = snap.data() as Record<string, any>;
    const mapped = mapKeyDoc(raw, code);
    const effectiveNow = Math.max(serverNow, mapped.last_seen_at || 0);
    if (mapped.status === 'revoked') {
      clearStoredActiveKey();
      return jsonResponse({ active: false, code: 'KEY_REVOKED', error: 'Key stopped.' }, 403);
    }
    if (mapped.status !== 'redeemed' || !mapped.expires_at || mapped.expires_at <= effectiveNow) {
      clearStoredActiveKey();
      return jsonResponse({ active: false, expired: true, code: 'KEY_EXPIRED', error: 'Activation key expired.' }, 403);
    }
    if (
      !mapped.bound_device_id ||
      mapped.bound_device_id !== deviceId ||
      (mapped.bound_device_fingerprint && mapped.bound_device_fingerprint !== deviceFingerprint)
    ) {
      clearStoredActiveKey();
      return jsonResponse({ active: false, code: 'DEVICE_MISMATCH', error: 'Device lock mismatch.' }, 403);
    }
    await updateDoc(keyRef, { lastSeenAt: serverTimestamp() }).catch(() => null);
    return jsonResponse({
      active: true,
      expiresAt: mapped.expires_at,
      serverTime: effectiveNow,
      user: makeKeySessionUser(mapped, effectiveNow),
    });
  }

  if (pathname === '/api/key/logout' && method === 'POST') {
    clearStoredActiveKey();
    return jsonResponse({ ok: true });
  }

  // --- Auth ---
  if (pathname === '/api/auth/me' && method === 'GET') {
    await auth.authStateReady().catch(() => null);
    const fbUser = auth.currentUser;
    if (!fbUser) {
      return jsonResponse({
        authenticated: false,
        user: null,
        needsAdminSetup: false,
        licenseActive: false,
        serverTime: Date.now(),
      });
    }

    try {
      await fbUser.getIdToken().catch(() => null);
      const deviceId = await getOrCreatePersistentDeviceId();
      const deviceFingerprint = await getDeviceFingerprint();
      const { user, error, code } = await ensureUserProfile(fbUser, {
        deviceId,
        deviceFingerprint,
      });
      if (error) {
        await signOut(auth).catch(() => null);
        return jsonResponse({
          authenticated: false,
          user: null,
          error,
          code,
          needsAdminSetup: false,
          licenseActive: false,
          serverTime: Date.now(),
        });
      }
      return jsonResponse({
        authenticated: true,
        user,
        needsAdminSetup: false,
        licenseActive: isLicenseActive(user),
        serverTime: Date.now(),
      });
    } catch (err) {
      const info = formatAuthError(err);
      if (info.code === 'FIRESTORE_RULES_REQUIRED') {
        await signOut(auth).catch(() => null);
      }
      return jsonResponse({
        authenticated: false,
        user: null,
        error: info.code === 'FIRESTORE_RULES_REQUIRED' ? info.message : undefined,
        code: info.code === 'FIRESTORE_RULES_REQUIRED' ? info.code : undefined,
        needsAdminSetup: false,
        licenseActive: false,
        serverTime: Date.now(),
      });
    }
  }

  if (pathname === '/api/auth/google' && method === 'POST') {
    try {
      const deviceId = String(body.deviceId || (await getOrCreatePersistentDeviceId()));
      const deviceFingerprint = String(body.deviceFingerprint || (await getDeviceFingerprint()));
      const cred = await signInWithPopup(auth, googleProvider);
      await cred.user.getIdToken().catch(() => null);
      const { user, isNew, error, code } = await ensureUserProfile(cred.user, {
        deviceId,
        deviceFingerprint,
        referralCode: body.referralCode,
        isSignup: true,
      });
      if (error) {
        await signOut(auth);
        return jsonResponse({ error, code }, 403);
      }
      return jsonResponse({
        ok: true,
        user,
        isNewSignup: isNew,
        licenseActive: isLicenseActive(user),
        serverTime: Date.now(),
      });
    } catch (err) {
      const info = formatAuthError(err);
      return jsonResponse({ error: info.message, code: info.code }, 400);
    }
  }

  if (pathname === '/api/auth/register' && method === 'POST') {
    const email = String(body.email || '').trim().toLowerCase();
    const password = String(body.password || '');
    const name = String(body.name || '').trim();
    if (!email || !password) {
      return jsonResponse({ error: 'Email and password are required.' }, 400);
    }
    if (password.length < 6) {
      return jsonResponse({ error: 'Password must be at least 6 characters.' }, 400);
    }
    try {
      const deviceId = String(body.deviceId || (await getOrCreatePersistentDeviceId()));
      const deviceFingerprint = String(body.deviceFingerprint || (await getDeviceFingerprint()));
      const cred = await createUserWithEmailAndPassword(auth, email, password);
      await cred.user.getIdToken().catch(() => null);
      if (name) {
        await updateProfile(cred.user, { displayName: name.slice(0, 80) }).catch(() => null);
      }
      if (isBootstrappedAdminEmail(email)) {
        await sendEmailVerification(cred.user).catch(() => null);
        await signOut(auth).catch(() => null);
        return jsonResponse({
          ok: true,
          needsVerification: true,
          message:
            'Account created! Check your email inbox (and Spam folder) to click the verification link, then Sign In.',
          serverTime: Date.now(),
        });
      }
      const { user, isNew, error, code } = await ensureUserProfile(cred.user, {
        name,
        deviceId,
        deviceFingerprint,
        referralCode: body.referralCode,
        isSignup: true,
      });
      if (error) {
        await signOut(auth).catch(() => null);
        return jsonResponse({ error, code }, 403);
      }
      return jsonResponse({
        ok: true,
        user,
        isNewSignup: isNew,
        licenseActive: isLicenseActive(user),
        serverTime: Date.now(),
      });
    } catch (err) {
      const info = formatAuthError(err);
      return jsonResponse({ error: info.message, code: info.code }, 400);
    }
  }

  if (pathname === '/api/auth/login' && method === 'POST') {
    const email = String(body.email || '').trim().toLowerCase();
    const password = String(body.password || '');
    if (!email || !password) {
      return jsonResponse({ error: 'Email and password are required.' }, 400);
    }
    try {
      const deviceId = String(body.deviceId || (await getOrCreatePersistentDeviceId()));
      const deviceFingerprint = String(body.deviceFingerprint || (await getDeviceFingerprint()));
      const cred = await signInWithEmailAndPassword(auth, email, password);
      await cred.user.getIdToken().catch(() => null);
      if (isBootstrappedAdminEmail(cred.user.email) && !cred.user.emailVerified) {
        await sendEmailVerification(cred.user).catch(() => null);
        await signOut(auth).catch(() => null);
        return jsonResponse(
          {
            error:
              'Email verification is required for this account. A verification link was sent to your email (check Inbox & Spam) — click it once, then Sign In.',
            code: 'EMAIL_NOT_VERIFIED',
          },
          403
        );
      }
      const { user, error, code } = await ensureUserProfile(cred.user, {
        deviceId,
        deviceFingerprint,
      });
      if (error) {
        await signOut(auth).catch(() => null);
        return jsonResponse({ error, code }, 403);
      }
      return jsonResponse({
        ok: true,
        user,
        isNewSignup: false,
        licenseActive: isLicenseActive(user),
        serverTime: Date.now(),
      });
    } catch (err) {
      const info = formatAuthError(err);
      return jsonResponse({ error: info.message, code: info.code }, 401);
    }
  }

  if (pathname === '/api/auth/logout' && method === 'POST') {
    await signOut(auth).catch(() => null);
    clearStoredActiveKey();
    return jsonResponse({ ok: true });
  }

  // Handle snapshot for key-only users (no Firebase login required; strictly verified against Firestore + device lock)
  if (pathname === '/api/snapshot' && method === 'GET' && !auth.currentUser) {
    const storedCode = getStoredActiveKey();
    if (!storedCode) {
      return jsonResponse({ error: 'Activation key required.' }, 401);
    }
    const deviceId = await getOrCreatePersistentDeviceId();
    const deviceFingerprint = await getDeviceFingerprint();
    const serverNow = await getServerNow();
    const snap = await getDoc(doc(db, 'activationKeys', storedCode)).catch(() => null);
    if (!snap || !snap.exists()) {
      clearStoredActiveKey();
      return jsonResponse({ error: 'Activation key not found.' }, 401);
    }
    const mapped = mapKeyDoc(snap.data() as Record<string, any>, storedCode);
    const effectiveNow = Math.max(serverNow, mapped.last_seen_at || 0);
    if (
      mapped.status !== 'redeemed' ||
      !mapped.expires_at ||
      mapped.expires_at <= effectiveNow ||
      !mapped.bound_device_id ||
      mapped.bound_device_id !== deviceId ||
      (mapped.bound_device_fingerprint && mapped.bound_device_fingerprint !== deviceFingerprint)
    ) {
      clearStoredActiveKey();
      return jsonResponse({ error: 'Activation key expired or invalid for this device.' }, 401);
    }
    const settings = await loadSettings();
    const snapshot: WorkspaceSnapshot = {
      user: makeKeySessionUser(mapped, effectiveNow),
      tabs: [],
      proxies: [],
      userAgentPool: [],
      userAgentPoolCount: 0,
      userAgentPresets: [],
      orders: [],
      issuedKeyOrders: [],
      serverTime: effectiveNow,
      settings: {
        ...DEFAULT_SETTINGS,
        defaultStartUrl: settings.userPortalUrl,
        userPortalUrl: settings.userPortalUrl,
        pricingPlans: settings.pricingPlans,
        discountTiers: settings.discountTiers,
        paymentNumbers: settings.paymentNumbers,
        contactLinks: settings.contactLinks,
        referralsEnabled: false,
      },
    };
    return jsonResponse(snapshot);
  }

  // Require signed-in user for remaining endpoints
  const fbUser = auth.currentUser;
  if (!fbUser) {
    return jsonResponse({ error: 'Please sign in first.' }, 401);
  }

  if (pathname === '/api/auth/password' && method === 'POST') {
    const newPassword = String(body.newPassword || body.password || '');
    if (newPassword.length < 6) {
      return jsonResponse({ error: 'Password must be at least 6 characters.' }, 400);
    }
    try {
      await updatePassword(fbUser, newPassword);
      return jsonResponse({ ok: true });
    } catch (err) {
      const info = formatAuthError(err);
      return jsonResponse({ error: info.message }, 400);
    }
  }

  // --- Activate Key (Atomic writeBatch enforced by firestore.rules getAfter()) ---
  if (pathname === '/api/auth/activate-key' && method === 'POST') {
    const rawCode = String(body.code || '').trim().toUpperCase();
    if (!/^[A-Z0-9_-]{4,64}$/.test(rawCode)) {
      return jsonResponse({ error: 'Please enter a valid activation key.' }, 400);
    }
    const keyRef = doc(db, 'activationKeys', rawCode);
    const userRef = doc(db, 'users', fbUser.uid);
    let keySnap;
    try {
      keySnap = await getDoc(keyRef);
    } catch (err) {
      handleFirestoreError(err, OperationType.GET, `activationKeys/${rawCode}`);
    }
    if (!keySnap.exists()) {
      return jsonResponse({ error: 'Activation key not found.' }, 404);
    }
    const kData = keySnap.data() as Record<string, any>;
    if (kData.status !== 'unused') {
      return jsonResponse({ error: `This key has already been ${kData.status}.` }, 400);
    }
    if (kData.targetUserId && kData.targetUserId !== fbUser.uid) {
      return jsonResponse({ error: 'This activation key is assigned to another account.' }, 403);
    }
    const userSnap = await getDoc(userRef);
    const uData = (userSnap.data() || {}) as Record<string, any>;
    const now = Date.now();
    const baseMs =
      typeof uData.licenseExpiresAt === 'number' && uData.licenseExpiresAt > now
        ? uData.licenseExpiresAt
        : now;
    const durationMs =
      typeof kData.durationMinutes === 'number' && kData.durationMinutes > 0
        ? kData.durationMinutes * 60_000
        : Number(kData.durationHours || 24) * 3_600_000;
    const newExpiry = baseMs + durationMs;

    const batch = writeBatch(db);
    batch.update(keyRef, {
      status: 'redeemed',
      redeemedByUserId: fbUser.uid,
      redeemedByEmail: (fbUser.email || '').slice(0, 160),
      redeemedAt: serverTimestamp(),
      expiresAtMs: newExpiry,
    });
    batch.update(userRef, {
      licenseExpiresAt: newExpiry,
      lastRedeemedKeyCode: rawCode,
      lastSeenAt: serverTimestamp(),
    });
    if (uData.referredByUserId) {
      const refDocRef = doc(db, 'referrals', fbUser.uid);
      const refDocSnap = await getDoc(refDocRef).catch(() => null);
      if (refDocSnap && refDocSnap.exists() && Number(refDocSnap.data()?.bonusAwardedHours || 0) === 0) {
        batch.update(refDocRef, {
          bonusAwardedHours: 1,
          bonusAwardedAt: serverTimestamp(),
        });
      }
    }
    try {
      await batch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `activationKeys/${rawCode}`);
    }
    const refreshed = await getDoc(userRef);
    const user = mapUserDoc((refreshed.data() || {}) as Record<string, any>, fbUser.uid);
    return jsonResponse({
      ok: true,
      user,
      licenseActive: isLicenseActive(user),
      serverTime: Date.now(),
    });
  }

  // --- Orders (User) ---
  if (pathname === '/api/orders/quote' && method === 'POST') {
    const settings = await loadSettings();
    const quote = calculateQuote(settings, body.durationValue, body.durationUnit);
    return jsonResponse({ ok: true, quote });
  }

  if (pathname === '/api/orders/me' && method === 'GET') {
    const path = 'orders';
    try {
      const q = query(collection(db, path), where('userId', '==', fbUser.uid), limit(50));
      const snap = await getDocs(q);
      const orders = snap.docs
        .map((d) => mapOrderDoc(d.data() as Record<string, any>, d.id))
        .sort((a, b) => b.created_at - a.created_at);
      return jsonResponse({ ok: true, orders, serverTime: Date.now() });
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, path);
    }
  }

  if (pathname === '/api/orders' && method === 'POST') {
    const settings = await loadSettings();
    const methodRaw = String(body.paymentMethod || '').toLowerCase();
    if (!['bkash', 'nagad'].includes(methodRaw)) {
      return jsonResponse({ error: 'Please select bKash or Nagad.' }, 400);
    }
    const rawSender = String(body.senderNumber || '').trim().slice(0, 32);
    const senderNumber = rawSender.length >= 5 ? rawSender : 'TRX-ONLY';
    const trxId = String(body.trxId || '').trim().slice(0, 80);
    if (trxId.length < 3) {
      return jsonResponse({ error: 'Transaction ID (TrxID) is required.' }, 400);
    }
    const quote = calculateQuote(settings, body.durationValue, body.durationUnit);
    const orderId = makeId('ord');
    const orderData = {
      id: orderId,
      userId: fbUser.uid,
      userEmail: (fbUser.email || '').slice(0, 160),
      userName: (fbUser.displayName || fbUser.email?.split('@')[0] || 'User').slice(0, 80),
      planLabel: quote.planLabel.slice(0, 100),
      durationValue: quote.durationValue,
      durationUnit: quote.durationUnit,
      durationHours: quote.durationHours,
      basePrice: quote.basePrice,
      discountPercent: quote.discountPercent,
      discountAmount: quote.discountAmount,
      finalPrice: quote.finalPrice,
      currency: quote.currency.slice(0, 8),
      paymentMethod: methodRaw as PaymentMethod,
      senderNumber,
      trxId,
      status: 'pending',
      adminNote: null,
      generatedKeyId: null,
      generatedKeyCode: null,
      keyPopupSeen: false,
      createdAt: serverTimestamp(),
      reviewedAt: null,
    };
    try {
      await setDoc(doc(db, 'orders', orderId), orderData);
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `orders/${orderId}`);
    }
    let allOrders: PaymentOrderRecord[] = [
      mapOrderDoc({ ...orderData, createdAt: Date.now() }, orderId),
    ];
    try {
      const oq = query(collection(db, 'orders'), where('userId', '==', fbUser.uid), limit(50));
      const oSnap = await getDocs(oq);
      allOrders = oSnap.docs
        .map((d) => mapOrderDoc(d.data() as Record<string, any>, d.id))
        .sort((a, b) => b.created_at - a.created_at);
    } catch {
      // keep newly created order list
    }
    return jsonResponse({
      ok: true,
      order: mapOrderDoc({ ...orderData, createdAt: Date.now() }, orderId),
      orders: allOrders,
      serverTime: Date.now(),
    });
  }

  const popupMatch = pathname.match(/^\/api\/orders\/([^/]+)\/key-popup-seen$/);
  if (popupMatch && method === 'POST') {
    const orderId = decodeURIComponent(popupMatch[1]);
    try {
      await updateDoc(doc(db, 'orders', orderId), { keyPopupSeen: true });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `orders/${orderId}`);
    }
    return jsonResponse({ ok: true });
  }

  // --- Referrals (User) ---
  if (pathname === '/api/referrals/me' && method === 'GET') {
    const userSnap = await getDoc(doc(db, 'users', fbUser.uid));
    const u = mapUserDoc((userSnap.data() || {}) as Record<string, any>, fbUser.uid);
    if (u.referralCode) {
      try {
        const rcSnap = await getDoc(doc(db, 'referralCodes', u.referralCode));
        if (!rcSnap.exists()) {
          await setDoc(doc(db, 'referralCodes', u.referralCode), {
            code: u.referralCode,
            ownerUid: fbUser.uid,
            active: true,
            createdAt: serverTimestamp(),
          });
        }
      } catch {
        // non-fatal
      }
    }
    const summary = await computeReferralSummaryForUser(fbUser.uid, u);
    return jsonResponse({ ok: true, summary, serverTime: Date.now() });
  }

  if (pathname === '/api/referrals/claim-bonus' && method === 'POST') {
    const settings = await loadSettings();
    if (!settings.referralsEnabled) {
      return jsonResponse({ error: 'Referrals are currently disabled.' }, 403);
    }
    const userRef = doc(db, 'users', fbUser.uid);
    const uSnap = await getDoc(userRef);
    const uData = (uSnap.data() || {}) as Record<string, any>;
    const mappedU = mapUserDoc(uData, fbUser.uid);
    const currentSummary = await computeReferralSummaryForUser(fbUser.uid, mappedU);
    const claimableMinutes = currentSummary.bonusAvailable;
    if (claimableMinutes <= 0) {
      return jsonResponse(
        {
          error:
            currentSummary.bonusClaimedTotal >= MAX_REFERRAL_FREE_MINUTES
              ? 'You have already claimed the maximum 10 minutes of free referral time.'
              : 'No free minutes available yet. Refer friends and wait until they activate a key.',
        },
        400
      );
    }
    const now = Date.now();
    const baseMs =
      typeof uData.licenseExpiresAt === 'number' && uData.licenseExpiresAt > now
        ? uData.licenseExpiresAt
        : now;
    const newExpiry = baseMs + claimableMinutes * 60_000;
    const nextClaimed = Math.min(
      MAX_REFERRAL_FREE_MINUTES,
      currentSummary.bonusClaimedTotal + claimableMinutes
    );
    try {
      await updateDoc(userRef, {
        referralBonusAvailable: 0,
        referralBonusClaimed: nextClaimed,
        licenseExpiresAt: newExpiry,
        lastSeenAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `users/${fbUser.uid}`);
    }
    const refreshedSnap = await getDoc(userRef);
    const updatedUser = mapUserDoc((refreshedSnap.data() || uData) as Record<string, any>, fbUser.uid);
    const nextSummary = await computeReferralSummaryForUser(fbUser.uid, updatedUser);
    updatedUser.referralBonusAvailable = nextSummary.bonusAvailable;
    return jsonResponse({
      ok: true,
      user: updatedUser,
      summary: nextSummary,
      claimedMinutes: claimableMinutes,
      expiresAt: newExpiry,
      licenseExpiresAt: newExpiry,
      serverTime: Date.now(),
    });
  }

  // --- Workspace Snapshot ---
  if (pathname === '/api/snapshot' && method === 'GET') {
    const { user } = await ensureUserProfile(fbUser);
    const settings = await loadSettings();
    const admin = await isCurrentUserAdmin(fbUser);

    if (!admin) {
      let orders: PaymentOrderRecord[] = [];
      try {
        const oq = query(collection(db, 'orders'), where('userId', '==', fbUser.uid), limit(50));
        const oSnap = await getDocs(oq);
        orders = oSnap.docs
          .map((d) => mapOrderDoc(d.data() as Record<string, any>, d.id))
          .sort((a, b) => b.created_at - a.created_at);
      } catch {
        orders = [];
      }
      if (settings.referralsEnabled) {
        const refSummary = await computeReferralSummaryForUser(fbUser.uid, user);
        user.referralBonusAvailable = refSummary.bonusAvailable;
        user.referralBonusClaimed = refSummary.bonusClaimedTotal;
      }
      const issuedKeyOrders = orders.filter(
        (o) => o.status === 'approved' && o.generated_key_code && !o.key_popup_seen
      );
      const snapshot: WorkspaceSnapshot = {
        user,
        tabs: [],
        proxies: [],
        userAgentPool: [],
        userAgentPoolCount: 0,
        userAgentPresets: [],
        orders,
        issuedKeyOrders,
        serverTime: Date.now(),
        settings: {
          ...DEFAULT_SETTINGS,
          defaultStartUrl: settings.userPortalUrl,
          userPortalUrl: settings.userPortalUrl,
          pricingPlans: settings.pricingPlans,
          discountTiers: settings.discountTiers,
          paymentNumbers: settings.paymentNumbers,
          contactLinks: settings.contactLinks,
          referralsEnabled: settings.referralsEnabled,
        },
      };
      return jsonResponse(snapshot);
    }

    // Admin snapshot — bounded parallel reads
    const [usersSnap, keysSnap, ordersSnap, referralsSnap, proxiesSnap, uasSnap, logsSnap] =
      await Promise.all([
        getDocs(query(collection(db, 'users'), limit(300))),
        getDocs(query(collection(db, 'activationKeys'), limit(300))),
        getDocs(query(collection(db, 'orders'), limit(300))),
        getDocs(query(collection(db, 'referrals'), limit(300))),
        getDocs(query(collection(db, 'proxies'), limit(500))),
        getDocs(query(collection(db, 'userAgents'), limit(500))),
        getDocs(query(collection(db, 'auditLogs'), orderBy('createdAt', 'desc'), limit(120))).catch(() =>
          getDocs(query(collection(db, 'auditLogs'), limit(120)))
        ),
      ]);

    const usersRaw = usersSnap.docs.map((d) => mapUserDoc(d.data() as Record<string, any>, d.id));
    const userById = new Map(usersRaw.map((u) => [u.id, u]));
    const orders = ordersSnap.docs
      .map((d) => mapOrderDoc(d.data() as Record<string, any>, d.id))
      .sort((a, b) => b.created_at - a.created_at);
    const referredCountMap = new Map<string, number>();
    const qualifiedCountMap = new Map<string, number>();

    const referrals: AdminReferralRecord[] = referralsSnap.docs
      .map((d) => {
        const data = d.data() as Record<string, any>;
        const referrerId = String(data.referrerUserId || '');
        const referredId = String(data.referredUserId || d.id);
        referredCountMap.set(referrerId, (referredCountMap.get(referrerId) || 0) + 1);
        const refUser = userById.get(referrerId);
        const targetUser = userById.get(referredId);
        const userOrders = orders.filter((o) => o.user_id === referredId);
        const approvedCount = userOrders.filter((o) => o.status === 'approved').length;
        const latestOrder = userOrders[0] || null;
        const qualified = Number(data.bonusAwardedHours || 0) > 0 || approvedCount > 0;
        if (qualified) {
          qualifiedCountMap.set(referrerId, (qualifiedCountMap.get(referrerId) || 0) + 1);
        }
        return {
          referredUserId: referredId,
          referredName: targetUser?.name || String(data.referredName || 'User'),
          referredEmail: targetUser?.email || String(data.referredEmail || ''),
          referredDeviceId: targetUser?.deviceId || null,
          referredSignupIp: null,
          referredJoinedAt: tsToMs(data.createdAt),
          referrerUserId: referrerId,
          referrerName: refUser?.name || 'Referrer',
          referrerEmail: refUser?.email || '',
          referrerCode: String(data.referrerCode || ''),
          orderCount: userOrders.length,
          approvedOrderCount: approvedCount,
          latestOrderStatus: latestOrder?.status || null,
          latestKeyCode: latestOrder?.generated_key_code || null,
          bonusAwardedHours: Number(data.bonusAwardedHours || 0),
          bonusAwardedAt: data.bonusAwardedAt ? tsToMs(data.bonusAwardedAt) : null,
        };
      })
      .sort((a, b) => b.referredJoinedAt - a.referredJoinedAt);

    const adminUsers: AdminUserSummary[] = usersRaw
      .map((u) => {
        const qCount = qualifiedCountMap.get(u.id) || 0;
        const claimed = Math.min(MAX_REFERRAL_FREE_MINUTES, Math.max(0, u.referralBonusClaimed || 0));
        const tierMin = getReferralTierMinutes(qCount);
        const avail = Math.min(
          Math.max(0, MAX_REFERRAL_FREE_MINUTES - claimed),
          Math.max(0, tierMin - claimed) + Math.max(0, u.referralBonusAvailable || 0)
        );
        return {
          ...u,
          referralBonusAvailable: avail,
          tabCount: 0,
          liveTabCount: 0,
          licenseActive: isLicenseActive(u),
          referredCount: referredCountMap.get(u.id) || 0,
        };
      })
      .sort((a, b) => b.createdAt - a.createdAt);

    const activationKeys = keysSnap.docs
      .map((d) => mapKeyDoc(d.data() as Record<string, any>, d.id))
      .sort((a, b) => b.created_at - a.created_at);

    const proxies = proxiesSnap.docs
      .map((d) => mapProxyDoc(d.data() as Record<string, any>, d.id))
      .sort((a, b) => b.created_at - a.created_at);

    const userAgentPool = uasSnap.docs
      .map((d) => mapUaDoc(d.data() as Record<string, any>, d.id))
      .sort((a, b) => b.created_at - a.created_at);

    const auditLogs = logsSnap.docs
      .map((d) => mapAuditDoc(d.data() as Record<string, any>, d.id))
      .sort((a, b) => b.created_at - a.created_at);

    const snapshot: WorkspaceSnapshot = {
      user,
      tabs: [],
      proxies,
      userAgentPool,
      userAgentPoolCount: userAgentPool.length,
      userAgentPresets: [],
      settings,
      adminUsers,
      activationKeys,
      orders,
      referrals,
      auditLogs,
      serverTime: Date.now(),
      serverIpInfo: { ip: null, country: null, countryCode: null },
    };
    return jsonResponse(snapshot);
  }

  // --- Admin Authorization Gate ---
  const admin = await isCurrentUserAdmin(fbUser);
  if (!admin) {
    return jsonResponse({ error: 'Admin access required.' }, 403);
  }

  // Admin: Keys (supports Minutes, Hours, Days + strict device lock fields)
  if (pathname === '/api/admin/keys' && method === 'POST') {
    const count = Math.max(1, Math.min(50, Math.floor(Number(body.count) || 1)));
    const unit: PricingDurationUnit =
      body.durationUnit === 'minutes' ? 'minutes' : body.durationUnit === 'hours' ? 'hours' : 'days';
    const rawVal = Math.max(1, Math.min(5256000, Math.floor(Number(body.durationValue || body.durationDays) || 1)));
    const durationMinutes =
      unit === 'minutes' ? rawVal : unit === 'hours' ? rawVal * 60 : rawVal * 1440;
    const durationHours = Math.max(0.01, Math.round((durationMinutes / 60) * 10000) / 10000);
    const durationDays =
      unit === 'days' ? rawVal : Math.max(0, Math.round((durationMinutes / 1440) * 10000) / 10000);
    const note = body.note ? String(body.note).slice(0, 240) : null;

    const batch = writeBatch(db);
    const created: ActivationKeyRecord[] = [];
    for (let i = 0; i < count; i++) {
      const code = makeCode('AG', 3);
      batch.set(doc(db, 'activationKeys', code), {
        id: code,
        code,
        durationDays,
        durationHours,
        durationMinutes,
        durationUnit: unit,
        status: 'unused',
        note,
        createdByUserId: fbUser.uid,
        targetUserId: null,
        targetUserEmail: null,
        orderId: null,
        redeemedByUserId: null,
        redeemedByEmail: null,
        redeemedAt: null,
        expiresAtMs: null,
        boundDeviceId: null,
        boundDeviceFingerprint: null,
        mismatchAttempts: 0,
        lastMismatchAt: null,
        lastSeenAt: null,
        clearCount: 0,
        cookieCopyCount: 0,
        createdAt: serverTimestamp(),
      });
      created.push({
        id: code,
        code,
        duration_days: durationDays,
        duration_hours: durationHours,
        duration_minutes: durationMinutes,
        duration_unit: unit,
        status: 'unused',
        note,
        created_by_user_id: fbUser.uid,
        redeemed_by_user_id: null,
        redeemed_at: null,
        expires_at: null,
        bound_device_id: null,
        bound_device_fingerprint: null,
        mismatch_attempts: 0,
        last_mismatch_at: null,
        last_seen_at: null,
        clear_count: 0,
        cookie_copy_count: 0,
        created_at: Date.now(),
      });
    }
    try {
      await batch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'activationKeys');
    }
    await writeAudit('keys_created', `Generated ${count} key(s) (${rawVal} ${unit})`, 'activationKey');
    return jsonResponse({ ok: true, keys: created });
  }

  const keyResetDeviceMatch = pathname.match(/^\/api\/admin\/keys\/([^/]+)\/reset-device$/);
  if (keyResetDeviceMatch && method === 'POST') {
    const code = decodeURIComponent(keyResetDeviceMatch[1]).toUpperCase();
    try {
      await updateDoc(doc(db, 'activationKeys', code), {
        boundDeviceId: null,
        boundDeviceFingerprint: null,
        mismatchAttempts: 0,
        lastMismatchAt: null,
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `activationKeys/${code}`);
    }
    await writeAudit('key_reset_device', `Reset device lock for key ${code}`, 'activationKey', code);
    return jsonResponse({ ok: true });
  }

  const keyRevokeMatch = pathname.match(/^\/api\/admin\/keys\/([^/]+)\/revoke$/);
  if (keyRevokeMatch && method === 'POST') {
    const code = decodeURIComponent(keyRevokeMatch[1]).toUpperCase();
    try {
      await updateDoc(doc(db, 'activationKeys', code), { status: 'revoked' });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `activationKeys/${code}`);
    }
    await writeAudit('key_revoked', `Revoked key ${code}`, 'activationKey', code);
    return jsonResponse({ ok: true });
  }

  const keyDelMatch = pathname.match(/^\/api\/admin\/keys\/([^/]+)$/);
  if (keyDelMatch && method === 'DELETE') {
    const code = decodeURIComponent(keyDelMatch[1]).toUpperCase();
    try {
      await deleteDoc(doc(db, 'activationKeys', code));
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `activationKeys/${code}`);
    }
    await writeAudit('key_deleted', `Deleted key ${code}`, 'activationKey', code);
    return jsonResponse({ ok: true });
  }

  // Admin: Orders Approve / Reject
  const orderApproveMatch = pathname.match(/^\/api\/admin\/orders\/([^/]+)\/approve$/);
  if (orderApproveMatch && method === 'POST') {
    const orderId = decodeURIComponent(orderApproveMatch[1]);
    const orderRef = doc(db, 'orders', orderId);
    const oSnap = await getDoc(orderRef);
    if (!oSnap.exists()) return jsonResponse({ error: 'Order not found.' }, 404);
    const oData = oSnap.data() as Record<string, any>;
    if (oData.status === 'approved') {
      return jsonResponse({ ok: true, order: mapOrderDoc(oData, orderId) });
    }
    const settings = await loadSettings();
    const keyCode = makeCode('AG', 3);
    const durationHours = Number(oData.durationHours || 24);
    const durationUnit: PricingDurationUnit = oData.durationUnit === 'hours' ? 'hours' : 'days';
    const durationDays =
      durationUnit === 'days'
        ? Number(oData.durationValue || 1)
        : Math.max(0, Math.round((durationHours / 24) * 100) / 100);

    const batch = writeBatch(db);
    batch.set(doc(db, 'activationKeys', keyCode), {
      id: keyCode,
      code: keyCode,
      durationDays,
      durationHours,
      durationUnit,
      status: 'unused',
      note: `Order ${orderId} (${oData.planLabel || ''})`.slice(0, 240),
      createdByUserId: fbUser.uid,
      targetUserId: String(oData.userId || ''),
      targetUserEmail: oData.userEmail ? String(oData.userEmail).slice(0, 160) : null,
      orderId,
      redeemedByUserId: null,
      redeemedByEmail: null,
      redeemedAt: null,
      expiresAtMs: null,
      createdAt: serverTimestamp(),
    });
    batch.update(orderRef, {
      status: 'approved',
      adminNote: body.adminNote ? String(body.adminNote).slice(0, 300) : null,
      generatedKeyId: keyCode,
      generatedKeyCode: keyCode,
      keyPopupSeen: false,
      reviewedAt: serverTimestamp(),
    });

    // Mark referral qualified when referred user's order is approved (tiered 5m/7m/10m max computed per referrer)
    let rewardedReferrerId: string | null = null;
    if (settings.referralsEnabled && oData.userId) {
      const refDocRef = doc(db, 'referrals', String(oData.userId));
      const refSnap = await getDoc(refDocRef).catch(() => null);
      if (refSnap && refSnap.exists()) {
        const rd = refSnap.data() as Record<string, any>;
        if (Number(rd.bonusAwardedHours || 0) === 0 && rd.referrerUserId) {
          batch.update(refDocRef, {
            orderId,
            bonusAwardedHours: 1,
            bonusAwardedAt: serverTimestamp(),
          });
          rewardedReferrerId = String(rd.referrerUserId);
        }
      }
    }

    try {
      await batch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `orders/${orderId}`);
    }
    await writeAudit('order_approved', `Approved order ${orderId}, issued key ${keyCode}`, 'order', orderId);
    return jsonResponse({ ok: true, keyCode, generatedKey: { code: keyCode }, rewardedReferrerId });
  }

  const orderRejectMatch = pathname.match(/^\/api\/admin\/orders\/([^/]+)\/reject$/);
  if (orderRejectMatch && method === 'POST') {
    const orderId = decodeURIComponent(orderRejectMatch[1]);
    try {
      await updateDoc(doc(db, 'orders', orderId), {
        status: 'rejected',
        adminNote: body.adminNote ? String(body.adminNote).slice(0, 300) : null,
        reviewedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `orders/${orderId}`);
    }
    await writeAudit('order_rejected', `Rejected order ${orderId}`, 'order', orderId);
    return jsonResponse({ ok: true });
  }

  // Admin: Users
  const userStatusMatch = pathname.match(/^\/api\/admin\/users\/([^/]+)\/status$/);
  if (userStatusMatch && (method === 'POST' || method === 'PATCH')) {
    const targetId = decodeURIComponent(userStatusMatch[1]);
    const status = String(body.status || 'active');
    if (!['active', 'blocked', 'banned'].includes(status)) {
      return jsonResponse({ error: 'Invalid status.' }, 400);
    }
    const targetRef = doc(db, 'users', targetId);
    const updates: Record<string, any> = { status, lastSeenAt: serverTimestamp() };
    let nextExpiresAt: number | null = null;
    if (status === 'active') {
      const snap = await getDoc(targetRef);
      const data = (snap.exists() ? snap.data() : {}) as Record<string, any>;
      const curExp = typeof data.licenseExpiresAt === 'number' ? data.licenseExpiresAt : null;
      const grantHours = Math.max(1, Math.min(24 * 365, Number(body.grantHours) || 24));
      if (!curExp || curExp <= Date.now() || body.grantHours) {
        nextExpiresAt = Date.now() + grantHours * 3_600_000;
        updates.licenseExpiresAt = nextExpiresAt;
      } else {
        nextExpiresAt = curExp;
      }
      if (body.resetDevice) {
        updates.deviceId = null;
        updates.deviceFingerprint = null;
        updates.mismatchAttempts = 0;
      }
    }
    try {
      await updateDoc(targetRef, updates);
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `users/${targetId}`);
    }
    await writeAudit('user_status', `Set user ${targetId} to ${status}`, 'user', targetId);
    return jsonResponse({ ok: true, status, licenseExpiresAt: nextExpiresAt });
  }

  const userResetDeviceMatch = pathname.match(/^\/api\/admin\/users\/([^/]+)\/reset-device$/);
  if (userResetDeviceMatch && method === 'POST') {
    const targetId = decodeURIComponent(userResetDeviceMatch[1]);
    try {
      await updateDoc(doc(db, 'users', targetId), {
        deviceId: null,
        deviceFingerprint: null,
        mismatchAttempts: 0,
        lastSeenAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `users/${targetId}`);
    }
    await writeAudit('user_reset_device', `Reset device lock for ${targetId}`, 'user', targetId);
    return jsonResponse({ ok: true });
  }

  const userGrantBonusMatch = pathname.match(/^\/api\/admin\/users\/([^/]+)\/grant-bonus$/);
  if (userGrantBonusMatch && method === 'POST') {
    const targetId = decodeURIComponent(userGrantBonusMatch[1]);
    const minutes = Math.max(1, Math.min(MAX_REFERRAL_FREE_MINUTES, Math.floor(Number(body.minutes ?? body.hours) || 5)));
    const targetRef = doc(db, 'users', targetId);
    const tSnap = await getDoc(targetRef);
    if (!tSnap.exists()) return jsonResponse({ error: 'User not found.' }, 404);
    const tData = tSnap.data() as Record<string, any>;
    const claimed = Math.min(MAX_REFERRAL_FREE_MINUTES, Math.max(0, Number(tData.referralBonusClaimed || 0)));
    const remainingCap = Math.max(0, MAX_REFERRAL_FREE_MINUTES - claimed);
    const nextAvail = Math.min(remainingCap, Number(tData.referralBonusAvailable || 0) + minutes);
    try {
      await updateDoc(targetRef, {
        referralBonusAvailable: nextAvail,
        lastSeenAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `users/${targetId}`);
    }
    await writeAudit('grant_bonus', `Granted +${minutes} bonus minute(s) (cap 10m) to ${targetId}`, 'user', targetId);
    return jsonResponse({ ok: true, bonusAvailable: nextAvail });
  }

  const userTabsMatch = pathname.match(/^\/api\/admin\/users\/([^/]+)\/tabs$/);
  if (userTabsMatch && method === 'GET') {
    return jsonResponse({ ok: true, tabs: [] });
  }

  // Admin: Referrals toggle
  if (pathname === '/api/admin/referrals/toggle' && method === 'POST') {
    const enabled = Boolean(body.enabled);
    const current = await loadSettings();
    try {
      await setDoc(
        doc(db, 'settings', 'workspace'),
        toFirestoreSettingsPayload({ ...current, referralsEnabled: enabled }, false)
      );
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'settings/workspace');
    }
    await writeAudit('referrals_toggle', `Set referralsEnabled=${enabled}`, 'settings', 'workspace');
    return jsonResponse({ ok: true, referralsEnabled: enabled });
  }

  // Admin: Site Config & Settings
  if (
    (pathname === '/api/admin/site-config' || pathname === '/api/settings') &&
    method === 'POST'
  ) {
    const current = await loadSettings();
    const wantsBackendUrlWrite = body.backendUrl !== undefined;
    const nextBackendUrl = wantsBackendUrlWrite
      ? typeof body.backendUrl === 'string' && body.backendUrl.trim()
        ? body.backendUrl.trim().replace(/\/+$/, '').slice(0, 500)
        : null
      : current.backendUrl;
    const hasOtherChanges =
      typeof body.defaultStartUrl === 'string' ||
      typeof body.defaultCountry === 'string' ||
      typeof body.userPortalUrl === 'string' ||
      typeof body.autoRotateUaOnRefresh === 'boolean' ||
      typeof body.autoRotateProxyOnRefresh === 'boolean' ||
      typeof body.autoAssignProxy === 'boolean' ||
      typeof body.referralsEnabled === 'boolean' ||
      Array.isArray(body.pricingPlans) ||
      Array.isArray(body.discountTiers) ||
      Boolean(body.paymentNumbers) ||
      Boolean(body.contactLinks);
    const merged: WorkspaceSettings = {
      ...current,
      ...(typeof body.defaultStartUrl === 'string' ? { defaultStartUrl: body.defaultStartUrl.slice(0, 500) } : {}),
      ...(typeof body.defaultCountry === 'string' ? { defaultCountry: body.defaultCountry.slice(0, 16) } : {}),
      ...(typeof body.userPortalUrl === 'string' ? { userPortalUrl: body.userPortalUrl.slice(0, 500) } : {}),
      ...(typeof body.autoRotateUaOnRefresh === 'boolean' ? { autoRotateUaOnRefresh: body.autoRotateUaOnRefresh } : {}),
      ...(typeof body.autoRotateProxyOnRefresh === 'boolean' ? { autoRotateProxyOnRefresh: body.autoRotateProxyOnRefresh } : {}),
      ...(typeof body.autoAssignProxy === 'boolean' ? { autoAssignProxy: body.autoAssignProxy } : {}),
      ...(typeof body.referralsEnabled === 'boolean' ? { referralsEnabled: body.referralsEnabled } : {}),
      ...(wantsBackendUrlWrite ? { backendUrl: nextBackendUrl } : {}),
      ...(Array.isArray(body.pricingPlans) ? { pricingPlans: body.pricingPlans.slice(0, 20) } : {}),
      ...(Array.isArray(body.discountTiers) ? { discountTiers: body.discountTiers.slice(0, 20) } : {}),
      ...(body.paymentNumbers ? { paymentNumbers: sanitizePaymentNumbersStrict(body.paymentNumbers) } : {}),
      ...(body.contactLinks ? { contactLinks: sanitizeContactLinksStrict(body.contactLinks) } : {}),
    };

    let syncedToCloud = true;
    let warning: string | undefined;
    try {
      await setDoc(
        doc(db, 'settings', 'workspace'),
        toFirestoreSettingsPayload(merged, wantsBackendUrlWrite)
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (wantsBackendUrlWrite && /permission|insufficient/i.test(msg)) {
        // Active Firebase project rules (e.g. new-ns-coin) may not have backendUrl in hasOnly yet.
        syncedToCloud = false;
        warning = `Saved locally for this browser. To sync this server URL automatically to all users, add "backendUrl" to firestore.rules in Firebase project "${FIREBASE_PROJECT_ID}" and publish.`;
        if (hasOtherChanges) {
          try {
            await setDoc(
              doc(db, 'settings', 'workspace'),
              toFirestoreSettingsPayload(merged, false)
            );
          } catch (retryErr) {
            handleFirestoreError(retryErr, OperationType.WRITE, 'settings/workspace');
          }
        }
      } else {
        handleFirestoreError(err, OperationType.WRITE, 'settings/workspace');
      }
    }
    if (syncedToCloud) {
      await writeAudit('settings_updated', 'Updated workspace settings', 'settings', 'workspace');
    }
    return jsonResponse({ ok: true, settings: merged, syncedToCloud, ...(warning ? { warning } : {}) });
  }

  if (pathname === '/api/admin/global-proxy' && method === 'POST') {
    const current = await loadSettings();
    const proxyUrl = body.proxyUrl ? String(body.proxyUrl).trim().slice(0, 500) : null;
    try {
      await setDoc(
        doc(db, 'settings', 'workspace'),
        toFirestoreSettingsPayload({ ...current, globalProxyUrl: proxyUrl }, false)
      );
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'settings/workspace');
    }
    return jsonResponse({ ok: true, globalProxyUrl: proxyUrl });
  }

  // Admin: Backup Export / Import
  if (pathname === '/api/admin/backup/export' && method === 'GET') {
    const [usersSnap, keysSnap, ordersSnap, referralsSnap, proxiesSnap, uasSnap, logsSnap, settingsSnap] =
      await Promise.all([
        getDocs(query(collection(db, 'users'), limit(1000))),
        getDocs(query(collection(db, 'activationKeys'), limit(1000))),
        getDocs(query(collection(db, 'orders'), limit(1000))),
        getDocs(query(collection(db, 'referrals'), limit(1000))),
        getDocs(query(collection(db, 'proxies'), limit(1000))),
        getDocs(query(collection(db, 'userAgents'), limit(1000))),
        getDocs(query(collection(db, 'auditLogs'), limit(500))),
        getDoc(doc(db, 'settings', 'workspace')),
      ]);
    const dump = {
      app: 'auragrid',
      source: 'firestore',
      version: 3,
      exportedAt: Date.now(),
      tables: {
        users: usersSnap.docs.map((d) => d.data()),
        activation_keys: keysSnap.docs.map((d) => d.data()),
        orders: ordersSnap.docs.map((d) => d.data()),
        referrals: referralsSnap.docs.map((d) => d.data()),
        proxy_pool: proxiesSnap.docs.map((d) => d.data()),
        user_agent_pool: uasSnap.docs.map((d) => d.data()),
        audit_logs: logsSnap.docs.map((d) => d.data()),
        app_settings: settingsSnap.exists() ? [settingsSnap.data()] : [],
      },
    };
    await writeAudit('db_backup_export', 'Exported Firestore JSON backup');
    return new Response(JSON.stringify(dump, null, 2), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  if (pathname === '/api/admin/backup/import' && method === 'POST') {
    const tables = body?.tables || {};
    let total = 0;
    const batch = writeBatch(db);
    if (Array.isArray(tables.activation_keys)) {
      for (const k of tables.activation_keys.slice(0, 100)) {
        const code = String(k.code || k.id || '').toUpperCase();
        if (!/^[A-Z0-9_-]{4,64}$/.test(code)) continue;
        batch.set(doc(db, 'activationKeys', code), {
          id: code,
          code,
          durationDays: Number(k.durationDays ?? k.duration_days ?? 1),
          durationHours: Number(k.durationHours ?? k.duration_hours ?? 24),
          durationUnit: k.durationUnit === 'hours' || k.duration_unit === 'hours' ? 'hours' : 'days',
          status: ['unused', 'redeemed', 'revoked'].includes(k.status) ? k.status : 'unused',
          note: k.note ? String(k.note).slice(0, 240) : null,
          createdAt: serverTimestamp(),
        }, { merge: true });
        total++;
      }
    }
    if (total > 0) await batch.commit();
    await writeAudit('db_backup_import', `Imported ${total} records from backup`);
    return jsonResponse({ ok: true, summary: { restored: { records: total } } });
  }

  // Admin: Proxies
  if (pathname === '/api/proxies/bulk' && method === 'POST') {
    const rawLines = String(body.proxies || body.text || '')
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean)
      .slice(0, 200);
    const defaultProto = String(body.protocol || 'http').toLowerCase();
    const batch = writeBatch(db);
    let added = 0;
    for (const line of rawLines) {
      const p = parseProxyLine(line, defaultProto);
      if (!p) continue;
      const id = makeId('prx');
      batch.set(doc(db, 'proxies', id), {
        id,
        rawUrl: p.rawUrl,
        protocol: p.protocol,
        host: p.host,
        port: p.port,
        username: p.username,
        label: body.label ? String(body.label).slice(0, 120) : null,
        lastIp: null,
        lastCountry: body.country ? String(body.country).slice(0, 80) : null,
        countryCode: body.countryCode ? String(body.countryCode).slice(0, 8) : null,
        status: 'ready',
        httpsVerified: 0,
        assignedCount: 0,
        createdAt: serverTimestamp(),
      });
      added++;
    }
    if (added > 0) await batch.commit();
    return jsonResponse({ ok: true, added });
  }

  if (pathname === '/api/proxies/sync-github' && method === 'POST') {
    const source = String(body.source || 'iplocate').toLowerCase();
    const protocol = String(body.protocol || 'all').toLowerCase();
    const country = String(body.country || 'ALL').toUpperCase();
    const url =
      source === 'monosans'
        ? 'https://raw.githubusercontent.com/monosans/proxy-list/main/proxies/all.txt'
        : source === 'thespeedx'
          ? 'https://raw.githubusercontent.com/TheSpeedX/PROXY-List/master/http.txt'
          : country !== 'ALL' && /^[A-Z]{2}$/.test(country)
            ? `https://raw.githubusercontent.com/iplocate/free-proxy-list/main/countries/${country}/proxies.txt`
            : ['http', 'https', 'socks4', 'socks5'].includes(protocol)
              ? `https://raw.githubusercontent.com/iplocate/free-proxy-list/main/protocols/${protocol}.txt`
              : 'https://raw.githubusercontent.com/iplocate/free-proxy-list/main/all-proxies.txt';
    try {
      const ghRes = await fetch(url);
      if (!ghRes.ok) {
        return jsonResponse({ error: `GitHub list returned HTTP ${ghRes.status}.` }, 502);
      }
      const text = await ghRes.text();
      const lines = text.split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith('#')).slice(0, 100);
      const batch = writeBatch(db);
      let added = 0;
      for (const line of lines) {
        const p = parseProxyLine(line, ['http', 'https', 'socks4', 'socks5'].includes(protocol) ? protocol : 'http');
        if (!p) continue;
        const id = makeId('prx');
        batch.set(doc(db, 'proxies', id), {
          id,
          rawUrl: p.rawUrl,
          protocol: p.protocol,
          host: p.host,
          port: p.port,
          username: p.username,
          label: source,
          lastIp: null,
          lastCountry: country !== 'ALL' ? country : null,
          countryCode: country !== 'ALL' && /^[A-Z]{2}$/.test(country) ? country : null,
          status: 'ready',
          httpsVerified: 0,
          assignedCount: 0,
          createdAt: serverTimestamp(),
        });
        added++;
      }
      if (added > 0) await batch.commit();
      return jsonResponse({ ok: true, added, scanned: lines.length, source });
    } catch {
      return jsonResponse({ error: 'Unable to fetch proxy list from GitHub.' }, 502);
    }
  }

  if (pathname === '/api/proxies/errors' && method === 'DELETE') {
    const snap = await getDocs(query(collection(db, 'proxies'), where('status', '==', 'error'), limit(200)));
    const batch = writeBatch(db);
    for (const d of snap.docs) batch.delete(d.ref);
    if (!snap.empty) await batch.commit();
    return jsonResponse({ ok: true, removed: snap.size });
  }

  if (pathname === '/api/proxies' && method === 'DELETE') {
    const snap = await getDocs(query(collection(db, 'proxies'), limit(300)));
    const batch = writeBatch(db);
    for (const d of snap.docs) batch.delete(d.ref);
    if (!snap.empty) await batch.commit();
    return jsonResponse({ ok: true });
  }

  const proxyIdMatch = pathname.match(/^\/api\/proxies\/([^/]+)$/);
  if (proxyIdMatch) {
    const id = decodeURIComponent(proxyIdMatch[1]);
    if (method === 'DELETE') {
      await deleteDoc(doc(db, 'proxies', id));
      return jsonResponse({ ok: true });
    }
    if (method === 'PATCH') {
      await updateDoc(doc(db, 'proxies', id), {
        ...(typeof body.countryCode === 'string' ? { countryCode: body.countryCode.slice(0, 8) } : {}),
        ...(typeof body.lastCountry === 'string' ? { lastCountry: body.lastCountry.slice(0, 80) } : {}),
        ...(typeof body.label === 'string' ? { label: body.label.slice(0, 120) } : {}),
      });
      return jsonResponse({ ok: true });
    }
  }

  // Admin: User-Agent Pool
  if (pathname === '/api/user-agents/bulk' && method === 'POST') {
    const lines = String(body.userAgents || body.text || '')
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l.length >= 5)
      .slice(0, 200);
    const batch = writeBatch(db);
    let added = 0;
    for (const ua of lines) {
      const id = makeId('ua');
      const isIphone = /iPhone|iPad/i.test(ua);
      const isAndroid = /Android/i.test(ua);
      const isFirefox = /Firefox/i.test(ua);
      const isSamsung = /SamsungBrowser/i.test(ua);
      const category = isSamsung ? 'Samsung' : isIphone ? 'iPhone' : isFirefox ? 'Firefox' : isAndroid ? 'Android' : 'Desktop';
      batch.set(doc(db, 'userAgents', id), {
        id,
        userAgent: ua.slice(0, 500),
        shortUa: ua.slice(0, 80),
        platform: isIphone ? 'iOS' : isAndroid ? 'Android' : 'Desktop',
        category,
        status: 'ready',
        assignedCount: 0,
        createdAt: serverTimestamp(),
      });
      added++;
    }
    if (added > 0) await batch.commit();
    return jsonResponse({ ok: true, added });
  }

  if (pathname === '/api/user-agents/pool' && method === 'DELETE') {
    const snap = await getDocs(query(collection(db, 'userAgents'), limit(300)));
    const batch = writeBatch(db);
    for (const d of snap.docs) batch.delete(d.ref);
    if (!snap.empty) await batch.commit();
    return jsonResponse({ ok: true });
  }

  const uaIdMatch = pathname.match(/^\/api\/user-agents\/pool\/([^/]+)$/);
  if (uaIdMatch && method === 'DELETE') {
    const id = decodeURIComponent(uaIdMatch[1]);
    await deleteDoc(doc(db, 'userAgents', id));
    return jsonResponse({ ok: true });
  }

  return jsonResponse({ error: 'Not found.' }, 404);
}
