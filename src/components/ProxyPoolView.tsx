import React, { useMemo, useState } from 'react';
import { AlertTriangle, Download, Globe, Plus, RefreshCw, Search, Shield, Trash2 } from 'lucide-react';
import type { ProxyPoolRecord } from '../../shared/types.ts';
import { apiFetch } from '../lib/api.ts';
import { FIXED_COUNTRY_OPTIONS } from '../lib/countries.ts';

const GITHUB_COUNTRIES = [
  { code: 'ALL', label: 'All Countries (5,800+)' },
  { code: 'US', label: 'United States (US)' },
  { code: 'GB', label: 'United Kingdom (GB)' },
  { code: 'DE', label: 'Germany (DE)' },
  { code: 'CA', label: 'Canada (CA)' },
  { code: 'FR', label: 'France (FR)' },
  { code: 'SG', label: 'Singapore (SG)' },
  { code: 'IN', label: 'India (IN)' },
  { code: 'BD', label: 'Bangladesh (BD)' },
  { code: 'JP', label: 'Japan (JP)' },
  { code: 'AU', label: 'Australia (AU)' },
  { code: 'KR', label: 'South Korea (KR)' },
  { code: 'BR', label: 'Brazil (BR)' },
  { code: 'ES', label: 'Spain (ES)' },
  { code: 'SE', label: 'Sweden (SE)' },
  { code: 'HK', label: 'Hong Kong (HK)' },
  { code: 'ID', label: 'Indonesia (ID)' },
  { code: 'MY', label: 'Malaysia (MY)' },
  { code: 'PK', label: 'Pakistan (PK)' },
  { code: 'VN', label: 'Vietnam (VN)' },
  { code: 'TW', label: 'Taiwan (TW)' },
  { code: 'CH', label: 'Switzerland (CH)' },
  { code: 'IE', label: 'Ireland (IE)' },
  { code: 'AE', label: 'UAE (AE)' },
  { code: 'ZA', label: 'South Africa (ZA)' },
  { code: 'MX', label: 'Mexico (MX)' },
  { code: 'CO', label: 'Colombia (CO)' },
];

interface ProxyPoolViewProps {
  proxies: ProxyPoolRecord[];
  onRefresh: () => void;
}

