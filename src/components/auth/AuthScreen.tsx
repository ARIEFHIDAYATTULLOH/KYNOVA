import React, { useState } from 'react';
import { ArrowRight, KeyRound, ShieldCheck, Sun, Moon } from 'lucide-react';
import { apiRequest, setAuthToken } from '../../lib/api';
import type { UserRecord } from '../../types/kynova';

interface AuthScreenProps {
  needsSetup: boolean;
  darkMode: boolean;
  onToggleDark: () => void;
  onAuthenticated: (user: UserRecord, token: string) => void;
}

export const AuthScreen: React.FC<AuthScreenProps> = ({
  needsSetup,
  darkMode,
  onToggleDark,
  onAuthenticated,
}) => {
  const [username, setUsername] = useState(needsSetup ? 'admin' : '');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);

    if (needsSetup && password !== confirmPassword) {
      setError('Konfirmasi password tidak cocok.');
      return;
    }

    setSubmitting(true);
    try {
      const endpoint = needsSetup ? '/api/auth/setup' : '/api/auth/login';
      const data = await apiRequest<{ user: UserRecord; token: string }>(endpoint, {
        method: 'POST',
        body: { username, password },
        skipAuthRedirect: true,
      });
      setAuthToken(data.token);
      onAuthenticated(data.user, data.token);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Autentikasi gagal.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex flex-col">
      <header className="w-full border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
        <div className="max-w-6xl mx-auto px-6 h-16 flex items-center justify-between gap-8">
          <span className="font-display text-base font-bold tracking-tight text-slate-900 dark:text-white whitespace-nowrap shrink-0">
            KYNOVA AI OFFICE
          </span>
          <div className="flex items-center gap-4 text-sm text-slate-500 dark:text-slate-400">
            <span className="hidden sm:inline whitespace-nowrap">Local Intelligence Core</span>
            <button
              type="button"
              onClick={onToggleDark}
              className="p-2 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors focus-visible:outline-2 focus-visible:outline-blue-600"
              aria-label="Ubah tema tampilan"
            >
              {darkMode ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>
          </div>
        </div>
      </header>

      <main className="flex-1 flex items-center justify-center px-6 py-12">
        <div className="w-full max-w-5xl grid grid-cols-1 lg:grid-cols-12 gap-12 items-center">
          {/* Left editorial operational overview */}
          <div className="lg:col-span-7 space-y-6">
            <p className="text-sm font-medium text-blue-700 dark:text-blue-400">
              Multi-Agent Operations & Orchestration Platform
            </p>
            <h1 className="font-display text-3xl sm:text-4xl font-bold tracking-tight text-slate-900 dark:text-white leading-tight">
              Pusat kendali produksi konten digital berbasis 7 AI Agent spesialis.
            </h1>
            <p className="text-base text-slate-600 dark:text-slate-400 leading-relaxed max-w-xl">
              Berikan satu instruksi kepada Manager Agent. Sistem menyusun rencana kerja bertahap dengan dependensi terukur, mengeksekusi setiap peran spesialis Shutterstock, dan menyimpan seluruh jejak audit di SQLite.
            </p>

            <div className="pt-4 border-t border-slate-200 dark:border-slate-800 grid grid-cols-3 gap-6 max-w-lg">
              <div>
                <div className="font-mono text-2xl font-semibold text-slate-900 dark:text-white tabular-nums">07</div>
                <div className="text-xs text-slate-500 dark:text-slate-400 mt-1">AI Agent Spesialis</div>
              </div>
              <div>
                <div className="font-mono text-2xl font-semibold text-slate-900 dark:text-white tabular-nums">13</div>
                <div className="text-xs text-slate-500 dark:text-slate-400 mt-1">Tabel SQLite WAL</div>
              </div>
              <div>
                <div className="font-mono text-2xl font-semibold text-slate-900 dark:text-white tabular-nums">3x</div>
                <div className="text-xs text-slate-500 dark:text-slate-400 mt-1">Kebijakan Retry</div>
              </div>
            </div>
          </div>

          {/* Right auth panel */}
          <div className="lg:col-span-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-8">
            <div className="flex items-center gap-2.5 text-slate-900 dark:text-white mb-2">
              {needsSetup ? (
                <ShieldCheck className="w-5 h-5 text-blue-700 dark:text-blue-400 shrink-0" />
              ) : (
                <KeyRound className="w-5 h-5 text-blue-700 dark:text-blue-400 shrink-0" />
              )}
              <h2 className="font-display text-xl font-semibold">
                {needsSetup ? 'Konfigurasi Administrator Awal' : 'Masuk ke Workspace'}
              </h2>
            </div>

            <p className="text-sm text-slate-600 dark:text-slate-400 mb-6">
              {needsSetup
                ? 'Belum ada akun terdaftar pada database lokal. Buat akun Administrator pertama untuk mengaktifkan workspace.'
                : 'Masukkan kredensial Administrator atau Operator yang terdaftar pada KYNOVA AI OFFICE.'}
            </p>

            {error && (
              <div
                role="alert"
                className="mb-5 p-3.5 rounded-lg bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 text-sm text-red-700 dark:text-red-300"
              >
                {error}
              </div>
            )}

            <form onSubmit={handleSubmit} className="space-y-4">
              <div>
                <label htmlFor="auth-username" className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                  Username
                </label>
                <input
                  id="auth-username"
                  type="text"
                  required
                  autoComplete="username"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="admin"
                  className="w-full h-10 px-3.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white text-sm focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>

              <div>
                <label htmlFor="auth-password" className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                  Password
                </label>
                <input
                  id="auth-password"
                  type="password"
                  required
                  minLength={needsSetup ? 8 : 1}
                  autoComplete={needsSetup ? 'new-password' : 'current-password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={needsSetup ? 'Minimal 8 karakter' : 'Masukkan password'}
                  className="w-full h-10 px-3.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white text-sm focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>

              {needsSetup && (
                <div>
                  <label htmlFor="auth-confirm" className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                    Konfirmasi Password
                  </label>
                  <input
                    id="auth-confirm"
                    type="password"
                    required
                    minLength={8}
                    autoComplete="new-password"
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="Ulangi password"
                    className="w-full h-10 px-3.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white text-sm focus:outline-none focus:ring-2 focus:ring-blue-600"
                  />
                </div>
              )}

              <button
                type="submit"
                disabled={submitting}
                className="w-full h-10 mt-2 px-4 rounded-lg bg-blue-700 hover:bg-blue-800 disabled:opacity-50 text-white text-sm font-medium inline-flex items-center justify-center gap-2 transition-colors whitespace-nowrap"
              >
                <span>{submitting ? 'Memproses...' : needsSetup ? 'Buat Akun Administrator' : 'Masuk'}</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </form>
          </div>
        </div>
      </main>
    </div>
  );
};
