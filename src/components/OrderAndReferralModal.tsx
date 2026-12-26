import React, { useEffect, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Gift,
  History,
  KeyRound,
  ShoppingBag,
  Sparkles,
  X,
  Zap,
} from 'lucide-react';
import type {
  AuthUser,
  DiscountTier,
  PaymentMethod,
  PaymentNumbers,
  PaymentOrderRecord,
  PricingDurationUnit,
  PricingPlan,
  ReferralSummary,
} from '../../shared/types.ts';
import { apiFetch } from '../lib/api.ts';

interface OrderAndReferralModalProps {
  open: boolean;
  initialTab?: 'order' | 'history' | 'referral';
  user: AuthUser;
  pricingPlans: PricingPlan[];
  discountTiers: DiscountTier[];
  paymentNumbers: PaymentNumbers;
  orders: PaymentOrderRecord[];
  referralsEnabled?: boolean;
  onClose: () => void;
  onUserUpdated: (user: AuthUser, expiresAt?: number) => void;
  onRefresh: () => Promise<void>;
}

const METHOD_META: Record<PaymentMethod, { label: string; color: string }> = {
  bkash: { label: 'bKash', color: 'text-pink-600 dark:text-pink-400 border-pink-500/40 bg-pink-500/10' },
  nagad: { label: 'Nagad', color: 'text-orange-600 dark:text-orange-400 border-orange-500/40 bg-orange-500/10' },
};

function getOrderNumber(paymentNumbers: PaymentNumbers, method: PaymentMethod): string {
  if (method === 'nagad') return paymentNumbers.nagad;
  return paymentNumbers.bkash;
}

