import React, { useEffect, useRef, useState } from 'react';
import {
  Check,
  Clock,
  Cookie,
  Eraser,
  Gift,
  History,
  Instagram,
  Keyboard,
  Layers,
  Lock,
  LogOut,
  Moon,
  Play,
  Send,
  ShoppingBag,
  Smartphone,
  Sun,
  Upload,
  X,
} from 'lucide-react';
import type {
  AuthUser,
  BrowserFileChooserPayload,
  BrowserTabRecord,
  ContactLinks,
} from '../../shared/types.ts';
import { getSyncedNow } from '../lib/api.ts';
import { formatCountdown } from '../lib/time.ts';

interface MinimalBrowserPaneProps {
  tab: BrowserTabRecord;
  frameBase64: string | null;
  onClearSession: (id: string) => Promise<void>;
  onCopyCookies: (id: string) => Promise<number>;
  onRemoteInput: (id: string, input: Record<string, unknown>) => void;
  onWake: (id: string) => Promise<void>;
  onHide?: () => void;
  canHide?: boolean;
  pendingFileChooser?: BrowserFileChooserPayload | null;
  onResolveFileChooser?: (
    id: string,
    payload: {
      files?: Array<{ name: string; mimeType?: string; dataBase64: string }>;
      cancel?: boolean;
    }
  ) => Promise<void>;
}

