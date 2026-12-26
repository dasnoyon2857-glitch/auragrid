import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Bell,
  BellOff,
  Check,
  Cookie,
  Copy,
  Eraser,
  Eye,
  Fingerprint,
  Globe,
  Grid2x2,
  Layers,
  LayoutPanelLeft,
  LogOut,
  Moon,
  PauseCircle,
  Plus,
  RefreshCw,
  Settings,
  Shield,
  ShieldCheck,
  Square,
  Sun,
  X,
} from 'lucide-react';
import { collection, limit, onSnapshot, query, where } from 'firebase/firestore';
import type {
  AuthUser,
  BrowserFileChooserPayload,
  BrowserTabRecord,
  PaymentOrderRecord,
  UserAgentCategory,
  WorkspaceSnapshot,
} from '../shared/types.ts';
import { AdminPanelView, type AdminTab } from './components/AdminPanelView.tsx';
import { BrowserViewport } from './components/BrowserViewport.tsx';
import { IssuedKeyPopup } from './components/IssuedKeyPopup.tsx';
import { LicenseScreen } from './components/LicenseScreen.tsx';
import { LoginScreen } from './components/LoginScreen.tsx';
import { OrderAndReferralModal } from './components/OrderAndReferralModal.tsx';
import { ProxyPoolView } from './components/ProxyPoolView.tsx';
import { SettingsModal } from './components/SettingsModal.tsx';
import { TelegramJoinModal } from './components/TelegramJoinModal.tsx';
import { UserAgentPoolView } from './components/UserAgentPoolView.tsx';
import { UserPortalView } from './components/UserPortalView.tsx';
import {
  apiFetch,
  buildWsUrl,
  clearStoredToken,
  detectExpressBackend,
  getApiBase,
  getStoredToken,
  getSyncedNow,
  isExpressBackendKnownOffline,
  setApiBaseOverride,
  setApiLicenseExpiresAt,
  setApiUserStatus,
  syncServerTime,
} from './lib/api.ts';
import { COUNTRY_OPTIONS } from './lib/countries.ts';
import { db, testConnection } from './lib/firebase.ts';

type AppView = 'admin' | 'user-preview' | 'workspace' | 'proxies' | 'user-agents';
type LayoutMode = 'single' | 'grid2';

const TARGET_PRESETS = [
  { label: 'IP & Country', url: 'https://browserleaks.com/ip' },
  { label: 'HTTP Headers', url: 'https://httpbin.org/headers' },
];

const UA_CATEGORIES: Array<UserAgentCategory | 'Random'> = [
  'Random',
  'Android',
  'Samsung',
  'Firefox',
  'iPhone',
  'Desktop',
];

const UA_GROUP_ORDER: UserAgentCategory[] = ['Android', 'Samsung', 'Firefox', 'iPhone', 'Desktop'];

