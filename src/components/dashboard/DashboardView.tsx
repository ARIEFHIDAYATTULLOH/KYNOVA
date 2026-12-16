import React, { useEffect, useState } from 'react';
import { ArrowRight, Play, RefreshCw, Send } from 'lucide-react';
import { apiRequest, formatShortTime } from '../../lib/api';
import { StatusText } from '../ui/StatusText';
import type {
  ActivityRecord,
  AgentRecord,
  DashboardStatistics,
  WorkflowRecord,
} from '../../types/kynova';

interface DashboardResponse {
  statistics: DashboardStatistics;
  agents: AgentRecord[];
  recentWorkflows: WorkflowRecord[];
  recentActivities: ActivityRecord[];
}

interface DashboardViewProps {
  onNavigate: (tab: string, workflowId?: string) => void;
}

export const DashboardView: React.FC<DashboardViewProps> = ({ onNavigate }) => {
  const [data, setData] = useState<DashboardResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Manager Agent Quick Dispatch state
  const [instruction, setInstruction] = useState('');
  const [productionType, setProductionType] = useState<'vector' | 'motion' | 'full_pack'>('vector');
  const [executionMode, setExecutionMode] = useState<'gemini' | 'simulation'>('gemini');
  const [dispatching, setDispatching] = useState(false);
  const [dispatchError, setDispatchError] = useState<string | null>(null);

  async function loadDashboard() {
    try {
      setError(null);
      const res = await apiRequest<DashboardResponse>('/api/dashboard');
      setData(res);
      if (!res.statistics.providerStatus.geminiKeyConfigured) {
        setExecutionMode('simulation');
      } else {
        setExecutionMode(res.statistics.providerStatus.activeProvider);
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Gagal memuat dashboard.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadDashboard();
  }, []);

  async function handleQuickDispatch(e: React.FormEvent) {
    e.preventDefault();
    if (!instruction.trim()) return;
    setDispatching(true);
    setDispatchError(null);
    try {
      const res = await apiRequest<{ workflow: WorkflowRecord }>('/api/workflows', {
        method: 'POST',
        body: {
          instruction: instruction.trim(),
          productionType,
          targetPlatform: 'Shutterstock',
          assetCount: 6,
          executionMode,
          autoPlanAndStart: true,
        },
      });
      setInstruction('');
      onNavigate('workflows', res.workflow.id);
    } catch (err: unknown) {
      setDispatchError(err instanceof Error ? err.message : 'Gagal memulai workflow.');
    } finally {
      setDispatching(false);
    }
  }

  if (loading && !data) {
    return (
      <div className="space-y-6">
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          {[1, 2, 3, 4].map((k) => (
            <div key={k} className="h-28 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 animate-pulse" />
          ))}
        </div>
        <div className="h-44 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 animate-pulse" />
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6">
        <p className="text-sm text-red-700 dark:text-red-400 mb-4">{error || 'Data tidak tersedia.'}</p>
        <button
          type="button"
          onClick={() => void loadDashboard()}
          className="px-4 py-2 text-sm font-medium rounded-lg bg-slate-900 dark:bg-white text-white dark:text-slate-900"
        >
          Muat Ulang
        </button>
      </div>
    );
  }

  const { statistics, agents, recentWorkflows, recentActivities } = data;

  return (
    <div className="space-y-8">
      {/* Primary KPI Metric Strip — 4 flat columns, tabular figures, zero nested cards */}
      <section aria-label="Statistik Operasional">
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
            <div className="text-xs font-medium text-slate-500 dark:text-slate-400">AI Agent</div>
            <div className="mt-2 font-mono text-3xl font-semibold text-slate-900 dark:text-white tabular-nums">
              {statistics.agents.total}
            </div>
            <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
              <span className="text-emerald-700 dark:text-emerald-400 font-medium">{statistics.agents.ready} Ready</span>
              <span aria-hidden="true">·</span>
              <span>{statistics.agents.standby} Standby</span>
              <span aria-hidden="true">·</span>
              <span>{statistics.agents.paused} Paused</span>
            </div>
          </div>

          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
            <div className="text-xs font-medium text-slate-500 dark:text-slate-400">Manajemen Tugas</div>
            <div className="mt-2 font-mono text-3xl font-semibold text-slate-900 dark:text-white tabular-nums">
              {statistics.tasks.total}
            </div>
            <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
              <span>{statistics.tasks.pending} Pending</span>
              <span aria-hidden="true">·</span>
              <span className="text-blue-700 dark:text-blue-400 font-medium">{statistics.tasks.in_progress} Berjalan</span>
              <span aria-hidden="true">·</span>
              <span className="text-emerald-700 dark:text-emerald-400 font-medium">{statistics.tasks.completed} Selesai</span>
            </div>
          </div>

          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
            <div className="text-xs font-medium text-slate-500 dark:text-slate-400">Workflow Produksi</div>
            <div className="mt-2 font-mono text-3xl font-semibold text-slate-900 dark:text-white tabular-nums">
              {statistics.workflows.total}
            </div>
            <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
              <span className="text-blue-700 dark:text-blue-400 font-medium">{statistics.workflows.running} Running</span>
              <span aria-hidden="true">·</span>
              <span className="text-emerald-700 dark:text-emerald-400 font-medium">{statistics.workflows.completed} Completed</span>
              <span aria-hidden="true">·</span>
              <span className={statistics.workflows.failed > 0 ? 'text-red-700 dark:text-red-400 font-medium' : ''}>
                {statistics.workflows.failed} Failed
              </span>
            </div>
          </div>

          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
            <div className="text-xs font-medium text-slate-500 dark:text-slate-400">Riwayat Eksekusi</div>
            <div className="mt-2 font-mono text-3xl font-semibold text-slate-900 dark:text-white tabular-nums">
              {statistics.executions.total}
            </div>
            <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
              <span className="text-emerald-700 dark:text-emerald-400 font-medium">{statistics.executions.completed} Live</span>
              <span aria-hidden="true">·</span>
              <span className="text-amber-700 dark:text-amber-400 font-medium">{statistics.executions.simulated} Simulasi</span>
              <span aria-hidden="true">·</span>
              <span className={statistics.executions.failed > 0 ? 'text-red-700 dark:text-red-400 font-medium' : ''}>
                {statistics.executions.failed} Gagal
              </span>
            </div>
          </div>
        </div>
      </section>

      {/* Dominant Focal Anchor: Manager Agent Command Dispatch */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-4">
          <div>
            <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-white">
              Perintah Cepat ke Manager Agent
            </h2>
            <p className="text-sm text-slate-500 dark:text-slate-400 mt-0.5">
              Tulis satu instruksi produksi Shutterstock. Manager Agent akan merencanakan tahapan, menetapkan dependensi, dan mengeksekusi tim Agent secara berurutan.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void loadDashboard()}
            className="self-start sm:self-auto px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Segarkan</span>
          </button>
        </div>

        {dispatchError && (
          <div className="mb-4 p-3 rounded-lg bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 text-sm text-red-700 dark:text-red-300">
            {dispatchError}
          </div>
        )}

        <form onSubmit={handleQuickDispatch} className="space-y-4">
          <textarea
            rows={2}
            value={instruction}
            onChange={(e) => setInstruction(e.target.value)}
            placeholder="Contoh: Research dan buatkan 10 konsep desain vector bertema modern sustainable energy untuk Shutterstock lengkap dengan metadata dan QC."
            className="w-full px-4 py-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-white text-sm placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600 focus:bg-white dark:focus:bg-slate-950"
          />

          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div className="flex flex-wrap items-center gap-4">
              {/* Interactive segmented control: Production Type */}
              <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
                {(
                  [
                    { id: 'vector', label: 'Vector (CorelDRAW)' },
                    { id: 'motion', label: 'Motion (Remotion)' },
                    { id: 'full_pack', label: 'Paket Penuh' },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setProductionType(opt.id)}
                    className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                      productionType === opt.id
                        ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>

              {/* Interactive segmented control: Execution Mode */}
              <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
                <button
                  type="button"
                  onClick={() => setExecutionMode('gemini')}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                    executionMode === 'gemini'
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  Gemini Live ({statistics.providerStatus.defaultModel})
                </button>
                <button
                  type="button"
                  onClick={() => setExecutionMode('simulation')}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                    executionMode === 'simulation'
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  Mode Simulasi
                </button>
              </div>
            </div>

            <button
              type="submit"
              disabled={dispatching || instruction.trim().length < 5}
              className="px-5 py-2.5 rounded-lg bg-blue-700 hover:bg-blue-800 disabled:opacity-50 text-white text-sm font-medium inline-flex items-center justify-center gap-2 transition-colors whitespace-nowrap shrink-0"
            >
              <Send className="w-4 h-4" />
              <span>{dispatching ? 'Menyusun & Menjalankan...' : 'Rencanakan & Jalankan Workflow'}</span>
            </button>
          </div>
        </form>
      </section>

      {/* Two-Column Operations Grid: Recent Workflows + Agent Roster / Recent Activities */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
        {/* Recent Workflows Table */}
        <section className="xl:col-span-7 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden flex flex-col">
          <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-4">
            <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
              Workflow Terbaru
            </h2>
            <button
              type="button"
              onClick={() => onNavigate('workflows')}
              className="text-xs font-medium text-blue-700 dark:text-blue-400 hover:underline inline-flex items-center gap-1 whitespace-nowrap"
            >
              <span>Lihat Semua</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>

          {recentWorkflows.length === 0 ? (
            <div className="p-8 text-center text-sm text-slate-500 dark:text-slate-400">
              Belum ada workflow berjalan. Masukkan instruksi di atas untuk memulai.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-500 dark:text-slate-400">
                    <th className="py-3 px-6">Workflow</th>
                    <th className="py-3 px-4">Tahapan</th>
                    <th className="py-3 px-4">Status</th>
                    <th className="py-3 px-6 text-right">Diperbarui</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 text-sm">
                  {recentWorkflows.map((wf) => (
                    <tr
                      key={wf.id}
                      onClick={() => onNavigate('workflows', wf.id)}
                      className="hover:bg-slate-50 dark:hover:bg-slate-800/50 cursor-pointer transition-colors"
                    >
                      <td className="py-3.5 px-6">
                        <div className="font-medium text-slate-900 dark:text-white line-clamp-1">
                          {wf.title}
                        </div>
                        <div className="font-mono text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                          {wf.id}
                        </div>
                      </td>
                      <td className="py-3.5 px-4 font-mono text-xs text-slate-700 dark:text-slate-300 tabular-nums whitespace-nowrap">
                        {wf.stage_summary
                          ? `${wf.stage_summary.completed}/${wf.stage_summary.total} selesai`
                          : '0 tahap'}
                      </td>
                      <td className="py-3.5 px-4 text-xs">
                        <StatusText status={wf.status} />
                      </td>
                      <td className="py-3.5 px-6 text-right font-mono text-xs text-slate-500 dark:text-slate-400 whitespace-nowrap tabular-nums">
                        {formatShortTime(wf.updated_at)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        {/* Agent Organizational Readiness */}
        <section className="xl:col-span-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden flex flex-col">
          <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-4">
            <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
              Struktur 7 AI Agent
            </h2>
            <button
              type="button"
              onClick={() => onNavigate('agents')}
              className="text-xs font-medium text-blue-700 dark:text-blue-400 hover:underline inline-flex items-center gap-1 whitespace-nowrap"
            >
              <span>Kelola Agent</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
          <div className="divide-y divide-slate-100 dark:divide-slate-800/80">
            {agents.map((agent) => (
              <div
                key={agent.id}
                className="px-6 py-3 flex items-center justify-between gap-4 hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors"
              >
                <div className="min-w-0">
                  <div className="text-sm font-medium text-slate-900 dark:text-white truncate">
                    {agent.name}
                  </div>
                  <div className="text-xs text-slate-500 dark:text-slate-400 flex items-center gap-2 mt-0.5">
                    <span>{agent.role}</span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono tabular-nums">{agent.task_counts?.total ?? 0} tugas</span>
                  </div>
                </div>
                <div className="text-xs shrink-0">
                  <StatusText status={agent.status} />
                </div>
              </div>
            ))}
          </div>
        </section>
      </div>

      {/* Recent System Activities Feed */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-4">
          <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
            Aktivitas Sistem Terbaru
          </h2>
          <button
            type="button"
            onClick={() => onNavigate('activities')}
            className="text-xs font-medium text-blue-700 dark:text-blue-400 hover:underline inline-flex items-center gap-1 whitespace-nowrap"
          >
            <span>Buka Log Lengkap</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>

        <div className="divide-y divide-slate-100 dark:divide-slate-800/80">
          {recentActivities.slice(0, 8).map((act) => (
            <div key={act.id} className="px-6 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="text-sm font-medium text-slate-900 dark:text-white">
                  {act.title}
                </div>
                <div className="text-xs text-slate-600 dark:text-slate-400 mt-0.5 line-clamp-1">
                  {act.description}
                </div>
              </div>
              <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400 shrink-0 font-mono tabular-nums">
                {act.agent_name && (
                  <>
                    <span className="font-sans text-slate-600 dark:text-slate-300">{act.agent_name}</span>
                    <span aria-hidden="true">·</span>
                  </>
                )}
                <span>{formatShortTime(act.created_at)}</span>
              </div>
            </div>
          ))}
          {recentActivities.length === 0 && (
            <div className="p-6 text-sm text-slate-500 dark:text-slate-400 text-center">
              Belum ada aktivitas tercatat.
            </div>
          )}
        </div>
      </section>
    </div>
  );
};
