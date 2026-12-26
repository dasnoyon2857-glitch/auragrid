import React from 'react';
import { ExternalLink, Send, X } from 'lucide-react';
import type { ContactLinks } from '../../shared/types.ts';

interface TelegramJoinModalProps {
  open: boolean;
  contactLinks?: ContactLinks;
  referralCode?: string | null;
  referralsEnabled?: boolean;
  onClose: () => void;
}

export const TelegramJoinModal = React.memo(function TelegramJoinModal({
  open,
  contactLinks,
  onClose,
}: TelegramJoinModalProps) {
  if (!open) return null;

  const channelUrl = contactLinks?.telegramChannelUrl || 'https://t.me/Sell_for_helping';
  const adminUsername = contactLinks?.telegramUsername || '@Rud_Admin';
  const adminHref = adminUsername
    ? `https://t.me/${adminUsername.replace(/^@/, '')}`
    : null;

  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label="Join Telegram Channel"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="relative w-full max-w-md rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0E131B] text-slate-900 dark:text-[#F1F5F9] shadow-2xl overflow-hidden"
      >
        <button
          type="button"
          onClick={onClose}
          aria-label="Close popup"
          className="absolute top-3 right-3 p-1.5 rounded-lg text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
        >
          <X className="w-4 h-4" />
        </button>

        <div className="p-6 text-center space-y-4">
          <div className="inline-flex items-center justify-center w-14 h-14 rounded-full bg-sky-500/15 text-sky-500 mx-auto">
            <Send className="w-7 h-7" />
          </div>

          <div className="space-y-1.5">
            <h2 className="font-display text-lg font-bold tracking-tight">
              Welcome to AuraGrid!
            </h2>
            <p className="text-xs leading-relaxed text-slate-500 dark:text-slate-400">
              Join our official Telegram channel for instant updates, offers, pricing announcements, and direct help.
            </p>
          </div>

          <div className="space-y-2.5 pt-1">
            <a
              href={channelUrl}
              target="_blank"
              rel="noopener noreferrer"
              onClick={onClose}
              className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 text-sm font-semibold rounded-lg bg-sky-500 text-white hover:bg-sky-400 transition-colors"
            >
              <Send className="w-4 h-4" />
              <span>Join Telegram Channel</span>
              <ExternalLink className="w-3.5 h-3.5 opacity-80" />
            </a>

            {adminHref && (
              <a
                href={adminHref}
                target="_blank"
                rel="noopener noreferrer"
                className="w-full inline-flex items-center justify-center gap-1.5 py-2 px-4 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
              >
                <span>Contact Support ({adminUsername})</span>
                <ExternalLink className="w-3 h-3 opacity-60" />
              </a>
            )}

            <button
              type="button"
              onClick={onClose}
              className="w-full py-2 text-xs font-medium text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 transition-colors"
            >
              Maybe Later
            </button>
          </div>
        </div>
      </div>
    </div>
  );
});