export function ProxyPoolView({ proxies, onRefresh }: ProxyPoolViewProps) {
  const [bulkText, setBulkText] = useState('');
  const [defaultCountry, setDefaultCountry] = useState('');
  const [submitting, setSubmitting] = useState(false);

  // GitHub Free Proxy List sync state
  const [ghSource, setGhSource] = useState<'monosans' | 'iplocate' | 'thespeedx'>('monosans');
  const [ghCountry, setGhCountry] = useState('ALL');
  const [ghProtocol, setGhProtocol] = useState('socks5');
  const [ghLimit, setGhLimit] = useState(40);
  const [syncingGh, setSyncingGh] = useState(false);
  const [autoFindingOnline, setAutoFindingOnline] = useState(false);

  const [checkingAll, setCheckingAll] = useState(false);
  const [findingWorking, setFindingWorking] = useState(false);
  const [checkingId, setCheckingId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);

  const sortedProxies = useMemo(() => {
    const rank = (status: string) => (status === 'active' ? 0 : status === 'ready' ? 1 : 2);
    return [...proxies].sort((a, b) => rank(a.status) - rank(b.status));
  }, [proxies]);

  const countrySummary = useMemo(() => {
    const counts = new Map<string, number>();
    for (const p of proxies) {
      const key = p.country_code || 'Untagged';
      counts.set(key, (counts.get(key) || 0) + 1);
    }
    return Array.from(counts.entries()).sort((a, b) => b[1] - a[1]);
  }, [proxies]);

  const activeCount = useMemo(
    () => proxies.filter((p) => p.status === 'active' && p.https_verified === 1).length,
    [proxies]
  );
  const errorCount = useMemo(() => proxies.filter((p) => p.status === 'error').length, [proxies]);

  async function handleSyncGitHub() {
    setSyncingGh(true);
    setFeedback(null);
    setError(null);
    try {
      const res = await apiFetch('/api/proxies/sync-github', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          source: ghSource,
          country: ghSource === 'iplocate' ? ghCountry : 'ALL',
          protocol: ghProtocol,
          limit: ghLimit,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error || 'Could not sync from GitHub proxy list.');
        return;
      }
      setFeedback(
        `Synced from ${ghSource}: added ${data.added} proxies (${data.skipped} duplicates skipped, ${data.totalAvailable ?? 0} available). Click "Auto-Find Working HTTPS Proxy" or "Check Batch" to verify live TLS.`
      );
      onRefresh();
    } catch {
      setError('Failed to reach server while syncing GitHub list.');
    } finally {
      setSyncingGh(false);
    }
  }

  async function handleAutoFindOnline() {
    setAutoFindingOnline(true);
    setFeedback(null);
    setError(null);
    try {
      const res = await apiFetch('/api/proxies/auto-find-online', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          source: 'all',
          country: ghCountry === 'ALL' ? null : ghCountry,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error || 'Auto-find failed.');
        return;
      }
      if (data.foundCount > 0 && Array.isArray(data.proxies)) {
        const list = data.proxies
          .map((p: { raw_url: string; ip: string; countryCode?: string | null }) => `${p.raw_url} → ${p.ip} (${p.countryCode || '?'})`)
          .join(' | ');
        setFeedback(
          `Found ${data.foundCount} clean HTTPS-verified proxy(ies) (tested ${data.testedCount} across ${(data.scannedSources || []).join(', ')}): ${list}`
        );
      } else {
        setError(
          `Scanned ${data.testedCount || 0} live GitHub proxies across ${(data.scannedSources || []).join(', ')} — none passed strict HTTPS TLS verification right now. Try again shortly or add a private SOCKS5/HTTPS proxy.`
        );
      }
      onRefresh();
    } catch {
      setError('Network error during auto-find scan.');
    } finally {
      setAutoFindingOnline(false);
    }
  }

  async function handleImport(e: React.FormEvent) {
    e.preventDefault();
    if (!bulkText.trim()) return;
    setSubmitting(true);
    setFeedback(null);
    setError(null);
    try {
      const res = await apiFetch('/api/proxies/bulk', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          rawText: bulkText,
          defaultCountry: defaultCountry || null,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Could not import proxies.');
        return;
      }
      setFeedback(`Added ${data.added} proxies (${data.skipped} skipped/duplicates).`);
      setBulkText('');
      onRefresh();
    } catch {
      setError('Failed to reach server.');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleUpdateCountry(id: string, countryCode: string) {
    await apiFetch(`/api/proxies/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ countryCode: countryCode || 'RANDOM' }),
    });
    onRefresh();
  }

  async function handleCheckOne(id: string) {
    setCheckingId(id);
    setError(null);
    setFeedback(null);
    try {
      const res = await apiFetch(`/api/proxies/${encodeURIComponent(id)}/check`, {
        method: 'POST',
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Check failed.');
      } else if (data.ok) {
        setFeedback(`Proxy active: ${data.ip} (${data.countryCode || '?'} · ${data.country || 'Unknown'})`);
      } else {
        setError(data.error || 'Proxy unreachable');
      }
      onRefresh();
    } finally {
      setCheckingId(null);
    }
  }

  async function handleCheckAll() {
    setCheckingAll(true);
    setError(null);
    setFeedback(null);
    try {
      const res = await apiFetch('/api/proxies/check-all', { method: 'POST' });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Batch check failed.');
      } else {
        const okCount = (data.results || []).filter((r: { ok: boolean }) => r.ok).length;
        setFeedback(
          `Checked ${data.results?.length || 0} proxies with strict HTTPS TLS check — ${okCount} clean HTTPS proxy(ies) active.`
        );
      }
      onRefresh();
    } finally {
      setCheckingAll(false);
    }
  }

  async function handleFindWorking() {
    setFindingWorking(true);
    setError(null);
    setFeedback(null);
    try {
      const res = await apiFetch('/api/proxies/find-working', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ country: ghCountry === 'ALL' ? 'RANDOM' : ghCountry }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error || 'Scan failed.');
      } else if (data.ok && data.proxy) {
        setFeedback(
          `Found verified HTTPS proxy: ${data.proxy.raw_url} → IP ${data.proxy.ip} (${data.proxy.countryCode || '?'} · scanned ${data.scanned}). Safe for BrowserLeaks!`
        );
      } else {
        setError(
          `Scanned ${data.scanned || 0} proxies — none passed strict HTTPS certificate verification. Free proxies often intercept SSL (unsafe/MITM). Try syncing another country or using a private HTTPS/SOCKS5 proxy.`
        );
      }
      onRefresh();
    } finally {
      setFindingWorking(false);
    }
  }

  async function handleDelete(id: string) {
    await apiFetch(`/api/proxies/${encodeURIComponent(id)}`, { method: 'DELETE' });
    onRefresh();
  }

  async function handleDeleteErrors() {
    setError(null);
    setFeedback(null);
    const res = await apiFetch('/api/proxies/errors', { method: 'DELETE' });
    const data = await res.json().catch(() => ({}));
    if (res.ok) {
      setFeedback(`Removed ${data.deleted ?? errorCount} dead / SSL-error proxy(ies).`);
      onRefresh();
    } else {
      setError(data.error || 'Could not remove dead proxies.');
    }
  }

  async function handleClearAll() {
    if (!confirmClear) {
      setConfirmClear(true);
      window.setTimeout(() => setConfirmClear(false), 3500);
      return;
    }
    setConfirmClear(false);
    await apiFetch('/api/proxies', { method: 'DELETE' });
    onRefresh();
  }

  return (
    <div className="max-w-[1440px] mx-auto p-6 grid grid-cols-1 lg:grid-cols-12 gap-6">
      <div className="lg:col-span-4 space-y-5 self-start">
        {/* GitHub Free Proxy List Sync Card */}
        <section className="rounded-lg border border-emerald-500/35 bg-white dark:bg-[#111720] p-5 space-y-3.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Download className="w-4 h-4 text-emerald-500" />
              <h2 className="font-display text-sm font-semibold">GitHub Free Proxy Sync</h2>
            </div>
            <span className="text-[10px] font-mono text-emerald-600 dark:text-emerald-400">
              3 Sources
            </span>
          </div>

          <button
            type="button"
            disabled={autoFindingOnline}
            onClick={handleAutoFindOnline}
            className="w-full inline-flex items-center justify-center gap-1.5 py-2.5 px-4 text-xs font-semibold rounded-md bg-emerald-600 text-white hover:bg-emerald-500 disabled:opacity-50 transition-colors"
          >
            <Search className={`w-3.5 h-3.5 ${autoFindingOnline ? 'animate-pulse' : ''}`} />
            <span>
              {autoFindingOnline
                ? 'Fast-Scanning GitHub (TCP → TLS → Chromium)...'
                : 'Auto-Find Working HTTPS Proxy'}
            </span>
          </button>

          <div className="rounded-md border border-amber-500/30 bg-amber-500/10 p-2.5 flex items-start gap-2 text-[11px] leading-snug text-amber-800 dark:text-amber-300">
            <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
            <span>
              <strong>Strict HTTPS Only:</strong> Free proxies that swap SSL certificates (MITM) are automatically rejected. <strong>monosans SOCKS5</strong> usually has the cleanest TLS nodes.
            </span>
          </div>

          <div className="space-y-1">
            <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300">
              Source Repository
            </label>
            <select
              value={ghSource}
              onChange={(e) => {
                const next = e.target.value as 'monosans' | 'iplocate' | 'thespeedx';
                setGhSource(next);
                if (next !== 'iplocate') setGhCountry('ALL');
              }}
              className="w-full px-2 py-1.5 text-xs rounded-md border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F14]"
            >
              <option value="monosans">monosans/proxy-list (Best HTTPS / SOCKS5)</option>
              <option value="iplocate">iplocate/free-proxy-list (Country Filter)</option>
              <option value="thespeedx">TheSpeedX/PROXY-List (Large SOCKS5 Pool)</option>
            </select>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div className="space-y-1">
              <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300">
                Country
              </label>
              <select
                value={ghCountry}
                disabled={ghSource !== 'iplocate'}
                onChange={(e) => setGhCountry(e.target.value)}
                className="w-full px-2 py-1.5 text-xs rounded-md border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F14] disabled:opacity-50"
              >
                {GITHUB_COUNTRIES.map((c) => (
                  <option key={c.code} value={c.code}>
                    {c.label}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1">
              <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300">
                Protocol
              </label>
              <select
                value={ghProtocol}
                onChange={(e) => setGhProtocol(e.target.value)}
                className="w-full px-2 py-1.5 text-xs rounded-md border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F14]"
              >
                <option value="socks5">SOCKS5 (Recommended)</option>
                <option value="http">HTTP / HTTPS</option>
                <option value="ALL">All (HTTP + SOCKS)</option>
                <option value="https">HTTPS</option>
                <option value="socks4">SOCKS4</option>
              </select>
            </div>
          </div>

          <div className="space-y-1">
            <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300">
              Batch Size
            </label>
            <select
              value={ghLimit}
              onChange={(e) => setGhLimit(Number(e.target.value))}
              className="w-full px-2 py-1.5 text-xs font-mono rounded-md border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F14]"
            >
              <option value={25}>25 proxies</option>
              <option value={40}>40 proxies</option>
              <option value={60}>60 proxies</option>
              <option value={100}>100 proxies</option>
              <option value={150}>150 proxies</option>
            </select>
          </div>

          <button
            type="button"
            disabled={syncingGh}
            onClick={handleSyncGitHub}
            className="w-full inline-flex items-center justify-center gap-1.5 py-2 px-4 text-xs font-semibold rounded-md border border-emerald-500/50 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/10 disabled:opacity-50 transition-colors"
          >
            <Download className={`w-3.5 h-3.5 ${syncingGh ? 'animate-bounce' : ''}`} />
            <span>{syncingGh ? 'Syncing from GitHub...' : 'Import Batch from Selected Source'}</span>
          </button>

          <p className="text-[10px] leading-relaxed text-slate-500 dark:text-slate-400 border-t border-slate-200 dark:border-slate-800 pt-2.5">
            <strong>Note on MAC address:</strong> Modern browsers never expose or allow spoofing hardware MAC addresses to websites. Instead, every session isolates User-Agent, Android model, viewport, screen resolution, locale, timezone, cookies, storage, and proxy IP/country.
          </p>
        </section>

        {/* Manual Proxy Import Panel */}
        <form
          onSubmit={handleImport}
          className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111720] p-5 space-y-4"
        >
          <div className="flex items-center gap-2">
            <Shield className="w-4 h-4 text-emerald-500" />
            <h2 className="font-display text-sm font-semibold">Manual Proxy Import</h2>
          </div>

          <div className="space-y-1">
            <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300">
              Default Country Tag (optional)
            </label>
            <select
              value={defaultCountry}
              onChange={(e) => setDefaultCountry(e.target.value)}
              className="w-full px-2.5 py-1.5 text-xs rounded-md border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F14] focus:outline-none focus:ring-1 focus:ring-emerald-500"
            >
              <option value="">Auto-detect on Check (or use |US suffix)</option>
              {FIXED_COUNTRY_OPTIONS.map((c) => (
                <option key={c.code} value={c.code}>
                  {c.label}
                </option>
              ))}
            </select>
          </div>

          <textarea
            rows={5}
            value={bulkText}
            onChange={(e) => setBulkText(e.target.value)}
            placeholder={
              '198.51.100.4:8000:user1:pass1|US\nhttp://203.0.113.10:3128|GB\nsocks5://192.0.2.25:1080|DE'
            }
            className="w-full px-3 py-2 text-xs font-mono rounded-md border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F14] text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-1 focus:ring-emerald-500"
          />

          <button
            type="submit"
            disabled={submitting || !bulkText.trim()}
            className="w-full inline-flex items-center justify-center gap-1.5 py-2 px-4 text-xs font-medium rounded-md border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 transition-colors"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>{submitting ? 'Importing...' : 'Add Manual Proxies'}</span>
          </button>
        </form>
      </div>

      {/* Proxy Table */}
      <div className="lg:col-span-8 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111720] overflow-hidden self-start">
        <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 border-b border-slate-200 dark:border-slate-800">
          <div className="flex flex-wrap items-center gap-3">
            <h2 className="font-display text-sm font-semibold">Saved Proxies by Country</h2>
            <span className="text-xs font-mono tabular-nums text-emerald-600 dark:text-emerald-400 font-semibold">
              {activeCount} active
            </span>
            <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
              / {proxies.length} total
            </span>
            {countrySummary.length > 0 && (
              <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                {countrySummary
                  .slice(0, 6)
                  .map(([k, v]) => `${k}:${v}`)
                  .join(' · ')}
              </span>
            )}
          </div>
          {proxies.length > 0 && (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={findingWorking}
                onClick={handleFindWorking}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-semibold rounded-md bg-emerald-600 text-white hover:bg-emerald-500 disabled:opacity-50"
              >
                <Search className={`w-3 h-3 ${findingWorking ? 'animate-pulse' : ''}`} />
                <span>{findingWorking ? 'Scanning...' : 'Find Working HTTPS Proxy'}</span>
              </button>
              <button
                type="button"
                disabled={checkingAll}
                onClick={handleCheckAll}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-md border border-emerald-500/40 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/10 disabled:opacity-50"
              >
                <RefreshCw className={`w-3 h-3 ${checkingAll ? 'animate-spin' : ''}`} />
                <span>{checkingAll ? 'Checking...' : 'Check Batch'}</span>
              </button>
              {errorCount > 0 && (
                <button
                  type="button"
                  onClick={handleDeleteErrors}
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-md border border-amber-500/40 text-amber-700 dark:text-amber-300 hover:bg-amber-500/10"
                >
                  <Trash2 className="w-3 h-3" />
                  <span>Remove Dead ({errorCount})</span>
                </button>
              )}
              <button
                type="button"
                onClick={handleClearAll}
                className={`px-2.5 py-1 text-xs font-medium rounded-md border transition-colors ${
                  confirmClear
                    ? 'bg-rose-600 border-rose-600 text-white'
                    : 'border-slate-200 dark:border-slate-700 text-rose-500 hover:bg-rose-500/10'
                }`}
              >
                {confirmClear ? 'Confirm Clear All' : 'Clear Pool'}
              </button>
            </div>
          )}
        </div>

        {(error || feedback) && (
          <div
            className={`px-5 py-2.5 text-xs border-b ${
              error
                ? 'bg-rose-500/10 border-rose-500/30 text-rose-700 dark:text-rose-300'
                : 'bg-emerald-500/10 border-emerald-500/30 text-emerald-700 dark:text-emerald-300'
            }`}
          >
            {error || feedback}
          </div>
        )}

        {sortedProxies.length === 0 ? (
          <div className="p-10 text-center space-y-2 text-xs text-slate-500 dark:text-slate-400">
            <Globe className="w-6 h-6 mx-auto text-slate-400" />
            <p className="font-medium text-slate-700 dark:text-slate-300">
              No proxies saved yet — server default region (Singapore) is active
            </p>
            <p>
              Use <strong>GitHub Free Proxy Sync</strong> on the left to pull proxies from{' '}
              <span className="font-mono">iplocate/free-proxy-list</span>, or paste your own private HTTP/SOCKS5 proxies.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto max-h-[620px]">
            <table className="w-full text-left border-collapse text-xs">
              <thead className="sticky top-0 z-10">
                <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] font-medium text-slate-500 dark:text-slate-400 bg-slate-50 dark:bg-[#0D1219]">
                  <th className="py-2.5 px-4">Protocol</th>
                  <th className="py-2.5 px-4">Host : Port</th>
                  <th className="py-2.5 px-4">Country Tag</th>
                  <th className="py-2.5 px-4">Verified IP</th>
                  <th className="py-2.5 px-4">Status</th>
                  <th className="py-2.5 px-4 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200/70 dark:divide-slate-800/70 font-mono tabular-nums">
                {sortedProxies.map((px) => (
                  <tr key={px.id} className="hover:bg-slate-50 dark:hover:bg-[#161E29]">
                    <td className="py-2.5 px-4 uppercase text-emerald-600 dark:text-emerald-400 font-semibold">
                      {px.protocol}
                    </td>
                    <td className="py-2.5 px-4 text-slate-900 dark:text-slate-100">
                      {px.host}:{px.port}
                    </td>
                    <td className="py-2 px-4 font-sans">
                      <select
                        value={px.country_code || ''}
                        onChange={(e) => handleUpdateCountry(px.id, e.target.value)}
                        className="px-2 py-1 text-[11px] rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F14] focus:outline-none focus:ring-1 focus:ring-emerald-500"
                      >
                        <option value="">Untagged</option>
                        {FIXED_COUNTRY_OPTIONS.map((c) => (
                          <option key={c.code} value={c.code}>
                            {c.label}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className="py-2.5 px-4 text-slate-700 dark:text-slate-300">
                      {px.last_ip || 'Unchecked'}
                    </td>
                    <td className="py-2.5 px-4 font-sans text-[11px]">
                      <span
                        className={
                          px.status === 'active' && px.https_verified === 1
                            ? 'text-emerald-600 dark:text-emerald-400 font-semibold'
                            : px.status === 'error'
                              ? 'text-rose-500 font-medium'
                              : 'text-slate-500'
                        }
                      >
                        {px.status === 'active' && px.https_verified === 1
                          ? 'HTTPS OK'
                          : px.status === 'error'
                            ? 'Error'
                            : 'Ready'}
                      </span>
                    </td>
                    <td className="py-2.5 px-4 text-right whitespace-nowrap">
                      <button
                        type="button"
                        disabled={checkingId === px.id}
                        onClick={() => handleCheckOne(px.id)}
                        className="inline-flex items-center gap-1 px-2 py-1 mr-1 rounded border border-slate-200 dark:border-slate-700 font-sans text-[11px] hover:border-emerald-500/60 hover:text-emerald-500 disabled:opacity-50"
                        title="Check IP & auto-detect country (auto-tries HTTP & SOCKS5)"
                      >
                        <RefreshCw className={`w-3 h-3 ${checkingId === px.id ? 'animate-spin' : ''}`} />
                        <span>Check</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDelete(px.id)}
                        className="p-1 rounded text-slate-400 hover:text-rose-500 hover:bg-rose-500/10 align-middle"
                        title="Delete proxy"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
