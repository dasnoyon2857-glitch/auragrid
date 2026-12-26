import React, { useMemo, useRef, useState } from 'react';
import { Fingerprint, Plus, Trash2, Upload } from 'lucide-react';
import type { UserAgentPoolRecord } from '../../shared/types.ts';
import { apiFetch } from '../lib/api.ts';

interface UserAgentPoolViewProps {
  pool: UserAgentPoolRecord[];
  totalCount: number;
  onRefresh: () => void;
}

export function UserAgentPoolView({ pool, totalCount, onRefresh }: UserAgentPoolViewProps) {
  const [bulkText, setBulkText] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const detectedLineCount = useMemo(() => {
    if (!bulkText.trim()) return 0;
    return bulkText
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l.length >= 15 && l.includes('/') && !l.startsWith('#')).length;
  }, [bulkText]);

  async function importRawText(rawText: string) {
    if (!rawText.trim()) return;
    setSubmitting(true);
    setFeedback(null);
    setError(null);
    try {
      const res = await apiFetch('/api/user-agents/bulk', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ rawText }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Could not import User-Agents.');
        return;
      }
      setFeedback(
        `Imported ${data.added} User-Agents (${data.skipped} skipped/duplicates). Pool total: ${data.total}.`
      );
      setBulkText('');
      onRefresh();
    } catch {
      setError('Failed to reach server.');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    await importRawText(bulkText);
  }

  async function handleFileSelect(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      setBulkText(text);
      setFeedback(`Loaded ${file.name} (${text.split(/\r?\n/).length} lines) — click Import to save.`);
    } catch {
      setError('Could not read selected file.');
    } finally {
      e.target.value = '';
    }
  }

  async function handleDelete(id: string) {
    await apiFetch(`/api/user-agents/pool/${encodeURIComponent(id)}`, { method: 'DELETE' });
    onRefresh();
  }

  async function handleClearAll() {
    if (!confirmClear) {
      setConfirmClear(true);
      window.setTimeout(() => setConfirmClear(false), 3500);
      return;
    }
    setConfirmClear(false);
    await apiFetch('/api/user-agents/pool', { method: 'DELETE' });
    onRefresh();
  }

  return (
    <div className="max-w-[1400px] mx-auto p-6 grid grid-cols-1 lg:grid-cols-12 gap-6">
      {/* Left: Bulk Import & File Upload */}
      <form
        onSubmit={handleSubmit}
        className="lg:col-span-4 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111720] p-5 space-y-4 self-start"
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Fingerprint className="w-4 h-4 text-emerald-500" />
            <h2 className="font-display text-sm font-semibold">Import User-Agents</h2>
          </div>
          <span className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
            500 – 1,000+ supported
          </span>
        </div>

        <p className="text-xs leading-relaxed text-slate-500 dark:text-slate-400">
          Upload a <span className="font-mono">.txt</span> or <span className="font-mono">.csv</span> list or paste up to 5,000 User-Agents (one per line). New tabs and error-retries automatically pick and rotate from this pool.
        </p>

        <input
          ref={fileInputRef}
          type="file"
          accept=".txt,.csv,.log,text/plain,text/csv"
          onChange={handleFileSelect}
          className="hidden"
        />
        <button
          type="button"
          onClick={() => fileInputRef.current?.click()}
          className="w-full inline-flex items-center justify-center gap-2 py-2 px-3 text-xs font-medium rounded-md border border-dashed border-emerald-500/50 text-emerald-700 dark:text-emerald-300 bg-emerald-500/5 hover:bg-emerald-500/10 transition-colors"
        >
          <Upload className="w-3.5 h-3.5" />
          <span>Upload .TXT / .CSV File</span>
        </button>

        <div className="space-y-1">
          <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
            <span>Or paste User-Agents below</span>
            <span className="font-mono tabular-nums">{detectedLineCount} valid lines</span>
          </div>
          <textarea
            rows={9}
            value={bulkText}
            onChange={(e) => setBulkText(e.target.value)}
            placeholder={
              'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/135.0.0.0 Safari/537.36\nMozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36'
            }
            className="w-full px-3 py-2 text-[11px] font-mono rounded-md border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F14] text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-1 focus:ring-emerald-500"
          />
        </div>

        {error && <p className="text-xs text-rose-500">{error}</p>}
        {feedback && <p className="text-xs text-emerald-600 dark:text-emerald-400">{feedback}</p>}

        <button
          type="submit"
          disabled={submitting || detectedLineCount === 0}
          className="w-full inline-flex items-center justify-center gap-1.5 py-2 px-4 text-xs font-medium rounded-md bg-emerald-600 text-white hover:bg-emerald-500 disabled:opacity-50 transition-colors"
        >
          <Plus className="w-3.5 h-3.5" />
          <span>
            {submitting
              ? 'Importing...'
              : detectedLineCount > 0
                ? `Import ${detectedLineCount} User-Agents`
                : 'Add to User-Agent Pool'}
          </span>
        </button>
      </form>

      {/* Right: User-Agent Pool Table */}
      <div className="lg:col-span-8 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111720] overflow-hidden">
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-slate-200 dark:border-slate-800">
          <div className="flex items-center gap-3">
            <h2 className="font-display text-sm font-semibold">User-Agent Pool</h2>
            <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
              {totalCount} saved{totalCount > pool.length ? ` (showing top ${pool.length})` : ''}
            </span>
          </div>
          {totalCount > 0 && (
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
          )}
        </div>

        {pool.length === 0 ? (
          <div className="p-10 text-center text-xs text-slate-500 dark:text-slate-400">
            No custom User-Agents uploaded yet. Sessions use built-in presets covering Mozilla Firefox, Android, iPhone (iOS), Samsung, and Desktop Chrome/Edge. Upload or paste your own list on the left to extend the pool.
          </div>
        ) : (
          <div className="overflow-x-auto max-h-[640px] overflow-y-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead className="sticky top-0 z-10">
                <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] font-medium text-slate-500 dark:text-slate-400 bg-slate-50 dark:bg-[#0D1219]">
                  <th className="py-2.5 px-4 whitespace-nowrap">Category</th>
                  <th className="py-2.5 px-4 whitespace-nowrap">Browser · OS</th>
                  <th className="py-2.5 px-4 whitespace-nowrap">Platform</th>
                  <th className="py-2.5 px-4">Full User-Agent String</th>
                  <th className="py-2.5 px-4 text-right whitespace-nowrap">Uses</th>
                  <th className="py-2.5 px-4 text-right whitespace-nowrap">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200/70 dark:divide-slate-800/70 font-mono tabular-nums">
                {pool.map((row) => (
                  <tr key={row.id} className="hover:bg-slate-50 dark:hover:bg-[#161E29]">
                    <td className="py-2 px-4 whitespace-nowrap font-sans font-medium text-slate-700 dark:text-slate-300">
                      {row.category || 'Desktop'}
                    </td>
                    <td className="py-2 px-4 whitespace-nowrap text-emerald-600 dark:text-emerald-400 font-semibold">
                      {row.short_ua}
                    </td>
                    <td className="py-2 px-4 whitespace-nowrap text-slate-500 dark:text-slate-400">
                      {row.platform}
                    </td>
                    <td
                      className="py-2 px-4 text-[11px] text-slate-800 dark:text-slate-200 max-w-[400px] truncate"
                      title={row.user_agent}
                    >
                      {row.user_agent}
                    </td>
                    <td className="py-2 px-4 text-right text-slate-600 dark:text-slate-300">
                      {row.assigned_count}
                    </td>
                    <td className="py-2 px-4 text-right">
                      <button
                        type="button"
                        onClick={() => handleDelete(row.id)}
                        className="p-1 rounded text-slate-400 hover:text-rose-500 hover:bg-rose-500/10"
                        title="Remove User-Agent"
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
