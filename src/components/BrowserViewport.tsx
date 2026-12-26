import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Check,
  Cookie,
  Copy,
  Eraser,
  Fingerprint,
  Globe,
  Home,
  Instagram,
  Maximize2,
  Minimize2,
  Pause,
  Play,
  RefreshCw,
  RotateCw,
  Shield,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { COUNTRY_OPTIONS } from '../lib/countries.ts';
import type {
  BrowserFileChooserPayload,
  BrowserFingerprint,
  BrowserTabRecord,
  UserAgentCategory,
  UserAgentPreset,
} from '../../shared/types.ts';

interface BrowserViewportProps {
  tab: BrowserTabRecord;
  userAgentPresets: UserAgentPreset[];
  frameBase64: string | null;
  expanded: boolean;
  onToggleExpand: () => void;
  onNavigate: (
    id: string,
    action: 'goto' | 'back' | 'forward' | 'reload' | 'home',
    url?: string
  ) => Promise<{ ok: boolean; error?: string; url?: string } | void> | void;
  onClearSession: (id: string, rotateUa?: boolean) => Promise<void>;
  onCopyCookies: (id: string) => Promise<number>;
  onRotateUa: (id: string, reload: boolean, category?: UserAgentCategory | 'Random') => Promise<void>;
  onRotateProxy?: (id: string) => Promise<void>;
  onSetUserAgent: (id: string, userAgent: string, reload?: boolean) => Promise<void>;
  onCheckIp: (id: string) => Promise<void>;
  onSetProxy: (id: string, proxyUrl: string | null) => Promise<void>;
  onChangeCountry?: (id: string, country: string) => Promise<void>;
  onToggleAutoRotate: (id: string, next: boolean) => Promise<void>;
  onHibernate: (id: string) => Promise<void>;
  onWake: (id: string) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
  onRemoteInput: (id: string, input: Record<string, unknown>) => void;
  pendingFileChooser?: BrowserFileChooserPayload | null;
  onResolveFileChooser?: (
    id: string,
    payload: {
      files?: Array<{ name: string; mimeType?: string; dataBase64: string }>;
      cancel?: boolean;
    }
  ) => Promise<void>;
}

const UA_CATEGORIES: UserAgentCategory[] = ['Firefox', 'Android', 'iPhone', 'Samsung', 'Desktop'];

function formatProxyHost(proxyUrl: string | null): string | null {
  if (!proxyUrl) return null;
  try {
    const withScheme = /^[a-z0-9+.-]+:\/\//i.test(proxyUrl) ? proxyUrl : `http://${proxyUrl}`;
    const u = new URL(withScheme);
    return `${u.hostname}:${u.port}`;
  } catch {
    return proxyUrl.slice(0, 28);
  }
}

