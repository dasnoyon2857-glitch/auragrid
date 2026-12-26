import React, { useEffect, useState } from 'react';
import {
  Ban,
  Check,
  CheckCircle2,
  Copy,
  Database,
  Download,
  Eye,
  Gift,
  Globe,
  History,
  KeyRound,
  Percent,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  Send,
  Shield,
  ShieldBan,
  ShieldCheck,
  ShoppingBag,
  Tag,
  Trash2,
  Upload,
  Users,
  X,
  XCircle,
} from 'lucide-react';
import type {
  ActivationKeyRecord,
  AdminReferralRecord,
  AdminUserSummary,
  AuditLogRecord,
  BrowserTabRecord,
  ContactLinks,
  DiscountTier,
  PaymentNumbers,
  PaymentOrderRecord,
  PricingDurationUnit,
  PricingPlan,
  ProxyPoolRecord,
  UserStatus,
  WorkspaceSettings,
} from '../../shared/types.ts';
import { apiFetch, apiFetchExpress } from '../lib/api.ts';
import { shortDeviceId } from '../lib/device.ts';
import { formatCountdown, formatRelativeTime, formatRemainingTime } from '../lib/time.ts';

export type AdminTab = 'users' | 'orders' | 'referrals' | 'keys' | 'proxy';

const DURATION_PRESETS: Array<{ value: number; unit: PricingDurationUnit; label: string }> = [
  { value: 10, unit: 'minutes', label: '10m' },
  { value: 30, unit: 'minutes', label: '30m' },
  { value: 1, unit: 'hours', label: '1h' },
  { value: 6, unit: 'hours', label: '6h' },
  { value: 10, unit: 'hours', label: '10h' },
  { value: 12, unit: 'hours', label: '12h' },
  { value: 1, unit: 'days', label: '1d' },
  { value: 2, unit: 'days', label: '2d' },
  { value: 3, unit: 'days', label: '3d' },
  { value: 7, unit: 'days', label: '7d' },
  { value: 14, unit: 'days', label: '14d' },
  { value: 15, unit: 'days', label: '15d' },
  { value: 30, unit: 'days', label: '30d' },
];

function formatKeyDuration(k: ActivationKeyRecord): string {
  if (k.duration_unit === 'minutes' && k.duration_minutes) return `${k.duration_minutes}m`;
  if (k.duration_unit === 'hours' && k.duration_hours) return `${Math.round(k.duration_hours)}h`;
  if (k.duration_hours && k.duration_hours < 1 && k.duration_minutes) return `${k.duration_minutes}m`;
  if (k.duration_hours && k.duration_hours < 24) return `${Math.round(k.duration_hours)}h`;
  return `${k.duration_days}d`;
}

function getKeyDisplayStatus(
  k: ActivationKeyRecord,
  nowMs: number
): 'active' | 'unused' | 'expired' | 'revoked' {
  if (k.status === 'revoked') return 'revoked';
  if (k.status === 'unused') return 'unused';
  if (!k.expires_at || k.expires_at <= nowMs) return 'expired';
  return 'active';
}

function splitSimpleProxy(raw: string): { protocol: 'http' | 'socks5'; ip: string; port: string } {
  const s = (raw || '').trim();
  if (!s) return { protocol: 'http', ip: '', port: '' };
  const m = /^(https?|socks5):\/\/([^:@/]+):(\d+)\/?$/i.exec(s);
  if (m) {
    return {
      protocol: m[1].toLowerCase() === 'socks5' ? 'socks5' : 'http',
      ip: m[2],
      port: m[3],
    };
  }
  const bare = /^([^:@/]+):(\d+)$/.exec(s);
  if (bare) return { protocol: 'http', ip: bare[1], port: bare[2] };
  return { protocol: 'http', ip: '', port: '' };
}

interface AdminPanelViewProps {
  users: AdminUserSummary[];
  activationKeys: ActivationKeyRecord[];
  orders: PaymentOrderRecord[];
  referrals: AdminReferralRecord[];
  auditLogs?: AuditLogRecord[];
  proxies: ProxyPoolRecord[];
  settings: WorkspaceSettings;
  serverIpInfo?: { ip: string | null; country: string | null; countryCode: string | null };
  frames: Record<string, string>;
  requestedTab?: AdminTab | null;
  onClearRequestedTab?: () => void;
  onRefresh: () => Promise<void>;
  onOpenProxies?: () => void;
}