function MinimalBrowserPane({
  tab,
  frameBase64,
  onClearSession,
  onCopyCookies,
  onRemoteInput,
  onWake,
  onHide,
  canHide,
  pendingFileChooser,
  onResolveFileChooser,
}: MinimalBrowserPaneProps) {
  const [clearing, setClearing] = useState(false);
  const [copying, setCopying] = useState(false);
  const [copiedCount, setCopiedCount] = useState<number | null>(null);
  const [focused, setFocused] = useState(false);
  const [showTypeBar, setShowTypeBar] = useState(false);
  const [typeDraft, setTypeDraft] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [uploadingChooser, setUploadingChooser] = useState(false);
  const [ripple, setRipple] = useState<{ leftPct: number; topPct: number; key: number } | null>(null);

  const imgRef = useRef<HTMLImageElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const viewportW = 360;
  const viewportH = 640;

  useEffect(() => {
    if (!ripple) return;
    const t = window.setTimeout(() => setRipple(null), 400);
    return () => clearTimeout(t);
  }, [ripple]);

  function getScaledCoords(e: React.MouseEvent<HTMLImageElement>) {
    const el = imgRef.current || e.currentTarget;
    if (!el) return { nx: 0, ny: 0, x: 0, y: 0, leftPct: 50, topPct: 50 };
    const rect = el.getBoundingClientRect();
    // Image uses max-w-full max-h-full w-auto h-auto so rect matches exact rendered pixels
    const nx = Math.max(0, Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width)));
    const ny = Math.max(0, Math.min(1, (e.clientY - rect.top) / Math.max(1, rect.height)));
    const cRect = containerRef.current?.getBoundingClientRect() || rect;
    return {
      nx,
      ny,
      x: Math.round(nx * viewportW),
      y: Math.round(ny * viewportH),
      leftPct: Math.max(0, Math.min(100, ((e.clientX - cRect.left) / Math.max(1, cRect.width)) * 100)),
      topPct: Math.max(0, Math.min(100, ((e.clientY - cRect.top) / Math.max(1, cRect.height)) * 100)),
    };
  }

  function handleKeyDown(e: React.KeyboardEvent<HTMLDivElement>) {
    if (!focused) return;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'v') return;
    if (['Shift', 'Control', 'Alt', 'Meta', 'CapsLock'].includes(e.key)) return;
    e.preventDefault();
    e.stopPropagation();
    if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
      onRemoteInput(tab.id, { type: 'type', text: e.key });
      return;
    }
    const mapped = e.key === ' ' ? 'Space' : e.key;
    onRemoteInput(tab.id, { type: 'keydown', key: mapped });
    onRemoteInput(tab.id, { type: 'keyup', key: mapped });
  }

  function handlePaste(e: React.ClipboardEvent<HTMLDivElement>) {
    if (!focused) return;
    const text = e.clipboardData.getData('text/plain');
    if (text) {
      e.preventDefault();
      onRemoteInput(tab.id, { type: 'type', text });
    }
  }

  async function handleFileSelect(e: React.ChangeEvent<HTMLInputElement>) {
    const fileList = e.target.files;
    if (!fileList || fileList.length === 0 || !onResolveFileChooser) return;
    setUploadingChooser(true);
    try {
      const files: Array<{ name: string; mimeType?: string; dataBase64: string }> = [];
      for (const file of Array.from(fileList)) {
        const b64 = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result || ''));
          reader.onerror = () => reject(new Error('Failed to read file'));
          reader.readAsDataURL(file);
        });
        files.push({ name: file.name, mimeType: file.type || 'image/png', dataBase64: b64 });
      }
      await onResolveFileChooser(tab.id, { files });
    } finally {
      setUploadingChooser(false);
      e.target.value = '';
    }
  }

  return (
    <div className="w-full max-w-[388px] mx-auto flex flex-col rounded-2xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0E131B] overflow-hidden shadow-lg">
      {/* Strictly locked minimal header: Fixed Instagram + Clear Data + Copy Cookies */}
      <div className="flex items-center justify-between gap-2 px-3 py-2.5 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0A0E14]">
        <div className="flex items-center gap-2 min-w-0">
          <span className="inline-flex items-center justify-center w-6 h-6 rounded-md bg-gradient-to-tr from-amber-500 via-pink-500 to-purple-600 text-white shrink-0">
            <Instagram className="w-3.5 h-3.5" />
          </span>
          <span className="text-xs font-semibold text-slate-900 dark:text-slate-100 whitespace-nowrap">
            Instagram
          </span>
          <span className="text-slate-300 dark:text-slate-700">·</span>
          <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400 whitespace-nowrap">
            {tab.label}
          </span>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            disabled={clearing}
            onClick={async () => {
              setClearing(true);
              setErrorMsg(null);
              try {
                await onClearSession(tab.id);
              } catch (err) {
                setErrorMsg(err instanceof Error ? err.message : 'Clear failed.');
              } finally {
                setClearing(false);
              }
            }}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300 hover:bg-amber-500/20 disabled:opacity-50 whitespace-nowrap transition-colors"
          >
            <Eraser className={`w-3.5 h-3.5 ${clearing ? 'animate-pulse' : ''}`} />
            <span>{clearing ? 'Clearing...' : 'Clear Data'}</span>
          </button>

          <button
            type="button"
            disabled={copying}
            onClick={async () => {
              setCopying(true);
              setErrorMsg(null);
              try {
                const count = await onCopyCookies(tab.id);
                setCopiedCount(count);
                window.setTimeout(() => setCopiedCount(null), 2200);
              } catch (err) {
                setErrorMsg(err instanceof Error ? err.message : 'Copy failed.');
              } finally {
                setCopying(false);
              }
            }}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/20 disabled:opacity-50 whitespace-nowrap transition-colors"
          >
            {copiedCount !== null ? (
              <Check className="w-3.5 h-3.5 text-emerald-500" />
            ) : (
              <Cookie className="w-3.5 h-3.5" />
            )}
            <span>
              {copying
                ? 'Copying...'
                : copiedCount !== null
                  ? `Copied (${copiedCount})`
                  : 'Copy Cookies'}
            </span>
          </button>
          <button
            type="button"
            onClick={() => setShowTypeBar((v) => !v)}
            title="টাইপ করার বক্স খুলুন (Type Text)"
            className={`p-1.5 rounded-lg border transition-colors ${
              showTypeBar
                ? 'border-emerald-500 bg-emerald-500/15 text-emerald-600 dark:text-emerald-300'
                : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            <Keyboard className="w-3.5 h-3.5" />
          </button>

          {canHide && onHide && (
            <button
              type="button"
              onClick={onHide}
              title="এই ব্রাউজারটি বন্ধ/লুকান (Hide Device)"
              className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-500 hover:text-rose-500 hover:border-rose-500/40 hover:bg-rose-500/10 transition-colors"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {showTypeBar && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!typeDraft) return;
            onRemoteInput(tab.id, { type: 'type', text: typeDraft });
            setTypeDraft('');
          }}
          className="flex items-center gap-1.5 px-2.5 py-2 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0A0E14]"
        >
          <input
            type="text"
            value={typeDraft}
            onChange={(e) => setTypeDraft(e.target.value)}
            placeholder="প্রথমে ইনপুট ঘরে ক্লিক করে এখানে লিখুন..."
            className="flex-1 min-w-0 px-2.5 py-1.5 text-xs rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#080B10] focus:outline-none focus:ring-1 focus:ring-emerald-500"
          />
          <button
            type="submit"
            className="px-2.5 py-1.5 text-xs font-semibold rounded-md bg-emerald-600 text-white hover:bg-emerald-500 shrink-0"
          >
            Send
          </button>
        </form>
      )}

      {pendingFileChooser && onResolveFileChooser && (
        <div className="flex items-center gap-2 px-3 py-1.5 text-xs border-b border-emerald-500/40 bg-emerald-500/10">
          <Upload className="w-3.5 h-3.5 text-emerald-500" />
          <input
            ref={fileInputRef}
            type="file"
            multiple={pendingFileChooser.multiple}
            onChange={handleFileSelect}
            className="hidden"
          />
          <button
            type="button"
            disabled={uploadingChooser}
            onClick={() => fileInputRef.current?.click()}
            className="px-2.5 py-1 rounded bg-emerald-600 text-white font-medium"
          >
            {uploadingChooser ? 'Uploading...' : 'Select File'}
          </button>
          <button
            type="button"
            onClick={() => onResolveFileChooser(tab.id, { cancel: true })}
            className="ml-auto p-1 hover:text-rose-500"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {errorMsg && (
        <div className="px-3 py-1.5 text-xs bg-rose-500/10 text-rose-600 dark:text-rose-300 border-b border-rose-500/30">
          {errorMsg}
        </div>
      )}

      <div
        ref={containerRef}
        tabIndex={0}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        onKeyDown={handleKeyDown}
        onPaste={handlePaste}
        className={`relative w-full aspect-[9/16] bg-[#05070A] flex items-center justify-center overflow-hidden outline-none select-none ${
          focused ? 'ring-2 ring-inset ring-emerald-500/60' : ''
        }`}
      >
        {frameBase64 ? (
          <img
            ref={imgRef}
            src={`data:image/jpeg;base64,${frameBase64}`}
            alt={tab.label}
            draggable={false}
            onMouseDown={(e) => {
              e.preventDefault();
              containerRef.current?.focus({ preventScroll: true });
            }}
            onClick={(e) => {
              containerRef.current?.focus({ preventScroll: true });
              const c = getScaledCoords(e);
              setRipple({ leftPct: c.leftPct, topPct: c.topPct, key: Date.now() });
              onRemoteInput(tab.id, { type: 'click', nx: c.nx, ny: c.ny, x: c.x, y: c.y });
            }}
            onWheel={(e) => {
              onRemoteInput(tab.id, {
                type: 'wheel',
                deltaX: Math.round(e.deltaX),
                deltaY: Math.round(e.deltaY),
              });
            }}
            className="w-full h-full object-fill select-none cursor-pointer touch-manipulation"
          />
        ) : (
          <div className="p-6 text-center space-y-2.5">
            <p className="text-xs text-slate-400">Starting {tab.label} (Mobile 9:16)...</p>
            <button
              type="button"
              onClick={() => onWake(tab.id)}
              className="px-3.5 py-2 text-xs font-semibold rounded-md bg-emerald-600 text-white hover:bg-emerald-500"
            >
              Start Browser
            </button>
          </div>
        )}

        {ripple && (
          <span
            key={ripple.key}
            style={{ left: `${ripple.leftPct}%`, top: `${ripple.topPct}%` }}
            className="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 w-4 h-4 rounded-full border-2 border-emerald-400 bg-emerald-400/20 animate-ping"
          />
        )}
      </div>
    </div>
  );
}

interface UserPortalViewProps {
  user: AuthUser;
  tabs: BrowserTabRecord[];
  frames: Record<string, string>;
  fileChoosers: Record<string, BrowserFileChooserPayload | null>;
  dark: boolean;
  onToggleTheme: () => void;
  onLogout: () => void;
  onClearSession: (id: string) => Promise<void>;
  onCopyCookies: (id: string) => Promise<number>;
  onRemoteInput: (id: string, input: Record<string, unknown>) => void;
  onWake: (id: string) => Promise<void>;
  onResolveFileChooser: (
    id: string,
    payload: {
      files?: Array<{ name: string; mimeType?: string; dataBase64: string }>;
      cancel?: boolean;
    }
  ) => Promise<void>;
  contactLinks?: ContactLinks;
  referralsEnabled?: boolean;
  onOpenOrderModal?: (tab: 'order' | 'history' | 'referral') => void;
  previewMode?: boolean;
  onExitPreview?: () => void;
  onEnsureTabs?: () => Promise<void>;
  errorMessage?: string | null;
  onDismissError?: () => void;
}

export function UserPortalView({
  user,
  tabs,
  frames,
  fileChoosers,
  dark,
  onToggleTheme,
  onLogout,
  onClearSession,
  onCopyCookies,
  onRemoteInput,
  onWake,
  onResolveFileChooser,
  contactLinks,
  referralsEnabled = true,
  onOpenOrderModal,
  previewMode,
  onExitPreview,
  onEnsureTabs,
  errorMessage,
  onDismissError,
}: UserPortalViewProps) {
  const [now, setNow] = useState(getSyncedNow());

  useEffect(() => {
    const t = window.setInterval(() => setNow(getSyncedNow()), 1000);
    return () => clearInterval(t);
  }, []);

  const remainingMs = user.licenseExpiresAt ? user.licenseExpiresAt - now : 0;
  const expiringSoon = remainingMs > 0 && remainingMs < 15 * 60_000;
  const tgAdmin = contactLinks?.telegramUsername || '@Rud_Admin';
  const tgAdminUrl = `https://t.me/${tgAdmin.replace(/^@/, '')}`;

  const twoTabs = tabs.slice(0, 2);
  const [ensuringTabs, setEnsuringTabs] = useState(false);
  const [hiddenTabIds, setHiddenTabIds] = useState<string[]>([]);
  const autoEnsuredRef = useRef(false);

  useEffect(() => {
    if (twoTabs.length < 2 && onEnsureTabs && !autoEnsuredRef.current) {
      autoEnsuredRef.current = true;
      setEnsuringTabs(true);
      onEnsureTabs().finally(() => setEnsuringTabs(false));
    }
  }, [twoTabs.length, onEnsureTabs]);

  const visibleTwoTabs = twoTabs.filter((t) => !hiddenTabIds.includes(t.id));
  const shownTabs = visibleTwoTabs.length > 0 ? visibleTwoTabs : twoTabs.slice(0, 1);

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 dark:bg-[#080B10] text-slate-900 dark:text-[#F1F5F9]">
      {previewMode && (
        <div className="px-4 py-2 bg-emerald-600 text-white text-xs flex items-center justify-between gap-3 shrink-0">
          <span className="font-medium">
            User Panel Preview — This is the exact minimal locked layout users see after activation.
          </span>
          {onExitPreview && (
            <button
              type="button"
              onClick={onExitPreview}
              className="px-2.5 py-1 rounded bg-white/15 hover:bg-white/25 font-semibold whitespace-nowrap transition-colors"
            >
              Back to Control Panel
            </button>
          )}
        </div>
      )}
      <header className="h-14 px-4 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0E131B] flex items-center justify-between gap-4 shrink-0">
        <div className="flex items-center gap-3 min-w-0">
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
          <span className="hidden md:inline-flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wide px-2 py-0.5 rounded-full bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/30">
            <Lock className="w-2.5 h-2.5" />
            <span>Device Locked</span>
          </span>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {!previewMode && onOpenOrderModal && (
            <>
              <button
                type="button"
                onClick={() => onOpenOrderModal('order')}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md bg-emerald-600 text-white hover:bg-emerald-500 text-xs font-semibold whitespace-nowrap transition-colors"
              >
                <ShoppingBag className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Order Key</span>
              </button>
              <button
                type="button"
                onClick={() => onOpenOrderModal('history')}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-slate-800/60 hover:bg-slate-200 dark:hover:bg-slate-800 text-xs font-medium whitespace-nowrap transition-colors"
              >
                <History className="w-3.5 h-3.5" />
                <span className="hidden md:inline">হিস্ট্রি</span>
              </button>
              {referralsEnabled && (
                <button
                  type="button"
                  onClick={() => onOpenOrderModal('referral')}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-sky-500/40 bg-sky-500/10 text-sky-600 dark:text-sky-400 hover:bg-sky-500/20 text-xs font-medium whitespace-nowrap transition-colors"
                >
                  <Gift className="w-3.5 h-3.5" />
                  <span className="hidden md:inline">
                    Refer{(user.referralBonusAvailable || 0) > 0 ? ` (${user.referralBonusAvailable}m)` : ' 5–10m'}
                  </span>
                </button>
              )}
            </>
          )}

          {!previewMode && !onOpenOrderModal && (
            <a
              href={tgAdminUrl}
              target="_blank"
              rel="noopener noreferrer"
              title={`Message Support (${tgAdmin}) to buy/renew key`}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-sky-500/30 bg-sky-500/10 text-sky-600 dark:text-sky-400 hover:bg-sky-500/20 text-xs font-medium whitespace-nowrap transition-colors"
            >
              <Send className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Inbox Support</span>
            </a>
          )}

          <div
            title={
              user.licenseExpiresAt
                ? `Auto-locks at ${new Date(user.licenseExpiresAt).toLocaleString()}`
                : 'License countdown'
            }
            className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border text-xs font-mono font-semibold tabular-nums whitespace-nowrap ${
              expiringSoon
                ? 'border-rose-500/40 bg-rose-500/10 text-rose-600 dark:text-rose-400'
                : 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
            }`}
          >
            <Clock className="w-3.5 h-3.5" />
            <span>{formatCountdown(user.licenseExpiresAt, now)}</span>
          </div>

          <button
            type="button"
            onClick={onToggleTheme}
            className="p-2 rounded-md border border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800"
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

      {/* Prominent Live Access Countdown Strip */}
      {user.licenseExpiresAt && (
        <div
          className={`px-4 py-2 border-b flex flex-wrap items-center justify-between gap-2 shrink-0 ${
            expiringSoon
              ? 'bg-rose-500/10 border-rose-500/30 text-rose-700 dark:text-rose-300'
              : 'bg-emerald-500/10 border-emerald-500/25 text-slate-700 dark:text-slate-200'
          }`}
        >
          <div className="flex items-center gap-2.5 font-mono tabular-nums">
            <Clock className={`w-4 h-4 ${expiringSoon ? 'text-rose-500 animate-pulse' : 'text-emerald-600 dark:text-emerald-400'}`} />
            <span className="font-sans text-xs font-semibold">
              {expiringSoon ? 'মেয়াদ শীঘ্রই শেষ হচ্ছে:' : 'আপনার বাকি সময়:'}
            </span>
            <span className={`text-base sm:text-lg font-extrabold tracking-wide ${expiringSoon ? 'text-rose-600 dark:text-rose-400' : 'text-emerald-600 dark:text-emerald-400'}`}>
              {formatCountdown(user.licenseExpiresAt, now)}
            </span>
            <span className="hidden md:inline text-[11px] text-slate-500 dark:text-slate-400 font-sans">
              · শেষ হবে: {new Date(user.licenseExpiresAt).toLocaleString()}
            </span>
          </div>
          {expiringSoon && !previewMode && (
            onOpenOrderModal ? (
              <button
                type="button"
                onClick={() => onOpenOrderModal('order')}
                className="px-2.5 py-0.5 rounded bg-rose-600 text-white font-semibold hover:bg-rose-500 transition-colors"
              >
                Renew Key Now
              </button>
            ) : (
              <a
                href={tgAdminUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="px-2.5 py-0.5 rounded bg-rose-600 text-white font-semibold hover:bg-rose-500 transition-colors"
              >
                Buy New Key (Inbox)
              </a>
            )
          )}
        </div>
      )}

      <main className="flex-1 p-3 min-h-0">
        {twoTabs.length === 0 ? (
          <div className="h-[calc(100vh-8.5rem)] flex flex-col items-center justify-center gap-3 p-6 text-center rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0E131B]">
            <div className="inline-flex items-center justify-center w-12 h-12 rounded-full bg-emerald-500/15 text-emerald-500">
              <Instagram className={`w-6 h-6 ${ensuringTabs ? 'animate-pulse' : ''}`} />
            </div>
            <h2 className="font-display text-base font-bold">
              {ensuringTabs ? 'আপনার ২টি ব্রাউজার চালু হচ্ছে...' : '২টি মোবাইল ব্রাউজার প্রস্তুত'}
            </h2>
            <p className="text-xs max-w-sm text-slate-500 dark:text-slate-400">
              বাকি সময়: <span className="font-mono font-bold text-emerald-600 dark:text-emerald-400">{formatCountdown(user.licenseExpiresAt, now)}</span>
            </p>
            {errorMessage && (
              <div className="max-w-md w-full rounded-lg border border-amber-500/40 bg-amber-500/10 text-amber-800 dark:text-amber-200 px-3.5 py-2.5 text-xs flex items-start justify-between gap-2 text-left">
                <span>{errorMessage}</span>
                {onDismissError && (
                  <button
                    type="button"
                    onClick={onDismissError}
                    className="shrink-0 opacity-70 hover:opacity-100"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            )}
            {onEnsureTabs && (
              <button
                type="button"
                disabled={ensuringTabs}
                onClick={async () => {
                  setEnsuringTabs(true);
                  try {
                    await onEnsureTabs();
                  } finally {
                    setEnsuringTabs(false);
                  }
                }}
                className="inline-flex items-center gap-2 px-5 py-2.5 text-xs font-semibold rounded-lg bg-emerald-600 text-white hover:bg-emerald-500 disabled:opacity-50 transition-colors shadow-sm"
              >
                <Play className="w-4 h-4" />
                <span>{ensuringTabs ? 'চালু হচ্ছে...' : 'ব্রাউজার চালু করুন'}</span>
              </button>
            )}
          </div>
        ) : (
          <div className="space-y-3 max-w-4xl mx-auto">
            {/* Mobile 9:16 Device Switcher (1 or 2 Devices) */}
            <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0E131B]">
              <div className="flex items-center gap-2 text-xs font-semibold text-slate-700 dark:text-slate-200">
                <Smartphone className="w-4 h-4 text-emerald-500" />
                <span>মোবাইল ভিউ (9:16)</span>
              </div>
              <div className="flex items-center gap-1.5 flex-wrap">
                {twoTabs.map((t, idx) => {
                  const isHidden = !shownTabs.some((s) => s.id === t.id);
                  return (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => {
                        if (isHidden) {
                          setHiddenTabIds((prev) => prev.filter((id) => id !== t.id));
                        } else if (shownTabs.length > 1) {
                          setHiddenTabIds((prev) => [...prev, t.id]);
                        }
                      }}
                      className={`px-2.5 py-1 text-xs font-semibold rounded-md border transition-colors ${
                        !isHidden
                          ? 'border-emerald-500/60 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                          : 'border-slate-300 dark:border-slate-700 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800'
                      }`}
                    >
                      {t.label || `Browser ${idx + 1}`}: {isHidden ? 'OFF' : 'ON'}
                    </button>
                  );
                })}
                {twoTabs.length >= 2 && hiddenTabIds.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setHiddenTabIds([])}
                    className="px-2.5 py-1 text-xs font-semibold rounded-md bg-emerald-600 text-white hover:bg-emerald-500"
                  >
                    ২টি দেখান
                  </button>
                )}
              </div>
            </div>

            <div
              className={`grid gap-4 items-start justify-items-center ${
                shownTabs.length === 1 ? 'grid-cols-1' : 'grid-cols-1 md:grid-cols-2'
              }`}
            >
              {shownTabs.map((tab) => (
                <MinimalBrowserPane
                  key={tab.id}
                  tab={tab}
                  frameBase64={frames[tab.id] || null}
                  onClearSession={onClearSession}
                  onCopyCookies={onCopyCookies}
                  onRemoteInput={onRemoteInput}
                  onWake={onWake}
                  canHide={shownTabs.length > 1}
                  onHide={() => setHiddenTabIds((prev) => [...prev, tab.id])}
                  pendingFileChooser={fileChoosers[tab.id] || null}
                  onResolveFileChooser={onResolveFileChooser}
                />
              ))}
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