export function App() {
  const [dark, setDark] = useState<boolean>(() => {
    const saved =
      localStorage.getItem('auragrid_theme') ||
      localStorage.getItem('tabforge_theme');
    return saved ? saved === 'dark' : false;
  });

  const [authChecked, setAuthChecked] = useState(false);
  const [currentUser, setCurrentUser] = useState<AuthUser | null>(null);
  const [needsAdminSetup, setNeedsAdminSetup] = useState(false);
  const [licenseTick, setLicenseTick] = useState(getSyncedNow());
  const [gateNotice, setGateNotice] = useState<{ code?: string; message: string } | null>(null);
  const [gateExpired, setGateExpired] = useState(false);
  const [showTelegramJoin, setShowTelegramJoin] = useState(false);
  const [orderModalTab, setOrderModalTab] = useState<'order' | 'history' | 'referral' | null>(null);
  const [dismissedPopupIds, setDismissedPopupIds] = useState<Record<string, boolean>>({});

  const [snapshot, setSnapshot] = useState<WorkspaceSnapshot | null>(null);
  const [liveTabs, setLiveTabs] = useState<BrowserTabRecord[]>([]);
  const [notifPermission, setNotifPermission] = useState<NotificationPermission>(() =>
    typeof window !== 'undefined' && 'Notification' in window ? Notification.permission : 'denied'
  );
  const [frames, setFrames] = useState<Record<string, string>>({});
  const [fileChoosers, setFileChoosers] = useState<Record<string, BrowserFileChooserPayload | null>>({});

  const [activeView, setActiveView] = useState<AppView>('workspace');
  const [layoutMode, setLayoutMode] = useState<LayoutMode>('grid2');
  const [activeTabId, setActiveTabId] = useState<string | null>(null);
  const [expandedTabId, setExpandedTabId] = useState<string | null>(null);

  const [showInspector, setShowInspector] = useState(true);
  const [showSettings, setShowSettings] = useState(false);
  const [bannerError, setBannerError] = useState<string | null>(null);
  const [requestedAdminTab, setRequestedAdminTab] = useState<AdminTab | null>(null);
  const [prefilledKey, setPrefilledKey] = useState<string>(() => {
    try {
      const k = new URLSearchParams(window.location.search).get('key') || '';
      return k.trim().toUpperCase();
    } catch {
      return '';
    }
  });
  const [publicConfig, setPublicConfig] = useState<{
    pricingPlans: WorkspaceSnapshot['settings']['pricingPlans'];
    discountTiers: WorkspaceSnapshot['settings']['discountTiers'];
    paymentNumbers?: WorkspaceSnapshot['settings']['paymentNumbers'];
    contactLinks?: WorkspaceSnapshot['settings']['contactLinks'];
    referralsEnabled?: boolean;
  }>({ pricingPlans: [], discountTiers: [], referralsEnabled: true });
  const [orderAlertToast, setOrderAlertToast] = useState<{
    orderId: string;
    userName: string;
    planLabel: string;
    finalPrice: number;
    currency: string;
    paymentMethod: string;
    trxId: string;
  } | null>(null);
  const [newOrderBadge, setNewOrderBadge] = useState(0);

  const [targetUrlDraft, setTargetUrlDraft] = useState('https://www.instagram.com/');
  const [newTabCategory, setNewTabCategory] = useState<UserAgentCategory | 'Random'>('Android');
  const [newTabCountry, setNewTabCountry] = useState<string>('RANDOM');
  const [creatingTabs, setCreatingTabs] = useState(false);

  // Admin Active Tab Inspector drafts
  const [sidebarUaDraft, setSidebarUaDraft] = useState('');
  const [sidebarProxyDraft, setSidebarProxyDraft] = useState('');
  const [applyingSidebarUa, setApplyingSidebarUa] = useState(false);
  const [applyingSidebarProxy, setApplyingSidebarProxy] = useState(false);
  const [checkingSidebarIp, setCheckingSidebarIp] = useState(false);
  const [clearingSidebar, setClearingSidebar] = useState(false);
  const [copyingCookiesSidebar, setCopyingCookiesSidebar] = useState(false);
  const [copiedCookiesLabel, setCopiedCookiesLabel] = useState<string | null>(null);
  const [copiedUaSidebar, setCopiedUaSidebar] = useState(false);

  const wsRef = useRef<WebSocket | null>(null);
  const wsConnectedRef = useRef(false);
  const lastSnapshotFetchRef = useRef(0);
  const settingsLoadedRef = useRef(false);
  const seenPendingOrderIdsRef = useRef<Set<string>>(new Set());
  const pendingListenerInitRef = useRef(false);
  const seenApprovedKeyIdsRef = useRef<Set<string>>(new Set());
  const approvedListenerInitRef = useRef(false);
  const ensureTwoTabsInFlightRef = useRef<Promise<void> | null>(null);

  const playOrderChime = useCallback(() => {
    try {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      const actx = new AudioCtx();
      const osc = actx.createOscillator();
      const gain = actx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(660, actx.currentTime);
      osc.frequency.setValueAtTime(880, actx.currentTime + 0.14);
      gain.gain.setValueAtTime(0.1, actx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, actx.currentTime + 0.4);
      osc.connect(gain);
      gain.connect(actx.destination);
      osc.start();
      osc.stop(actx.currentTime + 0.42);
    } catch {
      // ignore autoplay restrictions
    }
  }, []);

  const requestNotificationPermission = useCallback(async () => {
    if (typeof window === 'undefined' || !('Notification' in window)) return;
    try {
      const perm = await Notification.requestPermission();
      setNotifPermission(perm);
      if (perm === 'granted') {
        try {
          new Notification('AuraGrid Order Alerts Active', {
            body: 'নতুন অর্ডার আসলে সাথে সাথে নোটিফিকেশন পাবেন।',
          });
        } catch {
          // ignore mobile browser Notification constructor restriction
        }
      }
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', dark);
    localStorage.setItem('auragrid_theme', dark ? 'dark' : 'light');
  }, [dark]);

  // Keep API client license expiration & status headers synced with Firebase user state
  useEffect(() => {
    setApiLicenseExpiresAt(currentUser?.licenseExpiresAt ?? null);
    setApiUserStatus(currentUser?.status ?? null);
  }, [currentUser?.licenseExpiresAt, currentUser?.status]);

  // Live 1-second check synced to server clock only while a user license countdown is active
  useEffect(() => {
    if (currentUser?.role !== 'user' || !currentUser.licenseExpiresAt) return;
    if (currentUser.licenseExpiresAt <= getSyncedNow()) return;
    const t = window.setInterval(() => setLicenseTick(getSyncedNow()), 1000);
    return () => clearInterval(t);
  }, [currentUser?.id, currentUser?.role, currentUser?.licenseExpiresAt]);

  const checkAuth = useCallback(async () => {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 9000);
    try {
      const res = await apiFetch('/api/auth/me', { signal: controller.signal });
      const contentType = res.headers.get('content-type') || '';
      if (contentType.includes('application/json')) {
        const data = await res.json();
        syncServerTime(data.serverTime);
        setNeedsAdminSetup(Boolean(data.needsAdminSetup));
        if (data.authenticated && data.user) {
          const authUser = data.user as AuthUser;
          setApiLicenseExpiresAt(authUser.licenseExpiresAt ?? null);
          setApiUserStatus(authUser.status ?? null);
          setCurrentUser(authUser);
          if (authUser.role === 'admin') {
            setActiveView('admin');
          }
          setGateNotice(null);
          setGateExpired(
            Boolean(authUser.licenseExpiresAt && authUser.licenseExpiresAt <= getSyncedNow())
          );
          return;
        }
        if (data.error) {
          setGateNotice({ code: data.code, message: String(data.error) });
        }
      }
      setCurrentUser(null);
    } catch {
      setCurrentUser(null);
    } finally {
      window.clearTimeout(timer);
      setAuthChecked(true);
    }
  }, []);

  useEffect(() => {
    testConnection().catch(() => null);
    checkAuth();
    apiFetch('/api/public/config')
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (!d) return;
        setPublicConfig({
          pricingPlans: Array.isArray(d.pricingPlans) ? d.pricingPlans : [],
          discountTiers: Array.isArray(d.discountTiers) ? d.discountTiers : [],
          paymentNumbers: d.paymentNumbers,
          contactLinks: d.contactLinks,
          referralsEnabled: d.referralsEnabled !== false,
        });
        if (typeof d.backendUrl === 'string' && d.backendUrl.trim()) {
          const changed = setApiBaseOverride(d.backendUrl);
          if (changed) detectExpressBackend(true).catch(() => null);
        }
      })
      .catch(() => null);
  }, [checkAuth]);

  const isLicenseActive = useMemo(() => {
    if (!currentUser) return false;
    if (currentUser.role === 'admin') return true;
    if (currentUser.status !== 'active') return false;
    return Boolean(currentUser.licenseExpiresAt && currentUser.licenseExpiresAt > licenseTick);
  }, [currentUser, licenseTick]);

  const fetchLiveTabs = useCallback(async () => {
    try {
      const res = await apiFetch('/api/tabs');
      if (!res.ok) return;
      const data = (await res.json().catch(() => null)) as { ok?: boolean; tabs?: BrowserTabRecord[] } | null;
      if (data?.ok && Array.isArray(data.tabs)) {
        setLiveTabs(data.tabs);
      }
    } catch {
      // ignore transient Playwright backend error
    }
  }, []);

  const fetchSnapshot = useCallback(async (force = false) => {
    const now = Date.now();
    if (!force && now - lastSnapshotFetchRef.current < 800) return;
    lastSnapshotFetchRef.current = now;
    try {
      const res = await apiFetch('/api/snapshot');
      if (res.status === 401 || res.status === 403) {
        if (res.status === 401) {
          clearStoredToken();
          setCurrentUser(null);
        }
        return;
      }
      if (res.ok) {
        const data = (await res.json()) as WorkspaceSnapshot;
        if (data.serverTime) syncServerTime(data.serverTime);
        setSnapshot(data);
        if (data.user) {
          setApiLicenseExpiresAt(data.user.licenseExpiresAt ?? null);
          setApiUserStatus(data.user.status ?? null);
          setCurrentUser(data.user);
        }
        if (data.settings) {
          setPublicConfig({
            pricingPlans: Array.isArray(data.settings.pricingPlans) ? data.settings.pricingPlans : [],
            discountTiers: Array.isArray(data.settings.discountTiers) ? data.settings.discountTiers : [],
            paymentNumbers: data.settings.paymentNumbers,
            contactLinks: data.settings.contactLinks,
            referralsEnabled: data.settings.referralsEnabled !== false,
          });
          if (typeof data.settings.backendUrl === 'string' && data.settings.backendUrl.trim()) {
            const changed = setApiBaseOverride(data.settings.backendUrl);
            if (changed) {
              await detectExpressBackend(true).catch(() => false);
            }
          }
          if (!settingsLoadedRef.current) {
            settingsLoadedRef.current = true;
            if (data.settings.defaultStartUrl) {
              setTargetUrlDraft(data.settings.defaultStartUrl);
            }
            if (data.settings.defaultCountry) {
              setNewTabCountry(data.settings.defaultCountry);
            }
          }
        }
        fetchLiveTabs();
      }
    } catch {
      // ignore transient error
    }
  }, [fetchLiveTabs]);

  const prevLicenseActiveRef = useRef<boolean>(false);
  useEffect(() => {
    if (currentUser?.role === 'user' && prevLicenseActiveRef.current && !isLicenseActive) {
      setGateExpired(true);
      setLiveTabs([]);
      setFrames({});
      setExpandedTabId(null);
    }
    prevLicenseActiveRef.current = isLicenseActive;
  }, [currentUser?.role, isLicenseActive]);

  // Periodic Firebase snapshot refresh when live WebSocket is unavailable (e.g. Netlify)
  useEffect(() => {
    if (!currentUser) return;
    const timer = window.setInterval(() => {
      if (!document.hidden && !wsConnectedRef.current) {
        fetchSnapshot(false);
      }
    }, 25_000);
    return () => window.clearInterval(timer);
  }, [currentUser?.id, fetchSnapshot]);

  // Real-time Firestore listener for Admin (new orders) & User (approved order -> key popup)
  useEffect(() => {
    if (!currentUser?.id) return;
    if (currentUser.role === 'admin') {
      pendingListenerInitRef.current = false;
      seenPendingOrderIdsRef.current = new Set();
      const q = query(collection(db, 'orders'), where('status', '==', 'pending'), limit(30));
      const unsubscribe = onSnapshot(
        q,
        (snap) => {
          const isInitial = !pendingListenerInitRef.current;
          pendingListenerInitRef.current = true;
          let newestDoc: { id: string; data: Record<string, unknown> } | null = null;
          let newlyAddedCount = 0;

          snap.forEach((docSnap) => {
            if (!seenPendingOrderIdsRef.current.has(docSnap.id)) {
              seenPendingOrderIdsRef.current.add(docSnap.id);
              if (!isInitial) {
                newlyAddedCount += 1;
                newestDoc = { id: docSnap.id, data: docSnap.data() as Record<string, unknown> };
              }
            }
          });

          if (!isInitial && newlyAddedCount > 0 && newestDoc) {
            const payload = (newestDoc as { id: string; data: Record<string, unknown> }).data;
            const userName = String(payload.userName || payload.userEmail || 'User');
            const planLabel = String(payload.planLabel || 'Plan');
            const finalPrice = Number(payload.finalPrice || 0);
            const currency = String(payload.currency || '৳');
            const paymentMethod = String(payload.paymentMethod || 'bkash').toUpperCase();
            const trxId = String(payload.trxId || '');

            setNewOrderBadge((c) => c + newlyAddedCount);
            setOrderAlertToast({
              orderId: (newestDoc as { id: string; data: Record<string, unknown> }).id,
              userName,
              planLabel,
              finalPrice,
              currency,
              paymentMethod,
              trxId,
            });
            playOrderChime();
            if (typeof window !== 'undefined' && 'Notification' in window && Notification.permission === 'granted') {
              try {
                new Notification(`নতুন অর্ডার (${snap.size} জন পেন্ডিং)!`, {
                  body: `${userName} - ${planLabel} (${currency}${finalPrice} ${paymentMethod}, TrxID: ${trxId})`,
                });
              } catch {
                // ignore
              }
            }
            fetchSnapshot(true);
          } else if (isInitial && snap.size > 0) {
            fetchSnapshot(true);
          }
        },
        () => {
          // ignore transient Firestore listener errors
        }
      );
      return () => unsubscribe();
    }

    // Regular user: watch own orders for instant IssuedKeyPopup upon admin approval
    approvedListenerInitRef.current = false;
    seenApprovedKeyIdsRef.current = new Set();
    const userQ = query(collection(db, 'orders'), where('userId', '==', currentUser.id), limit(20));
    const unsubscribe = onSnapshot(
      userQ,
      (snap) => {
        const isInitial = !approvedListenerInitRef.current;
        approvedListenerInitRef.current = true;
        let shouldRefresh = false;

        snap.forEach((docSnap) => {
          const d = docSnap.data() as Record<string, unknown>;
          const approvedWithKey =
            d.status === 'approved' && Boolean(d.generatedKeyCode) && !d.keyPopupSeen;
          if (approvedWithKey && !seenApprovedKeyIdsRef.current.has(docSnap.id)) {
            seenApprovedKeyIdsRef.current.add(docSnap.id);
            if (!isInitial) shouldRefresh = true;
          }
        });

        if (shouldRefresh) {
          fetchSnapshot(true);
        }
      },
      () => {
        // ignore transient Firestore listener errors
      }
    );
    return () => unsubscribe();
  }, [currentUser?.id, currentUser?.role, fetchSnapshot, playOrderChime]);

  useEffect(() => {
    if (!currentUser) return;
    fetchSnapshot(true);
    if (isLicenseActive) {
      fetchLiveTabs();
    }

    // Skip Express WebSocket when running purely in Firebase Auth mode (prevents stale Express cookies from hijacking role or reconnecting in a loop)
    if (!getStoredToken() && !getApiBase()) {
      return;
    }

    // Skip WebSocket streaming when hosted on static Netlify without a separate Playwright backend URL
    const isStaticNetlify =
      !getApiBase() &&
      typeof window !== 'undefined' &&
      /\.netlify\.app$/i.test(window.location.hostname);
    if (isStaticNetlify) {
      return;
    }

    let stopped = false;
    let reconnectTimer: number | null = null;
    let attempt = 0;

    const connect = () => {
      if (stopped) return;
      const ws = new WebSocket(buildWsUrl(getStoredToken()));
      wsRef.current = ws;

      ws.onopen = () => {
        attempt = 0;
        wsConnectedRef.current = true;
      };

      ws.onmessage = (evt) => {
        try {
          const msg = JSON.parse(evt.data) as { type: string; payload: any };
          if (msg.type === 'snapshot:init') {
            const snap = msg.payload as WorkspaceSnapshot;
            if (snap.serverTime) syncServerTime(snap.serverTime);
            if (!snap.user || snap.user.id === currentUser?.id) {
              setSnapshot(snap);
            }
          } else if (msg.type === 'snapshot:update') {
            fetchSnapshot(false);
          } else if (msg.type === 'order:new' && currentUser?.role === 'admin') {
            setNewOrderBadge((c) => c + 1);
            setOrderAlertToast({
              orderId: String(msg.payload?.orderId || ''),
              userName: String(msg.payload?.userName || 'User'),
              planLabel: String(msg.payload?.planLabel || 'Plan'),
              finalPrice: Number(msg.payload?.finalPrice || 0),
              currency: String(msg.payload?.currency || '৳'),
              paymentMethod: String(msg.payload?.paymentMethod || 'bkash').toUpperCase(),
              trxId: String(msg.payload?.trxId || ''),
            });
            try {
              const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
              if (AudioCtx) {
                const actx = new AudioCtx();
                const osc = actx.createOscillator();
                const gain = actx.createGain();
                osc.type = 'sine';
                osc.frequency.setValueAtTime(660, actx.currentTime);
                osc.frequency.setValueAtTime(880, actx.currentTime + 0.12);
                gain.gain.setValueAtTime(0.08, actx.currentTime);
                gain.gain.exponentialRampToValueAtTime(0.001, actx.currentTime + 0.35);
                osc.connect(gain);
                gain.connect(actx.destination);
                osc.start();
                osc.stop(actx.currentTime + 0.36);
              }
            } catch {
              // ignore autoplay restrictions
            }
            fetchSnapshot(true);
          } else if (msg.type === 'key:issued') {
            fetchSnapshot(true);
          } else if (msg.type === 'browser:frame' && msg.payload?.id && msg.payload?.data) {
            setFrames((prev) => ({ ...prev, [msg.payload.id]: msg.payload.data }));
            if (msg.payload.url) {
              setLiveTabs((prev) =>
                prev.map((t) =>
                  t.id === msg.payload.id ? { ...t, url: msg.payload.url, alive: true } : t
                )
              );
              setSnapshot((prev) => {
                if (!prev) return prev;
                return {
                  ...prev,
                  tabs: prev.tabs.map((t) =>
                    t.id === msg.payload.id ? { ...t, url: msg.payload.url, alive: true } : t
                  ),
                };
              });
            }
          } else if (msg.type === 'browser:state' && msg.payload?.id) {
            setLiveTabs((prev) =>
              prev.map((t) =>
                t.id === msg.payload.id
                  ? {
                      ...t,
                      ...(msg.payload.url ? { url: msg.payload.url } : {}),
                      ...(msg.payload.userAgent ? { user_agent: msg.payload.userAgent } : {}),
                      ...(msg.payload.fingerprint ? { fingerprint: msg.payload.fingerprint } : {}),
                    }
                  : t
              )
            );
            setSnapshot((prev) => {
              if (!prev) return prev;
              return {
                ...prev,
                tabs: prev.tabs.map((t) =>
                  t.id === msg.payload.id
                    ? {
                        ...t,
                        ...(msg.payload.url ? { url: msg.payload.url } : {}),
                        ...(msg.payload.userAgent ? { user_agent: msg.payload.userAgent } : {}),
                        ...(msg.payload.fingerprint ? { fingerprint: msg.payload.fingerprint } : {}),
                      }
                    : t
                ),
              };
            });
          } else if (msg.type === 'browser:filechooser' && msg.payload?.id) {
            setFileChoosers((prev) => ({
              ...prev,
              [msg.payload.id]: msg.payload as BrowserFileChooserPayload,
            }));
          }
        } catch {
          // ignore
        }
      };

      ws.onclose = () => {
        wsConnectedRef.current = false;
        if (!stopped) {
          const delay = Math.min(12000, 1200 * Math.pow(1.4, attempt++));
          reconnectTimer = window.setTimeout(connect, delay);
        }
      };
    };

    connect();
    return () => {
      stopped = true;
      wsConnectedRef.current = false;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      wsRef.current?.close();
    };
  }, [currentUser?.id, currentUser?.role, fetchSnapshot]);

  const allTabs = liveTabs.length > 0 ? liveTabs : (snapshot?.tabs || []);
  const adminOwnTabs = useMemo(
    () => allTabs.filter((t) => !t.owner_user_id || t.owner_user_id === currentUser?.id),
    [allTabs, currentUser?.id]
  );
  const proxies = snapshot?.proxies || [];
  const userAgentPool = snapshot?.userAgentPool || [];
  const userAgentPoolCount = snapshot?.userAgentPoolCount ?? userAgentPool.length;
  const userAgentPresets = snapshot?.userAgentPresets || [];

  useEffect(() => {
    const source = currentUser?.role === 'admin' ? adminOwnTabs : allTabs;
    if (source.length === 0) {
      setActiveTabId(null);
      return;
    }
    if (!activeTabId || !source.some((t) => t.id === activeTabId)) {
      setActiveTabId(source[0].id);
    }
  }, [currentUser?.role, adminOwnTabs, allTabs, activeTabId]);

  const activeTab = useMemo(
    () => adminOwnTabs.find((t) => t.id === activeTabId) || adminOwnTabs[0] || null,
    [adminOwnTabs, activeTabId]
  );

  useEffect(() => {
    if (activeTab) {
      setSidebarUaDraft(activeTab.user_agent || '');
      setSidebarProxyDraft(activeTab.proxy_url || '');
    }
  }, [activeTab?.id, activeTab?.user_agent, activeTab?.proxy_url]);

  const visibleTabs = useMemo<BrowserTabRecord[]>(() => {
    if (currentUser?.role !== 'admin') return allTabs.slice(0, 2);
    if (adminOwnTabs.length === 0) return [];
    const limited = adminOwnTabs.slice(0, 2);
    if (layoutMode === 'single') {
      const current = adminOwnTabs.find((t) => t.id === activeTabId) || limited[0];
      return current ? [current] : [];
    }
    return limited;
  }, [currentUser?.role, allTabs, adminOwnTabs, layoutMode, activeTabId]);

  const activePopupOrder: PaymentOrderRecord | null = useMemo(() => {
    const list = snapshot?.issuedKeyOrders || [];
    return list.find((o) => o.generated_key_code && !dismissedPopupIds[o.id]) || null;
  }, [snapshot?.issuedKeyOrders, dismissedPopupIds]);

  useEffect(() => {
    if (!currentUser || !isLicenseActive) return;
    const ids = expandedTabId ? [expandedTabId] : visibleTabs.map((t) => t.id);
    if (ids.length === 0) return;
    apiFetch('/api/browsers/focus', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ids }),
    }).catch(() => null);
  }, [currentUser?.id, isLicenseActive, expandedTabId, visibleTabs]);

  const framesRef = useRef<Record<string, string>>({});
  useEffect(() => {
    framesRef.current = frames;
  }, [frames]);

  useEffect(() => {
    if (!currentUser || !isLicenseActive || visibleTabs.length === 0) return;
    if (currentUser.role === 'admin' && activeView !== 'workspace' && activeView !== 'user-preview') return;
    let active = true;
    let inFlight = false;
    const pullFrames = async () => {
      if (document.hidden || inFlight || isExpressBackendKnownOffline()) return;
      inFlight = true;
      try {
        await Promise.allSettled(
          visibleTabs.map(async (t) => {
            if (!active || t.hibernated === 1) return;
            if (wsConnectedRef.current && framesRef.current[t.id]) return;
            try {
              const res = await apiFetch(`/api/tabs/${encodeURIComponent(t.id)}/frame`);
              if (res.ok) {
                const d = await res.json();
                if (active && d?.data) {
                  setFrames((prev) => (prev[t.id] === d.data ? prev : { ...prev, [t.id]: d.data }));
                }
                if (active && d?.url) {
                  setLiveTabs((prev) =>
                    prev.map((tab) => (tab.id === t.id && tab.url !== d.url ? { ...tab, url: d.url, alive: true } : tab))
                  );
                }
              }
            } catch {
              // ignore transient frame error
            }
          })
        );
      } finally {
        inFlight = false;
      }
    };
    pullFrames();
    const timer = window.setInterval(pullFrames, 850);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [currentUser?.id, currentUser?.role, isLicenseActive, activeView, visibleTabs]);

  async function handleCreateTab(
    urlOverride?: string,
    categoryOverride?: UserAgentCategory | 'Random',
    countryOverride?: string
  ) {
    if (adminOwnTabs.length >= 2) {
      setBannerError('Maximum 2 browser sessions are open.');
      return;
    }
    setCreatingTabs(true);
    setBannerError(null);
    try {
      const res = await apiFetch('/api/tabs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          url: urlOverride || targetUrlDraft || 'https://www.instagram.com/',
          category: categoryOverride || newTabCategory,
          preferredCountry: countryOverride || newTabCountry,
          useProxyPool: true,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setBannerError(data.error || 'Could not create session.');
        return;
      }
      if (data.tab?.id) {
        setLiveTabs((prev) => {
          const exists = prev.some((t) => t.id === data.tab.id);
          return exists ? prev.map((t) => (t.id === data.tab.id ? data.tab : t)) : [...prev, data.tab];
        });
        setActiveTabId(data.tab.id);
        setActiveView('workspace');
      }
      await Promise.all([fetchLiveTabs(), fetchSnapshot(true)]);
    } finally {
      setCreatingTabs(false);
    }
  }

  function handleEnsureTwoTabs(keepView = false): Promise<void> {
    if (ensureTwoTabsInFlightRef.current) return ensureTwoTabsInFlightRef.current;
    const run = (async () => {
      setCreatingTabs(true);
      setBannerError(null);
      try {
        await detectExpressBackend(true);
        const res = await apiFetch('/api/tabs/ensure-user', { method: 'POST' });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          setBannerError(data.error || 'Could not open sessions.');
          return;
        }
        if (Array.isArray(data.tabs)) {
          setLiveTabs(data.tabs);
        }
        if (data.frames && typeof data.frames === 'object') {
          setFrames((prev) => ({ ...prev, ...(data.frames as Record<string, string>) }));
        }
        setLayoutMode('grid2');
        if (!keepView && currentUser?.role === 'admin') {
          setActiveView('workspace');
        }
        await Promise.all([fetchLiveTabs(), fetchSnapshot(true)]);
      } finally {
        setCreatingTabs(false);
        ensureTwoTabsInFlightRef.current = null;
      }
    })();
    ensureTwoTabsInFlightRef.current = run;
    return run;
  }

  async function handleCopyCookies(id: string): Promise<number> {
    const res = await apiFetch(`/api/tabs/${encodeURIComponent(id)}/cookies`);
    const data = await res.json().catch(() => ({}));
    if (res.status === 403 && data.code === 'LICENSE_REQUIRED') {
      fetchSnapshot(true);
      throw new Error('Your activation key has expired.');
    }
    if (!res.ok) {
      throw new Error(data.error || 'Could not read cookies.');
    }
    const text =
      typeof data.header === 'string' && data.header.length > 0
        ? data.header
        : Array.isArray(data.cookies)
          ? data.cookies.map((c: { name: string; value: string }) => `${c.name}=${c.value}`).join('; ')
          : '';
    if (!text) return 0;
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
    }
    return Number(data.count || 0);
  }

  async function handleClearSession(id: string, rotateUa = true) {
    setBannerError(null);
    const res = await apiFetch(`/api/tabs/${encodeURIComponent(id)}/clear`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ rotateUa }),
    });
    const d = await res.json().catch(() => ({}));
    if (res.status === 403 && d.code === 'LICENSE_REQUIRED') {
      fetchSnapshot(true);
      throw new Error('Your activation key has expired.');
    }
    if (!res.ok) {
      setBannerError(d.error || 'Could not clear session data.');
      throw new Error(d.error || 'Could not clear session data.');
    }
    setFrames((prev) => {
      const next = { ...prev };
      delete next[id];
      return next;
    });
    await fetchSnapshot(true);
  }

  async function handleNavigate(
    id: string,
    action: 'goto' | 'back' | 'forward' | 'reload' | 'home',
    url?: string
  ) {
    const res = await apiFetch(`/api/tabs/${encodeURIComponent(id)}/navigate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action, url }),
    });
    const data = await res.json();
    if (!res.ok) {
      return { ok: false, error: data.error || 'Navigation failed.' };
    }
    await fetchSnapshot(true);
    return { ok: true, url: data.url };
  }

  async function handleRotateUa(
    id: string,
    reload: boolean,
    category?: UserAgentCategory | 'Random'
  ) {
    const res = await apiFetch(`/api/tabs/${encodeURIComponent(id)}/rotate-ua`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ reload, category }),
    });
    if (!res.ok) {
      const d = await res.json().catch(() => ({}));
      setBannerError(d.error || 'Failed to rotate User-Agent.');
      return;
    }
    await fetchSnapshot(true);
  }

  async function handleRotateProxy(id: string, countryOverride?: string) {
    const res = await apiFetch(`/api/tabs/${encodeURIComponent(id)}/rotate-proxy`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ country: countryOverride }),
    });
    if (!res.ok) {
      const d = await res.json().catch(() => ({}));
      setBannerError(d.error || 'Could not switch proxy.');
      return;
    }
    await fetchSnapshot(true);
  }

  async function handleChangePreferredCountry(id: string, nextCountry: string) {
    setBannerError(null);
    const metaRes = await apiFetch(`/api/tabs/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ preferredCountry: nextCountry }),
    });
    if (!metaRes.ok) {
      const d = await metaRes.json().catch(() => ({}));
      setBannerError(d.error || 'Could not update target country.');
      return;
    }
    if (proxies.length > 0) {
      const hasMatching =
        nextCountry === 'RANDOM' || proxies.some((p) => p.country_code === nextCountry);
      if (hasMatching) {
        await apiFetch(`/api/tabs/${encodeURIComponent(id)}/rotate-proxy`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ country: nextCountry }),
        });
      }
    }
    await fetchSnapshot(true);
  }

  async function handleSetUserAgent(id: string, userAgent: string, reload = true) {
    const res = await apiFetch(`/api/tabs/${encodeURIComponent(id)}/user-agent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userAgent, reload }),
    });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(d.error || 'Failed to set User-Agent.');
    await fetchSnapshot(true);
  }

  async function handleCheckIp(id: string) {
    const res = await apiFetch(`/api/tabs/${encodeURIComponent(id)}/check-ip`, {
      method: 'POST',
    });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) {
      setBannerError(d.error || 'IP check failed.');
      return;
    }
    if (!d.ip) {
      setBannerError('Could not resolve IP (check network or proxy connectivity).');
    }
    await fetchSnapshot(true);
  }

  async function handleSetProxy(id: string, proxyUrl: string | null) {
    const res = await apiFetch(`/api/tabs/${encodeURIComponent(id)}/proxy`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ proxyUrl }),
    });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(d.error || 'Invalid proxy configuration.');
    await fetchSnapshot(true);
  }

  async function handleToggleAutoRotate(id: string, next: boolean) {
    await apiFetch(`/api/tabs/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ autoRotateUa: next }),
    });
    await fetchSnapshot(true);
  }

  async function handleHibernate(id: string) {
    await apiFetch(`/api/tabs/${encodeURIComponent(id)}/hibernate`, { method: 'POST' });
    await fetchSnapshot(true);
  }

  async function handleWake(id: string) {
    await apiFetch(`/api/tabs/${encodeURIComponent(id)}/wake`, { method: 'POST' });
    await fetchSnapshot(true);
  }

  async function handleDeleteTab(id: string) {
    await apiFetch(`/api/tabs/${encodeURIComponent(id)}`, { method: 'DELETE' });
    setLiveTabs((prev) => prev.filter((t) => t.id !== id));
    setFrames((prev) => {
      const next = { ...prev };
      delete next[id];
      return next;
    });
    if (expandedTabId === id) setExpandedTabId(null);
    await Promise.all([fetchLiveTabs(), fetchSnapshot(true)]);
  }

  async function handleHibernateIdle() {
    await apiFetch('/api/tabs/hibernate-idle', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ activeId: activeTab?.id }),
    });
    await fetchSnapshot(true);
  }

  function handleRemoteInput(id: string, input: Record<string, unknown>) {
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: 'browser:input', id, input }));
    } else {
      apiFetch(`/api/tabs/${encodeURIComponent(id)}/input`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(input),
      })
        .then(async (res) => {
          if (!res.ok) return;
          const data = await res.json().catch(() => null);
          if (data?.frame) {
            setFrames((prev) => ({ ...prev, [id]: String(data.frame) }));
          }
          if (data?.url) {
            setLiveTabs((prev) =>
              prev.map((t) => (t.id === id ? { ...t, url: String(data.url), alive: true } : t))
            );
          }
        })
        .catch(() => null);
    }
  }

  async function handleResolveFileChooser(
    id: string,
    payload: { files?: Array<{ name: string; mimeType?: string; dataBase64: string }>; cancel?: boolean }
  ) {
    const res = await apiFetch(`/api/tabs/${encodeURIComponent(id)}/filechooser`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (res.ok) {
      setFileChoosers((prev) => ({ ...prev, [id]: null }));
    }
  }

  async function handleLogout() {
    await apiFetch('/api/auth/logout', { method: 'POST' }).catch(() => null);
    clearStoredToken();
    setApiLicenseExpiresAt(null);
    setApiUserStatus(null);
    setCurrentUser(null);
    setSnapshot(null);
    setLiveTabs([]);
    setFrames({});
    setOrderModalTab(null);
    setShowTelegramJoin(false);
    setGateNotice(null);
    setGateExpired(false);
    checkAuth();
  }

  async function handleDismissIssuedPopup(orderId: string) {
    setDismissedPopupIds((prev) => ({ ...prev, [orderId]: true }));
    await apiFetch(`/api/orders/${encodeURIComponent(orderId)}/key-popup-seen`, {
      method: 'POST',
    }).catch(() => null);
    fetchSnapshot(true);
  }

  async function handleConnectIssuedKey(keyCode: string, orderId: string) {
    setDismissedPopupIds((prev) => ({ ...prev, [orderId]: true }));
    await apiFetch(`/api/orders/${encodeURIComponent(orderId)}/key-popup-seen`, {
      method: 'POST',
    }).catch(() => null);

    const res = await apiFetch('/api/auth/activate-key', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: keyCode }),
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok && data.user) {
      if (data.serverTime) syncServerTime(data.serverTime);
      setApiLicenseExpiresAt(data.user.licenseExpiresAt ?? null);
      setCurrentUser(data.user as AuthUser);
      setGateExpired(false);
      setLicenseTick(getSyncedNow());
      await fetchSnapshot(true);
      await handleEnsureTwoTabs(true);
    } else {
      setPrefilledKey(keyCode);
      setBannerError(data.error || 'Key copied — paste it to activate.');
      fetchSnapshot(true);
    }
  }

  if (!authChecked) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50 dark:bg-[#080B10] text-slate-500 text-xs">
        Verifying session &amp; device...
      </div>
    );
  }

  const sharedPricingPlans = snapshot?.settings?.pricingPlans || publicConfig.pricingPlans;
  const sharedDiscountTiers = snapshot?.settings?.discountTiers || publicConfig.discountTiers;
  const sharedPaymentNumbers =
    snapshot?.settings?.paymentNumbers ||
    publicConfig.paymentNumbers || { bkash: '', nagad: '', note: '' };
  const sharedContactLinks = snapshot?.settings?.contactLinks || publicConfig.contactLinks;
  const sharedReferralsEnabled =
    snapshot?.settings?.referralsEnabled ?? publicConfig.referralsEnabled ?? true;

  // 1. Unauthenticated -> Full Sign In / Create Account Screen (Users + Admin)
  if (!currentUser) {
    return (
      <LoginScreen
        needsAdminSetup={needsAdminSetup}
        dark={dark}
        notice={gateNotice}
        onToggleTheme={() => setDark((d) => !d)}
        onSuccess={(authUser, _licenseActive, isNewSignup) => {
          setGateNotice(null);
          setGateExpired(false);
          setCurrentUser(authUser);
          setLicenseTick(getSyncedNow());
          if (authUser.role === 'admin') {
            setShowTelegramJoin(false);
            setActiveView('admin');
          } else {
            setActiveView('workspace');
            if (isNewSignup) {
              setShowTelegramJoin(true);
            }
          }
          fetchSnapshot(true);
        }}
      />
    );
  }

  const userModals = currentUser.role === 'user' && (
    <>
      <TelegramJoinModal
        open={showTelegramJoin}
        contactLinks={sharedContactLinks}
        referralCode={currentUser.referralCode}
        referralsEnabled={sharedReferralsEnabled}
        onClose={() => setShowTelegramJoin(false)}
      />
      <IssuedKeyPopup
        order={activePopupOrder}
        onConnectNow={handleConnectIssuedKey}
        onClose={handleDismissIssuedPopup}
      />
      <OrderAndReferralModal
        open={orderModalTab !== null}
        initialTab={orderModalTab || 'order'}
        user={currentUser}
        pricingPlans={sharedPricingPlans}
        discountTiers={sharedDiscountTiers}
        paymentNumbers={sharedPaymentNumbers}
        orders={snapshot?.orders || []}
        referralsEnabled={sharedReferralsEnabled}
        onClose={() => setOrderModalTab(null)}
        onUserUpdated={(updatedUser) => {
          setApiLicenseExpiresAt(updatedUser.licenseExpiresAt ?? null);
          setApiUserStatus(updatedUser.status ?? 'active');
          setCurrentUser(updatedUser);
          setGateExpired(false);
          setLicenseTick(getSyncedNow());
        }}
        onRefresh={() => fetchSnapshot(true)}
      />
    </>
  );

  // 2. Signed-in Regular User without active license -> Key Activation / Order / Referral Gate
  if (currentUser.role === 'user' && !isLicenseActive) {
    const expired =
      gateExpired || Boolean(currentUser.licenseExpiresAt && currentUser.licenseExpiresAt <= licenseTick);
    return (
      <>
        <LicenseScreen
          user={currentUser}
          dark={dark}
          expired={expired}
          prefilledKey={prefilledKey}
          pricingPlans={sharedPricingPlans}
          orders={snapshot?.orders || []}
          contactLinks={sharedContactLinks}
          referralsEnabled={sharedReferralsEnabled}
          onToggleTheme={() => setDark((d) => !d)}
          onLogout={handleLogout}
          onActivated={(activatedUser) => {
            setApiLicenseExpiresAt(activatedUser.licenseExpiresAt ?? null);
            setApiUserStatus(activatedUser.status ?? 'active');
            setPrefilledKey('');
            setGateExpired(false);
            setBannerError(null);
            setCurrentUser(activatedUser);
            setLicenseTick(getSyncedNow());
            fetchSnapshot(true);
            handleEnsureTwoTabs(true);
          }}
          onOpenOrderModal={(tab) => setOrderModalTab(tab)}
        />
        {userModals}
      </>
    );
  }

  // 3. Signed-in Regular User with Active License -> Minimal User Portal
  if (currentUser.role === 'user') {
    return (
      <>
        <UserPortalView
          user={currentUser}
          tabs={allTabs}
          frames={frames}
          fileChoosers={fileChoosers}
          dark={dark}
          contactLinks={sharedContactLinks}
          referralsEnabled={sharedReferralsEnabled}
          onOpenOrderModal={(tab) => setOrderModalTab(tab)}
          onToggleTheme={() => setDark((d) => !d)}
          onLogout={handleLogout}
          onClearSession={(id) => handleClearSession(id, true)}
          onCopyCookies={handleCopyCookies}
          onRemoteInput={handleRemoteInput}
          onWake={handleWake}
          onResolveFileChooser={handleResolveFileChooser}
          onEnsureTabs={() => handleEnsureTwoTabs(true)}
          errorMessage={bannerError}
          onDismissError={() => setBannerError(null)}
        />
        {userModals}
      </>
    );
  }

  if (currentUser.role !== 'admin') {
    return null;
  }

  // Admin Panel + Full Studio
  const liveCount = adminOwnTabs.filter((t) => t.alive && t.hibernated === 0).length;
  const pendingOrdersCount = (snapshot?.orders || []).filter((o) => o.status === 'pending').length;
  const bellCount = Math.max(pendingOrdersCount, newOrderBadge);

  const openAdminOrders = () => {
    setNewOrderBadge(0);
    setOrderAlertToast(null);
    setActiveView('admin');
    setRequestedAdminTab('orders');
  };

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 dark:bg-[#080B10] text-slate-900 dark:text-[#F1F5F9]">
      <header className="h-14 px-4 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0E131B] flex items-center justify-between gap-4 shrink-0">
        <div className="flex items-center gap-5 min-w-0">
          <div className="flex items-center gap-2 shrink-0">
            <span className="inline-flex items-center justify-center w-8 h-8 rounded-lg bg-emerald-600 text-white">
              <Layers className="w-4 h-4" />
            </span>
            <span className="font-display text-sm font-bold tracking-tight whitespace-nowrap">
              AuraGrid
            </span>
            <span className="hidden sm:inline text-xs font-semibold text-emerald-600 dark:text-emerald-400">
              Control
            </span>
          </div>

          <nav className="flex items-center gap-1 text-xs font-medium overflow-x-auto">
            <button
              type="button"
              onClick={() => setActiveView('admin')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md whitespace-nowrap shrink-0 transition-colors ${
                activeView === 'admin'
                  ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-400'
                  : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              <ShieldCheck className="w-3.5 h-3.5" />
              <span>Control Panel</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveView('user-preview')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md whitespace-nowrap shrink-0 transition-colors ${
                activeView === 'user-preview'
                  ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-400'
                  : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              <Eye className="w-3.5 h-3.5" />
              <span>User Panel Preview</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveView('workspace')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md whitespace-nowrap shrink-0 transition-colors ${
                activeView === 'workspace'
                  ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-400'
                  : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              <Globe className="w-3.5 h-3.5" />
              <span>My Browsers</span>
              <span className="font-mono tabular-nums text-[11px] opacity-75">
                ({adminOwnTabs.length})
              </span>
            </button>

            <button
              type="button"
              onClick={() => setActiveView('proxies')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md whitespace-nowrap shrink-0 transition-colors ${
                activeView === 'proxies'
                  ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-400'
                  : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              <Shield className="w-3.5 h-3.5" />
              <span>Proxy Pool</span>
              <span className="font-mono tabular-nums text-[11px] opacity-75">
                ({proxies.length})
              </span>
            </button>

            <button
              type="button"
              onClick={() => setActiveView('user-agents')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md whitespace-nowrap shrink-0 transition-colors ${
                activeView === 'user-agents'
                  ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-400'
                  : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              <Fingerprint className="w-3.5 h-3.5" />
              <span>User-Agents</span>
              <span className="font-mono tabular-nums text-[11px] opacity-75">
                ({userAgentPoolCount})
              </span>
            </button>
          </nav>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <span className="hidden md:inline-block text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400 mr-1 whitespace-nowrap">
            {liveCount}/{adminOwnTabs.length} Active
          </span>

          <button
            type="button"
            disabled={creatingTabs || adminOwnTabs.length >= 2}
            onClick={() => handleEnsureTwoTabs(false)}
            className="hidden sm:inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md bg-emerald-600 text-white hover:bg-emerald-500 disabled:opacity-50 whitespace-nowrap shrink-0 transition-colors"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>{adminOwnTabs.length >= 2 ? '2 Ready' : 'Open 2 Browsers'}</span>
          </button>

          {typeof window !== 'undefined' && 'Notification' in window && notifPermission !== 'granted' && (
            <button
              type="button"
              onClick={requestNotificationPermission}
              title="Enable Phone/Browser Order Notifications"
              className="inline-flex items-center gap-1 px-2.5 py-2 rounded-md border border-emerald-500/50 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/20 text-[11px] font-semibold shrink-0 transition-colors"
            >
              <BellOff className="w-3.5 h-3.5" />
              <span className="hidden lg:inline">Enable Alerts</span>
            </button>
          )}

          <button
            type="button"
            onClick={openAdminOrders}
            title="Pending Orders"
            className={`inline-flex items-center px-2.5 py-2 rounded-md border shrink-0 transition-colors ${
              bellCount > 0
                ? 'border-amber-500/50 bg-amber-500/10 text-amber-600 dark:text-amber-400 hover:bg-amber-500/20'
                : 'border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            <Bell className={`w-3.5 h-3.5 ${newOrderBadge > 0 ? 'animate-bounce' : ''}`} />
            {bellCount > 0 && (
              <span className="ml-1 font-mono text-[10px] font-bold">{bellCount}</span>
            )}
          </button>

          <button
            type="button"
            onClick={() => setDark((d) => !d)}
            className="p-2 rounded-md border border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0"
          >
            {dark ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
          </button>

          <button
            type="button"
            onClick={() => setShowSettings(true)}
            className="p-2 rounded-md border border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0"
          >
            <Settings className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            onClick={handleLogout}
            className="p-2 rounded-md border border-slate-200 dark:border-slate-800 hover:text-rose-500 hover:bg-rose-500/10 shrink-0"
          >
            <LogOut className="w-3.5 h-3.5" />
          </button>
        </div>
      </header>

      {bannerError && (
        <div className="flex items-center justify-between px-4 py-2 text-xs bg-rose-500/10 border-b border-rose-500/30 text-rose-700 dark:text-rose-300">
          <span>{bannerError}</span>
          <button type="button" onClick={() => setBannerError(null)} className="underline">
            Dismiss
          </button>
        </div>
      )}

      {orderAlertToast && (
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-xs bg-amber-500/15 border-b border-amber-500/40 text-amber-900 dark:text-amber-200">
          <button
            type="button"
            onClick={openAdminOrders}
            className="flex items-center gap-2 text-left font-medium hover:underline"
          >
            <Bell className="w-4 h-4 text-amber-500 shrink-0 animate-bounce" />
            <span>
              <strong>নতুন অর্ডার!</strong> {orderAlertToast.userName} অর্ডার করেছেন{' '}
              <strong>{orderAlertToast.planLabel}</strong> ({orderAlertToast.currency}
              {orderAlertToast.finalPrice} via {orderAlertToast.paymentMethod}, TrxID:{' '}
              <span className="font-mono font-bold">{orderAlertToast.trxId}</span>) — ক্লিক করে কনফার্ম করুন!
            </span>
          </button>
          <button
            type="button"
            onClick={() => setOrderAlertToast(null)}
            className="text-[11px] underline shrink-0"
          >
            Dismiss
          </button>
        </div>
      )}

      {!orderAlertToast && pendingOrdersCount > 0 && activeView !== 'admin' && (
        <button
          type="button"
          onClick={openAdminOrders}
          className="w-full flex items-center justify-between gap-3 px-4 py-3 text-left bg-amber-500/20 hover:bg-amber-500/25 border-b border-amber-500/50 text-amber-950 dark:text-amber-100 transition-colors"
        >
          <span className="flex items-center gap-2.5 text-sm font-bold">
            <Bell className="w-5 h-5 text-amber-600 dark:text-amber-400 animate-bounce shrink-0" />
            <span>
              {pendingOrdersCount} জন ইউজার অর্ডার করেছে! তাড়াতাড়ি কনফার্ম করুন
            </span>
          </span>
          <span className="px-3 py-1 rounded-md bg-amber-600 text-white text-xs font-bold shrink-0">
            অর্ডার দেখুন
          </span>
        </button>
      )}

      {activeView === 'admin' && snapshot?.settings && (
        <main className="flex-1 overflow-y-auto">
          <AdminPanelView
            users={snapshot.adminUsers || []}
            activationKeys={snapshot.activationKeys || []}
            orders={snapshot.orders || []}
            referrals={snapshot.referrals || []}
            auditLogs={snapshot.auditLogs || []}
            proxies={proxies}
            settings={snapshot.settings}
            serverIpInfo={snapshot.serverIpInfo}
            frames={frames}
            requestedTab={requestedAdminTab}
            onClearRequestedTab={() => setRequestedAdminTab(null)}
            onRefresh={() => fetchSnapshot(true)}
            onOpenProxies={() => setActiveView('proxies')}
          />
        </main>
      )}

      {activeView === 'user-preview' && (
        <main className="flex-1 overflow-y-auto">
          <UserPortalView
            user={{
              ...currentUser,
              role: 'user',
              licenseExpiresAt: Date.now() + 10 * 3_600_000,
            }}
            tabs={adminOwnTabs}
            frames={frames}
            fileChoosers={fileChoosers}
            dark={dark}
            onToggleTheme={() => setDark((d) => !d)}
            onLogout={handleLogout}
            onClearSession={(id) => handleClearSession(id, true)}
            onCopyCookies={handleCopyCookies}
            onRemoteInput={handleRemoteInput}
            onWake={handleWake}
            onResolveFileChooser={handleResolveFileChooser}
            onEnsureTabs={() => handleEnsureTwoTabs(true)}
            previewMode
            onExitPreview={() => setActiveView('admin')}
          />
        </main>
      )}

      {activeView === 'proxies' && (
        <main className="flex-1 overflow-y-auto">
          <ProxyPoolView proxies={proxies} onRefresh={() => fetchSnapshot(true)} />
        </main>
      )}

      {activeView === 'user-agents' && (
        <main className="flex-1 overflow-y-auto">
          <UserAgentPoolView
            pool={userAgentPool}
            totalCount={userAgentPoolCount}
            onRefresh={() => fetchSnapshot(true)}
          />
        </main>
      )}

      {activeView === 'workspace' && (
        <div className="flex-1 flex flex-col min-h-0">
          <div className="px-4 py-2 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0E131B] flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2 min-w-0">
              <div className="flex items-center gap-1">
                {TARGET_PRESETS.map((preset) => (
                  <button
                    key={preset.url}
                    type="button"
                    onClick={async () => {
                      setTargetUrlDraft(preset.url);
                      const targets = adminOwnTabs.slice(0, 2);
                      if (targets.length > 0) {
                        await Promise.allSettled(
                          targets.map((t) => handleNavigate(t.id, 'goto', preset.url))
                        );
                      }
                    }}
                    className={`px-2.5 py-1 text-xs font-medium rounded-md border whitespace-nowrap shrink-0 transition-colors ${
                      targetUrlDraft === preset.url
                        ? 'border-emerald-500/60 text-emerald-700 dark:text-emerald-300 bg-emerald-500/10'
                        : 'border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                    }`}
                  >
                    {preset.label} (Both)
                  </button>
                ))}
              </div>

              <input
                type="text"
                value={targetUrlDraft}
                onChange={(e) => setTargetUrlDraft(e.target.value)}
                placeholder="https://www.instagram.com/"
                className="w-52 sm:w-60 px-2.5 py-1 text-xs font-mono rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#080B10] focus:outline-none focus:ring-1 focus:ring-emerald-500"
              />

              <select
                value={newTabCategory}
                onChange={(e) => setNewTabCategory(e.target.value as UserAgentCategory | 'Random')}
                className="px-2 py-1 text-xs rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#080B10]"
              >
                {UA_CATEGORIES.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat === 'Random' ? 'Random Android' : cat}
                  </option>
                ))}
              </select>

              <select
                value={newTabCountry}
                onChange={(e) => setNewTabCountry(e.target.value)}
                className="px-2 py-1 text-xs rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#080B10]"
              >
                {COUNTRY_OPTIONS.map((c) => (
                  <option key={c.code} value={c.code}>
                    {c.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <div className="flex items-center rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#080B10] p-0.5">
                <button
                  type="button"
                  onClick={() => setLayoutMode('single')}
                  className={`inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded whitespace-nowrap ${
                    layoutMode === 'single' ? 'bg-emerald-600 text-white' : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  <Square className="w-3 h-3" />
                  <span>Focus</span>
                </button>
                <button
                  type="button"
                  onClick={() => setLayoutMode('grid2')}
                  className={`inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded whitespace-nowrap ${
                    layoutMode === 'grid2' ? 'bg-emerald-600 text-white' : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  <Grid2x2 className="w-3 h-3" />
                  <span>Side-by-Side</span>
                </button>
              </div>

              <button
                type="button"
                onClick={handleHibernateIdle}
                className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
              >
                <PauseCircle className="w-3.5 h-3.5" />
                <span>Pause Idle</span>
              </button>

              <button
                type="button"
                onClick={() => setShowInspector((s) => !s)}
                className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-md border whitespace-nowrap ${
                  showInspector
                    ? 'border-emerald-500/50 text-emerald-700 dark:text-emerald-300 bg-emerald-500/10'
                    : 'border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300'
                }`}
              >
                <LayoutPanelLeft className="w-3.5 h-3.5" />
                <span>Inspector</span>
              </button>
            </div>
          </div>

          <div className="px-4 border-b border-slate-200 dark:border-slate-800 bg-slate-100/70 dark:bg-[#080B10] flex items-center gap-1 overflow-x-auto">
            {adminOwnTabs.map((tab) => {
              const isSelected = activeTab?.id === tab.id;
              return (
                <div
                  key={tab.id}
                  onClick={() => {
                    setActiveTabId(tab.id);
                    if (tab.hibernated === 1 || !tab.alive) handleWake(tab.id);
                  }}
                  className={`group flex items-center gap-2 px-3 py-2 text-xs border-b-2 cursor-pointer whitespace-nowrap shrink-0 transition-colors ${
                    isSelected
                      ? 'border-emerald-500 bg-white dark:bg-[#0E131B] text-slate-900 dark:text-slate-100 font-medium'
                      : 'border-transparent text-slate-600 dark:text-slate-400 hover:bg-white/60 dark:hover:bg-[#0E131B]/60'
                  }`}
                >
                  <span>{tab.label}</span>
                  <span className="text-[10px] font-mono text-slate-400">
                    {tab.fingerprint?.shortUa || 'Android'}
                  </span>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      handleDeleteTab(tab.id);
                    }}
                    className="p-0.5 rounded opacity-60 group-hover:opacity-100 hover:text-rose-500"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </div>
              );
            })}
            {adminOwnTabs.length < 2 && (
              <button
                type="button"
                disabled={creatingTabs}
                onClick={() => handleCreateTab()}
                className="px-2.5 py-2 text-xs text-slate-500 hover:text-emerald-500 shrink-0"
              >
                <Plus className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <div className="flex-1 flex min-h-0 overflow-hidden">
            <div className="flex-1 p-3 overflow-y-auto min-w-0">
              {visibleTabs.length === 0 ? (
                <div className="h-full min-h-[420px] flex flex-col items-center justify-center rounded-xl border border-dashed border-slate-300 dark:border-slate-800 bg-white dark:bg-[#0E131B] p-8 text-center space-y-4">
                  <Globe className="w-8 h-8 text-emerald-500" />
                  <div className="space-y-1 max-w-md">
                    <h2 className="font-display text-base font-semibold">
                      Launch Your 2 Android Test Browsers
                    </h2>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Each browser runs with its own isolated profile, Android User-Agent, and cookie storage.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleEnsureTwoTabs(false)}
                    className="px-4 py-2 text-xs font-semibold rounded-md bg-emerald-600 text-white hover:bg-emerald-500"
                  >
                    Open 2 Browsers
                  </button>
                </div>
              ) : (
                <div
                  className={
                    layoutMode === 'single'
                      ? 'h-[calc(100vh-12.5rem)] min-h-[540px]'
                      : 'grid grid-cols-1 xl:grid-cols-2 gap-3 auto-rows-[560px]'
                  }
                >
                  {visibleTabs.map((tab) => (
                    <BrowserViewport
                      key={tab.id}
                      tab={tab}
                      userAgentPresets={userAgentPresets}
                      frameBase64={frames[tab.id] || null}
                      expanded={expandedTabId === tab.id}
                      onToggleExpand={() =>
                        setExpandedTabId((prev) => (prev === tab.id ? null : tab.id))
                      }
                      onNavigate={handleNavigate}
                      onClearSession={handleClearSession}
                      onCopyCookies={handleCopyCookies}
                      onRotateUa={handleRotateUa}
                      onRotateProxy={proxies.length >= 1 ? handleRotateProxy : undefined}
                      onSetUserAgent={handleSetUserAgent}
                      onCheckIp={handleCheckIp}
                      onSetProxy={handleSetProxy}
                      onChangeCountry={handleChangePreferredCountry}
                      onToggleAutoRotate={handleToggleAutoRotate}
                      onHibernate={handleHibernate}
                      onWake={handleWake}
                      onDelete={handleDeleteTab}
                      onRemoteInput={handleRemoteInput}
                      pendingFileChooser={fileChoosers[tab.id] || null}
                      onResolveFileChooser={handleResolveFileChooser}
                    />
                  ))}
                </div>
              )}
            </div>

            {showInspector && (
              <aside className="w-[320px] shrink-0 border-l border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0E131B] p-4 overflow-y-auto space-y-5">
                {activeTab ? (
                  <>
                    <div className="space-y-2.5 pb-4 border-b border-slate-200 dark:border-slate-800">
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-1.5">
                          <Eraser className="w-4 h-4 text-amber-500" />
                          <h2 className="font-display text-xs font-semibold uppercase tracking-wider">
                            Session Reset
                          </h2>
                        </div>
                        <span className="text-[11px] font-mono text-slate-500">
                          {activeTab.label}
                        </span>
                      </div>
                      <div className="grid grid-cols-2 gap-1.5">
                        <button
                          type="button"
                          disabled={clearingSidebar}
                          onClick={async () => {
                            setClearingSidebar(true);
                            try {
                              await handleClearSession(activeTab.id, true);
                            } finally {
                              setClearingSidebar(false);
                            }
                          }}
                          className="inline-flex items-center justify-center gap-1.5 py-2 px-2.5 text-xs font-medium rounded-md border border-amber-500/50 bg-amber-500/10 text-amber-700 dark:text-amber-300"
                        >
                          <Eraser className="w-3.5 h-3.5" />
                          <span>{clearingSidebar ? 'Clearing...' : 'Clear Data'}</span>
                        </button>
                        <button
                          type="button"
                          disabled={copyingCookiesSidebar}
                          onClick={async () => {
                            setCopyingCookiesSidebar(true);
                            try {
                              const count = await handleCopyCookies(activeTab.id);
                              setCopiedCookiesLabel(`Copied ${count}`);
                              window.setTimeout(() => setCopiedCookiesLabel(null), 2200);
                            } finally {
                              setCopyingCookiesSidebar(false);
                            }
                          }}
                          className="inline-flex items-center justify-center gap-1.5 py-2 px-2.5 text-xs font-medium rounded-md border border-emerald-500/50 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                        >
                          {copiedCookiesLabel ? (
                            <Check className="w-3.5 h-3.5" />
                          ) : (
                            <Cookie className="w-3.5 h-3.5" />
                          )}
                          <span>{copiedCookiesLabel || 'Copy Cookies'}</span>
                        </button>
                      </div>
                    </div>

                    <div className="space-y-2.5 pb-4 border-b border-slate-200 dark:border-slate-800">
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-1.5">
                          <Fingerprint className="w-4 h-4 text-emerald-500" />
                          <h2 className="font-display text-xs font-semibold uppercase tracking-wider">
                            User-Agent
                          </h2>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleRotateUa(activeTab.id, true, 'Random')}
                          className="inline-flex items-center gap-1 px-2 py-1 text-[11px] rounded border border-slate-200 dark:border-slate-700"
                        >
                          <RefreshCw className="w-3 h-3" />
                          <span>Random</span>
                        </button>
                      </div>

                      <select
                        value={
                          userAgentPresets.some((p) => p.userAgent === sidebarUaDraft)
                            ? sidebarUaDraft
                            : ''
                        }
                        onChange={(e) => {
                          if (e.target.value) setSidebarUaDraft(e.target.value);
                        }}
                        className="w-full px-2 py-1.5 text-[11px] rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#080B10]"
                      >
                        <option value="">Select preset User-Agent...</option>
                        {UA_GROUP_ORDER.map((cat) => {
                          const items = userAgentPresets.filter((p) => p.category === cat);
                          if (items.length === 0) return null;
                          return (
                            <optgroup key={cat} label={cat}>
                              {items.map((p) => (
                                <option key={p.id} value={p.userAgent}>
                                  {p.label}
                                </option>
                              ))}
                            </optgroup>
                          );
                        })}
                      </select>

                      <textarea
                        rows={3}
                        value={sidebarUaDraft}
                        onChange={(e) => setSidebarUaDraft(e.target.value)}
                        className="w-full px-2.5 py-1.5 text-[11px] font-mono rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#080B10]"
                      />

                      <div className="flex gap-1.5">
                        <button
                          type="button"
                          disabled={applyingSidebarUa}
                          onClick={async () => {
                            setApplyingSidebarUa(true);
                            try {
                              await handleSetUserAgent(activeTab.id, sidebarUaDraft.trim(), true);
                            } finally {
                              setApplyingSidebarUa(false);
                            }
                          }}
                          className="flex-1 py-1.5 px-3 text-xs font-medium rounded-md border border-emerald-500/50 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                        >
                          {applyingSidebarUa ? 'Applying...' : 'Apply UA'}
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            await navigator.clipboard.writeText(activeTab.user_agent);
                            setCopiedUaSidebar(true);
                            window.setTimeout(() => setCopiedUaSidebar(false), 1400);
                          }}
                          className="px-2.5 py-1.5 text-xs rounded-md border border-slate-200 dark:border-slate-700"
                        >
                          {copiedUaSidebar ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                        </button>
                      </div>
                    </div>

                    <div className="space-y-2">
                      <div className="flex items-center gap-1.5">
                        <Shield className="w-4 h-4 text-emerald-500" />
                        <h2 className="font-display text-xs font-semibold uppercase tracking-wider">
                          Proxy &amp; IP
                        </h2>
                      </div>
                      <div className="p-2.5 rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#080B10] text-[11px] font-mono space-y-1">
                        <div className="flex justify-between">
                          <span className="font-sans text-slate-500">IP:</span>
                          <span className="text-emerald-500 font-semibold">
                            {activeTab.resolved_ip || 'Unchecked'}
                          </span>
                        </div>
                        <div className="flex justify-between">
                          <span className="font-sans text-slate-500">Country:</span>
                          <span>
                            {activeTab.resolved_country
                              ? `${activeTab.resolved_country_code ? `${activeTab.resolved_country_code} · ` : ''}${activeTab.resolved_country}`
                              : '—'}
                          </span>
                        </div>
                      </div>
                      <select
                        value={activeTab.preferred_country || 'RANDOM'}
                        onChange={(e) =>
                          handleChangePreferredCountry(activeTab.id, e.target.value)
                        }
                        className="w-full px-2 py-1.5 text-[11px] rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#080B10]"
                      >
                        {COUNTRY_OPTIONS.map((c) => (
                          <option key={c.code} value={c.code}>
                            {c.label}
                          </option>
                        ))}
                      </select>
                      <input
                        type="text"
                        value={sidebarProxyDraft}
                        onChange={(e) => setSidebarProxyDraft(e.target.value)}
                        placeholder="ip:port:user:pass"
                        className="w-full px-2.5 py-1.5 text-[11px] font-mono rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#080B10]"
                      />
                      <div className="grid grid-cols-2 gap-1.5">
                        <button
                          type="button"
                          disabled={applyingSidebarProxy}
                          onClick={async () => {
                            setApplyingSidebarProxy(true);
                            try {
                              await handleSetProxy(activeTab.id, sidebarProxyDraft.trim() || null);
                            } finally {
                              setApplyingSidebarProxy(false);
                            }
                          }}
                          className="py-1.5 px-2 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700"
                        >
                          Set Proxy
                        </button>
                        <button
                          type="button"
                          disabled={checkingSidebarIp}
                          onClick={async () => {
                            setCheckingSidebarIp(true);
                            try {
                              await handleCheckIp(activeTab.id);
                            } finally {
                              setCheckingSidebarIp(false);
                            }
                          }}
                          className="py-1.5 px-2 text-xs font-medium rounded-md bg-emerald-600 text-white hover:bg-emerald-500"
                        >
                          {checkingSidebarIp ? 'Checking...' : 'Check IP'}
                        </button>
                      </div>
                    </div>
                  </>
                ) : (
                  <p className="text-xs text-slate-500">Open a browser session to inspect it.</p>
                )}
              </aside>
            )}
          </div>
        </div>
      )}

      {showSettings && snapshot?.settings && (
        <SettingsModal
          settings={snapshot.settings}
          onClose={() => setShowSettings(false)}
          onSaved={() => {
            fetchSnapshot(true);
            setShowSettings(false);
          }}
        />
      )}
    </div>
  );
}

export default App;