export function OrderAndReferralModal({
  open,
  initialTab = 'order',
  user,
  pricingPlans,
  discountTiers,
  paymentNumbers,
  orders: propOrders,
  referralsEnabled = true,
  onClose,
  onUserUpdated,
  onRefresh,
}: OrderAndReferralModalProps) {
  const [tab, setTab] = useState<'order' | 'history' | 'referral'>(initialTab);
  const [selectedPlanId, setSelectedPlanId] = useState<string>('');
  const [durationUnit, setDurationUnit] = useState<PricingDurationUnit>('days');
  const [durationValue, setDurationValue] = useState<number>(7);
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('bkash');
  const [trxId, setTrxId] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submittedOrder, setSubmittedOrder] = useState<PaymentOrderRecord | null>(null);
  const [connectingKeyCode, setConnectingKeyCode] = useState<string | null>(null);
  const [orderMsg, setOrderMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [orders, setOrders] = useState<PaymentOrderRecord[]>(propOrders || []);

  const [quote, setQuote] = useState<{
    planLabel: string;
    durationHours: number;
    basePrice: number;
    discountPercent: number;
    discountAmount: number;
    finalPrice: number;
    currency: string;
  } | null>(null);

  const [referral, setReferral] = useState<ReferralSummary | null>(null);
  const [claiming, setClaiming] = useState(false);
  const [refMsg, setRefMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  useEffect(() => {
    setTab(initialTab);
    setSubmittedOrder(null);
  }, [initialTab, open]);

  useEffect(() => {
    setOrders(propOrders || []);
  }, [propOrders]);

  useEffect(() => {
    if (!open) return;
    if (pricingPlans.length > 0 && !selectedPlanId) {
      const def = pricingPlans.find((p) => p.durationUnit === 'days' && p.durationValue === 7) || pricingPlans[0];
      setSelectedPlanId(def.id);
      setDurationUnit(def.durationUnit);
      setDurationValue(def.durationValue);
    }
    apiFetch('/api/orders/me')
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d?.orders) setOrders(d.orders);
      })
      .catch(() => null);
    apiFetch('/api/referrals/me')
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d?.summary) setReferral(d.summary as ReferralSummary);
      })
      .catch(() => null);
  }, [open, pricingPlans, selectedPlanId]);

  useEffect(() => {
    if (!open) return;
    let active = true;
    const timer = window.setTimeout(() => {
      apiFetch('/api/orders/quote', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          planId: selectedPlanId || null,
          durationUnit,
          durationValue,
        }),
      })
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => {
          if (active && d?.quote) setQuote(d.quote);
        })
        .catch(() => null);
    }, 120);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [open, selectedPlanId, durationUnit, durationValue]);

  if (!open) return null;

  async function copyText(text: string, tag: string) {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
    }
    setCopiedKey(tag);
    window.setTimeout(() => setCopiedKey(null), 1600);
  }

  async function handleAutoConnect(code: string, orderId?: string) {
    setConnectingKeyCode(code);
    setOrderMsg(null);
    try {
      if (orderId) {
        apiFetch(`/api/orders/${encodeURIComponent(orderId)}/key-popup-seen`, { method: 'POST' }).catch(() => null);
      }
      const res = await apiFetch('/api/auth/activate-key', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.user) {
        onUserUpdated(data.user as AuthUser, Number(data.expiresAt));
        await apiFetch('/api/tabs/ensure-user', { method: 'POST' }).catch(() => null);
        onClose();
      } else {
        setOrderMsg({ type: 'err', text: data.error || 'কি কানেক্ট করতে সমস্যা হয়েছে।' });
      }
    } catch {
      setOrderMsg({ type: 'err', text: 'সার্ভারে সংযোগ করা যাচ্ছে না।' });
    } finally {
      setConnectingKeyCode(null);
    }
  }

  async function handleSubmitOrder(e: React.FormEvent) {
    e.preventDefault();
    if (submitting) return;
    setSubmitting(true);
    setOrderMsg(null);
    try {
      const res = await apiFetch('/api/orders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          planId: selectedPlanId || null,
          durationUnit,
          durationValue,
          paymentMethod,
          trxId: trxId.trim(),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setOrderMsg({ type: 'err', text: data.error || 'অর্ডার সাবমিট করা যায়নি।' });
        return;
      }
      setTrxId('');
      if (Array.isArray(data.orders)) setOrders(data.orders);
      const created: PaymentOrderRecord = data.order || (data.orders && data.orders[0]) || {
        id: `ord_${Date.now()}`,
        user_id: user.id,
        user_name: user.name,
        user_email: user.email,
        plan_label: quote?.planLabel || `${durationValue} ${durationUnit}`,
        duration_value: durationValue,
        duration_unit: durationUnit,
        duration_hours: quote?.durationHours || 24,
        base_price: quote?.basePrice || 0,
        discount_percent: quote?.discountPercent || 0,
        discount_amount: quote?.discountAmount || 0,
        final_price: quote?.finalPrice || 0,
        currency: quote?.currency || '৳',
        payment_method: paymentMethod,
        sender_number: '',
        trx_id: trxId.trim(),
        status: 'pending',
        key_popup_seen: 0,
        created_at: Date.now(),
      };
      setSubmittedOrder(created);
      await onRefresh();
    } catch {
      setOrderMsg({ type: 'err', text: 'সার্ভারে সংযোগ করা যাচ্ছে না।' });
    } finally {
      setSubmitting(false);
    }
  }

  async function handleClaimBonus() {
    setClaiming(true);
    setRefMsg(null);
    try {
      const res = await apiFetch('/api/referrals/claim-bonus', { method: 'POST' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setRefMsg({ type: 'err', text: data.error || 'No bonus minutes available to claim.' });
        return;
      }
      if (data.summary) setReferral(data.summary as ReferralSummary);
      const mins = Number(data.claimedMinutes || 5);
      setRefMsg({
        type: 'ok',
        text: `${mins} minute(s) of free access added to your account! Live countdown started.`,
      });
      if (data.user) {
        onUserUpdated(data.user as AuthUser, Number(data.expiresAt));
      }
      await onRefresh();
    } catch {
      setRefMsg({ type: 'err', text: 'Unable to reach server.' });
    } finally {
      setClaiming(false);
    }
  }

  const activeNumber = getOrderNumber(paymentNumbers, paymentMethod);
  const configuredMethods = (['bkash', 'nagad'] as PaymentMethod[]).filter((m) =>
    Boolean(getOrderNumber(paymentNumbers, m))
  );
  const availMin = Math.min(10, Math.max(0, Number(referral?.bonusAvailable ?? user.referralBonusAvailable ?? 0)));
  const claimedMin = Math.min(10, Math.max(0, Number(referral?.bonusClaimedTotal ?? user.referralBonusClaimed ?? 0)));
  const refCode = referral?.referralCode || user.referralCode || '';
  const refLink = refCode ? `${window.location.origin}/?ref=${encodeURIComponent(refCode)}` : '';

  const pendingOrder = orders.find((o) => o.status === 'pending');
  const hasPendingOrder = Boolean(pendingOrder);
  const pendingCount = orders.filter((o) => o.status === 'pending').length;

  return (
    <div
      className="fixed inset-0 z-[65] flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
    >
      <div className="w-full max-w-2xl max-h-[92vh] flex flex-col rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0E131B] text-slate-900 dark:text-[#F1F5F9] shadow-2xl overflow-hidden">
        {/* Header & Tabs */}
        <div className="flex items-center justify-between px-4 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0A0E14] shrink-0">
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => {
                setTab('order');
                setSubmittedOrder(null);
              }}
              className={`inline-flex items-center gap-1.5 px-3.5 py-3 text-xs font-semibold border-b-2 transition-colors ${
                tab === 'order'
                  ? 'border-emerald-500 text-emerald-600 dark:text-emerald-400'
                  : 'border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
              }`}
            >
              <ShoppingBag className="w-3.5 h-3.5" />
              <span>অর্ডার কি (Order Key)</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setTab('history');
                setSubmittedOrder(null);
              }}
              className={`inline-flex items-center gap-1.5 px-3.5 py-3 text-xs font-semibold border-b-2 transition-colors ${
                tab === 'history'
                  ? 'border-emerald-500 text-emerald-600 dark:text-emerald-400'
                  : 'border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
              }`}
            >
              <History className="w-3.5 h-3.5" />
              <span>অর্ডার হিস্ট্রি (History)</span>
              {orders.length > 0 && (
                <span
                  className={`px-1.5 py-0.5 rounded-full font-mono text-[10px] ${
                    pendingCount > 0
                      ? 'bg-amber-500/20 text-amber-600 dark:text-amber-400 font-bold animate-pulse'
                      : 'bg-slate-200 dark:bg-slate-800 text-slate-600 dark:text-slate-400'
                  }`}
                >
                  {orders.length}
                </span>
              )}
            </button>
            <button
              type="button"
              onClick={() => {
                setTab('referral');
                setSubmittedOrder(null);
              }}
              className={`inline-flex items-center gap-1.5 px-3.5 py-3 text-xs font-semibold border-b-2 transition-colors ${
                tab === 'referral'
                  ? 'border-emerald-500 text-emerald-600 dark:text-emerald-400'
                  : 'border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
              }`}
            >
              <Gift className="w-3.5 h-3.5" />
              <span>রেফার ও আর্ন (5–10m)</span>
            </button>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-md text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-200/60 dark:hover:bg-slate-800"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {tab === 'order' && (
            submittedOrder ? (
              <div className="py-8 px-6 text-center space-y-4 rounded-xl border border-emerald-500/30 bg-emerald-500/10 dark:bg-emerald-950/20">
                <div className="w-16 h-16 rounded-full bg-emerald-500/20 text-emerald-500 flex items-center justify-center mx-auto animate-bounce">
                  <Sparkles className="w-8 h-8" />
                </div>
                <div className="space-y-1">
                  <h3 className="font-display text-lg font-bold text-emerald-600 dark:text-emerald-400">
                    🎉 আপনার অর্ডার সফলভাবে সাবমিট হয়েছে!
                  </h3>
                  <p className="text-xs text-slate-600 dark:text-slate-300 max-w-md mx-auto">
                    আপনার ট্রানজেকশন আইডি (<span className="font-mono font-bold select-all">{submittedOrder.trx_id}</span>) গ্রহণ করা হয়েছে। অ্যাডমিন ভেরিফাই করে অনুমোদন (Approve) করলেই আপনার স্ক্রিনে নোটিফিকেশন আসবে এবং অ্যাক্টিভেশন কি স্বয়ংক্রিয়ভাবে চালু হয়ে যাবে। সাধারণত ১-৫ মিনিটের মধ্যে অনুমোদন দেওয়া হয়।
                  </p>
                </div>

                <div className="max-w-xs mx-auto rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#080B10] p-3 text-left text-xs space-y-1.5 font-mono">
                  <div className="flex justify-between text-slate-500">
                    <span>প্ল্যান:</span>
                    <span className="font-bold text-slate-800 dark:text-slate-200">{submittedOrder.plan_label}</span>
                  </div>
                  <div className="flex justify-between text-slate-500">
                    <span>পেমেন্ট মেথড:</span>
                    <span className="font-bold uppercase text-slate-800 dark:text-slate-200">{submittedOrder.payment_method}</span>
                  </div>
                  <div className="flex justify-between text-slate-500">
                    <span>পরিশোধিত মূল্য:</span>
                    <span className="font-bold text-emerald-600 dark:text-emerald-400">{submittedOrder.currency}{submittedOrder.final_price}</span>
                  </div>
                  <div className="flex justify-between text-slate-500">
                    <span>স্ট্যাটাস:</span>
                    <span className="font-bold text-amber-500 animate-pulse">⏳ পেন্ডিং (যাচাই চলছে)</span>
                  </div>
                </div>

                <div className="pt-2 flex flex-col sm:flex-row items-center justify-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setSubmittedOrder(null);
                      setTab('history');
                    }}
                    className="w-full sm:w-auto px-4 py-2 text-xs font-semibold rounded-lg bg-emerald-600 text-white hover:bg-emerald-500 transition-colors shadow-sm"
                  >
                    📋 অর্ডার হিস্ট্রি দেখুন (View History)
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setSubmittedOrder(null);
                      onClose();
                    }}
                    className="w-full sm:w-auto px-4 py-2 text-xs font-semibold rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                  >
                    ঠিক আছে (Done)
                  </button>
                </div>
              </div>
            ) : (
              <>
                {/* Pending Order Notice if already exists */}
                {hasPendingOrder && (
                  <div className="p-3 rounded-xl border border-amber-500/40 bg-amber-500/10 text-amber-800 dark:text-amber-300 text-xs flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <Clock className="w-4 h-4 shrink-0 text-amber-500 animate-spin" />
                      <div className="space-y-0.5 min-w-0">
                        <div className="font-bold">আপনার একটি অর্ডার ইতিমধ্যে পেন্ডিং অবস্থায় রয়েছে</div>
                        <div className="text-[11px] opacity-90 truncate">
                          TrxID: <span className="font-mono font-semibold">{pendingOrder?.trx_id}</span> · অ্যাডমিন যাচাই করছেন। বারবার সাবমিট করার প্রয়োজন নেই।
                        </div>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setTab('history')}
                      className="px-2.5 py-1 text-[11px] font-bold rounded-lg bg-amber-500/20 hover:bg-amber-500/30 text-amber-900 dark:text-amber-200 shrink-0 whitespace-nowrap transition-colors"
                    >
                      হিস্ট্রি দেখুন
                    </button>
                  </div>
                )}
              {/* Discount tiers strip */}
              {discountTiers.length > 0 && (
                <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3.5 py-2.5 text-[11px] flex flex-wrap items-center gap-x-3 gap-y-1">
                  <span className="font-semibold text-emerald-700 dark:text-emerald-300">
                    Duration Discount / Commission:
                  </span>
                  {discountTiers.map((t) => (
                    <span
                      key={t.minDays}
                      className="font-mono tabular-nums text-emerald-800 dark:text-emerald-200"
                    >
                      {t.minDays}+ days = <strong>{t.percentOff}% OFF</strong>
                    </span>
                  ))}
                </div>
              )}

              <form onSubmit={handleSubmitOrder} className="space-y-4">
                {/* Preset plans */}
                <div className="space-y-2">
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                    1. Choose Duration
                  </label>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                    {pricingPlans.map((plan) => {
                      const active = selectedPlanId === plan.id;
                      return (
                        <button
                          key={plan.id}
                          type="button"
                          onClick={() => {
                            setSelectedPlanId(plan.id);
                            setDurationUnit(plan.durationUnit);
                            setDurationValue(plan.durationValue);
                          }}
                          className={`text-left px-3 py-2 rounded-lg border transition-colors ${
                            active
                              ? 'border-emerald-500 bg-emerald-500/10'
                              : 'border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#080B10] hover:border-slate-400'
                          }`}
                        >
                          <div className="text-[11px] text-slate-500 dark:text-slate-400">
                            {plan.label}
                          </div>
                          <div className="font-mono text-sm font-bold tabular-nums text-emerald-600 dark:text-emerald-400">
                            {plan.currency}
                            {plan.price}
                          </div>
                        </button>
                      );
                    })}
                  </div>

                  {/* Custom hours or days */}
                  <div className="flex items-center gap-2 pt-1">
                    <span className="text-[11px] text-slate-500 whitespace-nowrap">
                      Or custom:
                    </span>
                    <input
                      type="number"
                      min={1}
                      max={durationUnit === 'hours' ? 720 : 365}
                      value={durationValue}
                      onChange={(e) => {
                        setSelectedPlanId('');
                        setDurationValue(Math.max(1, Number(e.target.value) || 1));
                      }}
                      className="w-20 px-2.5 py-1.5 text-xs font-mono rounded-md border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#080B10]"
                    />
                    <select
                      value={durationUnit}
                      onChange={(e) => {
                        setSelectedPlanId('');
                        setDurationUnit(e.target.value === 'hours' ? 'hours' : 'days');
                      }}
                      className="px-2.5 py-1.5 text-xs rounded-md border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#080B10]"
                    >
                      <option value="hours">Hours</option>
                      <option value="days">Days</option>
                    </select>
                  </div>
                </div>

                {/* Live Quote Summary */}
                {quote && (
                  <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#080B10] p-3.5 flex flex-wrap items-center justify-between gap-3 text-xs font-mono tabular-nums">
                    <div className="space-y-0.5 font-sans">
                      <div className="font-semibold text-slate-800 dark:text-slate-100">
                        {quote.planLabel} ({quote.durationHours}h total)
                      </div>
                      <div className="text-[11px] text-slate-500">
                        Base: {quote.currency}
                        {quote.basePrice}
                        {quote.discountPercent > 0 && (
                          <span className="text-emerald-600 dark:text-emerald-400 font-semibold">
                            {' '}
                            · Discount {quote.discountPercent}% (-{quote.currency}
                            {quote.discountAmount})
                          </span>
                        )}
                      </div>
                    </div>
                    <div className="text-right">
                      <div className="text-[10px] font-sans uppercase tracking-wider text-slate-400">
                        Payable
                      </div>
                      <div className="text-xl font-bold text-emerald-600 dark:text-emerald-400">
                        {quote.currency}
                        {quote.finalPrice}
                      </div>
                    </div>
                  </div>
                )}

                {/* Payment Method */}
                <div className="space-y-2">
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                    2. Choose Payment Method &amp; Send Money
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    {(['bkash', 'nagad'] as PaymentMethod[]).map((m) => (
                      <button
                        key={m}
                        type="button"
                        onClick={() => setPaymentMethod(m)}
                        className={`py-2 text-xs font-bold rounded-lg border transition-colors ${
                          paymentMethod === m
                            ? METHOD_META[m].color
                            : 'border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#080B10] text-slate-500'
                        }`}
                      >
                        {METHOD_META[m].label}
                      </button>
                    ))}
                  </div>

                  <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#080B10] px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs">
                    <div className="min-w-0">
                      <div className="text-[10px] uppercase tracking-wider text-slate-400">
                        Send {METHOD_META[paymentMethod].label} To
                      </div>
                      <div className="font-mono font-bold text-sm text-slate-900 dark:text-white select-all">
                        {activeNumber || 'Number not set yet for this method'}
                      </div>
                      {paymentNumbers.note && (
                        <div className="text-[11px] text-slate-500">{paymentNumbers.note}</div>
                      )}
                    </div>
                    {activeNumber && (
                      <button
                        type="button"
                        onClick={() => copyText(activeNumber, `paynum_${paymentMethod}`)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-semibold rounded-md border border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/20 shrink-0"
                      >
                        {copiedKey === `paynum_${paymentMethod}` ? (
                          <Check className="w-3.5 h-3.5 text-emerald-500" />
                        ) : (
                          <Copy className="w-3.5 h-3.5" />
                        )}
                        <span>{copiedKey === `paynum_${paymentMethod}` ? 'Copied' : 'Copy'}</span>
                      </button>
                    )}
                  </div>

                  {configuredMethods.length > 0 && (
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                      {configuredMethods.map((m) => {
                        const num = getOrderNumber(paymentNumbers, m);
                        const tag = `quick_${m}`;
                        return (
                          <div
                            key={m}
                            className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1017] px-2.5 py-1.5 text-[11px]"
                          >
                            <div className="min-w-0">
                              <div className="text-[10px] font-semibold text-slate-500">
                                {METHOD_META[m].label}
                              </div>
                              <div className="font-mono font-bold text-slate-900 dark:text-slate-100 truncate select-all">
                                {num}
                              </div>
                            </div>
                            <button
                              type="button"
                              onClick={() => copyText(num, tag)}
                              className="inline-flex items-center gap-1 px-2 py-1 rounded border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-[10px] font-semibold shrink-0"
                            >
                              {copiedKey === tag ? (
                                <Check className="w-3 h-3 text-emerald-500" />
                              ) : (
                                <Copy className="w-3 h-3" />
                              )}
                              <span>{copiedKey === tag ? 'Copied' : 'Copy'}</span>
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* TrxID */}
                <div className="space-y-1">
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    3. Transaction ID (TrxID)
                  </label>
                  <input
                    type="text"
                    required
                    value={trxId}
                    onChange={(e) => setTrxId(e.target.value.toUpperCase())}
                    placeholder="e.g. BL91X72KQP"
                    className="w-full px-3 py-2 text-xs font-mono uppercase rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#080B10] focus:outline-none focus:ring-1 focus:ring-emerald-500"
                  />
                </div>

                {orderMsg && (
                  <p
                    className={`text-xs rounded-lg border px-3 py-2 ${
                      orderMsg.type === 'ok'
                        ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                        : 'border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-300'
                    }`}
                  >
                    {orderMsg.text}
                  </p>
                )}

                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full py-2.5 px-4 text-xs font-semibold rounded-lg bg-emerald-600 text-white hover:bg-emerald-500 disabled:opacity-50 transition-colors"
                >
                  {submitting
                    ? 'Submitting Order...'
                    : `Submit Order${quote ? ` (${quote.currency}${quote.finalPrice})` : ''}`}
                </button>
              </form>

              </>
            )
          )}

          {tab === 'history' && (
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="font-display text-sm font-bold">আপনার অর্ডার হিস্ট্রি</h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    এখানে আপনার পেমেন্ট ভেরিফিকেশন স্ট্যাটাস ও প্রাপ্ত অ্যাক্টিভেশন কি দেখতে পাবেন।
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => onRefresh()}
                  className="text-xs text-emerald-600 dark:text-emerald-400 hover:underline flex items-center gap-1 font-medium"
                >
                  <span>রিফ্রেশ করুন</span>
                </button>
              </div>

              {orders.length === 0 ? (
                <div className="py-12 px-6 text-center space-y-3 rounded-xl border border-dashed border-slate-300 dark:border-slate-800 bg-slate-50 dark:bg-[#080B10]">
                  <ShoppingBag className="w-8 h-8 text-slate-400 mx-auto" />
                  <h4 className="font-semibold text-sm">কোনো অর্ডার পাওয়া যায়নি</h4>
                  <p className="text-xs text-slate-500 max-w-xs mx-auto">
                    আপনি এখনও কোনো অ্যাক্টিভেশন কি অর্ডার করেননি। উপরের "অর্ডার কি" ট্যাব থেকে বিকাশ বা নগদের মাধ্যমে অর্ডার করুন।
                  </p>
                  <button
                    type="button"
                    onClick={() => setTab('order')}
                    className="px-3.5 py-1.5 text-xs font-semibold rounded-lg bg-emerald-600 text-white hover:bg-emerald-500 transition-colors"
                  >
                    এখনই অর্ডার করুন
                  </button>
                </div>
              ) : (
                <div className="space-y-3">
                  {orders.map((o) => (
                    <div
                      key={o.id}
                      className={`rounded-xl border p-4 space-y-3 transition-colors ${
                        o.status === 'approved'
                          ? 'border-emerald-500/40 bg-emerald-500/5'
                          : o.status === 'rejected'
                            ? 'border-rose-500/40 bg-rose-500/5'
                            : 'border-amber-500/40 bg-amber-500/5'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="space-y-0.5">
                          <div className="flex items-center gap-2">
                            <span className="font-bold text-sm text-slate-900 dark:text-slate-100">
                              {o.plan_label}
                            </span>
                            <span className="px-2 py-0.5 rounded text-[10px] font-mono font-bold uppercase tracking-wider bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400">
                              {o.payment_method}
                            </span>
                          </div>
                          <div className="text-xs text-slate-500 font-mono">
                            TrxID: <span className="font-semibold text-slate-700 dark:text-slate-300 select-all">{o.trx_id}</span>
                            {o.sender_number && <span> · প্রেরক: {o.sender_number}</span>}
                          </div>
                          <div className="text-[10px] text-slate-400">
                            অর্ডার সময়: {new Date(o.created_at).toLocaleString()}
                          </div>
                        </div>

                        <div className="text-right space-y-1">
                          <div className="font-mono font-bold text-sm text-slate-900 dark:text-white">
                            {o.currency}{o.final_price}
                          </div>
                          <span
                            className={`inline-flex px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wide border ${
                              o.status === 'approved'
                                ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                                : o.status === 'rejected'
                                  ? 'border-rose-500/50 bg-rose-500/15 text-rose-600 dark:text-rose-400'
                                  : 'border-amber-500/50 bg-amber-500/15 text-amber-600 dark:text-amber-400 animate-pulse'
                            }`}
                          >
                            {o.status === 'approved' ? 'অনুমোদিত' : o.status === 'rejected' ? 'বাতিল' : 'পেন্ডিং (যাচাই চলছে)'}
                          </span>
                        </div>
                      </div>

                      {o.status === 'approved' && o.generated_key_code && (
                        <div className="rounded-lg border border-emerald-500/30 bg-white dark:bg-[#080B10] p-3 space-y-2">
                          <div className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-400 flex items-center justify-between">
                            <span className="flex items-center gap-1.5">
                              <KeyRound className="w-3.5 h-3.5" />
                              <span>আপনার অ্যাক্টিভেশন কি:</span>
                            </span>
                            <span className="font-mono text-[10px] text-slate-400">মেয়াদ: {o.duration_hours} ঘণ্টা</span>
                          </div>
                          <div className="p-2 rounded bg-slate-50 dark:bg-slate-900 text-center font-mono font-bold text-sm sm:text-base text-emerald-600 dark:text-emerald-300 select-all break-all">
                            {o.generated_key_code}
                          </div>
                          <div className="flex items-center gap-2 pt-1">
                            <button
                              type="button"
                              onClick={() => copyText(o.generated_key_code!, `hist_${o.id}`)}
                              className="flex-1 py-1.5 px-3 text-xs font-semibold rounded-lg border border-emerald-500/40 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/10 flex items-center justify-center gap-1.5 transition-colors"
                            >
                              {copiedKey === `hist_${o.id}` ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                              <span>{copiedKey === `hist_${o.id}` ? 'কপি হয়েছে' : 'কি কপি করুন'}</span>
                            </button>
                            <button
                              type="button"
                              disabled={connectingKeyCode === o.generated_key_code}
                              onClick={() => handleAutoConnect(o.generated_key_code!, o.id)}
                              className="flex-1 py-1.5 px-3 text-xs font-semibold rounded-lg bg-emerald-600 text-white hover:bg-emerald-500 disabled:opacity-50 flex items-center justify-center gap-1.5 transition-colors shadow-sm"
                            >
                              <Zap className="w-3.5 h-3.5" />
                              <span>{connectingKeyCode === o.generated_key_code ? 'কানেক্ট হচ্ছে...' : '⚡ অটো কানেক্ট করুন'}</span>
                            </button>
                          </div>
                        </div>
                      )}

                      {o.status === 'rejected' && o.admin_note && (
                        <div className="text-xs text-rose-600 dark:text-rose-400 bg-rose-500/10 rounded-lg p-2.5">
                          <span className="font-semibold">অ্যাডমিন নোট:</span> {o.admin_note}
                        </div>
                      )}

                      {o.status === 'pending' && (
                        <div className="text-xs text-amber-700 dark:text-amber-300 bg-amber-500/10 rounded-lg p-2.5 flex items-center gap-2">
                          <Clock className="w-3.5 h-3.5 shrink-0 animate-spin text-amber-500" />
                          <span>অ্যাডমিন আপনার পেমেন্ট যাচাই করছেন। সাধারণত ১-৫ মিনিটের মধ্যে অনুমোদন করা হয়।</span>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {tab === 'referral' && (!referralsEnabled ? (
            <div className="py-12 px-6 text-center space-y-3 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#080B10]">
              <div className="inline-flex items-center justify-center w-12 h-12 rounded-full bg-slate-200/70 dark:bg-slate-800 text-slate-500 mx-auto">
                <Gift className="w-6 h-6" />
              </div>
              <h3 className="font-display text-base font-bold text-slate-900 dark:text-slate-100">
                রেফারেল এখন এভেলেবেল নাই
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 max-w-sm mx-auto">
                Referrals are currently unavailable. The referral program is temporarily paused. You can still order activation keys directly via bKash or Nagad.
              </p>
              <button
                type="button"
                onClick={() => setTab('order')}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-emerald-600 text-white hover:bg-emerald-500"
              >
                <ShoppingBag className="w-3.5 h-3.5" />
                <span>Go to Order Key</span>
              </button>
            </div>
          ) : (
            <div className="space-y-4">
              <div className="space-y-1.5">
                <h3 className="font-display text-sm font-bold">
                  Invite Friends &amp; Earn Free Access (5–10 Minutes Max)
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  1 Active Friend = <strong>5 mins</strong> · 2 Active Friends = <strong>7 mins</strong> · 3+ Active Friends = <strong>10 mins (Max Limit)</strong>.
                </p>
                <div className="rounded-lg border border-amber-500/35 bg-amber-500/10 px-3 py-2 text-[11px] leading-relaxed text-amber-800 dark:text-amber-200">
                  শর্ত: আপনার রেফার করা বন্ধু একাউন্ট খোলার পর ডিপোজিট/অর্ডার করে বা Activation Key দিয়ে একাউন্ট অ্যাক্টিভেট করলে তবেই রেফারেল কাউন্ট হবে এবং আপনি ফ্রি মিনিট পাবেন। শুধু একাউন্ট ক্রিয়েট করলে ফ্রি সময় পাওয়া যাবে না। সর্বোচ্চ সীমা ১০ মিনিট (৪-৫ জন বা বেশি রেফার করলেও ১০ মিনিটের বেশি হবে না)।
                </div>
              </div>

              <div className="grid grid-cols-3 gap-2 text-center text-[11px]">
                <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#080B10] px-2 py-2">
                  <div className="text-slate-500">1 Active Friend</div>
                  <div className="font-mono font-bold text-emerald-600 dark:text-emerald-400">5 min Total</div>
                </div>
                <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#080B10] px-2 py-2">
                  <div className="text-slate-500">2 Active Friends</div>
                  <div className="font-mono font-bold text-emerald-600 dark:text-emerald-400">7 min Total</div>
                </div>
                <div className="rounded-lg border border-emerald-500/35 bg-emerald-500/10 px-2 py-2">
                  <div className="text-emerald-700 dark:text-emerald-300">3+ Active Friends</div>
                  <div className="font-mono font-bold text-emerald-600 dark:text-emerald-400">10 min Max</div>
                </div>
              </div>

              <div className="grid grid-cols-3 gap-2.5 text-center">
                <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#080B10] p-3">
                  <div className="text-[10px] uppercase tracking-wider text-slate-400">Invited</div>
                  <div className="font-mono text-xl font-bold tabular-nums">
                    {referral?.totalInvited ?? 0}
                  </div>
                </div>
                <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#080B10] p-3">
                  <div className="text-[10px] uppercase tracking-wider text-slate-400">Activated</div>
                  <div className="font-mono text-xl font-bold tabular-nums text-sky-500">
                    {referral?.qualifiedCount ?? 0}
                  </div>
                </div>
                <div className="rounded-lg border border-emerald-500/40 bg-emerald-500/10 p-3">
                  <div className="text-[10px] uppercase tracking-wider text-emerald-600 dark:text-emerald-400">
                    Free Minutes Ready
                  </div>
                  <div className="font-mono text-xl font-bold tabular-nums text-emerald-600 dark:text-emerald-400">
                    {availMin}m
                  </div>
                  <div className="text-[10px] font-mono text-slate-500">
                    Used: {claimedMin}/10m
                  </div>
                </div>
              </div>

              {refLink && (
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                    Your Shareable Referral Link (Code: <span className="font-mono font-bold">{refCode}</span>)
                  </label>
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      readOnly
                      value={refLink}
                      className="flex-1 px-3 py-2 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#080B10]"
                    />
                    <button
                      type="button"
                      onClick={() => copyText(refLink, 'reflink')}
                      className="inline-flex items-center gap-1 px-3 py-2 text-xs font-semibold rounded-lg border border-emerald-500/40 text-emerald-600 dark:text-emerald-400 hover:bg-emerald-500/10 shrink-0"
                    >
                      {copiedKey === 'reflink' ? (
                        <Check className="w-3.5 h-3.5" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                      <span>{copiedKey === 'reflink' ? 'Copied' : 'Copy'}</span>
                    </button>
                  </div>
                </div>
              )}

              {refMsg && (
                <p
                  className={`text-xs rounded-lg border px-3 py-2 flex items-center gap-2 ${
                    refMsg.type === 'ok'
                      ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                      : 'border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-300'
                  }`}
                >
                  {refMsg.type === 'ok' && <CheckCircle2 className="w-4 h-4 shrink-0" />}
                  <span>{refMsg.text}</span>
                </p>
              )}

              <button
                type="button"
                disabled={claiming || availMin <= 0}
                onClick={handleClaimBonus}
                className="w-full py-2.5 px-4 text-xs font-semibold rounded-lg bg-emerald-600 text-white hover:bg-emerald-500 disabled:opacity-50 transition-colors"
              >
                {claiming
                  ? 'Activating Free Minutes...'
                  : claimedMin >= 10
                    ? '10m Max Limit Reached'
                    : availMin > 0
                      ? `Claim ${availMin}m Free Access`
                      : 'Waiting for Friend Key Activation'}
              </button>

              {/* My Invited Users List */}
              <div className="pt-2 space-y-2">
                <h4 className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                  My Invited Users ({referral?.invitedUsers?.length ?? 0})
                </h4>
                {!referral?.invitedUsers || referral.invitedUsers.length === 0 ? (
                  <div className="rounded-lg border border-dashed border-slate-300 dark:border-slate-700 p-4 text-center text-[11px] text-slate-500">
                    No friends have joined with your referral link yet. Share your link above — once a friend creates an account and activates a key, your free minutes unlock (up to 10m max).
                  </div>
                ) : (
                  <div className="divide-y divide-slate-200 dark:divide-slate-800 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#080B10] text-[11px]">
                    {referral.invitedUsers.map((inv) => (
                      <div
                        key={inv.id}
                        className="px-3 py-2 flex items-center justify-between gap-2"
                      >
                        <div className="min-w-0">
                          <div className="font-semibold text-slate-900 dark:text-slate-100 truncate">
                            {inv.name}
                          </div>
                          <div className="text-[10px] font-mono text-slate-500 truncate">
                            {inv.maskedEmail} · Joined {new Date(inv.joinedAt).toLocaleDateString()}
                          </div>
                        </div>
                        <span
                          className={`text-[10px] font-semibold shrink-0 ${
                            inv.qualified
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : 'text-amber-600 dark:text-amber-400'
                          }`}
                        >
                          {inv.qualified ? 'Activated (Counted)' : 'Needs Key Activation'}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
