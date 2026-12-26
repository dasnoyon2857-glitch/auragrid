import React, { useEffect, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  KeyRound,
  Layers,
  Lock,
  LogIn,
  MessageCircle,
  Moon,
  Send,
  ShieldAlert,
  Sun,
  Tag,
} from 'lucide-react';
import type {
  AuthUser,
  ContactLinks,
  DiscountTier,
  PricingPlan,
} from '../../shared/types.ts';
import { apiFetch, getSyncedNow, syncServerTime } from '../lib/api.ts';
import { getDeviceFingerprint, getOrCreatePersistentDeviceId } from '../lib/device.ts';
import { formatCountdown } from '../lib/time.ts';

interface ActivationGateProps {
  dark: boolean;
  expired?: boolean;
  notice?: { code?: string; message: string } | null;
  prefilledKey?: string;
  pricingPlans?: PricingPlan[];
  discountTiers?: DiscountTier[];
  contactLinks?: ContactLinks;
  onToggleTheme: () => void;
  onOpenAdmin: () => void;
  onActivated: (user: AuthUser, expiresAt: number) => void;
}

export function ActivationGate({
  dark,
  expired = false,
  notice = null,
  prefilledKey,
  pricingPlans: propPlans,
  discountTiers: propTiers,
  contactLinks: propLinks,
  onToggleTheme,
  onOpenAdmin,
  onActivated,
}: ActivationGateProps) {
  const [code, setCode] = useState(prefilledKey || '');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [errorCode, setErrorCode] = useState<string | null>(null);
  const [plans, setPlans] = useState<PricingPlan[]>(propPlans || []);
  const [tiers, setTiers] = useState<DiscountTier[]>(propTiers || []);
  const [links, setLinks] = useState<ContactLinks | undefined>(propLinks);
  const [copiedPlanId, setCopiedPlanId] = useState<string | null>(null);
  const [now, setNow] = useState(getSyncedNow());
  const [successInfo, setSuccessInfo] = useState<{
    user: AuthUser;
    durationLabel: string;
    expiresAt: number;
  } | null>(null);

  useEffect(() => {
    if (!successInfo) return;
    const t = window.setInterval(() => setNow(getSyncedNow()), 1000);
    return () => clearInterval(t);
  }, [successInfo]);

  useEffect(() => {
    if (prefilledKey) setCode(prefilledKey.toUpperCase());
  }, [prefilledKey]);

  useEffect(() => {
    if (propPlans && propPlans.length > 0) setPlans(propPlans);
    if (propTiers && propTiers.length > 0) setTiers(propTiers);
    if (propLinks) setLinks(propLinks);
  }, [propPlans, propTiers, propLinks]);

  useEffect(() => {
    let active = true;
    apiFetch('/api/public/config')
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!active || !data) return;
        syncServerTime(data.serverTime);
        if (Array.isArray(data.pricingPlans)) setPlans(data.pricingPlans as PricingPlan[]);
        if (Array.isArray(data.discountTiers)) setTiers(data.discountTiers as DiscountTier[]);
        if (data.contactLinks) setLinks(data.contactLinks as ContactLinks);
      })
      .catch(() => null);
    return () => {
      active = false;
    };
  }, []);

  async function handleActivate(e: React.FormEvent) {
    e.preventDefault();
    const cleaned = code.trim().toUpperCase();
    if (!cleaned) return;
    setSubmitting(true);
    setError(null);
    setErrorCode(null);
    try {
      const deviceId = await getOrCreatePersistentDeviceId();
      const deviceFingerprint = await getDeviceFingerprint();
      const res = await apiFetch('/api/key/activate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: cleaned, deviceId, deviceFingerprint }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error || 'Could not activate this key.');
        setErrorCode(typeof data.code === 'string' ? data.code : null);
        return;
      }
      if (data.serverTime) syncServerTime(data.serverTime);
      setNow(getSyncedNow());
      setSuccessInfo({
        user: data.user as AuthUser,
        durationLabel: String(data.durationLabel || 'Active'),
        expiresAt: Number(data.expiresAt),
      });
    } catch {
      setError('Unable to reach activation server. Please check your internet connection.');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleCopyPlanOrder(plan: PricingPlan) {
    const msg = `Hi, I want to buy AuraGrid Activation Key: ${plan.label} (${plan.currency}${plan.price}). Please send payment details.`;
    try {
      await navigator.clipboard.writeText(msg);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = msg;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
    }
    setCopiedPlanId(plan.id);
    window.setTimeout(() => setCopiedPlanId(null), 2200);
  }

  const tgChannel = links?.telegramChannelUrl || 'https://t.me/Sell_for_helping';
  const tgAdmin = links?.telegramUsername || '@Rud_Admin';
  const tgAdminUrl = tgAdmin ? `https://t.me/${tgAdmin.replace(/^@/, '')}` : null;
  const waNum = links?.whatsappNumber ? links.whatsappNumber.replace(/[^\d]/g, '') : '';
  const waUrl = waNum
    ? `https://wa.me/${waNum}?text=${encodeURIComponent('Hi, I want to buy an AuraGrid Activation Key.')}`
    : null;

  const activeError = error || notice?.message || null;
  const activeErrorCode = errorCode || notice?.code || null;

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 dark:bg-[#080B10] text-slate-900 dark:text-[#F1F5F9]">
      <header className="flex items-center justify-between px-4 sm:px-6 py-3.5 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0E131B]">
        <div className="flex items-center gap-2.5 min-w-0">
          <span className="inline-flex items-center justify-center w-8 h-8 rounded-lg bg-emerald-600 text-white shrink-0 shadow-sm">
            <Layers className="w-4 h-4" />
          </span>
          <span className="font-display text-base font-bold tracking-tight">AuraGrid</span>
          <span className="hidden sm:inline text-xs text-slate-400">·</span>
          <span className="hidden sm:inline text-xs text-slate-500 dark:text-slate-400 truncate">
            Device-Locked Access
          </span>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={onToggleTheme}
            className="p-2 rounded-md border border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
            aria-label="Toggle theme"
          >
            {dark ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </button>
          <button
            type="button"
            onClick={onOpenAdmin}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-medium rounded-md border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:text-emerald-600 dark:hover:text-emerald-400 hover:border-emerald-500/40 transition-colors"
            title="Login"
          >
            <LogIn className="w-3.5 h-3.5" />
            <span>Login</span>
          </button>
        </div>
      </header>

      <main className="flex-1 flex items-center justify-center p-4 sm:p-6">
        {successInfo ? (
          <div className="w-full max-w-md rounded-xl border border-emerald-500/40 bg-white dark:bg-[#0E131B] p-7 text-center space-y-5 shadow-2xl">
            <div className="inline-flex items-center justify-center w-14 h-14 rounded-full bg-emerald-500/15 text-emerald-500 mx-auto">
              <CheckCircle2 className="w-8 h-8" />
            </div>
            <div className="space-y-1.5">
              <h1 className="font-display text-2xl font-bold text-emerald-600 dark:text-emerald-400">
                Key Activated!
              </h1>
              <p className="text-sm text-slate-600 dark:text-slate-300">
                Locked securely to this device for{' '}
                <strong className="font-mono">{successInfo.durationLabel}</strong>.
              </p>
            </div>

            <div className="rounded-lg border border-emerald-500/30 bg-slate-50 dark:bg-[#080B10] p-4 space-y-1 text-xs font-mono tabular-nums">
              <div className="text-slate-500 font-sans uppercase tracking-wider text-[10px]">
                Live Countdown Started
              </div>
              <div className="text-2xl font-bold tracking-wider text-emerald-600 dark:text-emerald-400">
                {formatCountdown(successInfo.expiresAt, now)}
              </div>
              <div className="text-[11px] text-slate-500 font-sans">
                Expires {new Date(successInfo.expiresAt).toLocaleString()}
              </div>
            </div>

            <div className="inline-flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400">
              <Lock className="w-3.5 h-3.5 text-emerald-500" />
              <span>1 Key = 1 Device Only (other devices will be blocked)</span>
            </div>

            <button
              type="button"
              onClick={() => onActivated(successInfo.user, successInfo.expiresAt)}
              className="w-full py-2.5 px-4 text-sm font-semibold rounded-lg bg-emerald-600 text-white hover:bg-emerald-500 transition-colors"
            >
              Start Working Now
            </button>
          </div>
        ) : (
          <div className="w-full max-w-lg space-y-4">
            <form
              onSubmit={handleActivate}
              className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0E131B] p-6 space-y-4 shadow-xl"
            >
              <div className="space-y-1.5">
                <div className={`inline-flex items-center justify-center w-10 h-10 rounded-lg ${expired ? 'bg-rose-500/15 text-rose-500' : 'bg-emerald-500/15 text-emerald-500'}`}>
                  <KeyRound className="w-5 h-5" />
                </div>
                <h1 className="font-display text-xl font-bold tracking-tight">
                  {expired ? 'Activation Key Expired' : 'Enter Activation Key'}
                </h1>
                <p className="text-xs leading-relaxed text-slate-500 dark:text-slate-400">
                  {expired
                    ? 'Your access time has ended. Message support below to get a new activation key and continue.'
                    : 'No account or login required. Paste your activation key to unlock AuraGrid on this device.'}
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

              {activeError && (
                <div
                  className={`flex items-start gap-2 text-xs rounded-lg px-3 py-2.5 border ${
                    activeErrorCode === 'DEVICE_MISMATCH'
                      ? 'text-amber-800 dark:text-amber-200 bg-amber-500/10 border-amber-500/40'
                      : 'text-rose-700 dark:text-rose-300 bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-900/50'
                  }`}
                >
                  <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{activeError}</span>
                </div>
              )}

              <button
                type="submit"
                disabled={submitting || !code.trim()}
                className="w-full py-2.5 px-4 text-sm font-semibold rounded-lg bg-emerald-600 text-white hover:bg-emerald-500 disabled:opacity-50 transition-colors"
              >
                {submitting ? 'Verifying & Locking Device...' : 'Activate & Start'}
              </button>

              <div className="flex items-center justify-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400 pt-1">
                <Lock className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                <span>High Security: Each key locks strictly to 1 device &amp; auto-stops on expiry.</span>
              </div>
            </form>

            {/* Live Pricing Plans — Manual Inbox Purchase Only */}
            {plans.length > 0 && (
              <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0E131B] p-5 space-y-3 shadow-lg">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs font-semibold text-slate-700 dark:text-slate-300">
                    <Tag className="w-3.5 h-3.5 text-emerald-500" />
                    <span>Activation Key Pricing</span>
                  </div>
                  <span className="text-[11px] text-slate-500 dark:text-slate-400">
                    Tap a plan to copy order message
                  </span>
                </div>

                {tiers.length > 0 && (
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-emerald-700 dark:text-emerald-300 bg-emerald-500/10 border border-emerald-500/25 rounded-lg px-3 py-1.5">
                    {tiers.map((t) => (
                      <span key={t.minDays} className="font-mono tabular-nums">
                        {t.minDays}d+ <strong>{t.percentOff}% OFF</strong>
                      </span>
                    ))}
                  </div>
                )}

                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  {plans.map((plan) => {
                    const isCopied = copiedPlanId === plan.id;
                    return (
                      <button
                        key={plan.id}
                        type="button"
                        onClick={() => handleCopyPlanOrder(plan)}
                        className={`text-left rounded-lg border px-3 py-2 flex flex-col gap-0.5 transition-colors ${
                          isCopied
                            ? 'border-emerald-500 bg-emerald-500/10'
                            : 'border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#080B10] hover:border-emerald-500/50'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-1">
                          <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400 truncate">
                            {plan.label}
                          </span>
                          {isCopied ? (
                            <Check className="w-3 h-3 text-emerald-500 shrink-0" />
                          ) : (
                            <Copy className="w-3 h-3 text-slate-400 shrink-0 opacity-60" />
                          )}
                        </div>
                        <span className="font-mono text-base font-bold tabular-nums text-emerald-600 dark:text-emerald-400">
                          {plan.currency}
                          {plan.price}
                        </span>
                        {isCopied && (
                          <span className="text-[10px] font-semibold text-emerald-600 dark:text-emerald-400">
                            Copied! Send in inbox
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>

                {/* Manual Buy / Inbox Admin Contact Links */}
                <div className="pt-2 border-t border-slate-200/80 dark:border-slate-800/80 space-y-2">
                  <p className="text-[11px] text-center text-slate-500 dark:text-slate-400">
                    To buy an activation key, message directly in Inbox:
                  </p>
                  <div className="flex flex-wrap items-center justify-center gap-2 text-xs">
                    {tgAdminUrl && (
                      <a
                        href={tgAdminUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-sky-600 text-white hover:bg-sky-500 font-semibold transition-colors"
                      >
                        <Send className="w-3.5 h-3.5" />
                        <span>Inbox ({tgAdmin})</span>
                      </a>
                    )}

                    {waUrl && (
                      <a
                        href={waUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-emerald-600 text-white hover:bg-emerald-500 font-semibold transition-colors"
                      >
                        <MessageCircle className="w-3.5 h-3.5" />
                        <span>Inbox on WhatsApp</span>
                      </a>
                    )}

                    <a
                      href={tgChannel}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-sky-500/40 bg-sky-500/10 text-sky-700 dark:text-sky-300 hover:bg-sky-500/20 font-medium transition-colors"
                    >
                      <Send className="w-3.5 h-3.5" />
                      <span>Telegram Channel</span>
                      <ExternalLink className="w-3 h-3 opacity-70" />
                    </a>
                  </div>
                </div>
              </section>
            )}
          </div>
        )}
      </main>
    </div>
  );
}
