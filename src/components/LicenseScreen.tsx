import React, { useEffect, useState } from 'react';
import {
  Check,
  Copy,
  ExternalLink,
  Gift,
  History,
  KeyRound,
  Layers,
  Lock,
  LogOut,
  MessageCircle,
  Moon,
  Send,
  ShieldAlert,
  ShoppingBag,
  Sun,
} from 'lucide-react';
import type {
  AuthUser,
  ContactLinks,
  PaymentOrderRecord,
  PricingPlan,
} from '../../shared/types.ts';
import { apiFetch, syncServerTime } from '../lib/api.ts';

interface LicenseScreenProps {
  user: AuthUser;
  dark: boolean;
  expired?: boolean;
  prefilledKey?: string;
  pricingPlans?: PricingPlan[];
  orders?: PaymentOrderRecord[];
  contactLinks?: ContactLinks;
  referralsEnabled?: boolean;
  onToggleTheme: () => void;
  onLogout: () => void;
  onActivated: (user: AuthUser) => void;
  onOpenOrderModal: (tab: 'order' | 'history' | 'referral') => void;
}

export function LicenseScreen({
  user,
  dark,
  expired = false,
  prefilledKey = '',
  pricingPlans = [],
  orders = [],
  contactLinks,
  referralsEnabled = true,
  onToggleTheme,
  onLogout,
  onActivated,
  onOpenOrderModal,
}: LicenseScreenProps) {
  const [code, setCode] = useState(prefilledKey);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copiedCodeId, setCopiedCodeId] = useState<string | null>(null);

  useEffect(() => {
    if (prefilledKey) setCode(prefilledKey.toUpperCase());
  }, [prefilledKey]);

  async function handleActivate(e: React.FormEvent) {
    e.preventDefault();
    const cleaned = code.trim().toUpperCase();
    if (!cleaned) return;
    setSubmitting(true);
    setError(null);
    try {
      const res = await apiFetch('/api/auth/activate-key', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: cleaned }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error || 'Could not activate this key.');
        return;
      }
      if (data.serverTime) syncServerTime(data.serverTime);
      if (data.user) {
        onActivated(data.user as AuthUser);
      }
    } catch {
      setError('Unable to reach activation service. Please try again.');
    } finally {
      setSubmitting(false);
    }
  }

  async function copyKey(keyCode: string, tag: string) {
    try {
      await navigator.clipboard.writeText(keyCode);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = keyCode;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
    }
    setCopiedCodeId(tag);
    window.setTimeout(() => setCopiedCodeId(null), 1600);
  }

  const lowestPlan =
    pricingPlans.length > 0
      ? [...pricingPlans].sort((a, b) => a.price - b.price)[0]
      : null;
  const pendingOrders = orders.filter((o) => o.status === 'pending');
  const approvedWithKey = orders.filter((o) => o.status === 'approved' && o.generated_key_code);
  const bonusAvail = Number(user.referralBonusAvailable || 0);

  const tgChannel = contactLinks?.telegramChannelUrl || 'https://t.me/Sell_for_helping';
  const tgAdmin = contactLinks?.telegramUsername || '@Rud_Admin';
  const tgAdminUrl = tgAdmin ? `https://t.me/${tgAdmin.replace(/^@/, '')}` : null;
  const waNum = contactLinks?.whatsappNumber ? contactLinks.whatsappNumber.replace(/[^\d]/g, '') : '';
  const waUrl = waNum
    ? `https://wa.me/${waNum}?text=${encodeURIComponent('Hi, I need support for my AuraGrid account.')}`
    : null;

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 dark:bg-[#080B10] text-slate-900 dark:text-[#F1F5F9]">
      <header className="h-14 px-4 sm:px-6 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0E131B] flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <span className="inline-flex items-center justify-center w-8 h-8 rounded-lg bg-emerald-600 text-white shrink-0">
            <Layers className="w-4 h-4" />
          </span>
          <span className="font-display text-sm font-bold tracking-tight whitespace-nowrap">
            AuraGrid
          </span>
          <span className="hidden sm:inline text-slate-300 dark:text-slate-700">·</span>
          <span className="hidden sm:inline text-xs font-mono text-slate-500 dark:text-slate-400 truncate">
            {user.email}
          </span>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => onOpenOrderModal('order')}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md bg-emerald-600 text-white hover:bg-emerald-500 whitespace-nowrap transition-colors"
          >
            <ShoppingBag className="w-3.5 h-3.5" />
            <span>Order Key</span>
          </button>

          <button
            type="button"
            onClick={() => onOpenOrderModal('history')}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-slate-800/60 hover:bg-slate-200 dark:hover:bg-slate-800 whitespace-nowrap transition-colors"
          >
            <History className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">হিস্ট্রি</span>
            {pendingOrders.length > 0 && (
              <span className="px-1.5 py-0.5 rounded-full text-[10px] font-mono font-bold bg-amber-500/20 text-amber-600 dark:text-amber-400 animate-pulse">
                {pendingOrders.length}
              </span>
            )}
          </button>

          {referralsEnabled && (
            <button
              type="button"
              onClick={() => onOpenOrderModal('referral')}
              className="hidden sm:inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/20 whitespace-nowrap transition-colors"
            >
              <Gift className="w-3.5 h-3.5" />
              <span>Refer{bonusAvail > 0 ? ` (${bonusAvail}m Ready)` : ' 5–10m'}</span>
            </button>
          )}

          <button
            type="button"
            onClick={onToggleTheme}
            className="p-2 rounded-md border border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800"
            aria-label="Toggle theme"
          >
            {dark ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
          </button>

          <button
            type="button"
            onClick={onLogout}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-800 hover:text-rose-500 hover:bg-rose-500/10 whitespace-nowrap"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Sign Out</span>
          </button>
        </div>
      </header>

      <main className="flex-1 flex items-center justify-center p-4 sm:p-6">
        <div className="w-full max-w-lg space-y-4">
          <form
            onSubmit={handleActivate}
            className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0E131B] p-6 space-y-4 shadow-xl"
          >
            <div className="space-y-1.5">
              <div
                className={`inline-flex items-center justify-center w-10 h-10 rounded-lg ${
                  expired
                    ? 'bg-rose-500/15 text-rose-500'
                    : 'bg-emerald-500/15 text-emerald-500'
                }`}
              >
                <KeyRound className="w-5 h-5" />
              </div>
              <h1 className="font-display text-xl font-bold tracking-tight">
                {expired ? 'Access Expired — Activate New Key' : 'Activate Your Workspace'}
              </h1>
              <p className="text-xs leading-relaxed text-slate-500 dark:text-slate-400">
                {expired
                  ? 'Your previous access time has expired. Enter a new activation key or order a plan below to continue.'
                  : `Signed in as ${user.name} (${user.email}). Enter your Activation Key below or order one instantly via bKash or Nagad.`}
              </p>
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                Activation Key
              </label>
              <input
                type="text"
                required
                autoFocus
                value={code}
                onChange={(e) => setCode(e.target.value.toUpperCase())}
                placeholder="AG-XXXX-XXXX-XXXX"
                className="w-full px-3.5 py-2.5 text-sm font-mono tracking-wider rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#080B10] focus:outline-none focus:ring-2 focus:ring-emerald-500/40 focus:border-emerald-500 uppercase"
              />
            </div>

            {error && (
              <div className="flex items-start gap-2 text-xs rounded-lg px-3 py-2.5 border text-rose-700 dark:text-rose-300 bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-900/50">
                <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{error}</span>
              </div>
            )}

            <button
              type="submit"
              disabled={submitting || !code.trim()}
              className="w-full py-2.5 px-4 text-sm font-semibold rounded-lg bg-emerald-600 text-white hover:bg-emerald-500 disabled:opacity-50 transition-colors"
            >
              {submitting ? 'Activating Key...' : 'Activate Key & Enter'}
            </button>

            <div className="flex items-center justify-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400 pt-1">
              <Lock className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
              <span>1 Account = 1 Device · Live Server Countdown</span>
            </div>
          </form>

          {/* Action Cards: Buy Key & Refer & Earn */}
          <div className={`grid gap-3 ${referralsEnabled ? 'grid-cols-1 sm:grid-cols-2' : 'grid-cols-1'}`}>
            <button
              type="button"
              onClick={() => onOpenOrderModal('order')}
              className="text-left rounded-xl border border-emerald-500/30 bg-white dark:bg-[#0E131B] p-4 space-y-1.5 hover:border-emerald-500 transition-colors shadow-sm"
            >
              <div className="flex items-center justify-between">
                <span className="inline-flex items-center gap-1.5 text-xs font-bold text-emerald-600 dark:text-emerald-400">
                  <ShoppingBag className="w-4 h-4" />
                  <span>Buy Activation Key</span>
                </span>
                {lowestPlan && (
                  <span className="font-mono text-[11px] font-bold text-slate-600 dark:text-slate-300">
                    From {lowestPlan.currency}
                    {lowestPlan.price}
                  </span>
                )}
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Pay via bKash or Nagad and submit your TrxID for fast key delivery.
              </p>
            </button>

            {referralsEnabled && (
              <button
                type="button"
                onClick={() => onOpenOrderModal('referral')}
                className="text-left rounded-xl border border-sky-500/30 bg-white dark:bg-[#0E131B] p-4 space-y-1.5 hover:border-sky-500 transition-colors shadow-sm"
              >
                <div className="flex items-center justify-between">
                  <span className="inline-flex items-center gap-1.5 text-xs font-bold text-sky-600 dark:text-sky-400">
                    <Gift className="w-4 h-4" />
                    <span>Refer &amp; Earn (5–10m Free)</span>
                  </span>
                  {bonusAvail > 0 && (
                    <span className="font-mono text-[11px] font-bold text-emerald-500">
                      {bonusAvail}m Ready!
                    </span>
                  )}
                </div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  1 active friend = 5m, 2 = 7m, 3+ = 10m max. Friends must activate a key first to count.
                </p>
              </button>
            )}
          </div>

          {/* Pending / Recent Approved Orders */}
          {(pendingOrders.length > 0 || approvedWithKey.length > 0) && (
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0E131B] p-4 space-y-2.5 text-xs">
              <div className="font-semibold text-slate-700 dark:text-slate-200">
                Recent Orders
              </div>
              {pendingOrders.map((o) => (
                <div
                  key={o.id}
                  className="flex items-center justify-between gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[11px]"
                >
                  <span>
                    <strong>{o.plan_label}</strong> · TrxID:{' '}
                    <span className="font-mono">{o.trx_id}</span>
                  </span>
                  <span className="font-semibold uppercase text-amber-600 dark:text-amber-400">
                    Pending Approval
                  </span>
                </div>
              ))}
              {approvedWithKey.slice(0, 2).map((o) => (
                <div
                  key={o.id}
                  className="flex items-center justify-between gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-[11px]"
                >
                  <div className="min-w-0">
                    <div className="text-slate-500 dark:text-slate-400">{o.plan_label}</div>
                    <div className="font-mono font-bold text-emerald-700 dark:text-emerald-300 truncate">
                      {o.generated_key_code}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => copyKey(o.generated_key_code!, o.id)}
                      className="inline-flex items-center gap-1 px-2 py-1 rounded border border-emerald-500/40 font-medium hover:bg-emerald-500/10"
                    >
                      {copiedCodeId === o.id ? (
                        <Check className="w-3 h-3" />
                      ) : (
                        <Copy className="w-3 h-3" />
                      )}
                      <span>{copiedCodeId === o.id ? 'Copied' : 'Copy'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setCode(o.generated_key_code!)}
                      className="px-2 py-1 rounded bg-emerald-600 text-white font-semibold hover:bg-emerald-500"
                    >
                      Use
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Support Links */}
          <div className="flex flex-wrap items-center justify-center gap-2 text-xs pt-1">
            {tgAdminUrl && (
              <a
                href={tgAdminUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0E131B] hover:bg-slate-100 dark:hover:bg-slate-800 font-medium"
              >
                <Send className="w-3.5 h-3.5 text-sky-500" />
                <span>Support ({tgAdmin})</span>
              </a>
            )}
            {waUrl && (
              <a
                href={waUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0E131B] hover:bg-slate-100 dark:hover:bg-slate-800 font-medium"
              >
                <MessageCircle className="w-3.5 h-3.5 text-emerald-500" />
                <span>WhatsApp</span>
              </a>
            )}
            <a
              href={tgChannel}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0E131B] hover:bg-slate-100 dark:hover:bg-slate-800 font-medium"
            >
              <Send className="w-3.5 h-3.5 text-sky-500" />
              <span>Telegram Channel</span>
              <ExternalLink className="w-3 h-3 opacity-60" />
            </a>
          </div>
        </div>
      </main>
    </div>
  );
}
