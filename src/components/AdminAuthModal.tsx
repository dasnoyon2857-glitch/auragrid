import React, { useEffect, useState } from 'react';
import { CheckCircle2, ExternalLink, Eye, EyeOff, Lock, LogIn, X } from 'lucide-react';
import type { AuthUser } from '../../shared/types.ts';
import { apiFetch, detectExpressBackend, syncServerTime } from '../lib/api.ts';
import { getDeviceFingerprint, getOrCreatePersistentDeviceId } from '../lib/device.ts';
import { FIREBASE_PROJECT_ID } from '../lib/firebase.ts';

interface AdminAuthModalProps {
  open: boolean;
  needsSetup?: boolean;
  onClose: () => void;
  onAdminAuthenticated: (user: AuthUser) => void;
}

export function AdminAuthModal({
  open,
  needsSetup = false,
  onClose,
  onAdminAuthenticated,
}: AdminAuthModalProps) {
  const [mode, setMode] = useState<'login' | 'setup'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [expressActive, setExpressActive] = useState<boolean | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [errorCode, setErrorCode] = useState<string | null>(null);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setErrorCode(null);
    setInfoMsg(null);
    detectExpressBackend().then((isExpress) => {
      setExpressActive(isExpress);
      if (isExpress && needsSetup) {
        setMode('setup');
      }
    });
  }, [open, needsSetup]);

  if (!open) return null;

  const authProvidersUrl = `https://console.firebase.google.com/project/${FIREBASE_PROJECT_ID}/authentication/providers`;

  function switchMode(next: 'login' | 'setup') {
    setMode(next);
    setError(null);
    setErrorCode(null);
    setInfoMsg(null);
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setErrorCode(null);
    setInfoMsg(null);
    setSubmitting(true);
    try {
      const deviceId = await getOrCreatePersistentDeviceId();
      const deviceFingerprint = await getDeviceFingerprint();
      const isExpress = expressActive ?? (await detectExpressBackend());

      let endpoint = '/api/auth/login';
      if (isExpress && (mode === 'setup' || needsSetup)) {
        endpoint = '/api/auth/admin-setup';
      } else if (!isExpress && mode === 'setup') {
        endpoint = '/api/auth/register';
      }

      const res = await apiFetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: email.trim().toLowerCase(),
          name: 'Owner',
          password,
          deviceId,
          deviceFingerprint,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error || 'Authentication failed.');
        setErrorCode(typeof data.code === 'string' ? data.code : null);
        return;
      }
      if (data.needsVerification) {
        setInfoMsg(
          String(
            data.message ||
              'Account created. Check your inbox and verify your email, then Sign In.'
          )
        );
        setMode('login');
        return;
      }
      if (!data.user || data.user.role !== 'admin') {
        await apiFetch('/api/auth/logout', { method: 'POST' }).catch(() => null);
        setError('This account is not authorized.');
        return;
      }
      if (data.serverTime) syncServerTime(data.serverTime);
      onAdminAuthenticated(data.user as AuthUser);
      onClose();
    } catch {
      setError('Unable to reach authentication service.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-[80] flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
    >
      <div className="w-full max-w-sm rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0E131B] text-slate-900 dark:text-[#F1F5F9] shadow-2xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between bg-slate-50 dark:bg-[#0A0E14]">
          <div className="flex items-center gap-2">
            <LogIn className="w-4 h-4 text-emerald-500" />
            <h2 className="font-display text-sm font-bold">Account Login</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded-md text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-200/60 dark:hover:bg-slate-800"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          <div className="grid grid-cols-2 gap-1 p-1 rounded-lg bg-slate-100 dark:bg-[#080B10] border border-slate-200 dark:border-slate-800 text-xs font-medium">
            <button
              type="button"
              onClick={() => switchMode('login')}
              className={`py-1.5 rounded-md transition-colors ${
                mode === 'login'
                  ? 'bg-white dark:bg-[#141B25] text-slate-900 dark:text-white shadow-sm'
                  : 'text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
              }`}
            >
              Sign In
            </button>
            <button
              type="button"
              onClick={() => switchMode('setup')}
              className={`py-1.5 rounded-md transition-colors ${
                mode === 'setup'
                  ? 'bg-white dark:bg-[#141B25] text-slate-900 dark:text-white shadow-sm'
                  : 'text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
              }`}
            >
              First-Time Setup
            </button>
          </div>

          <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
            {mode === 'login'
              ? 'Sign in with your authorized email and password to open your control dashboard.'
              : expressActive
                ? 'First time logging in? Enter your authorized email and choose your password to activate control access.'
                : 'First time logging in? Register your authorized email and password, then verify your email link to sign in.'}
          </p>

          <form onSubmit={handleSubmit} className="space-y-3">
            <div className="space-y-1">
              <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300">
                Email Address
              </label>
              <input
                type="email"
                required
                autoFocus
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="anupdebnath2344@gmail.com"
                className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#080B10] focus:outline-none focus:ring-2 focus:ring-emerald-500/40"
              />
            </div>

            <div className="space-y-1">
              <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300">
                Password
              </label>
              <div className="relative">
                <input
                  type={showPassword ? 'text' : 'password'}
                  required
                  minLength={6}
                  autoComplete={mode === 'setup' ? 'new-password' : 'current-password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Enter password"
                  className="w-full pl-3 pr-9 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#080B10] focus:outline-none focus:ring-2 focus:ring-emerald-500/40"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                >
                  {showPassword ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                </button>
              </div>
            </div>

            {infoMsg && (
              <div className="flex items-start gap-2 text-[11px] text-emerald-800 dark:text-emerald-200 bg-emerald-500/10 border border-emerald-500/35 rounded-lg px-3 py-2">
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-500" />
                <span>{infoMsg}</span>
              </div>
            )}

            {error && (
              <div className="text-[11px] text-rose-700 dark:text-rose-300 bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900/50 rounded-lg px-3 py-2 space-y-2">
                <div>{error}</div>
                {errorCode === 'auth/operation-not-allowed' && (
                  <a
                    href={authProvidersUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 px-2 py-1 rounded border border-rose-400/50 font-medium hover:bg-rose-500/10"
                  >
                    <span>Open Auth Settings</span>
                    <ExternalLink className="w-3 h-3" />
                  </a>
                )}
              </div>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="w-full py-2.5 px-4 text-xs font-semibold rounded-lg bg-emerald-600 text-white hover:bg-emerald-500 disabled:opacity-60 inline-flex items-center justify-center gap-1.5 transition-colors"
            >
              <Lock className="w-3.5 h-3.5" />
              <span>
                {submitting
                  ? mode === 'setup'
                    ? 'Setting Up...'
                    : 'Signing In...'
                  : mode === 'setup'
                    ? 'Create Account & Continue'
                    : 'Sign In'}
              </span>
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}
