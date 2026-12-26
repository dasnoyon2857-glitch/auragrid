import React, { useState } from 'react';
import { X } from 'lucide-react';
import type { WorkspaceSettings } from '../../shared/types.ts';
import { apiFetch } from '../lib/api.ts';
import { COUNTRY_OPTIONS } from '../lib/countries.ts';

interface SettingsModalProps {
  settings: WorkspaceSettings;
  onClose: () => void;
  onSaved: () => void;
}

export function SettingsModal({ settings, onClose, onSaved }: SettingsModalProps) {
  const [form, setForm] = useState<WorkspaceSettings>(settings);
  const [newPassword, setNewPassword] = useState('');
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setMessage(null);
    setErrorMsg(null);
    try {
      const res = await apiFetch('/api/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(form),
      });
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data.error || 'Could not save settings.');
        return;
      }

      if (newPassword.trim().length >= 6) {
        await apiFetch('/api/auth/password', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ password: newPassword.trim() }),
        });
        setNewPassword('');
      }
      setMessage('Workspace settings saved.');
      onSaved();
    } catch {
      setErrorMsg('Unable to reach server.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4">
      <div className="w-full max-w-lg rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111720] overflow-hidden">
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200 dark:border-slate-800">
          <h2 className="font-display text-base font-semibold">Workspace Settings</h2>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-md text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSave} className="p-5 space-y-4 text-sm">
          <div className="space-y-1.5">
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-300">
              Default Start URL for New Sessions
            </label>
            <input
              type="text"
              value={form.defaultStartUrl}
              onChange={(e) => setForm({ ...form, defaultStartUrl: e.target.value })}
              placeholder="https://browserleaks.com/ip"
              className="w-full px-3 py-2 text-xs font-mono rounded-md border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F14] focus:outline-none focus:ring-1 focus:ring-emerald-500"
            />
          </div>

          <div className="space-y-1.5">
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-300">
              Default Proxy Country Mode
            </label>
            <select
              value={form.defaultCountry || 'RANDOM'}
              onChange={(e) => setForm({ ...form, defaultCountry: e.target.value })}
              className="w-full px-3 py-2 text-xs rounded-md border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F14] focus:outline-none focus:ring-1 focus:ring-emerald-500"
            >
              {COUNTRY_OPTIONS.map((c) => (
                <option key={c.code} value={c.code}>
                  {c.label}
                </option>
              ))}
            </select>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Matches proxies you tagged in Proxy Pool. Choose Random to rotate across all available countries.
            </p>
          </div>

          <div className="space-y-2.5 pt-2 border-t border-slate-200 dark:border-slate-800">
            <label className="flex items-start gap-2.5 cursor-pointer">
              <input
                type="checkbox"
                checked={form.autoRotateUaOnRefresh}
                onChange={(e) => setForm({ ...form, autoRotateUaOnRefresh: e.target.checked })}
                className="mt-0.5 rounded border-slate-400 text-emerald-600 focus:ring-emerald-500"
              />
              <div>
                <span className="block text-xs font-medium text-slate-800 dark:text-slate-200">
                  Rotate User-Agent on Every Refresh
                </span>
                <span className="block text-[11px] text-slate-500 dark:text-slate-400">
                  Switches to a different Firefox, Android, iPhone, Samsung, or Desktop User-Agent before reloading.
                </span>
              </div>
            </label>

            <label className="flex items-start gap-2.5 cursor-pointer">
              <input
                type="checkbox"
                checked={form.autoRotateProxyOnRefresh}
                onChange={(e) => setForm({ ...form, autoRotateProxyOnRefresh: e.target.checked })}
                className="mt-0.5 rounded border-slate-400 text-emerald-600 focus:ring-emerald-500"
              />
              <div>
                <span className="block text-xs font-medium text-slate-800 dark:text-slate-200">
                  Rotate Proxy from Your Pool on Refresh
                </span>
                <span className="block text-[11px] text-slate-500 dark:text-slate-400">
                  Cycles through proxies you manually imported in Proxy Pool (requires 2+ proxies).
                </span>
              </div>
            </label>

            <label className="flex items-start gap-2.5 cursor-pointer">
              <input
                type="checkbox"
                checked={form.autoAssignProxy}
                onChange={(e) => setForm({ ...form, autoAssignProxy: e.target.checked })}
                className="mt-0.5 rounded border-slate-400 text-emerald-600 focus:ring-emerald-500"
              />
              <div>
                <span className="block text-xs font-medium text-slate-800 dark:text-slate-200">
                  Auto-Assign Proxy from Your Pool to New Sessions
                </span>
                <span className="block text-[11px] text-slate-500 dark:text-slate-400">
                  When enabled, new browser sessions pull an unused proxy from your manually added list.
                </span>
              </div>
            </label>
          </div>

          <div className="space-y-1.5 pt-2 border-t border-slate-200 dark:border-slate-800">
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-300">
              Update Operator Password (optional, min 6 chars)
            </label>
            <input
              type="password"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              placeholder="Leave blank to keep current password"
              className="w-full px-3 py-2 text-xs rounded-md border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F14] focus:outline-none focus:ring-1 focus:ring-emerald-500"
            />
          </div>

          {errorMsg && <p className="text-xs text-rose-600 dark:text-rose-400">{errorMsg}</p>}
          {message && <p className="text-xs text-emerald-600 dark:text-emerald-400">{message}</p>}

          <div className="flex justify-end gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              Close
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 text-xs font-medium rounded-md bg-emerald-600 text-white hover:bg-emerald-500 disabled:opacity-60"
            >
              {saving ? 'Saving...' : 'Save Settings'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