export function AdminPanelView({
  users,
  activationKeys,
  orders,
  referrals,
  auditLogs = [],
  proxies,
  settings,
  serverIpInfo,
  frames,
  requestedTab,
  onClearRequestedTab,
  onRefresh,
  onOpenProxies,
}: AdminPanelViewProps) {
  const [activeTab, setActiveTab] = useState<AdminTab>(requestedTab || 'keys');
  const [now, setNow] = useState(Date.now());
  const [message, setMessage] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [grantingUserId, setGrantingUserId] = useState<string | null>(null);
  const [togglingReferrals, setTogglingReferrals] = useState(false);
  const [exportingBackup, setExportingBackup] = useState(false);
  const [importingBackup, setImportingBackup] = useState(false);

  useEffect(() => {
    if (requestedTab) {
      setActiveTab(requestedTab);
      onClearRequestedTab?.();
    }
  }, [requestedTab, onClearRequestedTab]);

  // Keys generator
  const [durationUnit, setDurationUnit] = useState<PricingDurationUnit>('days');
  const [durationValue, setDurationValue] = useState(7);
  const [keyCount, setKeyCount] = useState(1);
  const [keyNote, setKeyNote] = useState('');
  const [generating, setGenerating] = useState(false);
  const [copiedKeyId, setCopiedKeyId] = useState<string | null>(null);

  // Pricing & Discount Tiers
  const [pricingDraft, setPricingDraft] = useState<PricingPlan[]>(settings.pricingPlans || []);
  const [discountDraft, setDiscountDraft] = useState<DiscountTier[]>(settings.discountTiers || []);
  const [savingPricing, setSavingPricing] = useState(false);

  // Payments & Contact Links
  const [paymentDraft, setPaymentDraft] = useState<PaymentNumbers>(
    settings.paymentNumbers || { bkash: '', nagad: '', note: '' }
  );
  const [contactDraft, setContactDraft] = useState<ContactLinks>(
    settings.contactLinks || {
      telegramChannelUrl: 'https://t.me/Sell_for_helping',
      telegramUsername: '@Rud_Admin',
      whatsappNumber: '',
      whatsappChannelUrl: '',
    }
  );
  const [savingSiteConfig, setSavingSiteConfig] = useState(false);

  // Global proxy
  const initialSimple = splitSimpleProxy(settings.globalProxyUrl || '');
  const [globalProxyDraft, setGlobalProxyDraft] = useState(settings.globalProxyUrl || '');
  const [proxyProtocol, setProxyProtocol] = useState<'http' | 'socks5'>(initialSimple.protocol);
  const [proxyIp, setProxyIp] = useState(initialSimple.ip);
  const [proxyPort, setProxyPort] = useState(initialSimple.port);
  const [savingGlobalProxy, setSavingGlobalProxy] = useState(false);
  const [findingWorking, setFindingWorking] = useState(false);

  const [checkingServerIp, setCheckingServerIp] = useState(false);
  const [liveServerIp, setLiveServerIp] = useState(serverIpInfo);

  const [checkingLeaks, setCheckingLeaks] = useState(false);
  const [leaksResult, setLeaksResult] = useState<{
    ok: boolean;
    screenshot: string | null;
    ip: string | null;
    country: string | null;
    countryCode: string | null;
    usedProxy: string | null;
    error?: string;
  } | null>(null);

  const [reviewingOrderId, setReviewingOrderId] = useState<string | null>(null);

  // Live Preview Modal state
  const [previewUser, setPreviewUser] = useState<AdminUserSummary | null>(null);
  const [previewTabs, setPreviewTabs] = useState<Array<BrowserTabRecord & { frame?: string | null }>>([]);
  const [loadingPreview, setLoadingPreview] = useState(false);

  useEffect(() => {
    const val = settings.globalProxyUrl || '';
    setGlobalProxyDraft(val);
    const parsed = splitSimpleProxy(val);
    if (parsed.ip && parsed.port) {
      setProxyProtocol(parsed.protocol);
      setProxyIp(parsed.ip);
      setProxyPort(parsed.port);
    } else if (!val) {
      setProxyIp('');
      setProxyPort('');
    }
  }, [settings.globalProxyUrl]);

  useEffect(() => {
    if (Array.isArray(settings.pricingPlans)) setPricingDraft(settings.pricingPlans);
  }, [settings.pricingPlans]);

  useEffect(() => {
    if (Array.isArray(settings.discountTiers)) setDiscountDraft(settings.discountTiers);
  }, [settings.discountTiers]);

  useEffect(() => {
    if (settings.paymentNumbers) setPaymentDraft(settings.paymentNumbers);
  }, [settings.paymentNumbers]);

  useEffect(() => {
    if (settings.contactLinks) setContactDraft(settings.contactLinks);
  }, [settings.contactLinks]);

  useEffect(() => {
    if (serverIpInfo?.ip) setLiveServerIp(serverIpInfo);
  }, [serverIpInfo]);

  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  async function openPreview(user: AdminUserSummary) {
    setPreviewUser(user);
    setLoadingPreview(true);
    try {
      const res = await apiFetch(`/api/admin/users/${encodeURIComponent(user.id)}/tabs`);
      const data = await res.json().catch(() => ({}));
      setPreviewTabs(res.ok && Array.isArray(data.tabs) ? data.tabs : []);
    } finally {
      setLoadingPreview(false);
    }
  }

  async function handleSetUserStatus(userId: string, status: UserStatus) {
    setMessage(null);
    const res = await apiFetch(`/api/admin/users/${encodeURIComponent(userId)}/status`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(
        status === 'active' ? { status, resetDevice: true } : { status }
      ),
    });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) {
      setMessage({ type: 'err', text: d.error || 'Could not update user status.' });
      return;
    }
    setMessage({
      type: 'ok',
      text:
        status === 'active'
          ? 'User activated! Browser access is now ON (expired accounts automatically granted +24h access).'
          : `User status updated to "${status}".`,
    });
    await onRefresh();
  }

  async function handleResetDevice(user: AdminUserSummary) {
    setMessage(null);
    const res = await apiFetch(`/api/admin/users/${encodeURIComponent(user.id)}/reset-device`, {
      method: 'POST',
    });
    if (!res.ok) {
      const d = await res.json().catch(() => ({}));
      setMessage({ type: 'err', text: d.error || 'Could not reset device lock.' });
      return;
    }
    setMessage({
      type: 'ok',
      text: `Device lock cleared for ${user.email}. Their next login will bind to the new phone/device.`,
    });
    await onRefresh();
  }

  async function handleGrantBonus(userId: string, label: string) {
    setGrantingUserId(userId);
    setMessage(null);
    try {
      const res = await apiFetch(`/api/admin/users/${encodeURIComponent(userId)}/grant-bonus`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ minutes: 5 }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setMessage({ type: 'err', text: data.error || 'Could not grant bonus minutes.' });
        return;
      }
      setMessage({ type: 'ok', text: `Granted +5 claimable free minutes (max 10m cap) to ${label}.` });
      await onRefresh();
    } finally {
      setGrantingUserId(null);
    }
  }

  async function handleToggleReferrals() {
    const nextEnabled = settings.referralsEnabled === false;
    setTogglingReferrals(true);
    setMessage(null);
    try {
      const res = await apiFetch('/api/admin/referrals/toggle', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled: nextEnabled }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setMessage({ type: 'err', text: data.error || 'Could not toggle referrals.' });
        return;
      }
      setMessage({
        type: 'ok',
        text: nextEnabled
          ? 'Referral program is now ON for all users.'
          : 'Referral program is now OFF — users see "রেফারেল এখন এভেলেবেল নাই".',
      });
      await onRefresh();
    } finally {
      setTogglingReferrals(false);
    }
  }

  async function handleExportBackup() {
    setExportingBackup(true);
    setMessage(null);
    try {
      const res = await apiFetch('/api/admin/backup/export');
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        setMessage({ type: 'err', text: d.error || 'Backup export failed.' });
        return;
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `auragrid-backup-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      setMessage({ type: 'ok', text: 'Database JSON backup downloaded successfully.' });
    } catch {
      setMessage({ type: 'err', text: 'Network error during backup download.' });
    } finally {
      setExportingBackup(false);
    }
  }

  async function handleImportBackup(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setImportingBackup(true);
    setMessage(null);
    try {
      const raw = await file.text();
      const parsed = JSON.parse(raw);
      const res = await apiFetch('/api/admin/backup/import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(parsed),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setMessage({ type: 'err', text: data.error || 'Backup restore failed.' });
        return;
      }
      setMessage({ type: 'ok', text: 'Database restored from backup successfully.' });
      await onRefresh();
    } catch {
      setMessage({ type: 'err', text: 'Invalid backup JSON file.' });
    } finally {
      setImportingBackup(false);
    }
  }

  async function copyPlainText(value: string, tag: string) {
    try {
      await navigator.clipboard.writeText(value);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = value;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
    }
    setCopiedKeyId(tag);
    window.setTimeout(() => setCopiedKeyId(null), 1600);
  }

  async function handleApproveOrder(order: PaymentOrderRecord) {
    setReviewingOrderId(order.id);
    setMessage(null);
    try {
      const res = await apiFetch(`/api/admin/orders/${encodeURIComponent(order.id)}/approve`, {
        method: 'POST',
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setMessage({ type: 'err', text: data.error || 'Could not approve order.' });
        return;
      }
      const keyCode = data.generatedKey?.code || data.order?.generated_key_code || '';
      setMessage({
        type: 'ok',
        text: `Confirmed ${order.plan_label} (${order.trx_id}). Generated Key: ${keyCode} — sent via live popup to ${order.user_email || 'user'}${data.rewardedReferrerId ? ' & referrer earned tiered bonus minutes!' : '.'}`,
      });
      await onRefresh();
    } finally {
      setReviewingOrderId(null);
    }
  }

  async function handleRejectOrder(order: PaymentOrderRecord) {
    setReviewingOrderId(order.id);
    setMessage(null);
    try {
      const res = await apiFetch(`/api/admin/orders/${encodeURIComponent(order.id)}/reject`, {
        method: 'POST',
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setMessage({ type: 'err', text: data.error || 'Could not reject order.' });
        return;
      }
      setMessage({ type: 'ok', text: `Order ${order.trx_id} rejected.` });
      await onRefresh();
    } finally {
      setReviewingOrderId(null);
    }
  }

  async function handleGenerateKeys(e: React.FormEvent) {
    e.preventDefault();
    setGenerating(true);
    setMessage(null);
    try {
      const res = await apiFetch('/api/admin/keys', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ durationValue, durationUnit, count: keyCount, note: keyNote }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setMessage({ type: 'err', text: data.error || 'Failed to generate keys.' });
        return;
      }
      setKeyNote('');
      setMessage({
        type: 'ok',
        text: `Generated ${data.keys?.length || keyCount} key(s) for ${durationValue} ${durationUnit}.`,
      });
      await onRefresh();
    } finally {
      setGenerating(false);
    }
  }

  async function handleSavePricingAndDiscounts() {
    setSavingPricing(true);
    setMessage(null);
    try {
      const res = await apiFetch('/api/admin/site-config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          pricingPlans: pricingDraft,
          discountTiers: discountDraft,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setMessage({ type: 'err', text: data.error || 'Failed to save pricing & discounts.' });
        return;
      }
      setMessage({ type: 'ok', text: 'Pricing plans & discount tiers saved for all users.' });
      await onRefresh();
    } finally {
      setSavingPricing(false);
    }
  }

  async function handleSavePaymentsAndContacts() {
    setSavingSiteConfig(true);
    setMessage(null);
    try {
      const res = await apiFetch('/api/admin/site-config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          paymentNumbers: paymentDraft,
          contactLinks: contactDraft,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setMessage({ type: 'err', text: data.error || 'Failed to save payment & contact links.' });
        return;
      }
      setMessage({ type: 'ok', text: 'bKash/Nagad numbers & contact links saved.' });
      await onRefresh();
    } finally {
      setSavingSiteConfig(false);
    }
  }

  async function handleCopyKey(key: ActivationKeyRecord) {
    try {
      await navigator.clipboard.writeText(key.code);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = key.code;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
    }
    setCopiedKeyId(key.id);
    window.setTimeout(() => setCopiedKeyId(null), 1600);
  }

  async function handleApplyGlobalProxy(proxyValue: string) {
    setSavingGlobalProxy(true);
    setMessage(null);
    try {
      const cleanValue = proxyValue.trim();
      const [fbRes, expRes] = await Promise.all([
        apiFetch('/api/admin/global-proxy', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ proxyUrl: cleanValue, applyNow: true }),
        }),
        apiFetchExpress('/api/admin/global-proxy', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ proxyUrl: cleanValue, applyNow: true }),
        }).catch(() => null),
      ]);
      const fbData = await fbRes.json().catch(() => ({}));
      const expData = expRes ? await expRes.json().catch(() => ({})) : {};
      if (!fbRes.ok) {
        setMessage({ type: 'err', text: fbData.error || 'Failed to save global proxy.' });
        return;
      }
      if (expRes && !expRes.ok) {
        setMessage({
          type: 'err',
          text: expData.error || 'Saved in cloud, but Playwright engine rejected proxy format.',
        });
        return;
      }
      const updatedCount = Number(expData.updatedCount ?? fbData.updatedCount ?? 0);
      setMessage({
        type: 'ok',
        text: cleanValue
          ? `Global proxy applied to ${updatedCount} live browser(s) & saved for all users!`
          : `Global proxy cleared on ${updatedCount} browser(s). All users now use direct server IP.`,
      });
      await onRefresh();
    } finally {
      setSavingGlobalProxy(false);
    }
  }

  async function handleFindWorkingProxy() {
    setFindingWorking(true);
    setMessage(null);
    try {
      const res = await apiFetch('/api/proxies/find-working', { method: 'POST' });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.ok && data.proxy) {
        setGlobalProxyDraft(data.proxy.raw_url);
        const sp = splitSimpleProxy(data.proxy.raw_url);
        setProxyProtocol(sp.protocol);
        setProxyIp(sp.ip);
        setProxyPort(sp.port);
        setMessage({
          type: 'ok',
          text: `Found HTTPS-verified proxy ${data.proxy.raw_url} → ${data.proxy.ip} (${data.proxy.countryCode || '?'}). Click "Check on BrowserLeaks" or "Apply to All Users".`,
        });
      } else {
        setMessage({
          type: 'err',
          text: `Scanned ${data.scanned || 0} proxies — none passed strict HTTPS TLS check (MITM/offline proxies are rejected for safety). Sync more proxies or use a private HTTPS/SOCKS5 proxy.`,
        });
      }
      await onRefresh();
    } finally {
      setFindingWorking(false);
    }
  }

  async function handleCheckServerIp() {
    setCheckingServerIp(true);
    try {
      const res = await apiFetch('/api/admin/server-ip');
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        setLiveServerIp({ ip: data.ip, country: data.country, countryCode: data.countryCode });
      }
    } finally {
      setCheckingServerIp(false);
    }
  }

  function syncSimpleProxy(nextProto: 'http' | 'socks5', nextIp: string, nextPort: string) {
    setProxyProtocol(nextProto);
    setProxyIp(nextIp);
    setProxyPort(nextPort);
    const cleanIp = nextIp.trim();
    const cleanPort = nextPort.trim().replace(/[^0-9]/g, '');
    if (cleanIp && cleanPort) {
      setGlobalProxyDraft(`${nextProto}://${cleanIp}:${cleanPort}`);
    } else if (!cleanIp && !cleanPort) {
      setGlobalProxyDraft('');
    }
  }

  async function handleCheckBrowserLeaks() {
    setCheckingLeaks(true);
    setLeaksResult(null);
    setMessage(null);
    try {
      const res = await apiFetch('/api/admin/check-browserleaks', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ proxyUrl: globalProxyDraft.trim() }),
      });
      const data = await res.json().catch(() => ({}));
      setLeaksResult({
        ok: Boolean(data.ok && data.screenshot),
        screenshot: data.screenshot || null,
        ip: data.ip || null,
        country: data.country || null,
        countryCode: data.countryCode || null,
        usedProxy: data.usedProxy || null,
        error: data.error || (!res.ok ? 'Could not run BrowserLeaks check.' : undefined),
      });
    } catch {
      setLeaksResult({
        ok: false,
        screenshot: null,
        ip: null,
        country: null,
        countryCode: null,
        usedProxy: null,
        error: 'Network error while checking BrowserLeaks.',
      });
    } finally {
      setCheckingLeaks(false);
    }
  }

  const regularUsers = users.filter((u) => u.role === 'user');
  const pendingOrdersCount = orders.filter((o) => o.status === 'pending').length;

  const activeKeysCount = activationKeys.filter((k) => getKeyDisplayStatus(k, now) === 'active').length;
  const unusedKeysCount = activationKeys.filter((k) => getKeyDisplayStatus(k, now) === 'unused').length;
  const expiredOrRevokedCount = activationKeys.filter((k) => {
    const st = getKeyDisplayStatus(k, now);
    return st === 'expired' || st === 'revoked';
  }).length;
  const mismatchTotal =
    activationKeys.reduce((sum, k) => sum + (k.mismatch_attempts || 0), 0) +
    regularUsers.reduce((sum, u) => sum + (u.mismatchAttempts || 0), 0);

  const sortedActivationKeys = [...activationKeys].sort((a, b) => {
    const order = { active: 0, unused: 1, expired: 2, revoked: 3 };
    const sa = getKeyDisplayStatus(a, now);
    const sb = getKeyDisplayStatus(b, now);
    if (order[sa] !== order[sb]) return order[sa] - order[sb];
    if (sa === 'active') return (a.expires_at || 0) - (b.expires_at || 0);
    return (b.created_at || 0) - (a.created_at || 0);
  });

  return (
    <div className="max-w-7xl mx-auto p-5 space-y-5">
      {/* Top KPI Strip — Activation Key Control Focused */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0E131B]">
          <div className="text-[11px] font-medium text-slate-500 uppercase tracking-wider">
            Active Keys (Live)
          </div>
          <div className="mt-1 text-2xl font-display font-bold tabular-nums text-emerald-600 dark:text-emerald-400">
            {activeKeysCount}
          </div>
        </div>
        <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0E131B]">
          <div className="text-[11px] font-medium text-slate-500 uppercase tracking-wider">
            Unused Keys (Ready)
          </div>
          <div className="mt-1 text-2xl font-display font-bold tabular-nums text-sky-600 dark:text-sky-400">
            {unusedKeysCount}
          </div>
        </div>
        <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0E131B]">
          <div className="text-[11px] font-medium text-slate-500 uppercase tracking-wider">
            Expired / Stopped
          </div>
          <div className="mt-1 text-2xl font-display font-bold tabular-nums text-slate-500">
            {expiredOrRevokedCount}
          </div>
        </div>
        <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0E131B]">
          <div className="text-[11px] font-medium text-slate-500 uppercase tracking-wider">
            Device Lock Alerts
          </div>
          <div className={`mt-1 text-2xl font-display font-bold tabular-nums ${mismatchTotal > 0 ? 'text-rose-500' : ''}`}>
            {mismatchTotal}
          </div>
        </div>
      </div>

      {/* Prominent Pending Orders Alert Banner */}
      {pendingOrdersCount > 0 && (
        <div className="rounded-xl border-2 border-amber-500/70 bg-amber-500/15 dark:bg-amber-950/35 p-4 flex flex-wrap items-center justify-between gap-3 shadow-sm">
          <div className="flex items-center gap-3 min-w-0">
            <span className="inline-flex items-center justify-center w-10 h-10 rounded-full bg-amber-500 text-white font-display font-extrabold text-base shrink-0 animate-pulse">
              {pendingOrdersCount}
            </span>
            <div className="min-w-0">
              <div className="font-display text-sm sm:text-base font-bold text-amber-900 dark:text-amber-200">
                🔔 {pendingOrdersCount} জন ইউজার অর্ডার করেছে! তাড়াতাড়ি কনফার্ম করুন
              </div>
              <div className="text-xs text-amber-800/90 dark:text-amber-300/90">
                {pendingOrdersCount} pending activation key order{pendingOrdersCount > 1 ? 's are' : ' is'} waiting for your approval.
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setActiveTab('orders')}
            className="px-4 py-2 text-xs font-bold rounded-lg bg-amber-500 hover:bg-amber-600 text-white shadow-sm whitespace-nowrap transition-colors"
          >
            এখনই দেখুন ও কনফার্ম করুন →
          </button>
        </div>
      )}

      {/* Crisp Key-First Tab Bar */}
      <div className="flex items-center gap-1 border-b border-slate-200 dark:border-slate-800 overflow-x-auto">
        <button
          type="button"
          onClick={() => setActiveTab('keys')}
          className={`inline-flex items-center gap-1.5 px-4 py-2.5 text-xs font-semibold border-b-2 whitespace-nowrap shrink-0 transition-colors ${
            activeTab === 'keys'
              ? 'border-emerald-500 text-emerald-600 dark:text-emerald-400'
              : 'border-transparent text-slate-500 hover:text-slate-900 dark:hover:text-white'
          }`}
        >
          <KeyRound className="w-3.5 h-3.5" />
          <span>Keys, Device Locks &amp; Pricing</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('proxy')}
          className={`inline-flex items-center gap-1.5 px-4 py-2.5 text-xs font-semibold border-b-2 whitespace-nowrap shrink-0 transition-colors ${
            activeTab === 'proxy'
              ? 'border-emerald-500 text-emerald-600 dark:text-emerald-400'
              : 'border-transparent text-slate-500 hover:text-slate-900 dark:hover:text-white'
          }`}
        >
          <Shield className="w-3.5 h-3.5" />
          <span>Proxy &amp; Inbox Links</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('orders')}
          className={`inline-flex items-center gap-1.5 px-4 py-2.5 text-xs font-semibold border-b-2 whitespace-nowrap shrink-0 transition-colors ${
            activeTab === 'orders'
              ? 'border-emerald-500 text-emerald-600 dark:text-emerald-400'
              : 'border-transparent text-slate-500 hover:text-slate-900 dark:hover:text-white'
          }`}
        >
          <ShoppingBag className="w-3.5 h-3.5" />
          <span>Orders ({orders.length})</span>
          {pendingOrdersCount > 0 && (
            <span className="px-1.5 py-0.5 rounded-full bg-amber-500 text-white font-mono text-[10px] font-bold animate-pulse">
              {pendingOrdersCount} NEW
            </span>
          )}
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('users')}
          className={`inline-flex items-center gap-1.5 px-4 py-2.5 text-xs font-semibold border-b-2 whitespace-nowrap shrink-0 transition-colors ${
            activeTab === 'users'
              ? 'border-emerald-500 text-emerald-600 dark:text-emerald-400'
              : 'border-transparent text-slate-500 hover:text-slate-900 dark:hover:text-white'
          }`}
        >
          <Users className="w-3.5 h-3.5" />
          <span>Users ({regularUsers.length})</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('referrals')}
          className={`inline-flex items-center gap-1.5 px-4 py-2.5 text-xs font-semibold border-b-2 whitespace-nowrap shrink-0 transition-colors ${
            activeTab === 'referrals'
              ? 'border-emerald-500 text-emerald-600 dark:text-emerald-400'
              : 'border-transparent text-slate-500 hover:text-slate-900 dark:hover:text-white'
          }`}
        >
          <Gift className="w-3.5 h-3.5" />
          <span>Referrals ({referrals.length})</span>
        </button>
      </div>

      {message && (
        <div
          className={`flex items-center justify-between px-4 py-2.5 text-xs rounded-lg border ${
            message.type === 'ok'
              ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
              : 'border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-300'
          }`}
        >
          <span>{message.text}</span>
          <button type="button" onClick={() => setMessage(null)} className="underline ml-3">
            Dismiss
          </button>
        </div>
      )}

      {/* TAB 1: USERS & DEVICES */}
      {activeTab === 'users' && (
        <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0E131B] overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Users className="w-4 h-4 text-emerald-500" />
              <h2 className="font-display text-sm font-bold">
                Users, Device Lock &amp; Live Preview
              </h2>
            </div>
            <button
              type="button"
              onClick={() => onRefresh()}
              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs rounded border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <RefreshCw className="w-3 h-3" />
              <span>Refresh</span>
            </button>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 dark:bg-[#0A0E14] text-slate-500 border-b border-slate-200 dark:border-slate-800">
                <tr>
                  <th className="py-2.5 px-4 font-semibold">User</th>
                  <th className="py-2.5 px-3 font-semibold">Device / IP</th>
                  <th className="py-2.5 px-3 font-semibold">Alerts</th>
                  <th className="py-2.5 px-3 font-semibold">Status</th>
                  <th className="py-2.5 px-3 font-semibold">Time Left</th>
                  <th className="py-2.5 px-3 font-semibold">Ref / Bonus</th>
                  <th className="py-2.5 px-3 font-semibold">Clear / Cookies</th>
                  <th className="py-2.5 px-3 font-semibold">Last Seen</th>
                  <th className="py-2.5 px-4 font-semibold text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200/70 dark:divide-slate-800/70 font-mono tabular-nums">
                {regularUsers.length === 0 ? (
                  <tr>
                    <td colSpan={9} className="py-8 text-center font-sans text-slate-500">
                      No user accounts registered yet.
                    </td>
                  </tr>
                ) : (
                  regularUsers.map((u) => (
                    <tr key={u.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30">
                      <td className="py-2.5 px-4 font-sans">
                        <div className="font-semibold text-slate-900 dark:text-slate-100">
                          {u.name}
                        </div>
                        <div className="text-[11px] text-slate-500">{u.email}</div>
                      </td>
                      <td className="py-2.5 px-3 text-[11px] text-slate-500">
                        <div>{u.deviceId ? u.deviceId.slice(0, 12) : 'Unbound'}</div>
                        <div className="text-[10px] text-slate-400">
                          {u.lastIp || u.signupIp || '—'}
                        </div>
                      </td>
                      <td className="py-2.5 px-3 text-[11px]">
                        {(u.mismatchAttempts || 0) > 0 ? (
                          <span className="text-rose-500 font-semibold">
                            {u.mismatchAttempts} blocked
                          </span>
                        ) : (
                          <span className="text-slate-400">0</span>
                        )}
                      </td>
                      <td className="py-2.5 px-3 font-sans">
                        <span
                          className={`text-[11px] font-semibold ${
                            u.status === 'banned'
                              ? 'text-rose-500'
                              : u.status === 'blocked'
                                ? 'text-amber-500'
                                : u.licenseActive
                                  ? 'text-emerald-500'
                                  : 'text-slate-400'
                          }`}
                        >
                          {u.status !== 'active'
                            ? u.status.toUpperCase()
                            : u.licenseActive
                              ? 'ACTIVE'
                              : 'EXPIRED'}
                        </span>
                      </td>
                      <td className="py-2.5 px-3 text-[11px]">
                        {formatRemainingTime(u.licenseExpiresAt, now)}
                      </td>
                      <td className="py-2.5 px-3 text-[11px]">
                        {u.referredCount || 0} / {u.referralBonusAvailable || 0}m
                      </td>
                      <td className="py-2.5 px-3 text-[11px]">
                        {u.clearCount} / {u.cookieCopyCount}
                      </td>
                      <td className="py-2.5 px-3 text-[11px] text-slate-500">
                        {formatRelativeTime(u.lastSeenAt)}
                      </td>
                      <td className="py-2.5 px-4 text-right font-sans">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => openPreview(u)}
                            title="Live Preview User's 2 Browsers"
                            className="p-1.5 rounded border border-emerald-500/40 text-emerald-600 dark:text-emerald-400 hover:bg-emerald-500/15"
                          >
                            <Eye className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleResetDevice(u)}
                            title="Reset Device Lock (allow user to log in from a new phone)"
                            className="p-1.5 rounded border border-sky-500/40 text-sky-600 dark:text-sky-400 hover:bg-sky-500/15"
                          >
                            <RotateCcw className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={grantingUserId === u.id}
                            onClick={() => handleGrantBonus(u.id, u.email)}
                            title="Grant +5 Free Minutes Bonus (Max 10m Cap)"
                            className="px-1.5 py-1 text-[10px] font-mono font-semibold rounded border border-emerald-500/40 text-emerald-600 dark:text-emerald-400 hover:bg-emerald-500/15 disabled:opacity-50"
                          >
                            +5m
                          </button>
                          {(u.status !== 'active' || !u.licenseActive) && (
                            <button
                              type="button"
                              onClick={() => handleSetUserStatus(u.id, 'active')}
                              title="Activate User Browser Access Immediately (+24h if expired)"
                              className="inline-flex items-center gap-1 px-2 py-1 text-[10px] font-bold rounded border border-emerald-500/50 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/25"
                            >
                              <ShieldCheck className="w-3.5 h-3.5" />
                              <span>Active</span>
                            </button>
                          )}
                          {u.status === 'active' && (
                            <>
                              <button
                                type="button"
                                onClick={() => handleSetUserStatus(u.id, 'blocked')}
                                title="Block User"
                                className="p-1.5 rounded border border-amber-500/40 text-amber-600 dark:text-amber-400 hover:bg-amber-500/15"
                              >
                                <ShieldBan className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => handleSetUserStatus(u.id, 'banned')}
                                title="Ban User"
                                className="p-1.5 rounded border border-rose-500/40 text-rose-500 hover:bg-rose-500/15"
                              >
                                <Ban className="w-3.5 h-3.5" />
                              </button>
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* TAB 2: ORDERS */}
      {activeTab === 'orders' && (
        <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0E131B] overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <ShoppingBag className="w-4 h-4 text-emerald-500" />
              <h2 className="font-display text-sm font-bold">
                Activation Key Orders ({orders.length})
              </h2>
            </div>
            <button
              type="button"
              onClick={() => onRefresh()}
              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs rounded border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <RefreshCw className="w-3 h-3" />
              <span>Refresh</span>
            </button>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 dark:bg-[#0A0E14] text-slate-500 border-b border-slate-200 dark:border-slate-800">
                <tr>
                  <th className="py-2.5 px-4 font-semibold">User</th>
                  <th className="py-2.5 px-3 font-semibold">Plan</th>
                  <th className="py-2.5 px-3 font-semibold">Amount / Discount</th>
                  <th className="py-2.5 px-3 font-semibold">Method / Sender</th>
                  <th className="py-2.5 px-3 font-semibold">TrxID</th>
                  <th className="py-2.5 px-3 font-semibold">Status</th>
                  <th className="py-2.5 px-4 font-semibold text-right">Review</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200/70 dark:divide-slate-800/70 font-mono tabular-nums">
                {orders.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="py-8 text-center font-sans text-slate-500">
                      No payment orders submitted yet.
                    </td>
                  </tr>
                ) : (
                  orders.map((o) => (
                    <tr key={o.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30">
                      <td className="py-2.5 px-4 font-sans">
                        <div className="font-semibold text-slate-900 dark:text-slate-100">
                          {o.user_name || 'User'}
                        </div>
                        <div className="text-[11px] text-slate-500">{o.user_email || o.user_id}</div>
                      </td>
                      <td className="py-2.5 px-3 font-sans">
                        <div className="font-medium">{o.plan_label}</div>
                        <div className="text-[10px] font-mono text-slate-400">
                          {o.duration_hours}h total
                        </div>
                      </td>
                      <td className="py-2.5 px-3">
                        <div className="font-bold text-emerald-600 dark:text-emerald-400">
                          {o.currency}
                          {o.final_price}
                        </div>
                        {o.discount_percent > 0 && (
                          <div className="text-[10px] text-slate-400">
                            -{o.discount_percent}% from {o.currency}
                            {o.base_price}
                          </div>
                        )}
                      </td>
                      <td className="py-2.5 px-3">
                        <div className="uppercase font-semibold">{o.payment_method}</div>
                        <div className="text-[11px] text-slate-500">
                          {o.sender_number && o.sender_number !== 'TRX-ONLY' ? o.sender_number : 'TrxID only'}
                        </div>
                      </td>
                      <td className="py-2.5 px-3 font-bold text-slate-900 dark:text-slate-100">
                        {o.trx_id}
                      </td>
                      <td className="py-2.5 px-3 font-sans">
                        <span
                          className={`text-[11px] font-semibold uppercase ${
                            o.status === 'approved'
                              ? 'text-emerald-500'
                              : o.status === 'rejected'
                                ? 'text-rose-500'
                                : 'text-amber-500'
                          }`}
                        >
                          {o.status}
                        </span>
                      </td>
                      <td className="py-2.5 px-4 text-right font-sans">
                        {o.status === 'pending' ? (
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              disabled={reviewingOrderId === o.id}
                              onClick={() => handleApproveOrder(o)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold rounded bg-emerald-600 text-white hover:bg-emerald-500 disabled:opacity-50 whitespace-nowrap"
                            >
                              <CheckCircle2 className="w-3 h-3" />
                              <span>Confirm &amp; Generate Key</span>
                            </button>
                            <button
                              type="button"
                              disabled={reviewingOrderId === o.id}
                              onClick={() => handleRejectOrder(o)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium rounded border border-rose-500/40 text-rose-500 hover:bg-rose-500/10 disabled:opacity-50"
                            >
                              <XCircle className="w-3 h-3" />
                              <span>Reject</span>
                            </button>
                          </div>
                        ) : o.status === 'approved' && o.generated_key_code ? (
                          <div className="inline-flex flex-col items-end gap-0.5">
                            <div className="inline-flex items-center gap-1.5 font-mono text-[11px] text-emerald-600 dark:text-emerald-400 font-semibold">
                              <span>{o.generated_key_code}</span>
                              <button
                                type="button"
                                onClick={() => copyPlainText(o.generated_key_code!, `ord_${o.id}`)}
                                className="p-0.5 rounded hover:bg-emerald-500/15"
                                title="Copy generated key"
                              >
                                {copiedKeyId === `ord_${o.id}` ? (
                                  <Check className="w-3 h-3" />
                                ) : (
                                  <Copy className="w-3 h-3" />
                                )}
                              </button>
                            </div>
                            <span className="text-[10px] text-slate-400">
                              {o.reviewed_at ? formatRelativeTime(o.reviewed_at) : '—'}
                            </span>
                          </div>
                        ) : (
                          <span className="text-[11px] text-slate-400">
                            {o.reviewed_at ? formatRelativeTime(o.reviewed_at) : '—'}
                          </span>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* TAB: REFERRALS (WHO REFERRED WHOM) */}
      {activeTab === 'referrals' && (
        <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0E131B] overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Gift className="w-4 h-4 text-emerald-500" />
              <h2 className="font-display text-sm font-bold">
                Referral Tracking — Who Referred Whom ({referrals.length})
              </h2>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={togglingReferrals}
                onClick={handleToggleReferrals}
                className={`inline-flex items-center gap-1.5 px-3 py-1 text-xs font-semibold rounded-md border transition-colors disabled:opacity-50 ${
                  settings.referralsEnabled !== false
                    ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/25'
                    : 'border-rose-500/50 bg-rose-500/15 text-rose-700 dark:text-rose-300 hover:bg-rose-500/25'
                }`}
              >
                <span>
                  {settings.referralsEnabled !== false ? 'Referrals: ON' : 'Referrals: OFF'}
                </span>
              </button>
              <button
                type="button"
                onClick={() => onRefresh()}
                className="inline-flex items-center gap-1 px-2.5 py-1 text-xs rounded border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <RefreshCw className="w-3 h-3" />
                <span>Refresh</span>
              </button>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 dark:bg-[#0A0E14] text-slate-500 border-b border-slate-200 dark:border-slate-800">
                <tr>
                  <th className="py-2.5 px-4 font-semibold">Referrer (Who Invited)</th>
                  <th className="py-2.5 px-3 font-semibold">Referred User (Who Joined)</th>
                  <th className="py-2.5 px-3 font-semibold">Device / IP</th>
                  <th className="py-2.5 px-3 font-semibold">Orders / Status</th>
                  <th className="py-2.5 px-3 font-semibold">Key Issued</th>
                  <th className="py-2.5 px-3 font-semibold">Bonus</th>
                  <th className="py-2.5 px-4 font-semibold text-right">Grant Bonus</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200/70 dark:divide-slate-800/70 font-mono tabular-nums">
                {referrals.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="py-8 text-center font-sans text-slate-500">
                      No referred signups yet. When users invite friends with their referral link, every invite appears here.
                    </td>
                  </tr>
                ) : (
                  referrals.map((r) => (
                    <tr key={r.referredUserId} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30">
                      <td className="py-2.5 px-4 font-sans">
                        <div className="font-semibold text-emerald-700 dark:text-emerald-400">
                          {r.referrerName}
                        </div>
                        <div className="text-[11px] text-slate-500">
                          {r.referrerEmail}
                          {r.referrerCode ? ` · ${r.referrerCode}` : ''}
                        </div>
                      </td>
                      <td className="py-2.5 px-3 font-sans">
                        <div className="font-semibold text-slate-900 dark:text-slate-100">
                          {r.referredName}
                        </div>
                        <div className="text-[11px] text-slate-500">
                          {r.referredEmail} · {new Date(r.referredJoinedAt).toLocaleDateString()}
                        </div>
                      </td>
                      <td className="py-2.5 px-3 text-[11px] text-slate-500">
                        <div>{r.referredDeviceId ? r.referredDeviceId.slice(0, 12) : 'Unbound'}</div>
                        <div className="text-[10px] text-slate-400">{r.referredSignupIp || '—'}</div>
                      </td>
                      <td className="py-2.5 px-3 font-sans text-[11px]">
                        <div className="font-mono font-semibold">
                          {r.approvedOrderCount} approved / {r.orderCount} total
                        </div>
                        <div className={r.approvedOrderCount > 0 ? 'text-emerald-500 font-semibold' : 'text-amber-500'}>
                          {r.approvedOrderCount > 0 ? 'Qualified' : r.latestOrderStatus === 'pending' ? 'Order pending' : 'No order yet'}
                        </div>
                      </td>
                      <td className="py-2.5 px-3 text-[11px] text-slate-700 dark:text-slate-300">
                        {r.latestKeyCode || '—'}
                      </td>
                      <td className="py-2.5 px-3 text-[11px]">
                        {r.bonusAwardedHours > 0 ? (
                          <span className="text-emerald-600 dark:text-emerald-400 font-semibold">
                            Qualified
                          </span>
                        ) : (
                          <span className="text-slate-400">Pending</span>
                        )}
                      </td>
                      <td className="py-2.5 px-4 text-right font-sans">
                        <button
                          type="button"
                          disabled={grantingUserId === r.referrerUserId}
                          onClick={() => handleGrantBonus(r.referrerUserId, r.referrerEmail)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold rounded border border-emerald-500/40 text-emerald-600 dark:text-emerald-400 hover:bg-emerald-500/15 disabled:opacity-50 whitespace-nowrap"
                        >
                          <Gift className="w-3 h-3" />
                          <span>+5m Bonus</span>
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* TAB 3: KEYS, PRICING & DISCOUNTS */}
      {activeTab === 'keys' && (
        <div className="space-y-5">
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
            {/* Key Generator */}
            <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0E131B] p-5 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <KeyRound className="w-4 h-4 text-emerald-500" />
                  <h2 className="font-display text-sm font-bold">Activation Key Generator</h2>
                </div>
                <div className="inline-flex rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#080B10] p-0.5 text-[11px] font-medium">
                  <button
                    type="button"
                    onClick={() => setDurationUnit('minutes')}
                    className={`px-2 py-1 rounded ${
                      durationUnit === 'minutes' ? 'bg-emerald-600 text-white' : 'text-slate-500'
                    }`}
                  >
                    Min
                  </button>
                  <button
                    type="button"
                    onClick={() => setDurationUnit('hours')}
                    className={`px-2 py-1 rounded ${
                      durationUnit === 'hours' ? 'bg-emerald-600 text-white' : 'text-slate-500'
                    }`}
                  >
                    Hours
                  </button>
                  <button
                    type="button"
                    onClick={() => setDurationUnit('days')}
                    className={`px-2 py-1 rounded ${
                      durationUnit === 'days' ? 'bg-emerald-600 text-white' : 'text-slate-500'
                    }`}
                  >
                    Days
                  </button>
                </div>
              </div>

              <form onSubmit={handleGenerateKeys} className="space-y-3">
                <div className="flex flex-wrap gap-1.5">
                  {DURATION_PRESETS.map((p) => {
                    const active = durationUnit === p.unit && durationValue === p.value;
                    return (
                      <button
                        key={p.label}
                        type="button"
                        onClick={() => {
                          setDurationUnit(p.unit);
                          setDurationValue(p.value);
                        }}
                        className={`px-2.5 py-1.5 text-xs font-mono font-medium rounded-md border ${
                          active
                            ? 'border-emerald-500 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                            : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                        }`}
                      >
                        {p.label}
                      </button>
                    );
                  })}
                </div>

                <div className="grid grid-cols-3 gap-2">
                  <input
                    type="number"
                    min={1}
                    max={durationUnit === 'minutes' ? 525600 : durationUnit === 'hours' ? 8760 : 365}
                    value={durationValue}
                    onChange={(e) => setDurationValue(Math.max(1, Number(e.target.value) || 1))}
                    placeholder={durationUnit}
                    className="px-2.5 py-1.5 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#080B10]"
                  />
                  <input
                    type="number"
                    min={1}
                    max={20}
                    value={keyCount}
                    onChange={(e) => setKeyCount(Math.max(1, Math.min(20, Number(e.target.value) || 1)))}
                    placeholder="Qty"
                    className="px-2.5 py-1.5 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#080B10]"
                  />
                  <input
                    type="text"
                    value={keyNote}
                    onChange={(e) => setKeyNote(e.target.value)}
                    placeholder="Note (optional)"
                    className="px-2.5 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#080B10]"
                  />
                </div>

                <button
                  type="submit"
                  disabled={generating}
                  className="w-full py-2 px-4 text-xs font-semibold rounded-lg bg-emerald-600 text-white hover:bg-emerald-500 disabled:opacity-50"
                >
                  {generating
                    ? 'Generating...'
                    : `Generate ${keyCount} Key(s) for ${durationValue} ${durationUnit}`}
                </button>
              </form>
            </section>

            {/* Editable Discount / Commission Tiers */}
            <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0E131B] p-5 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Percent className="w-4 h-4 text-emerald-500" />
                  <h2 className="font-display text-sm font-bold">
                    Duration Discount / Commission Tiers
                  </h2>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    setDiscountDraft((prev) => [...prev, { minDays: 60, percentOff: 25 }])
                  }
                  className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded border border-slate-300 dark:border-slate-700"
                >
                  <Plus className="w-3 h-3" />
                  <span>Add Tier</span>
                </button>
              </div>
              <p className="text-[11px] text-slate-500">
                When users order longer durations (via bKash/Nagad), the calculator automatically applies the highest matching discount percentage.
              </p>
              <div className="space-y-2">
                {discountDraft.map((tier, idx) => (
                  <div key={idx} className="flex items-center gap-2 text-xs">
                    <span className="text-slate-500 whitespace-nowrap">Min Days:</span>
                    <input
                      type="number"
                      min={1}
                      max={365}
                      value={tier.minDays}
                      onChange={(e) =>
                        setDiscountDraft((prev) =>
                          prev.map((t, i) =>
                            i === idx ? { ...t, minDays: Math.max(1, Number(e.target.value) || 1) } : t
                          )
                        )
                      }
                      className="w-20 px-2 py-1.5 font-mono rounded border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#080B10]"
                    />
                    <span className="text-slate-500 whitespace-nowrap">% OFF:</span>
                    <input
                      type="number"
                      min={0}
                      max={90}
                      value={tier.percentOff}
                      onChange={(e) =>
                        setDiscountDraft((prev) =>
                          prev.map((t, i) =>
                            i === idx
                              ? { ...t, percentOff: Math.max(0, Math.min(90, Number(e.target.value) || 0)) }
                              : t
                          )
                        )
                      }
                      className="w-20 px-2 py-1.5 font-mono rounded border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#080B10]"
                    />
                    <button
                      type="button"
                      onClick={() => setDiscountDraft((prev) => prev.filter((_, i) => i !== idx))}
                      className="ml-auto p-1 text-slate-400 hover:text-rose-500"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
              <button
                type="button"
                disabled={savingPricing}
                onClick={handleSavePricingAndDiscounts}
                className="w-full inline-flex items-center justify-center gap-1.5 py-2 px-4 text-xs font-semibold rounded-lg bg-emerald-600 text-white hover:bg-emerald-500 disabled:opacity-50"
              >
                <Save className="w-3.5 h-3.5" />
                <span>{savingPricing ? 'Saving...' : 'Save Pricing & Discounts'}</span>
              </button>
            </section>
          </div>

          {/* Editable Pricing Table */}
          <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0E131B] p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Tag className="w-4 h-4 text-emerald-500" />
                <h2 className="font-display text-sm font-bold">Key Pricing Plans (Live for Users)</h2>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() =>
                    setPricingDraft((prev) => [
                      ...prev,
                      {
                        id: `plan_${Date.now().toString(36)}`,
                        label: '12 Hours',
                        durationValue: 12,
                        durationUnit: 'hours',
                        price: 60,
                        currency: '৳',
                      },
                    ])
                  }
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Add Plan</span>
                </button>
                <button
                  type="button"
                  disabled={savingPricing}
                  onClick={handleSavePricingAndDiscounts}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold rounded-lg bg-emerald-600 text-white hover:bg-emerald-500 disabled:opacity-50"
                >
                  <Save className="w-3.5 h-3.5" />
                  <span>{savingPricing ? 'Saving...' : 'Save Plans'}</span>
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
              {pricingDraft.map((plan, idx) => (
                <div
                  key={plan.id}
                  className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#080B10] p-3 grid grid-cols-12 gap-2 items-center"
                >
                  <input
                    type="text"
                    value={plan.label}
                    onChange={(e) =>
                      setPricingDraft((prev) =>
                        prev.map((p, i) => (i === idx ? { ...p, label: e.target.value } : p))
                      )
                    }
                    className="col-span-4 px-2 py-1.5 text-xs rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0E131B]"
                  />
                  <input
                    type="number"
                    min={1}
                    max={plan.durationUnit === 'hours' ? 720 : 365}
                    value={plan.durationValue}
                    onChange={(e) =>
                      setPricingDraft((prev) =>
                        prev.map((p, i) =>
                          i === idx ? { ...p, durationValue: Math.max(1, Number(e.target.value) || 1) } : p
                        )
                      )
                    }
                    className="col-span-2 px-2 py-1.5 text-xs font-mono rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0E131B]"
                  />
                  <select
                    value={plan.durationUnit}
                    onChange={(e) =>
                      setPricingDraft((prev) =>
                        prev.map((p, i) =>
                          i === idx
                            ? {
                                ...p,
                                durationUnit:
                                  e.target.value === 'minutes'
                                    ? 'minutes'
                                    : e.target.value === 'hours'
                                      ? 'hours'
                                      : 'days',
                              }
                            : p
                        )
                      )
                    }
                    className="col-span-2 px-1.5 py-1.5 text-xs rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0E131B]"
                  >
                    <option value="minutes">min</option>
                    <option value="hours">hr</option>
                    <option value="days">day</option>
                  </select>
                  <div className="col-span-3 flex items-center gap-1">
                    <input
                      type="text"
                      value={plan.currency}
                      onChange={(e) =>
                        setPricingDraft((prev) =>
                          prev.map((p, i) => (i === idx ? { ...p, currency: e.target.value } : p))
                        )
                      }
                      className="w-8 px-1 py-1.5 text-xs text-center rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0E131B]"
                    />
                    <input
                      type="number"
                      min={0}
                      value={plan.price}
                      onChange={(e) =>
                        setPricingDraft((prev) =>
                          prev.map((p, i) =>
                            i === idx ? { ...p, price: Math.max(0, Number(e.target.value) || 0) } : p
                          )
                        )
                      }
                      className="w-full px-2 py-1.5 text-xs font-mono rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0E131B]"
                    />
                  </div>
                  <button
                    type="button"
                    disabled={pricingDraft.length <= 1}
                    onClick={() => setPricingDraft((prev) => prev.filter((_, i) => i !== idx))}
                    className="col-span-1 p-1 text-slate-400 hover:text-rose-500 disabled:opacity-30 flex justify-center"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          </section>

          {/* Keys List — Active first, Unused next, Expired & Revoked auto-sorted to bottom */}
          <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0E131B] overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-display text-sm font-bold">
                Activation Keys ({activationKeys.length})
              </h2>
              <span className="text-[11px] text-slate-500">
                Active keys stay on top · Expired keys move to bottom automatically
              </span>
            </div>
            <div className="overflow-x-auto max-h-[28rem]">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 dark:bg-[#0A0E14] text-slate-500 border-b border-slate-200 dark:border-slate-800 sticky top-0">
                  <tr>
                    <th className="py-2 px-4">Key Code</th>
                    <th className="py-2 px-3">Duration</th>
                    <th className="py-2 px-3">Status</th>
                    <th className="py-2 px-3">Countdown / Expiry</th>
                    <th className="py-2 px-3">Locked Device</th>
                    <th className="py-2 px-3">Alerts</th>
                    <th className="py-2 px-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200/70 dark:divide-slate-800/70 font-mono tabular-nums">
                  {sortedActivationKeys.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-8 text-center font-sans text-slate-500">
                        No activation keys generated yet. Create one above to send to a buyer in Inbox.
                      </td>
                    </tr>
                  ) : (
                    sortedActivationKeys.map((k) => {
                      const dispStatus = getKeyDisplayStatus(k, now);
                      const isExpiredOrRevoked = dispStatus === 'expired' || dispStatus === 'revoked';
                      return (
                        <tr
                          key={k.id}
                          className={isExpiredOrRevoked ? 'opacity-55 bg-slate-50/40 dark:bg-slate-900/20' : ''}
                        >
                          <td className="py-2.5 px-4">
                            <div className="font-semibold">{k.code}</div>
                            {k.note && (
                              <div className="text-[10px] font-sans text-slate-400 truncate max-w-[160px]">
                                {k.note}
                              </div>
                            )}
                          </td>
                          <td className="py-2.5 px-3">{formatKeyDuration(k)}</td>
                          <td className="py-2.5 px-3 font-sans uppercase text-[10px] font-bold">
                            <span
                              className={`inline-flex px-2 py-0.5 rounded-full border ${
                                dispStatus === 'active'
                                  ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                                  : dispStatus === 'unused'
                                    ? 'border-sky-500/40 bg-sky-500/10 text-sky-600 dark:text-sky-400'
                                    : dispStatus === 'expired'
                                      ? 'border-rose-500/40 bg-rose-500/10 text-rose-500'
                                      : 'border-slate-400/40 bg-slate-500/10 text-slate-500'
                              }`}
                            >
                              {dispStatus}
                            </span>
                          </td>
                          <td className="py-2.5 px-3 text-[11px]">
                            {dispStatus === 'active' && k.expires_at ? (
                              <span className="font-semibold text-emerald-600 dark:text-emerald-400">
                                {formatCountdown(k.expires_at, now)}
                              </span>
                            ) : dispStatus === 'expired' ? (
                              <span className="font-sans text-rose-500">
                                Ended {k.expires_at ? formatRelativeTime(k.expires_at) : ''}
                              </span>
                            ) : dispStatus === 'unused' ? (
                              <span className="font-sans text-slate-400">Starts on activation</span>
                            ) : (
                              <span className="font-sans text-slate-400">Stopped</span>
                            )}
                          </td>
                          <td className="py-2.5 px-3 text-[11px] font-sans">
                            {k.bound_device_id ? (
                              <span className="font-mono text-slate-700 dark:text-slate-300" title={k.bound_device_id}>
                                🔒 {shortDeviceId(k.bound_device_id)}
                              </span>
                            ) : (
                              <span className="text-slate-400">Not bound</span>
                            )}
                          </td>
                          <td className="py-2.5 px-3 text-[11px] font-sans">
                            {(k.mismatch_attempts || 0) > 0 ? (
                              <span className="font-mono font-bold text-rose-500">
                                ⚠ {k.mismatch_attempts} blocked
                              </span>
                            ) : (
                              <span className="text-slate-400">—</span>
                            )}
                          </td>
                          <td className="py-2.5 px-4 text-right font-sans">
                            <div className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => handleCopyKey(k)}
                                className="inline-flex items-center gap-1 px-2 py-1 text-[11px] rounded border border-emerald-500/40 text-emerald-600 dark:text-emerald-400 hover:bg-emerald-500/10"
                              >
                                {copiedKeyId === k.id ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                                <span>{copiedKeyId === k.id ? 'Copied' : 'Copy'}</span>
                              </button>
                              {k.bound_device_id && (
                                <button
                                  type="button"
                                  title="Unlock / clear device lock so buyer can log in from any phone (keeps same expiry countdown)"
                                  onClick={async () => {
                                    const res = await apiFetch(`/api/admin/keys/${encodeURIComponent(k.id)}/reset-device`, {
                                      method: 'POST',
                                    });
                                    if (res.ok) {
                                      setMessage({ type: 'ok', text: `Device unlocked for ${k.code}! User can now bind a new phone.` });
                                    } else {
                                      setMessage({ type: 'err', text: 'Could not unlock device.' });
                                    }
                                    await onRefresh();
                                  }}
                                  className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold rounded border border-sky-500/50 bg-sky-500/10 text-sky-600 dark:text-sky-400 hover:bg-sky-500/20"
                                >
                                  <RotateCcw className="w-3 h-3" />
                                  <span>Unlock</span>
                                </button>
                              )}
                              {(dispStatus === 'unused' || dispStatus === 'active') && (
                                <button
                                  type="button"
                                  onClick={async () => {
                                    await apiFetch(`/api/admin/keys/${encodeURIComponent(k.id)}/revoke`, { method: 'POST' });
                                    setMessage({ type: 'ok', text: `Key ${k.code} stopped immediately.` });
                                    await onRefresh();
                                  }}
                                  className="px-2 py-1 text-[11px] rounded border border-amber-500/40 text-amber-500 hover:bg-amber-500/10"
                                >
                                  Stop
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={async () => {
                                  await apiFetch(`/api/admin/keys/${encodeURIComponent(k.id)}`, { method: 'DELETE' });
                                  await onRefresh();
                                }}
                                className="p-1 text-slate-400 hover:text-rose-500"
                                title="Delete key"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}

      {/* TAB 4: PROXY & CONTACT LINKS */}
      {activeTab === 'proxy' && (
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
          {/* Global Proxy Card */}
          <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0E131B] p-5 space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Shield className="w-4 h-4 text-emerald-500" />
                <h2 className="font-display text-sm font-bold">Global User Proxy / IP</h2>
              </div>
              <button
                type="button"
                disabled={checkingServerIp}
                onClick={handleCheckServerIp}
                className="inline-flex items-center gap-1 px-2 py-1 text-[11px] rounded border border-slate-300 dark:border-slate-700"
              >
                <RefreshCw className={`w-3 h-3 ${checkingServerIp ? 'animate-spin' : ''}`} />
                <span>Server IP</span>
              </button>
            </div>

            <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#080B10] flex items-center justify-between text-xs font-mono">
              <span className="font-sans text-slate-500">Server Native IP:</span>
              <span className="font-semibold text-emerald-600 dark:text-emerald-400">
                {liveServerIp?.ip
                  ? `${liveServerIp.ip} (${liveServerIp.countryCode || ''})`
                  : 'Click Server IP'}
              </span>
            </div>

            <div className="grid grid-cols-12 gap-2">
              <select
                value={proxyProtocol}
                onChange={(e) =>
                  syncSimpleProxy(e.target.value === 'socks5' ? 'socks5' : 'http', proxyIp, proxyPort)
                }
                className="col-span-3 px-2 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#080B10]"
              >
                <option value="http">HTTP</option>
                <option value="socks5">SOCKS5</option>
              </select>
              <input
                type="text"
                value={proxyIp}
                onChange={(e) => syncSimpleProxy(proxyProtocol, e.target.value, proxyPort)}
                placeholder="IP Address"
                className="col-span-6 px-3 py-2 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#080B10]"
              />
              <input
                type="text"
                inputMode="numeric"
                value={proxyPort}
                onChange={(e) => syncSimpleProxy(proxyProtocol, proxyIp, e.target.value)}
                placeholder="Port"
                className="col-span-3 px-3 py-2 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#080B10]"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <select
                value={proxies.some((p) => p.raw_url === globalProxyDraft) ? globalProxyDraft : ''}
                onChange={(e) => {
                  if (e.target.value) {
                    setGlobalProxyDraft(e.target.value);
                    const sp = splitSimpleProxy(e.target.value);
                    setProxyProtocol(sp.protocol);
                    setProxyIp(sp.ip);
                    setProxyPort(sp.port);
                  }
                }}
                className="flex-1 min-w-[180px] px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#080B10]"
              >
                <option value="">
                  — Pick BrowserLeaks HTTPS-Verified Proxy ({proxies.filter((p) => p.status === 'active' && p.https_verified === 1).length} verified / {proxies.length}) —
                </option>
                {[...proxies]
                  .sort((a, b) => {
                    const r = (p: typeof a) =>
                      p.status === 'active' && p.https_verified === 1
                        ? 0
                        : p.status === 'ready'
                          ? 1
                          : 2;
                    return r(a) - r(b);
                  })
                  .map((p) => (
                    <option key={p.id} value={p.raw_url}>
                      {p.status === 'active' && p.https_verified === 1 ? '✓ ' : ''}
                      {p.country_code ? `[${p.country_code}] ` : ''}
                      {p.host}:{p.port} ({p.protocol.toUpperCase()} · {p.status === 'active' && p.https_verified === 1 ? 'HTTPS OK' : p.status})
                    </option>
                  ))}
              </select>
              {onOpenProxies && (
                <button
                  type="button"
                  onClick={onOpenProxies}
                  className="px-3 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700"
                >
                  Sync GitHub
                </button>
              )}
            </div>

            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={savingGlobalProxy}
                onClick={() => handleApplyGlobalProxy(globalProxyDraft)}
                className="px-4 py-2 text-xs font-semibold rounded-lg bg-emerald-600 text-white hover:bg-emerald-500 disabled:opacity-50"
              >
                {savingGlobalProxy ? 'Applying...' : 'Apply to All Users'}
              </button>
              <button
                type="button"
                disabled={findingWorking}
                onClick={handleFindWorkingProxy}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg border border-sky-500/40 bg-sky-500/10 text-sky-700 dark:text-sky-300 disabled:opacity-50"
              >
                <Search className={`w-3.5 h-3.5 ${findingWorking ? 'animate-pulse' : ''}`} />
                <span>{findingWorking ? 'Scanning...' : 'Find Working HTTPS Proxy'}</span>
              </button>
              <button
                type="button"
                disabled={checkingLeaks}
                onClick={handleCheckBrowserLeaks}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg border border-emerald-500/50 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 disabled:opacity-50"
              >
                <Eye className="w-3.5 h-3.5" />
                <span>{checkingLeaks ? 'Opening...' : 'Check on BrowserLeaks'}</span>
              </button>
              {settings.globalProxyUrl && (
                <button
                  type="button"
                  onClick={() => {
                    setGlobalProxyDraft('');
                    setProxyIp('');
                    setProxyPort('');
                    handleApplyGlobalProxy('');
                  }}
                  className="px-3 py-2 text-xs font-medium rounded-lg border border-rose-500/40 text-rose-500"
                >
                  Direct IP
                </button>
              )}
            </div>

            {(checkingLeaks || leaksResult) && (
              <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#080B10] overflow-hidden">
                <div className="px-3 py-2 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between text-[11px]">
                  <span className="font-semibold">browserleaks.com/ip Live Preview</span>
                  {leaksResult?.ip && (
                    <span className="font-mono font-semibold text-emerald-600 dark:text-emerald-400">
                      {leaksResult.ip} {leaksResult.countryCode ? `(${leaksResult.countryCode})` : ''}
                    </span>
                  )}
                </div>
                {checkingLeaks ? (
                  <div className="py-8 text-center text-xs text-slate-500">
                    Testing strict HTTPS connection on browserleaks.com/ip...
                  </div>
                ) : leaksResult?.ok && leaksResult.screenshot ? (
                  <img
                    src={`data:image/jpeg;base64,${leaksResult.screenshot}`}
                    alt="BrowserLeaks Preview"
                    className="w-full max-h-[320px] object-contain bg-[#05070A]"
                  />
                ) : (
                  <div className="p-4 text-xs text-rose-600 dark:text-rose-300">
                    {leaksResult?.error || 'Could not load BrowserLeaks preview.'}
                  </div>
                )}
              </div>
            )}
          </section>

          {/* Payment Numbers & Contact Links Card */}
          <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0E131B] p-5 space-y-4">
            <div className="flex items-center gap-2">
              <Send className="w-4 h-4 text-sky-500" />
              <h2 className="font-display text-sm font-bold">
                Payment Numbers &amp; Contact Links
              </h2>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
              <div className="space-y-1">
                <label className="font-medium text-pink-600 dark:text-pink-400">bKash Number</label>
                <input
                  type="text"
                  value={paymentDraft.bkash}
                  onChange={(e) => setPaymentDraft((p) => ({ ...p, bkash: e.target.value }))}
                  placeholder="01XXXXXXXXX"
                  className="w-full px-2.5 py-2 font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#080B10]"
                />
              </div>
              <div className="space-y-1">
                <label className="font-medium text-orange-600 dark:text-orange-400">Nagad Number</label>
                <input
                  type="text"
                  value={paymentDraft.nagad}
                  onChange={(e) => setPaymentDraft((p) => ({ ...p, nagad: e.target.value }))}
                  placeholder="01XXXXXXXXX"
                  className="w-full px-2.5 py-2 font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#080B10]"
                />
              </div>

            </div>

            <div className="space-y-1 text-xs">
              <label className="font-medium text-slate-600 dark:text-slate-300">
                Payment Instruction Note
              </label>
              <input
                type="text"
                value={paymentDraft.note || ''}
                onChange={(e) => setPaymentDraft((p) => ({ ...p, note: e.target.value }))}
                placeholder="Send Money (Personal) and enter your TrxID below."
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#080B10]"
              />
            </div>

            <div className="border-t border-slate-200 dark:border-slate-800 pt-3 grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
              <div className="space-y-1">
                <label className="font-medium text-slate-600 dark:text-slate-300">
                  Telegram Channel URL (Join Popup)
                </label>
                <input
                  type="url"
                  value={contactDraft.telegramChannelUrl}
                  onChange={(e) =>
                    setContactDraft((c) => ({ ...c, telegramChannelUrl: e.target.value }))
                  }
                  placeholder="https://t.me/Sell_for_helping"
                  className="w-full px-3 py-2 font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#080B10]"
                />
              </div>
              <div className="space-y-1">
                <label className="font-medium text-slate-600 dark:text-slate-300">
                  Telegram Support Username
                </label>
                <input
                  type="text"
                  value={contactDraft.telegramUsername}
                  onChange={(e) =>
                    setContactDraft((c) => ({ ...c, telegramUsername: e.target.value }))
                  }
                  placeholder="@Rud_Admin"
                  className="w-full px-3 py-2 font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#080B10]"
                />
              </div>
              <div className="space-y-1">
                <label className="font-medium text-slate-500">
                  WhatsApp Number (optional)
                </label>
                <input
                  type="text"
                  value={contactDraft.whatsappNumber || ''}
                  onChange={(e) =>
                    setContactDraft((c) => ({ ...c, whatsappNumber: e.target.value }))
                  }
                  placeholder="Leave empty if not used"
                  className="w-full px-3 py-2 font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#080B10]"
                />
              </div>
              <div className="space-y-1">
                <label className="font-medium text-slate-500">
                  WhatsApp Channel URL (optional)
                </label>
                <input
                  type="url"
                  value={contactDraft.whatsappChannelUrl || ''}
                  onChange={(e) =>
                    setContactDraft((c) => ({ ...c, whatsappChannelUrl: e.target.value }))
                  }
                  placeholder="Leave empty if not used"
                  className="w-full px-3 py-2 font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#080B10]"
                />
              </div>
            </div>

            <button
              type="button"
              disabled={savingSiteConfig}
              onClick={handleSavePaymentsAndContacts}
              className="w-full inline-flex items-center justify-center gap-1.5 py-2.5 px-4 text-xs font-semibold rounded-lg bg-emerald-600 text-white hover:bg-emerald-500 disabled:opacity-50"
            >
              <Save className="w-3.5 h-3.5" />
              <span>{savingSiteConfig ? 'Saving...' : 'Save Payment Numbers & Contact Links'}</span>
            </button>
          </section>

          {/* Database Backup & Restore */}
          <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0E131B] p-5 space-y-3.5">
            <div className="flex items-center gap-2">
              <Database className="w-4 h-4 text-emerald-500" />
              <h2 className="font-display text-sm font-bold">Database Backup &amp; Restore</h2>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Download a full JSON snapshot of users, activation keys, orders, proxies, and settings. You can restore it anytime to keep records safe.
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={exportingBackup}
                onClick={handleExportBackup}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg bg-emerald-600 text-white hover:bg-emerald-500 disabled:opacity-50"
              >
                <Download className="w-3.5 h-3.5" />
                <span>{exportingBackup ? 'Exporting...' : 'Download JSON Backup'}</span>
              </button>
              <label className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer">
                <Upload className="w-3.5 h-3.5" />
                <span>{importingBackup ? 'Restoring...' : 'Restore JSON Backup'}</span>
                <input
                  type="file"
                  accept="application/json,.json"
                  disabled={importingBackup}
                  onChange={handleImportBackup}
                  className="hidden"
                />
              </label>
            </div>
          </section>

          {/* Recent Activity Log */}
          <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0E131B] overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center gap-2">
              <History className="w-4 h-4 text-sky-500" />
              <h2 className="font-display text-sm font-bold">
                Recent Activity Log ({auditLogs.length})
              </h2>
            </div>
            <div className="max-h-60 overflow-y-auto divide-y divide-slate-200/70 dark:divide-slate-800/70 text-[11px]">
              {auditLogs.length === 0 ? (
                <div className="p-5 text-center text-slate-500">No recorded events yet.</div>
              ) : (
                auditLogs.slice(0, 40).map((log) => (
                  <div key={log.id} className="px-4 py-2 flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <span className="font-mono font-semibold text-emerald-600 dark:text-emerald-400">
                        {log.action}
                      </span>
                      {log.actor_email && (
                        <span className="text-slate-400"> · {log.actor_email}</span>
                      )}
                      {log.details && (
                        <div className="text-slate-600 dark:text-slate-300 truncate">
                          {log.details}
                        </div>
                      )}
                    </div>
                    <span className="text-[10px] font-mono text-slate-400 shrink-0">
                      {formatRelativeTime(log.created_at)}
                    </span>
                  </div>
                ))
              )}
            </div>
          </section>
        </div>
      )}

      {/* Admin Live Screen Preview Modal */}
      {previewUser && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-6xl max-h-[92vh] flex flex-col rounded-xl border border-slate-700 bg-[#0E131B] text-slate-100 overflow-hidden shadow-2xl">
            <div className="px-5 py-3.5 border-b border-slate-800 flex items-center justify-between gap-4">
              <div className="min-w-0">
                <h3 className="font-display text-sm font-bold flex items-center gap-2">
                  <Eye className="w-4 h-4 text-emerald-400" />
                  <span>Live Screen Preview — {previewUser.name}</span>
                </h3>
                <p className="text-xs text-slate-400 truncate">
                  {previewUser.email} · {formatRemainingTime(previewUser.licenseExpiresAt, now)} left
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPreviewUser(null)}
                className="p-1.5 rounded border border-slate-700 hover:bg-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="flex-1 p-4 overflow-y-auto">
              {loadingPreview && previewTabs.length === 0 ? (
                <div className="py-20 text-center text-xs text-slate-400">
                  Loading live browser screens...
                </div>
              ) : previewTabs.length === 0 ? (
                <div className="py-20 text-center text-xs text-slate-400">
                  This user has no active browser screens yet.
                </div>
              ) : (
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                  {previewTabs.map((t) => {
                    const liveFrame = frames[t.id] || t.frame || null;
                    return (
                      <div
                        key={t.id}
                        className="rounded-lg border border-slate-800 bg-[#05070A] overflow-hidden flex flex-col"
                      >
                        <div className="px-3 py-2 border-b border-slate-800 bg-[#0A0E14] flex items-center justify-between text-xs">
                          <span className="font-semibold">{t.label}</span>
                          <span className="font-mono text-[11px] text-slate-400">
                            {t.alive ? 'LIVE' : 'STANDBY'} · {t.fingerprint?.shortUa || 'Android'}
                          </span>
                        </div>
                        <div className="h-[440px] flex items-center justify-center bg-[#05070A]">
                          {liveFrame ? (
                            <img
                              src={`data:image/jpeg;base64,${liveFrame}`}
                              alt={t.label}
                              className="max-w-full max-h-full w-auto h-auto"
                            />
                          ) : (
                            <span className="text-xs text-slate-500">No frame captured yet</span>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