export function BrowserViewport({
  tab,
  userAgentPresets,
  frameBase64,
  expanded,
  onToggleExpand,
  onNavigate,
  onClearSession,
  onCopyCookies,
  onRotateUa,
  onRotateProxy,
  onSetUserAgent,
  onCheckIp,
  onSetProxy,
  onChangeCountry,
  onToggleAutoRotate,
  onHibernate,
  onWake,
  onDelete,
  onRemoteInput,
  pendingFileChooser,
  onResolveFileChooser,
}: BrowserViewportProps) {
  const [urlInput, setUrlInput] = useState(tab.url);
  const [navError, setNavError] = useState<string | null>(null);
  const [navigating, setNavigating] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [copyingCookies, setCopyingCookies] = useState(false);
  const [copiedCookieCount, setCopiedCookieCount] = useState<number | null>(null);
  const [rotatingUa, setRotatingUa] = useState(false);
  const [rotatingProxy, setRotatingProxy] = useState(false);
  const [checkingIp, setCheckingIp] = useState(false);
  const urlFocusedRef = useRef(false);
  const urlInputRef = useRef<HTMLInputElement | null>(null);
  const lastUrlEditAtRef = useRef(0);
  const lastHoverMoveAtRef = useRef(0);

  const [quickTypeText, setQuickTypeText] = useState('');
  const [showTypeBar, setShowTypeBar] = useState(false);
  const [showProxyBar, setShowProxyBar] = useState(false);
  const [showUaBar, setShowUaBar] = useState(false);
  const [proxyDraft, setProxyDraft] = useState(tab.proxy_url || '');
  const [uaDraft, setUaDraft] = useState(tab.user_agent || '');
  const [savingProxy, setSavingProxy] = useState(false);
  const [savingUa, setSavingUa] = useState(false);
  const [copiedUa, setCopiedUa] = useState(false);
  const [uploadingChooser, setUploadingChooser] = useState(false);
  const chooserFileInputRef = useRef<HTMLInputElement | null>(null);

  const [focused, setFocused] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [clickRipple, setClickRipple] = useState<{ leftPct: number; topPct: number; key: number } | null>(null);

  const imgRef = useRef<HTMLImageElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);

  const fp = useMemo<BrowserFingerprint | null>(() => {
    if (tab.fingerprint) return tab.fingerprint;
    try {
      return JSON.parse(tab.fingerprint_json) as BrowserFingerprint;
    } catch {
      return null;
    }
  }, [tab.fingerprint, tab.fingerprint_json]);

  const viewportW = fp?.isMobile ? 360 : 1280;
  const viewportH = fp?.isMobile ? 640 : 800;

  useEffect(() => {
    const isActivelyFocused =
      urlFocusedRef.current ||
      (typeof document !== 'undefined' && document.activeElement === urlInputRef.current);
    const recentlyEdited = Date.now() - lastUrlEditAtRef.current < 8000;
    if (!isActivelyFocused && !recentlyEdited) {
      setUrlInput(tab.url);
    }
  }, [tab.url]);

  useEffect(() => {
    setProxyDraft(tab.proxy_url || '');
  }, [tab.proxy_url]);

  useEffect(() => {
    setUaDraft(tab.user_agent || '');
  }, [tab.user_agent]);

  useEffect(() => {
    if (!confirmDelete) return;
    const t = window.setTimeout(() => setConfirmDelete(false), 3500);
    return () => clearTimeout(t);
  }, [confirmDelete]);

  useEffect(() => {
    if (!clickRipple) return;
    const t = window.setTimeout(() => setClickRipple(null), 450);
    return () => clearTimeout(t);
  }, [clickRipple]);

  function getScaledCoords(e: React.MouseEvent<HTMLImageElement>) {
    const el = imgRef.current || e.currentTarget;
    if (!el) return { nx: 0, ny: 0, x: 0, y: 0, leftPct: 50, topPct: 50 };
    const rect = el.getBoundingClientRect();
    // Image uses max-w-full max-h-full w-auto h-auto so rect equals exact frame pixels
    const nx = Math.max(0, Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width)));
    const ny = Math.max(0, Math.min(1, (e.clientY - rect.top) / Math.max(1, rect.height)));
    const cRect = containerRef.current?.getBoundingClientRect() || rect;
    const leftPct = Math.max(0, Math.min(100, ((e.clientX - cRect.left) / Math.max(1, cRect.width)) * 100));
    const topPct = Math.max(0, Math.min(100, ((e.clientY - cRect.top) / Math.max(1, cRect.height)) * 100));
    return {
      nx,
      ny,
      x: Math.round(nx * viewportW),
      y: Math.round(ny * viewportH),
      leftPct,
      topPct,
    };
  }

  async function handleUrlSubmit(e: React.FormEvent) {
    e.preventDefault();
    const target = urlInput.trim();
    if (!target || navigating) return;
    setNavError(null);
    setNavigating(true);
    lastUrlEditAtRef.current = 0;
    try {
      const result = await onNavigate(tab.id, 'goto', target);
      if (result && !result.ok) {
        setNavError(result.error || 'Could not open URL.');
        return;
      }
      if (result?.url) {
        setUrlInput(result.url);
      }
      urlFocusedRef.current = false;
      urlInputRef.current?.blur();
    } finally {
      setNavigating(false);
    }
  }

  async function handleSaveProxySubmit(e: React.FormEvent) {
    e.preventDefault();
    setSavingProxy(true);
    setNavError(null);
    try {
      await onSetProxy(tab.id, proxyDraft.trim() || null);
      setShowProxyBar(false);
    } catch (err) {
      setNavError(err instanceof Error ? err.message : 'Invalid proxy URL.');
    } finally {
      setSavingProxy(false);
    }
  }

  async function handleSaveUaSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!uaDraft.trim()) return;
    setSavingUa(true);
    setNavError(null);
    try {
      await onSetUserAgent(tab.id, uaDraft.trim(), true);
      setShowUaBar(false);
    } catch (err) {
      setNavError(err instanceof Error ? err.message : 'Invalid User-Agent.');
    } finally {
      setSavingUa(false);
    }
  }

  async function handleCopyUa() {
    try {
      await navigator.clipboard.writeText(tab.user_agent);
      setCopiedUa(true);
      window.setTimeout(() => setCopiedUa(false), 1400);
    } catch {
      // ignore
    }
  }

  async function handleChooserPcFiles(e: React.ChangeEvent<HTMLInputElement>) {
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
    } catch (err) {
      setNavError(err instanceof Error ? err.message : 'File upload failed');
    } finally {
      setUploadingChooser(false);
      e.target.value = '';
    }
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
    const mappedKey = e.key === ' ' ? 'Space' : e.key;
    onRemoteInput(tab.id, { type: 'keydown', key: mappedKey });
    onRemoteInput(tab.id, { type: 'keyup', key: mappedKey });
  }

  function handlePaste(e: React.ClipboardEvent<HTMLDivElement>) {
    if (!focused) return;
    const text = e.clipboardData.getData('text/plain');
    if (text) {
      e.preventDefault();
      onRemoteInput(tab.id, { type: 'type', text });
    }
  }

  const proxyHost = formatProxyHost(tab.proxy_url);
  const autoRotateOn = tab.auto_rotate_ua !== 0;
  const isHibernated = tab.hibernated === 1;
  const countryDisplay =
    tab.resolved_country_code && tab.resolved_country
      ? `${tab.resolved_country_code} · ${tab.resolved_country}`
      : tab.resolved_country || null;

  return (
    <div
      className={`flex flex-col rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111720] overflow-hidden ${
        expanded ? 'fixed inset-4 z-40 shadow-2xl' : 'h-full'
      }`}
    >
      {/* Row 1: Navigation + URL + Session Controls */}
      <div className="flex flex-wrap items-center gap-1.5 px-2.5 py-2 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0D1219]">
        <div className="flex items-center gap-0.5 shrink-0">
          <button
            type="button"
            onClick={() => onNavigate(tab.id, 'back')}
            title="Back"
            className="p-1.5 rounded-md text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800 transition-colors"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => onNavigate(tab.id, 'forward')}
            title="Forward"
            className="p-1.5 rounded-md text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800 transition-colors"
          >
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => onNavigate(tab.id, 'reload')}
            title={autoRotateOn ? 'Refresh Page (Rotates User-Agent)' : 'Refresh Page'}
            className="p-1.5 rounded-md text-emerald-600 dark:text-emerald-400 hover:bg-emerald-500/10 transition-colors"
          >
            <RotateCw className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => onNavigate(tab.id, 'home')}
            title="Go to Default Start URL"
            className="p-1.5 rounded-md text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800 transition-colors"
          >
            <Home className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* URL bar */}
        <form onSubmit={handleUrlSubmit} className="flex-1 min-w-[140px] flex items-center gap-1">
          <input
            ref={urlInputRef}
            type="text"
            value={urlInput}
            onFocus={() => {
              urlFocusedRef.current = true;
            }}
            onBlur={() => {
              urlFocusedRef.current = false;
            }}
            onChange={(e) => {
              setNavError(null);
              lastUrlEditAtRef.current = Date.now();
              setUrlInput(e.target.value);
            }}
            placeholder="Enter URL (e.g. https://browserleaks.com/ip)..."
            className="w-full px-2.5 py-1 text-xs font-mono rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0B0F14] text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-1 focus:ring-emerald-500"
          />
          <button
            type="submit"
            disabled={navigating || !urlInput.trim()}
            className="px-2.5 py-1 text-[11px] font-medium rounded-md bg-emerald-600 text-white hover:bg-emerald-500 disabled:opacity-50 whitespace-nowrap shrink-0 transition-colors"
          >
            {navigating ? '...' : 'Go'}
          </button>
        </form>

        {/* Action controls */}
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            disabled={navigating}
            onClick={async () => {
              const targetUrl = 'https://www.instagram.com/';
              setNavError(null);
              setNavigating(true);
              setUrlInput(targetUrl);
              try {
                const result = await onNavigate(tab.id, 'goto', targetUrl);
                if (result && !result.ok) {
                  setNavError(result.error || 'Could not open site.');
                }
              } finally {
                setNavigating(false);
              }
            }}
            title="Open instagram.com in this browser"
            className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded-md border border-pink-500/40 text-pink-600 dark:text-pink-400 hover:bg-pink-500/10 disabled:opacity-50 whitespace-nowrap shrink-0 transition-colors"
          >
            <Instagram className="w-3.5 h-3.5" />
            <span>IG</span>
          </button>

          <button
            type="button"
            disabled={clearing}
            onClick={async () => {
              setClearing(true);
              setNavError(null);
              try {
                await onClearSession(tab.id, true);
              } finally {
                setClearing(false);
              }
            }}
            title="Clear all cookies, cache & storage and restart with a fresh random User-Agent"
            className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded-md border border-amber-500/40 text-amber-700 dark:text-amber-300 hover:bg-amber-500/10 disabled:opacity-50 whitespace-nowrap shrink-0 transition-colors"
          >
            <Eraser className={`w-3 h-3 ${clearing ? 'animate-pulse' : ''}`} />
            <span>{clearing ? 'Clearing...' : 'Clear Data'}</span>
          </button>

          <button
            type="button"
            disabled={copyingCookies}
            onClick={async () => {
              setCopyingCookies(true);
              setNavError(null);
              try {
                const count = await onCopyCookies(tab.id);
                setCopiedCookieCount(count);
                window.setTimeout(() => setCopiedCookieCount(null), 2200);
              } catch (err) {
                setNavError(err instanceof Error ? err.message : 'Could not copy cookies.');
              } finally {
                setCopyingCookies(false);
              }
            }}
            title="Copy cookies as name=value; name2=value2 string"
            className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded-md border border-emerald-500/40 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/10 disabled:opacity-50 whitespace-nowrap shrink-0 transition-colors"
          >
            {copiedCookieCount !== null ? (
              <Check className="w-3 h-3 text-emerald-500" />
            ) : (
              <Cookie className="w-3 h-3" />
            )}
            <span>
              {copyingCookies
                ? 'Copying...'
                : copiedCookieCount !== null
                  ? `Copied (${copiedCookieCount})`
                  : 'Copy Cookies'}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setShowUaBar((v) => !v)}
            title="Select or edit User-Agent (Firefox, Android, iPhone, Samsung, Desktop)"
            className={`inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded-md border whitespace-nowrap shrink-0 transition-colors ${
              showUaBar
                ? 'border-emerald-500 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:border-emerald-500/60'
            }`}
          >
            <Fingerprint className="w-3 h-3" />
            <span>User-Agent</span>
          </button>

          <button
            type="button"
            disabled={rotatingUa}
            onClick={async () => {
              setRotatingUa(true);
              try {
                await onRotateUa(tab.id, true, 'Random');
              } finally {
                setRotatingUa(false);
              }
            }}
            title="Switch to a random User-Agent & reload"
            className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded-md border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:border-emerald-500/60 hover:text-emerald-600 dark:hover:text-emerald-400 whitespace-nowrap shrink-0 transition-colors"
          >
            <RefreshCw className={`w-3 h-3 ${rotatingUa ? 'animate-spin' : ''}`} />
            <span>Random UA</span>
          </button>

          {onRotateProxy && (
            <button
              type="button"
              disabled={rotatingProxy}
              onClick={async () => {
                setRotatingProxy(true);
                try {
                  await onRotateProxy(tab.id);
                } finally {
                  setRotatingProxy(false);
                }
              }}
              title="Switch to another proxy from your manual Proxy Pool"
              className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded-md border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:border-emerald-500/60 hover:text-emerald-600 dark:hover:text-emerald-400 whitespace-nowrap shrink-0 transition-colors"
            >
              <Shield className={`w-3 h-3 ${rotatingProxy ? 'animate-spin' : ''}`} />
              <span>Next Proxy</span>
            </button>
          )}

          <button
            type="button"
            disabled={checkingIp}
            onClick={async () => {
              setCheckingIp(true);
              try {
                await onCheckIp(tab.id);
              } finally {
                setCheckingIp(false);
              }
            }}
            title="Check outgoing IP address and country inside this browser"
            className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded-md border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:border-emerald-500/60 hover:text-emerald-600 dark:hover:text-emerald-400 whitespace-nowrap shrink-0 transition-colors"
          >
            <Globe className="w-3 h-3" />
            <span>{checkingIp ? 'Checking...' : 'Check IP'}</span>
          </button>

          <button
            type="button"
            onClick={() => setShowProxyBar((v) => !v)}
            title={tab.proxy_url ? `Assigned Proxy: ${tab.proxy_url}` : 'Configure manual proxy'}
            className={`inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded-md border whitespace-nowrap shrink-0 transition-colors ${
              tab.proxy_url
                ? 'border-emerald-500/50 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            <Shield className="w-3 h-3" />
            <span>{tab.proxy_url ? 'Proxy On' : 'Set Proxy'}</span>
          </button>

          <button
            type="button"
            onClick={() => setShowTypeBar((v) => !v)}
            title="Type/Paste text into active input field"
            className={`px-2 py-1 text-[11px] font-medium rounded-md border whitespace-nowrap shrink-0 transition-colors ${
              showTypeBar
                ? 'border-emerald-500 text-emerald-600 dark:text-emerald-300 bg-emerald-500/10'
                : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            Type
          </button>

          {isHibernated || !tab.alive ? (
            <button
              type="button"
              onClick={() => onWake(tab.id)}
              title="Wake Browser Process"
              className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded-md border border-emerald-500/40 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/10 whitespace-nowrap shrink-0"
            >
              <Play className="w-3 h-3" />
              <span>Wake</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => onHibernate(tab.id)}
              title="Pause Chromium process"
              className="p-1.5 rounded-md text-slate-500 dark:text-slate-400 hover:text-amber-500 hover:bg-amber-500/10 transition-colors"
            >
              <Pause className="w-3.5 h-3.5" />
            </button>
          )}

          <button
            type="button"
            onClick={onToggleExpand}
            title={expanded ? 'Exit Fullscreen' : 'Expand Fullscreen'}
            className="p-1.5 rounded-md text-slate-500 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800 transition-colors"
          >
            {expanded ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
          </button>

          <button
            type="button"
            onClick={() => {
              if (confirmDelete) {
                setConfirmDelete(false);
                onDelete(tab.id);
              } else {
                setConfirmDelete(true);
              }
            }}
            title="Close & Delete Session"
            className={`inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium whitespace-nowrap shrink-0 transition-colors ${
              confirmDelete
                ? 'bg-rose-600 text-white hover:bg-rose-500'
                : 'text-slate-500 hover:text-rose-500 hover:bg-rose-500/10'
            }`}
          >
            <Trash2 className="w-3.5 h-3.5" />
            {confirmDelete && <span>Confirm</span>}
          </button>
        </div>
      </div>

      {/* Row 2: Visible Session IP, Country & User-Agent strip */}
      <div className="flex flex-col gap-1 px-3 py-1.5 text-[11px] font-mono tabular-nums border-b border-slate-200/80 dark:border-slate-800/80 bg-white dark:bg-[#111720] text-slate-600 dark:text-slate-400">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            <span className="font-sans font-semibold text-slate-900 dark:text-slate-100">
              {tab.label}
            </span>
            <span className="text-slate-300 dark:text-slate-700">·</span>
            <span className={tab.resolved_ip ? 'text-emerald-600 dark:text-emerald-400 font-semibold' : ''}>
              {tab.resolved_ip
                ? `IP: ${tab.resolved_ip}${countryDisplay ? ` (${countryDisplay})` : ''}`
                : proxyHost
                  ? `Proxy: ${proxyHost}`
                  : 'Direct Connection'}
            </span>
            {onChangeCountry && (
              <>
                <span className="text-slate-300 dark:text-slate-700">·</span>
                <select
                  value={tab.preferred_country || 'RANDOM'}
                  onChange={(e) => onChangeCountry(tab.id, e.target.value)}
                  title="Target Country (sets browser locale/timezone & picks matching proxy when available)"
                  className="font-sans text-[10px] font-semibold px-1.5 py-0.5 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F14] text-emerald-700 dark:text-emerald-300 focus:outline-none focus:ring-1 focus:ring-emerald-500"
                >
                  {COUNTRY_OPTIONS.map((c) => (
                    <option key={c.code} value={c.code}>
                      {c.code === 'RANDOM' ? 'Country: Random' : `Target: ${c.code}`}
                    </option>
                  ))}
                </select>
              </>
            )}
            {!onChangeCountry && tab.preferred_country && tab.preferred_country !== 'RANDOM' && (
              <>
                <span className="text-slate-300 dark:text-slate-700">·</span>
                <span className="font-sans text-[10px] font-semibold text-emerald-600 dark:text-emerald-400">
                  Target: {tab.preferred_country}
                </span>
              </>
            )}
            <span className="text-slate-300 dark:text-slate-700">·</span>
            <span className="text-slate-700 dark:text-slate-200">
              {fp?.shortUa || 'Desktop'}
            </span>
            {fp?.isMobile && (
              <>
                <span className="text-slate-300 dark:text-slate-700">·</span>
                <span className="font-sans text-[10px] font-medium text-sky-600 dark:text-sky-400">
                  Mobile {viewportW}×{viewportH}
                </span>
              </>
            )}
            <span className="text-slate-300 dark:text-slate-700">·</span>
            <span>Rotation #{fp?.rotationCount ?? 1}</span>
          </div>

          <button
            type="button"
            onClick={() => onToggleAutoRotate(tab.id, !autoRotateOn)}
            className="font-sans text-[11px] font-medium hover:text-emerald-600 dark:hover:text-emerald-400 whitespace-nowrap shrink-0 transition-colors"
          >
            Auto-Rotate UA:{' '}
            <span className={autoRotateOn ? 'text-emerald-600 dark:text-emerald-400 font-semibold' : 'text-slate-400'}>
              {autoRotateOn ? 'ON' : 'OFF'}
            </span>
          </button>
        </div>

        <div className="flex items-center gap-2 text-[10px] text-slate-500 dark:text-slate-400 min-w-0">
          <span className="font-semibold text-slate-600 dark:text-slate-300 shrink-0">UA:</span>
          <span className="truncate select-all text-slate-700 dark:text-slate-300" title={tab.user_agent}>
            {tab.user_agent}
          </span>
          <button
            type="button"
            onClick={handleCopyUa}
            title="Copy active User-Agent string"
            className="shrink-0 text-slate-400 hover:text-emerald-500"
          >
            {copiedUa ? <Check className="w-3 h-3 text-emerald-500" /> : <Copy className="w-3 h-3" />}
          </button>
        </div>
      </div>

      {/* Expandable User-Agent Editor Bar */}
      {showUaBar && (
        <form
          onSubmit={handleSaveUaSubmit}
          className="flex flex-col gap-2 px-3 py-2.5 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0D1219]"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[11px] font-semibold text-slate-700 dark:text-slate-200">
              Select Preset (Firefox, Android, iPhone, Samsung, Desktop) or Paste Custom UA
            </span>
            <select
              value={userAgentPresets.some((p) => p.userAgent === uaDraft) ? uaDraft : ''}
              onChange={(e) => {
                if (e.target.value) setUaDraft(e.target.value);
              }}
              className="px-2 py-1 text-[11px] rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B0F14] focus:outline-none focus:ring-1 focus:ring-emerald-500"
            >
              <option value="">— Pick User-Agent Preset —</option>
              {UA_CATEGORIES.map((cat) => {
                const items = userAgentPresets.filter((p) => p.category === cat);
                if (items.length === 0) return null;
                return (
                  <optgroup key={cat} label={cat}>
                    {items.map((preset) => (
                      <option key={preset.id} value={preset.userAgent}>
                        {preset.label}
                      </option>
                    ))}
                  </optgroup>
                );
              })}
            </select>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="text"
              value={uaDraft}
              onChange={(e) => setUaDraft(e.target.value)}
              placeholder="Mozilla/5.0 ..."
              className="flex-1 min-w-[200px] px-2.5 py-1 text-xs font-mono rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B0F14] focus:outline-none focus:ring-1 focus:ring-emerald-500"
            />
            <button
              type="submit"
              disabled={savingUa || !uaDraft.trim()}
              className="px-3 py-1 text-xs font-medium rounded bg-emerald-600 text-white hover:bg-emerald-500 disabled:opacity-50"
            >
              {savingUa ? 'Applying...' : 'Apply UA & Reload'}
            </button>
          </div>
        </form>
      )}

      {/* Expandable File Chooser */}
      {pendingFileChooser && onResolveFileChooser && (
        <div className="flex flex-wrap items-center gap-2 px-3 py-2 text-xs border-b border-emerald-500/40 bg-emerald-500/10 text-emerald-900 dark:text-emerald-100">
          <Upload className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
          <span className="font-medium">File upload requested:</span>
          <input
            ref={chooserFileInputRef}
            type="file"
            multiple={pendingFileChooser.multiple}
            accept={pendingFileChooser.accept || '*/*'}
            onChange={handleChooserPcFiles}
            className="hidden"
          />
          <button
            type="button"
            disabled={uploadingChooser}
            onClick={() => chooserFileInputRef.current?.click()}
            className="px-2.5 py-1 rounded bg-emerald-600 text-white hover:bg-emerald-500 font-medium"
          >
            {uploadingChooser ? 'Uploading...' : 'Select File'}
          </button>
          <button
            type="button"
            onClick={() => onResolveFileChooser(tab.id, { cancel: true })}
            className="ml-auto inline-flex items-center gap-1 px-2 py-1 rounded border border-slate-400/40 hover:bg-slate-500/10"
          >
            <X className="w-3 h-3" />
            <span>Cancel</span>
          </button>
        </div>
      )}

      {navError && (
        <div className="flex items-center justify-between gap-2 px-3 py-1.5 text-xs border-b border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300">
          <span>{navError}</span>
          <button type="button" onClick={() => setNavError(null)} className="underline shrink-0">
            Dismiss
          </button>
        </div>
      )}

      {showProxyBar && (
        <form
          onSubmit={handleSaveProxySubmit}
          className="flex flex-wrap items-center gap-2 px-3 py-2 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0D1219]"
        >
          <Shield className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
          <input
            type="text"
            value={proxyDraft}
            onChange={(e) => setProxyDraft(e.target.value)}
            placeholder="ip:port:user:pass or http://user:pass@ip:port or socks5://ip:port"
            className="flex-1 min-w-[180px] px-2.5 py-1 text-xs font-mono rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B0F14] focus:outline-none focus:ring-1 focus:ring-emerald-500"
          />
          <button
            type="submit"
            disabled={savingProxy}
            className="px-2.5 py-1 text-xs font-medium rounded bg-emerald-600 text-white hover:bg-emerald-500 disabled:opacity-50"
          >
            {savingProxy ? 'Applying...' : 'Apply Proxy'}
          </button>
          {tab.proxy_url && (
            <button
              type="button"
              disabled={savingProxy}
              onClick={async () => {
                setSavingProxy(true);
                try {
                  setProxyDraft('');
                  await onSetProxy(tab.id, null);
                  setShowProxyBar(false);
                } finally {
                  setSavingProxy(false);
                }
              }}
              className="px-2 py-1 text-xs rounded border border-rose-500/40 text-rose-500 hover:bg-rose-500/10"
            >
              Clear
            </button>
          )}
        </form>
      )}

      {showTypeBar && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!quickTypeText) return;
            onRemoteInput(tab.id, { type: 'type', text: quickTypeText });
            setQuickTypeText('');
          }}
          className="flex items-center gap-2 px-3 py-2 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0D1219]"
        >
          <input
            type="text"
            value={quickTypeText}
            onChange={(e) => setQuickTypeText(e.target.value)}
            placeholder="Click input field inside browser first, then type text here..."
            className="flex-1 px-2.5 py-1 text-xs rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B0F14] focus:outline-none focus:ring-1 focus:ring-emerald-500"
          />
          <button
            type="submit"
            className="px-2.5 py-1 text-xs font-medium rounded bg-emerald-600 text-white hover:bg-emerald-500"
          >
            Send Text
          </button>
        </form>
      )}

      {/* Live interactive browser stream */}
      <div
        ref={containerRef}
        tabIndex={0}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        onKeyDown={handleKeyDown}
        onPaste={handlePaste}
        className={`relative flex-1 bg-[#070A0E] flex items-center justify-center overflow-hidden outline-none select-none ${
          focused ? 'ring-2 ring-inset ring-emerald-500/60' : ''
        }`}
      >
        {isHibernated ? (
          <div className="p-6 text-center space-y-3">
            <p className="text-xs font-medium text-slate-400">
              Session is paused to save memory — local storage &amp; cookies are kept until cleared.
            </p>
            <button
              type="button"
              onClick={() => onWake(tab.id)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-md bg-emerald-600 text-white hover:bg-emerald-500 transition-colors"
            >
              <Play className="w-3.5 h-3.5" />
              <span>Wake Session</span>
            </button>
          </div>
        ) : frameBase64 ? (
          <div
            className={
              fp?.isMobile
                ? 'relative h-full max-h-[640px] aspect-[9/16] max-w-full mx-auto bg-black overflow-hidden shadow-lg'
                : 'relative w-full h-full flex items-center justify-center overflow-hidden'
            }
          >
            <img
              ref={imgRef}
              src={`data:image/jpeg;base64,${frameBase64}`}
              alt={`Live browser view for ${tab.label}`}
              draggable={false}
              onMouseDown={(e) => {
                e.preventDefault();
                containerRef.current?.focus({ preventScroll: true });
              }}
              onMouseMove={(e) => {
                const now = Date.now();
                if (now - lastHoverMoveAtRef.current < 120) return;
                lastHoverMoveAtRef.current = now;
                const coords = getScaledCoords(e);
                onRemoteInput(tab.id, { type: 'move', nx: coords.nx, ny: coords.ny, x: coords.x, y: coords.y });
              }}
              onClick={(e) => {
                containerRef.current?.focus({ preventScroll: true });
                const coords = getScaledCoords(e);
                setClickRipple({ leftPct: coords.leftPct, topPct: coords.topPct, key: Date.now() });
                onRemoteInput(tab.id, { type: 'click', nx: coords.nx, ny: coords.ny, x: coords.x, y: coords.y });
              }}
              onWheel={(e) => {
                onRemoteInput(tab.id, {
                  type: 'wheel',
                  deltaX: Math.round(e.deltaX),
                  deltaY: Math.round(e.deltaY),
                });
              }}
              className={
                fp?.isMobile
                  ? 'w-full h-full object-fill select-none cursor-pointer touch-manipulation'
                  : 'max-w-full max-h-full w-auto h-auto select-none cursor-pointer'
              }
            />
          </div>
        ) : (
          <div className="p-6 text-center space-y-2.5">
            <p className="text-xs font-medium text-slate-400">
              {tab.alive ? 'Loading live Chromium viewport...' : 'Browser session standby'}
            </p>
            <button
              type="button"
              onClick={() => (tab.alive ? onNavigate(tab.id, 'reload') : onWake(tab.id))}
              className="px-3 py-1.5 text-xs font-medium rounded-md border border-slate-700 text-slate-200 hover:bg-slate-800 transition-colors"
            >
              {tab.alive ? 'Reload Page' : 'Launch Session'}
            </button>
          </div>
        )}

        {clickRipple && (
          <span
            key={clickRipple.key}
            style={{ left: `${clickRipple.leftPct}%`, top: `${clickRipple.topPct}%` }}
            className="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 w-4 h-4 rounded-full border-2 border-emerald-400 bg-emerald-400/20 animate-ping"
          />
        )}

        {focused && (
          <div className="pointer-events-none absolute bottom-2 right-2 px-2 py-0.5 text-[11px] font-medium rounded bg-slate-900/90 text-emerald-300 border border-emerald-500/30">
            Keyboard Active
          </div>
        )}
      </div>
    </div>
  );
}
