import React, { useEffect, useState } from 'react';
import { Database, Save, Trash2, UserPlus } from 'lucide-react';
import { apiRequest, formatDateTime } from '../../lib/api';
import type {
  DashboardStatistics,
  SettingsMap,
  UserRecord,
  UserRole,
  UserSessionRecord,
} from '../../types/kynova';

interface SettingsResponse {
  settings: SettingsMap;
  providerStatus: {
    geminiKeyConfigured: boolean;
    supportedGeminiModels: string[];
  };
  databaseHealth: DashboardStatistics['databaseHealth'];
}

interface SettingsViewProps {
  currentUser: UserRecord;
}

export const SettingsView: React.FC<SettingsViewProps> = ({ currentUser }) => {
  const [settings, setSettings] = useState<SettingsMap | null>(null);
  const [providerStatus, setProviderStatus] = useState<SettingsResponse['providerStatus'] | null>(null);
  const [dbHealth, setDbHealth] = useState<DashboardStatistics['databaseHealth'] | null>(null);
  const [users, setUsers] = useState<UserRecord[]>([]);
  const [sessions, setSessions] = useState<UserSessionRecord[]>([]);

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Add user form
  const [newUsername, setNewUsername] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [newRole, setNewRole] = useState<UserRole>('operator');
  const [creatingUser, setCreatingUser] = useState(false);

  const isAdmin = currentUser.role === 'admin';

  async function loadAll() {
    try {
      setError(null);
      const [setRes, sesRes] = await Promise.all([
        apiRequest<SettingsResponse>('/api/settings'),
        apiRequest<{ sessions: UserSessionRecord[] }>('/api/auth/sessions'),
      ]);
      setSettings(setRes.settings);
      setProviderStatus(setRes.providerStatus);
      setDbHealth(setRes.databaseHealth);
      setSessions(sesRes.sessions);

      if (isAdmin) {
        const usrRes = await apiRequest<{ users: UserRecord[] }>('/api/users');
        setUsers(usrRes.users);
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Gagal memuat pengaturan sistem.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadAll();
  }, []);

  async function handleSaveSettings(e: React.FormEvent) {
    e.preventDefault();
    if (!settings || !isAdmin) return;
    setSaving(true);
    setError(null);
    setFeedback(null);
    try {
      const res = await apiRequest<SettingsResponse>('/api/settings', {
        method: 'PATCH',
        body: { settings },
      });
      setSettings(res.settings);
      setProviderStatus(res.providerStatus);
      setDbHealth(res.databaseHealth);
      setFeedback('Pengaturan sistem berhasil disimpan ke tabel settings SQLite.');
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Gagal menyimpan pengaturan.');
    } finally {
      setSaving(false);
    }
  }

  async function handleCreateUser(e: React.FormEvent) {
    e.preventDefault();
    setCreatingUser(true);
    setError(null);
    setFeedback(null);
    try {
      await apiRequest('/api/users', {
        method: 'POST',
        body: { username: newUsername, password: newPassword, role: newRole },
      });
      setNewUsername('');
      setNewPassword('');
      setFeedback(`Akun "${newUsername}" (${newRole}) berhasil dibuat.`);
      await loadAll();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Gagal membuat akun pengguna.');
    } finally {
      setCreatingUser(false);
    }
  }

  async function handleToggleUserActive(u: UserRecord) {
    setError(null);
    try {
      await apiRequest(`/api/users/${u.id}`, {
        method: 'PATCH',
        body: { is_active: u.is_active === 1 ? 0 : 1 },
      });
      await loadAll();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Gagal mengubah status akun.');
    }
  }

  async function handleRevokeSession(sessionId: string) {
    setError(null);
    try {
      await apiRequest(`/api/auth/sessions/${sessionId}`, { method: 'DELETE' });
      await loadAll();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Gagal mencabut sesi.');
    }
  }

  if (loading || !settings) {
    return <div className="p-8 text-sm text-slate-500">Memuat pengaturan...</div>;
  }

  return (
    <div className="space-y-8 max-w-5xl">
      <div>
        <h2 className="font-display text-xl font-semibold text-slate-900 dark:text-white">
          Pengaturan Sistem & Keamanan
        </h2>
        <p className="text-sm text-slate-500 dark:text-slate-400 mt-0.5">
          Konfigurasi global workspace, routing provider AI, kebijakan retry & recovery, kesehatan SQLite, serta manajemen akun dan sesi.
        </p>
      </div>

      {error && (
        <div className="p-3.5 rounded-lg bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 text-sm text-red-700 dark:text-red-300">
          {error}
        </div>
      )}
      {feedback && (
        <div className="p-3.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900 text-sm text-emerald-800 dark:text-emerald-300">
          {feedback}
        </div>
      )}

      {/* Workspace, Provider & Reliability Form */}
      <form
        onSubmit={handleSaveSettings}
        className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-6"
      >
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          <div className="space-y-4">
            <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
              Workspace & Produksi
            </h3>

            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                Nama Workspace
              </label>
              <input
                type="text"
                disabled={!isAdmin}
                value={settings.workspace_name}
                onChange={(e) => setSettings({ ...settings, workspace_name: e.target.value })}
                className="w-full h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm disabled:opacity-60"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                Target Produksi Utama
              </label>
              <input
                type="text"
                disabled={!isAdmin}
                value={settings.production_target}
                onChange={(e) => setSettings({ ...settings, production_target: e.target.value })}
                className="w-full h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm disabled:opacity-60"
              />
            </div>

            <div className="pt-2 border-t border-slate-100 dark:border-slate-800 space-y-3">
              <h4 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
                AI Provider & Model Routing
              </h4>

              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Provider Default
                </label>
                <select
                  disabled={!isAdmin}
                  value={settings.default_provider}
                  onChange={(e) =>
                    setSettings({
                      ...settings,
                      default_provider: e.target.value as 'gemini' | 'simulation',
                    })
                  }
                  className="w-full h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm disabled:opacity-60"
                >
                  <option value="gemini">Gemini API (Server-Side)</option>
                  <option value="simulation">Simulation Mode (Pengujian Lokal)</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Model Default Gemini
                </label>
                <select
                  disabled={!isAdmin}
                  value={settings.default_model}
                  onChange={(e) => setSettings({ ...settings, default_model: e.target.value })}
                  className="w-full h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm disabled:opacity-60 font-mono"
                >
                  <option value="gemini-4-hydrogen">gemini-4-hydrogen</option>
                  <option value="gemini-3.5-flash-lite">gemini-3.5-flash-lite</option>
                </select>
              </div>

              <div className="text-xs text-slate-500 dark:text-slate-400">
                Status Kredensial Environment Server:{' '}
                <span
                  className={
                    providerStatus?.geminiKeyConfigured
                      ? 'font-medium text-emerald-700 dark:text-emerald-400'
                      : 'font-medium text-amber-700 dark:text-amber-400'
                  }
                >
                  {providerStatus?.geminiKeyConfigured
                    ? 'Terkonfigurasi di Server (Secrets)'
                    : 'Belum disetel pada Secrets server'}
                </span>
              </div>
            </div>
          </div>

          <div className="space-y-4">
            <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
              Reliability: Retry, Timeout & Recovery
            </h3>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Max Attempts
                </label>
                <input
                  type="number"
                  min={1}
                  max={5}
                  disabled={!isAdmin}
                  value={settings.execution_max_attempts}
                  onChange={(e) => setSettings({ ...settings, execution_max_attempts: e.target.value })}
                  className="w-full h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm font-mono tabular-nums disabled:opacity-60"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Timeout (ms)
                </label>
                <input
                  type="number"
                  min={5000}
                  max={300000}
                  step={1000}
                  disabled={!isAdmin}
                  value={settings.execution_timeout_ms}
                  onChange={(e) => setSettings({ ...settings, execution_timeout_ms: e.target.value })}
                  className="w-full h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm font-mono tabular-nums disabled:opacity-60"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Retry Base Delay (ms)
                </label>
                <input
                  type="number"
                  min={500}
                  max={60000}
                  step={500}
                  disabled={!isAdmin}
                  value={settings.execution_retry_base_delay_ms}
                  onChange={(e) =>
                    setSettings({ ...settings, execution_retry_base_delay_ms: e.target.value })
                  }
                  className="w-full h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm font-mono tabular-nums disabled:opacity-60"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Recovery Grace (ms)
                </label>
                <input
                  type="number"
                  min={10000}
                  max={1800000}
                  step={10000}
                  disabled={!isAdmin}
                  value={settings.execution_recovery_grace_ms}
                  onChange={(e) =>
                    setSettings({ ...settings, execution_recovery_grace_ms: e.target.value })
                  }
                  className="w-full h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm font-mono tabular-nums disabled:opacity-60"
                />
              </div>
            </div>

            <div className="space-y-2.5 pt-2">
              <label className="flex items-center gap-2.5 text-sm text-slate-700 dark:text-slate-300">
                <input
                  type="checkbox"
                  disabled={!isAdmin}
                  checked={settings.execution_retry_enabled === 'true'}
                  onChange={(e) =>
                    setSettings({ ...settings, execution_retry_enabled: e.target.checked ? 'true' : 'false' })
                  }
                />
                <span>Aktifkan Retry Otomatis untuk error sementara</span>
              </label>

              <label className="flex items-center gap-2.5 text-sm text-slate-700 dark:text-slate-300">
                <input
                  type="checkbox"
                  disabled={!isAdmin}
                  checked={settings.execution_recovery_enabled === 'true'}
                  onChange={(e) =>
                    setSettings({
                      ...settings,
                      execution_recovery_enabled: e.target.checked ? 'true' : 'false',
                    })
                  }
                />
                <span>Aktifkan Execution Recovery saat startup</span>
              </label>
            </div>
          </div>
        </div>

        {isAdmin && (
          <div className="pt-4 border-t border-slate-200 dark:border-slate-800 flex justify-end">
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 rounded-lg bg-blue-700 hover:bg-blue-800 disabled:opacity-50 text-white text-sm font-medium inline-flex items-center gap-2 whitespace-nowrap"
            >
              <Save className="w-4 h-4" />
              <span>{saving ? 'Menyimpan...' : 'Simpan Pengaturan'}</span>
            </button>
          </div>
        )}
      </form>

      {/* SQLite Database Health Panel */}
      {dbHealth && (
        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6">
          <div className="flex items-center gap-2 mb-4">
            <Database className="w-4 h-4 text-blue-700 dark:text-blue-400" />
            <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
              Integritas Database SQLite (kynova.db)
            </h3>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-4 text-xs">
            <div>
              <span className="text-slate-500 dark:text-slate-400 block">Versi Migrasi</span>
              <span className="font-mono font-semibold text-slate-900 dark:text-white mt-1 block tabular-nums">
                v{dbHealth.schemaVersion}
              </span>
            </div>
            <div>
              <span className="text-slate-500 dark:text-slate-400 block">Journal Mode</span>
              <span className="font-mono font-semibold text-slate-900 dark:text-white mt-1 block uppercase">
                {dbHealth.walMode}
              </span>
            </div>
            <div>
              <span className="text-slate-500 dark:text-slate-400 block">Jumlah Tabel</span>
              <span className="font-mono font-semibold text-slate-900 dark:text-white mt-1 block tabular-nums">
                {dbHealth.tableCount} tabel
              </span>
            </div>
            <div>
              <span className="text-slate-500 dark:text-slate-400 block">Foreign Keys</span>
              <span className="font-medium text-emerald-700 dark:text-emerald-400 mt-1 block">
                {dbHealth.foreignKeysEnabled ? 'Aktif' : 'Nonaktif'}
              </span>
            </div>
            <div>
              <span className="text-slate-500 dark:text-slate-400 block">Foreign Key Check</span>
              <span
                className={`font-medium mt-1 block ${
                  dbHealth.foreignKeyCheckOk
                    ? 'text-emerald-700 dark:text-emerald-400'
                    : 'text-red-700 dark:text-red-400'
                }`}
              >
                {dbHealth.foreignKeyCheckOk ? 'Valid (0 pelanggaran)' : 'Terdeteksi Pelanggaran'}
              </span>
            </div>
          </div>
        </section>
      )}

      {/* User Management (Admin Only) */}
      {isAdmin && (
        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800">
            <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
              Manajemen Pengguna (Admin & Operator)
            </h3>
          </div>

          <div className="p-6 space-y-6">
            <form onSubmit={handleCreateUser} className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end">
              <div className="sm:col-span-4">
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Username Baru
                </label>
                <input
                  type="text"
                  required
                  value={newUsername}
                  onChange={(e) => setNewUsername(e.target.value)}
                  placeholder="operator1"
                  className="w-full h-9 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
                />
              </div>
              <div className="sm:col-span-4">
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Password (min 8 karakter)
                </label>
                <input
                  type="password"
                  required
                  minLength={8}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  placeholder="••••••••"
                  className="w-full h-9 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Peran
                </label>
                <select
                  value={newRole}
                  onChange={(e) => setNewRole(e.target.value as UserRole)}
                  className="w-full h-9 px-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
                >
                  <option value="operator">Operator</option>
                  <option value="admin">Admin</option>
                </select>
              </div>
              <div className="sm:col-span-2">
                <button
                  type="submit"
                  disabled={creatingUser}
                  className="w-full h-9 px-3 rounded-lg bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-medium inline-flex items-center justify-center gap-1.5 whitespace-nowrap"
                >
                  <UserPlus className="w-3.5 h-3.5" />
                  <span>Tambah</span>
                </button>
              </div>
            </form>

            <div className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-lg">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400">
                    <th className="py-2.5 px-4">Username</th>
                    <th className="py-2.5 px-4">Role</th>
                    <th className="py-2.5 px-4">Status</th>
                    <th className="py-2.5 px-4">Login Terakhir</th>
                    <th className="py-2.5 px-4 text-right">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {users.map((u) => (
                    <tr key={u.id}>
                      <td className="py-2.5 px-4 font-medium text-slate-900 dark:text-white">{u.username}</td>
                      <td className="py-2.5 px-4 capitalize text-slate-600 dark:text-slate-300">{u.role}</td>
                      <td className="py-2.5 px-4">
                        <span
                          className={
                            u.is_active === 1
                              ? 'text-emerald-700 dark:text-emerald-400 font-medium'
                              : 'text-slate-400'
                          }
                        >
                          {u.is_active === 1 ? 'Aktif' : 'Nonaktif'}
                        </span>
                      </td>
                      <td className="py-2.5 px-4 font-mono text-slate-500 tabular-nums">
                        {formatDateTime(u.last_login_at)}
                      </td>
                      <td className="py-2.5 px-4 text-right">
                        {u.id !== currentUser.id && (
                          <button
                            type="button"
                            onClick={() => void handleToggleUserActive(u)}
                            className="text-xs font-medium text-blue-700 dark:text-blue-400 hover:underline"
                          >
                            {u.is_active === 1 ? 'Nonaktifkan' : 'Aktifkan'}
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </section>
      )}

      {/* Active Sessions */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800">
          <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
            Sesi Login Aktif & Riwayat (user_sessions)
          </h3>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400">
                <th className="py-3 px-5">Pengguna</th>
                <th className="py-3 px-4">Session ID</th>
                <th className="py-3 px-4">Aktivitas Terakhir</th>
                <th className="py-3 px-4">Status</th>
                <th className="py-3 px-5 text-right">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {sessions.map((s) => {
                const revoked = Boolean(s.revoked_at);
                const expired = new Date(s.expires_at).getTime() <= Date.now();
                return (
                  <tr key={s.id}>
                    <td className="py-3 px-5 font-medium text-slate-900 dark:text-white">
                      {s.username} {s.is_current ? '(Sesi ini)' : ''}
                    </td>
                    <td className="py-3 px-4 font-mono text-slate-500">{s.id}</td>
                    <td className="py-3 px-4 font-mono text-slate-500 tabular-nums">
                      {formatDateTime(s.last_seen_at)}
                    </td>
                    <td className="py-3 px-4">
                      {revoked ? (
                        <span className="text-slate-400">Dicabut</span>
                      ) : expired ? (
                        <span className="text-amber-700 dark:text-amber-400">Kedaluwarsa</span>
                      ) : (
                        <span className="text-emerald-700 dark:text-emerald-400 font-medium">Aktif</span>
                      )}
                    </td>
                    <td className="py-3 px-5 text-right">
                      {!revoked && !expired && !s.is_current && (
                        <button
                          type="button"
                          onClick={() => void handleRevokeSession(s.id)}
                          className="text-red-700 dark:text-red-400 hover:underline inline-flex items-center gap-1"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          <span>Cabut</span>
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
};
