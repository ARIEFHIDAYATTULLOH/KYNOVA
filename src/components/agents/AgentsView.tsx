import React, { useEffect, useState } from 'react';
import { Pause, Play, Save, Settings2, SlidersHorizontal, X } from 'lucide-react';
import { apiRequest, formatShortTime } from '../../lib/api';
import { StatusText } from '../ui/StatusText';
import type { AgentConfig, AgentRecord, TaskExecutionRecord, TaskRecord, UserRole } from '../../types/kynova';

interface AgentsViewProps {
  userRole: UserRole;
}

interface AgentDetailResponse {
  agent: AgentRecord;
  recentTasks: TaskRecord[];
  recentExecutions: TaskExecutionRecord[];
}

export const AgentsView: React.FC<AgentsViewProps> = ({ userRole }) => {
  const [agents, setAgents] = useState<AgentRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [statusBusyId, setStatusBusyId] = useState<string | null>(null);

  // Configuration & inspection drawer
  const [selectedAgent, setSelectedAgent] = useState<AgentRecord | null>(null);
  const [detailData, setDetailData] = useState<AgentDetailResponse | null>(null);
  const [editConfig, setEditConfig] = useState<AgentConfig | null>(null);
  const [editDescription, setEditDescription] = useState('');
  const [instructionsText, setInstructionsText] = useState('');
  const [saving, setSaving] = useState(false);
  const [saveFeedback, setSaveFeedback] = useState<string | null>(null);

  const isAdmin = userRole === 'admin';

  async function loadAgents() {
    try {
      setError(null);
      const res = await apiRequest<{ agents: AgentRecord[] }>('/api/agents');
      setAgents(res.agents);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Gagal memuat daftar Agent.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadAgents();
  }, []);

  async function openAgentDrawer(agent: AgentRecord) {
    setSelectedAgent(agent);
    setEditConfig({ ...agent.config });
    setEditDescription(agent.description);
    setInstructionsText((agent.config.instructions || []).join('\n'));
    setSaveFeedback(null);
    setDetailData(null);
    try {
      const detail = await apiRequest<AgentDetailResponse>(`/api/agents/${agent.id}`);
      setDetailData(detail);
    } catch {
      // Keep base agent info open
    }
  }

  async function handleStatusAction(agentId: string, action: 'activate' | 'standby' | 'pause') {
    setStatusBusyId(agentId);
    setError(null);
    try {
      const res = await apiRequest<{ agent: AgentRecord }>(`/api/agents/${agentId}/${action}`, {
        method: 'POST',
      });
      setAgents((prev) => prev.map((a) => (a.id === agentId ? res.agent : a)));
      if (selectedAgent?.id === agentId) {
        setSelectedAgent(res.agent);
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Gagal mengubah status Agent.');
    } finally {
      setStatusBusyId(null);
    }
  }

  async function handleSaveConfig(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedAgent || !editConfig) return;
    setSaving(true);
    setSaveFeedback(null);
    try {
      const parsedInstructions = instructionsText
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean);

      const res = await apiRequest<{ agent: AgentRecord }>(`/api/agents/${selectedAgent.id}`, {
        method: 'PATCH',
        body: {
          description: editDescription.trim(),
          config: {
            ...editConfig,
            instructions: parsedInstructions,
          },
        },
      });
      setAgents((prev) => prev.map((a) => (a.id === selectedAgent.id ? res.agent : a)));
      setSelectedAgent(res.agent);
      setSaveFeedback('Konfigurasi runtime prompt berhasil disimpan ke SQLite.');
    } catch (err: unknown) {
      setSaveFeedback(err instanceof Error ? err.message : 'Gagal menyimpan konfigurasi.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="font-display text-xl font-semibold text-slate-900 dark:text-white">
            Manajemen AI Agent
          </h2>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-0.5">
            Tujuh peran spesialis di bawah kendali Manager Agent. Agent berstatus Paused tidak akan menerima penugasan baru.
          </p>
        </div>
        {!isAdmin && (
          <span className="text-xs text-slate-500 dark:text-slate-400">
            Mode Operator — Perubahan konfigurasi prompt dan status memerlukan peran Administrator.
          </span>
        )}
      </div>

      {error && (
        <div className="p-3.5 rounded-lg bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 text-sm text-red-700 dark:text-red-300">
          {error}
        </div>
      )}

      {loading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {[1, 2, 3, 4, 5, 6].map((i) => (
            <div key={i} className="h-52 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 animate-pulse" />
          ))}
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {agents.map((agent) => (
            <article
              key={agent.id}
              className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 flex flex-col justify-between gap-4"
            >
              <div>
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                      {agent.name}
                    </h3>
                    <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 flex items-center gap-2">
                      <span>{agent.role}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono">{agent.id}</span>
                    </div>
                  </div>
                  <div className="text-xs">
                    <StatusText status={agent.status} />
                  </div>
                </div>

                <p className="text-sm text-slate-600 dark:text-slate-400 mt-3 leading-relaxed">
                  {agent.description}
                </p>

                <div className="mt-4 pt-3 border-t border-slate-100 dark:border-slate-800 grid grid-cols-2 gap-2 text-xs text-slate-500 dark:text-slate-400">
                  <div>
                    Model: <span className="font-mono text-slate-800 dark:text-slate-200">{agent.config.modelPreference}</span>
                  </div>
                  <div className="text-right font-mono tabular-nums">
                    {agent.task_counts?.completed ?? 0}/{agent.task_counts?.total ?? 0} tugas selesai
                  </div>
                  {agent.config.externalToolBridge && (
                    <div className="col-span-2 text-slate-600 dark:text-slate-300">
                      Bridge Eksternal: <span className="font-medium">{agent.config.externalToolBridge}</span>
                    </div>
                  )}
                </div>
              </div>

              <div className="flex items-center justify-between gap-2 pt-3 border-t border-slate-100 dark:border-slate-800">
                <div className="flex items-center gap-1.5">
                  {isAdmin && agent.status !== 'ready' && (
                    <button
                      type="button"
                      disabled={statusBusyId === agent.id}
                      onClick={() => void handleStatusAction(agent.id, 'activate')}
                      className="px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-emerald-700 dark:text-emerald-400 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1 whitespace-nowrap"
                    >
                      <Play className="w-3 h-3" />
                      <span>Aktifkan</span>
                    </button>
                  )}
                  {isAdmin && agent.status !== 'paused' && (
                    <button
                      type="button"
                      disabled={statusBusyId === agent.id}
                      onClick={() => void handleStatusAction(agent.id, 'pause')}
                      className="px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-amber-700 dark:text-amber-400 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1 whitespace-nowrap"
                    >
                      <Pause className="w-3 h-3" />
                      <span>Jeda</span>
                    </button>
                  )}
                  {isAdmin && agent.status !== 'standby' && (
                    <button
                      type="button"
                      disabled={statusBusyId === agent.id}
                      onClick={() => void handleStatusAction(agent.id, 'standby')}
                      className="px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
                    >
                      Standby
                    </button>
                  )}
                </div>

                <button
                  type="button"
                  onClick={() => void openAgentDrawer(agent)}
                  className="px-3 py-1.5 text-xs font-medium rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700 inline-flex items-center gap-1.5 whitespace-nowrap"
                >
                  <SlidersHorizontal className="w-3.5 h-3.5" />
                  <span>{isAdmin ? 'Konfigurasi' : 'Detail'}</span>
                </button>
              </div>
            </article>
          ))}
        </div>
      )}

      {/* Slide-over Configuration & History Drawer */}
      {selectedAgent && editConfig && (
        <div className="fixed inset-0 z-50 bg-slate-950/40 flex justify-end">
          <div className="w-full max-w-2xl bg-white dark:bg-slate-900 h-full overflow-y-auto border-l border-slate-200 dark:border-slate-800 flex flex-col">
            <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-4 sticky top-0 bg-white dark:bg-slate-900 z-10">
              <div>
                <h3 className="font-display text-lg font-semibold text-slate-900 dark:text-white flex items-center gap-2">
                  <Settings2 className="w-4 h-4 text-blue-700 dark:text-blue-400" />
                  <span>{selectedAgent.name}</span>
                </h3>
                <div className="text-xs text-slate-500 dark:text-slate-400 flex items-center gap-2 mt-0.5">
                  <span>{selectedAgent.role}</span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono">{selectedAgent.id}</span>
                  <span aria-hidden="true">·</span>
                  <StatusText status={selectedAgent.status} />
                </div>
              </div>
              <button
                type="button"
                onClick={() => setSelectedAgent(null)}
                className="p-2 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
                aria-label="Tutup panel"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-6 space-y-8 flex-1">
              <form onSubmit={handleSaveConfig} className="space-y-4">
                <h4 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
                  Konfigurasi Runtime Prompt (config_json)
                </h4>

                {saveFeedback && (
                  <div className="p-3 rounded-lg bg-slate-100 dark:bg-slate-800 text-xs text-slate-800 dark:text-slate-200">
                    {saveFeedback}
                  </div>
                )}

                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                    Deskripsi Peran
                  </label>
                  <textarea
                    rows={2}
                    disabled={!isAdmin}
                    value={editDescription}
                    onChange={(e) => setEditDescription(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm disabled:opacity-60"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                    System Prompt
                  </label>
                  <textarea
                    rows={4}
                    disabled={!isAdmin}
                    value={editConfig.systemPrompt}
                    onChange={(e) => setEditConfig({ ...editConfig, systemPrompt: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm font-mono disabled:opacity-60"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                    Objektif Utama
                  </label>
                  <input
                    type="text"
                    disabled={!isAdmin}
                    value={editConfig.objective}
                    onChange={(e) => setEditConfig({ ...editConfig, objective: e.target.value })}
                    className="w-full h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm disabled:opacity-60"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                    Panduan Instruksi (satu baris per poin)
                  </label>
                  <textarea
                    rows={4}
                    disabled={!isAdmin}
                    value={instructionsText}
                    onChange={(e) => setInstructionsText(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm disabled:opacity-60"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                      Model Preferensi
                    </label>
                    <select
                      disabled={!isAdmin}
                      value={editConfig.modelPreference}
                      onChange={(e) => setEditConfig({ ...editConfig, modelPreference: e.target.value })}
                      className="w-full h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm disabled:opacity-60"
                    >
                      <option value="gemini-4-hydrogen">gemini-4-hydrogen (Standard)</option>
                      <option value="gemini-3.5-flash-lite">gemini-3.5-flash-lite (Fast / Metadata)</option>
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                      Format Output
                    </label>
                    <select
                      disabled={!isAdmin}
                      value={editConfig.outputFormat}
                      onChange={(e) =>
                        setEditConfig({
                          ...editConfig,
                          outputFormat: e.target.value as AgentConfig['outputFormat'],
                        })
                      }
                      className="w-full h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm disabled:opacity-60"
                    >
                      <option value="json">JSON Terstruktur</option>
                      <option value="structured_report">Laporan Terstruktur</option>
                      <option value="metadata">Metadata Stock</option>
                      <option value="production_spec">Spesifikasi Produksi</option>
                    </select>
                  </div>
                </div>

                <div className="text-xs text-slate-500 dark:text-slate-400 pt-1">
                  Izin Tool: <span className="font-mono text-slate-700 dark:text-slate-300">{(editConfig.toolPermissions || []).join(', ')}</span>
                </div>

                {isAdmin && (
                  <div className="pt-2">
                    <button
                      type="submit"
                      disabled={saving}
                      className="px-4 py-2 rounded-lg bg-blue-700 hover:bg-blue-800 disabled:opacity-50 text-white text-sm font-medium inline-flex items-center gap-2 whitespace-nowrap"
                    >
                      <Save className="w-4 h-4" />
                      <span>{saving ? 'Menyimpan...' : 'Simpan Konfigurasi Agent'}</span>
                    </button>
                  </div>
                )}
              </form>

              {/* Agent Recent Tasks */}
              {detailData && (
                <div className="pt-6 border-t border-slate-200 dark:border-slate-800 space-y-3">
                  <h4 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
                    Riwayat Pekerjaan Agent ({detailData.recentTasks.length})
                  </h4>
                  {detailData.recentTasks.length === 0 ? (
                    <p className="text-xs text-slate-500 dark:text-slate-400">Belum ada tugas untuk Agent ini.</p>
                  ) : (
                    <div className="divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-lg">
                      {detailData.recentTasks.slice(0, 6).map((t) => (
                        <div key={t.id} className="px-4 py-2.5 flex items-center justify-between gap-3 text-xs">
                          <div className="min-w-0">
                            <div className="font-medium text-slate-900 dark:text-white truncate">{t.title}</div>
                            <div className="font-mono text-slate-500 dark:text-slate-400 mt-0.5">
                              {t.id} · {formatShortTime(t.updated_at)}
                            </div>
                          </div>
                          <StatusText status={t.status} />
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
