import React, { useEffect, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  Eye,
  EyeOff,
  Gift,
  KeyRound,
  Layers,
  Lock,
  Moon,
  ShieldAlert,
  Sun,
  UserPlus,
} from 'lucide-react';
import type { AuthUser } from '../../shared/types.ts';
import { apiFetch, setStoredToken, syncServerTime } from '../lib/api.ts';
import { getDeviceFingerprint, getOrCreatePersistentDeviceId } from '../lib/device.ts';
import { FIREBASE_PROJECT_ID } from '../lib/firebase.ts';
import firestoreRulesText from '../../firestore.rules?raw';

interface LoginScreenProps {
  needsAdminSetup: boolean;
  dark: boolean;
  notice?: { code?: string; message: string } | null;
  onToggleTheme: () => void;
  onSuccess: (user: AuthUser, licenseActive: boolean, isNewSignup?: boolean) => void;
}

type AuthMode = 'login' | 'register';

export function LoginScreen({
  dark,
  notice = null,
  onToggleTheme,
  onSuccess,
}: LoginScreenProps) {
  const [mode, setMode] = useState<AuthMode>('login');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [referralCode, setReferralCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [errorCode, setErrorCode] = useState<string | null>(null);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [copiedHost, setCopiedHost] = useState(false);
  const [copiedRules, setCopiedRules] = useState(false);

  useEffect(() => {
    try {
      const params = new URLSearchParams(window.location.search);
      const urlRef = (params.get('ref') || '').trim().toUpperCase();
      const storedRef = (localStorage.getItem('auragrid_ref_code') || '').trim().toUpperCase();
      const resolvedRef = urlRef || storedRef;
      if (resolvedRef) {
        setReferralCode(resolvedRef);
        localStorage.setItem('auragrid_ref_code', resolvedRef);
        if (urlRef) setMode('register');
      }
    } catch {
      // ignore
    }
  }, []);

  const currentHost = typeof window !== 'undefined' ? window.location.hostname : '';
  const firebaseAuthSettingsUrl = `https://console.firebase.google.com/project/${FIREBASE_PROJECT_ID}/authentication/settings`;
  const firebaseAuthProvidersUrl = `https://console.firebase.google.com/project/${FIREBASE_PROJECT_ID}/authentication/providers`;
  const firebaseFirestoreRulesUrl = `https://console.firebase.google.com/project/${FIREBASE_PROJECT_ID}/firestore/rules`;

  async function copyCurrentHost() {
    if (!currentHost) return;
    try {
      await navigator.clipboard.writeText(currentHost);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = currentHost;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
    }
    setCopiedHost(true);
    window.setTimeout(() => setCopiedHost(false), 1800);
  }

  async function copyFirestoreRules() {
    try {
      await navigator.clipboard.writeText(firestoreRulesText);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = firestoreRulesText;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
    }
    setCopiedRules(true);
    window.setTimeout(() => setCopiedRules(false), 2000);
  }

  function switchMode(next: AuthMode) {
    setMode(next);
    setError(null);
    setErrorCode(null);
    setInfoMsg(null);
  }

  function renderFeedbackBoxes() {
    const activeError = error || notice?.message || null;
    const activeCode = errorCode || notice?.code || null;
    const isUnauthorizedDomain = activeCode === 'auth/unauthorized-domain';
    const isOpNotAllowed = activeCode === 'auth/operation-not-allowed';
    const isFirestoreRulesRequired = activeCode === 'FIRESTORE_RULES_REQUIRED';

    return (
      <>
        {infoMsg && (
          <div className="flex items-start gap-2 text-xs rounded-lg px-3 py-2.5 border border-emerald-500/40 bg-emerald-500/10 text-emerald-800 dark:text-emerald-200">
            <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-500" />
            <span>{infoMsg}</span>
          </div>
        )}
        {activeError && (
          <div
            className={`text-xs rounded-lg px-3 py-2.5 border space-y-2 ${
              activeCode === 'DEVICE_MISMATCH'
                ? 'border-amber-500/50 bg-amber-500/10 text-amber-800 dark:text-amber-200'
                : 'text-rose-700 dark:text-rose-300 bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-900/50'
            }`}
          >
            <div className="flex items-start gap-2">
              {activeCode === 'DEVICE_MISMATCH' && (
                <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5 text-amber-500" />
              )}
              <span>{activeError}</span>
            </div>
            {isUnauthorizedDomain && currentHost && (
              <div className="flex flex-wrap items-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={copyCurrentHost}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-rose-600 text-white hover:bg-rose-500 font-medium"
                >
                  {copiedHost ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                  <span>{copiedHost ? 'Copied' : `Copy ${currentHost}`}</span>
                </button>
                <a
                  href={firebaseAuthSettingsUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-rose-400/50 hover:bg-rose-500/10 font-medium"
                >
                  <span>Open Authorized Domains</span>
                  <ExternalLink className="w-3 h-3" />
                </a>
              </div>
            )}
            {isOpNotAllowed && (
              <div className="pt-1">
                <a
                  href={firebaseAuthProvidersUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-rose-400/50 hover:bg-rose-500/10 font-medium"
                >
                  <span>Enable Sign-in Method in Firebase</span>
                  <ExternalLink className="w-3 h-3" />
                </a>
              </div>
            )}
            {isFirestoreRulesRequired && (
              <div className="flex flex-wrap items-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={copyFirestoreRules}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-rose-600 text-white hover:bg-rose-500 font-medium"
                >
                  {copiedRules ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                  <span>{copiedRules ? 'Rules Copied' : 'Copy firestore.rules'}</span>
                </button>
                <a
                  href={firebaseFirestoreRulesUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-rose-400/50 hover:bg-rose-500/10 font-medium"
                >
                  <span>Open Firestore Rules</span>
                  <ExternalLink className="w-3 h-3" />
                </a>
              </div>
            )}
          </div>
        )}
      </>
    );
  }

  async function handleEmailSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setErrorCode(null);
    setInfoMsg(null);
    setSubmitting(true);
    try {
      const deviceId = await getOrCreatePersistentDeviceId();
      const deviceFingerprint = await getDeviceFingerprint();
      const endpoint = mode === 'register' ? '/api/auth/register' : '/api/auth/login';
      const res = await apiFetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: mode === 'register' ? name.trim() : undefined,
          email: email.trim().toLowerCase(),
          password,
          referralCode: mode === 'register' ? referralCode.trim().toUpperCase() || undefined : undefined,
          deviceId,
          deviceFingerprint,
        }),
      });
      const contentType = res.headers.get('content-type') || '';
      if (!contentType.includes('application/json')) {
        setError('Unable to reach authentication service.');
        return;
      }
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error || (mode === 'register' ? 'Account creation failed.' : 'Sign in failed.'));
        setErrorCode(typeof data.code === 'string' ? data.code : null);
        return;
      }
      if (data.needsVerification) {
        setInfoMsg(
          String(
            data.message ||
              'Account created! Check your inbox/spam to verify your email link, then Sign In.'
          )
        );
        setMode('login');
        return;
      }
      if (data.token) {
        setStoredToken(data.token);
      }
      if (data.serverTime) {
        syncServerTime(data.serverTime);
      }
      if (data.user) {
        try {
          localStorage.removeItem('auragrid_ref_code');
        } catch {
          // ignore
        }
        onSuccess(
          data.user as AuthUser,
          Boolean(data.licenseActive),
          Boolean(data.isNewSignup || mode === 'register')
        );
      }
    } catch {
      setError('Unable to reach authentication service.');
    } finally {
      setSubmitting(false);
    }
  }


  return (
    <div className="min-h-screen flex flex-col bg-slate-50 dark:bg-[#080B10] text-slate-900 dark:text-[#F1F5F9]">
      <header className="flex items-center justify-between px-6 py-3.5 border-b border-slate-200 dark:border-slate-800/80 bg-white dark:bg-[#0E131B]">
        <div className="flex items-center gap-2.5">
          <span className="inline-flex items-center justify-center w-8 h-8 rounded-lg bg-emerald-600 text-white shadow-sm">
            <Layers className="w-4 h-4" />
          </span>
          <span className="font-display text-base font-bold tracking-tight">AuraGrid</span>
          <span className="hidden sm:inline text-xs text-slate-400 dark:text-slate-600">·</span>
          <span className="hidden sm:inline text-xs font-medium text-slate-500 dark:text-slate-400">
            Dual Browser Workspace
          </span>
        </div>
        <button
          type="button"
          onClick={onToggleTheme}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#141B25] hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap shrink-0 transition-colors"
          aria-label="Toggle theme"
        >
          {dark ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
          <span>{dark ? 'Light' : 'Dark'}</span>
        </button>
      </header>

      <main className="flex-1 flex items-center justify-center p-4 sm:p-6">
        <div className="w-full max-w-md rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0E131B] shadow-xl overflow-hidden">
          <div className="grid grid-cols-2 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0A0E14]">
            <button
              type="button"
              onClick={() => switchMode('login')}
              className={`py-3 text-xs font-semibold inline-flex items-center justify-center gap-1.5 border-b-2 transition-colors ${
                mode === 'login'
                  ? 'border-emerald-500 text-emerald-600 dark:text-emerald-400 bg-white dark:bg-[#0E131B]'
                  : 'border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
              }`}
            >
              <Lock className="w-3.5 h-3.5" />
              <span>Sign In</span>
            </button>
            <button
              type="button"
              onClick={() => switchMode('register')}
              className={`py-3 text-xs font-semibold inline-flex items-center justify-center gap-1.5 border-b-2 transition-colors ${
                mode === 'register'
                  ? 'border-emerald-500 text-emerald-600 dark:text-emerald-400 bg-white dark:bg-[#0E131B]'
                  : 'border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
              }`}
            >
              <UserPlus className="w-3.5 h-3.5" />
              <span>Create Account</span>
            </button>
          </div>

          <form onSubmit={handleEmailSubmit} className="p-6 space-y-4">
            <div className="space-y-1">
              <h1 className="font-display text-lg font-bold tracking-tight">
                {mode === 'register' ? 'Create Your Account' : 'Sign In to AuraGrid'}
              </h1>
              <p className="text-xs leading-relaxed text-slate-500 dark:text-slate-400">
                {mode === 'register'
                  ? 'Create an account with your email & password to order keys, invite friends, and lock access to this device.'
                  : 'Sign in with your registered email and password.'}
              </p>
            </div>

            {mode === 'register' && (
              <div className="space-y-1">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Full Name
                </label>
                <input
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Your name"
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#080B10] focus:outline-none focus:ring-2 focus:ring-emerald-500/40 focus:border-emerald-500"
                />
              </div>
            )}

            <div className="space-y-1">
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                Email Address
              </label>
              <input
                type="email"
                required
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@example.com"
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#080B10] focus:outline-none focus:ring-2 focus:ring-emerald-500/40 focus:border-emerald-500"
              />
            </div>

            <div className="space-y-1">
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                Password
              </label>
              <div className="relative">
                <input
                  type={showPassword ? 'text' : 'password'}
                  required
                  minLength={6}
                  autoComplete={mode === 'register' ? 'new-password' : 'current-password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Minimum 6 characters"
                  className="w-full pl-3 pr-9 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#080B10] focus:outline-none focus:ring-2 focus:ring-emerald-500/40 focus:border-emerald-500"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            {mode === 'register' && (
              <div className="space-y-1">
                <label className="flex items-center gap-1.5 text-xs font-medium text-slate-700 dark:text-slate-300">
                  <Gift className="w-3.5 h-3.5 text-emerald-500" />
                  <span>Referral Code (Optional)</span>
                </label>
                <input
                  type="text"
                  value={referralCode}
                  onChange={(e) => setReferralCode(e.target.value.toUpperCase())}
                  placeholder="AG-XXXXXX"
                  className="w-full px-3 py-2 text-xs font-mono uppercase tracking-wider rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#080B10] focus:outline-none focus:ring-2 focus:ring-emerald-500/40 focus:border-emerald-500"
                />
              </div>
            )}

            {renderFeedbackBoxes()}

            <button
              type="submit"
              disabled={submitting}
              className="w-full py-2.5 px-4 text-sm font-semibold rounded-lg bg-emerald-600 text-white hover:bg-emerald-500 disabled:opacity-60 transition-colors"
            >
              {submitting
                ? 'Please wait...'
                : mode === 'register'
                  ? 'Create Account'
                  : 'Sign In'}
            </button>

            <div className="flex items-center justify-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400 pt-1">
              <KeyRound className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
              <span>Device-locked security: 1 account works on 1 device only.</span>
            </div>
          </form>
        </div>
      </main>
    </div>
  );
}
