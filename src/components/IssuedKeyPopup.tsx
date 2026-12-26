import React, { useState } from 'react';
import { Check, CheckCircle2, Copy, KeyRound, Sparkles, X } from 'lucide-react';
import type { PaymentOrderRecord } from '../../shared/types.ts';

interface IssuedKeyPopupProps {
  order: PaymentOrderRecord | null;
  onCopy?: (code: string) => void;
  onConnectNow: (code: string, orderId: string) => void;
  onClose: (orderId: string) => void;
}

export function IssuedKeyPopup({
  order,
  onCopy,
  onConnectNow,
  onClose,
}: IssuedKeyPopupProps) {
  const [copied, setCopied] = useState(false);

  if (!order || !order.generated_key_code) return null;

  const keyCode = order.generated_key_code;

  async function handleCopy() {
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
    setCopied(true);
    onCopy?.(keyCode);
    window.setTimeout(() => setCopied(false), 1800);
  }

  return (
    <div
      className="fixed inset-0 z-[75] flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
    >
      <div className="relative w-full max-w-md rounded-2xl border border-emerald-500/50 bg-white dark:bg-[#0E131B] text-slate-900 dark:text-[#F1F5F9] shadow-2xl p-6 space-y-5 overflow-hidden">
        <button
          type="button"
          onClick={() => onClose(order.id)}
          aria-label="Close"
          className="absolute top-3.5 right-3.5 p-1.5 rounded-md text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
        >
          <X className="w-4 h-4" />
        </button>

        <div className="text-center space-y-2 pt-1">
          <div className="inline-flex items-center justify-center w-14 h-14 rounded-2xl bg-emerald-500/15 text-emerald-500 mx-auto">
            <Sparkles className="w-7 h-7" />
          </div>
          <h2 className="font-display text-xl font-bold tracking-tight text-emerald-600 dark:text-emerald-400">
            Congratulations!
          </h2>
          <p className="text-sm font-medium text-slate-800 dark:text-slate-100">
            You Received Your Activation Key
          </p>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Your <span className="font-semibold text-slate-700 dark:text-slate-200">{order.plan_label}</span> order ({order.currency}{order.final_price} · {order.payment_method.toUpperCase()}) has been confirmed.
          </p>
        </div>

        <div className="rounded-xl border border-emerald-500/40 bg-emerald-500/10 p-4 space-y-3">
          <div className="flex items-center justify-between text-[11px] font-medium text-emerald-700 dark:text-emerald-300">
            <span className="inline-flex items-center gap-1.5">
              <KeyRound className="w-3.5 h-3.5" />
              <span>Your Personal Activation Key</span>
            </span>
            <span className="font-mono tabular-nums">{order.duration_hours}h access</span>
          </div>

          <div className="rounded-lg border border-emerald-500/30 bg-white dark:bg-[#080B10] px-3 py-3 text-center">
            <div className="font-mono text-lg sm:text-xl font-bold tracking-widest text-slate-900 dark:text-emerald-300 select-all break-all">
              {keyCode}
            </div>
          </div>

          <button
            type="button"
            onClick={handleCopy}
            className="w-full inline-flex items-center justify-center gap-1.5 py-2 px-3 text-xs font-semibold rounded-lg border border-emerald-500/50 bg-white dark:bg-[#080B10] text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/10 transition-colors"
          >
            {copied ? (
              <>
                <Check className="w-3.5 h-3.5" />
                <span>Key Copied!</span>
              </>
            ) : (
              <>
                <Copy className="w-3.5 h-3.5" />
                <span>Copy Activation Key</span>
              </>
            )}
          </button>
        </div>

        <div className="flex items-start gap-2 text-[11px] text-slate-500 dark:text-slate-400 bg-slate-50 dark:bg-[#080B10] border border-slate-200 dark:border-slate-800 rounded-lg px-3 py-2.5">
          <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0 mt-0.5" />
          <span>
            This key is locked exclusively to your account. Tap <strong>Connect Now</strong> to activate your exact ordered time and start your live countdown.
          </span>
        </div>

        <button
          type="button"
          onClick={() => onConnectNow(keyCode, order.id)}
          className="w-full py-2.5 px-4 text-sm font-semibold rounded-lg bg-emerald-600 text-white hover:bg-emerald-500 transition-colors"
        >
          Connect / Activate Now
        </button>
      </div>
    </div>
  );
}
