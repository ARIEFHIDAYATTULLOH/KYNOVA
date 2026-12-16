import React, { useEffect, useState } from 'react';
import { RefreshCw, RotateCcw, ShieldAlert, Square, X } from 'lucide-react';
import { apiRequest, formatDateTime, formatDuration, formatShortTime, tryPrettyJson } from '../../lib/api';
import { StatusText } from '../ui/StatusText';
import type { AgentRecord, TaskExecutionRecord, UserRole } from '../../types/kynova';

interface ExecutionsViewProps {
  userRole: UserRole;
}

export const ExecutionsView: React.FC<ExecutionsViewProps> = ({ userRole }) => {
  const [executions, setExecutions] = useState<TaskExecutionRecord[]>([]);
  const [agents, setAgents] = useState<AgentRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [statusFilter, setStatusFilter] = useState('all');
  const [agentFilter, setAgentFilter] = useState('all');
  const [busyId, setBusyId] = useState<string | null>(null);

  const [selectedExecution, setSelectedExecution] = useState<TaskExecutionRecord | null>(null);

  async function loadData() {
    try {
      setError(null);
      const [execRes, agentsRes] = await Promise.all([
        apiRequest<{ executions: TaskExecutionRecord[] }>('/api/executions'),
        apiRequest<{ agents: AgentRecord[] }>('/api/agents'),
      ]);
      setExecutions(execRes.executions);
      setAgents(agentsRes.agents);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Gagal memuat riwayat eksekusi.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadData();
  }, []);

  async function openDetail(execId: string) {
    try {
      const res = await apiRequest<{ execution: TaskExecutionRecord }>(`/api/executions/${execId}`);
      setSelectedExecution(res.execution);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Gagal memuat detail eksekusi.');
    }
  }

  async function handleRetry(execId: string) {
    setBusyId(execId);
    setError(null);
    setNotice(null);
    try {
      await apiRequest(`/api/executions/${execId}/retry`, { method: 'POST', body: {} });
      setNotice(`Eksekusi ulang untuk ${execId} selesai diproses.`);
      await loadData();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Gagal menjalankan retry.');
    } finally {
      setBusyId(null);
    }
  }

  async function handleCancel(execId: string) {
    setBusyId(execId);
    setError(null);
    try {
      await apiRequest(`/api/executions/${execId}/cancel`, {
        method: 'POST',
        body: { reason: 'Dihentikan melalui halaman Execution Monitor' },
      });
      await loadData();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Gagal membatalkan eksekusi.');
    } finally {
      setBusyId(null);
    }
  }

  async function handleRecoverStale() {
    setBusyId('recover-stale');
    setError(null);
    setNotice(null);
    try {
      const res = await apiRequest<{ recoveredCount: number }>('/api/executions/recover-stale', {
        method: 'POST',
        body: { force: false },
      });
      setNotice(
        res.recoveredCount > 0
          ? `${res.recoveredCount} eksekusi tertinggal berhasil dipulihkan.`
          : 'Tidak ditemukan eksekusi tertinggal yang melewati grace period.'
      );
      await loadData();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Gagal menjalankan recovery.');
    } finally {
      setBusyId(null);
    }
  }

  const filtered = executions.filter((e) => {
    if (statusFilter !== 'all' && e.status !== statusFilter) return false;
    if (agentFilter !== 'all' && e.agent_id !== agentFilter) return false;
    return true;
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="font-display text-xl font-semibold text-slate-900 dark:text-white">
            AI Execution Monitor
          </h2>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-0.5">
            Audit lengkap setiap pemanggilan AI Provider, percobaan retry, durasi, penggunaan token, dan pemisahan status live vs simulated.
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {userRole === 'admin' && (
            <button
              type="button"
              disabled={busyId === 'recover-stale'}
              onClick={() => void handleRecoverStale()}
              className="px-3 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <ShieldAlert className="w-3.5 h-3.5" />
              <span>Cek Stale Recovery</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => void loadData()}
            className="px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1.5 whitespace-nowrap"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Segarkan</span>
          </button>
        </div>
      </div>

      {error && (
        <div className="p-3.5 rounded-lg bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 text-sm text-red-700 dark:text-red-300">
          {error}
        </div>
      )}
      {notice && (
        <div className="p-3.5 rounded-lg bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-sm text-slate-800 dark:text-slate-200">
          {notice}
        </div>
      )}

      {/* Filter Bar */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg self-start">
          {[
            { id: 'all', label: 'Semua' },
            { id: 'running', label: 'Running' },
            { id: 'completed', label: 'Live Completed' },
            { id: 'simulated', label: 'Simulated' },
            { id: 'failed', label: 'Failed' },
            { id: 'cancelled', label: 'Cancelled' },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setStatusFilter(tab.id)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                statusFilter === tab.id
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <select
          value={agentFilter}
          onChange={(e) => setAgentFilter(e.target.value)}
          className="h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-700 dark:text-slate-200 self-start md:self-auto"
        >
          <option value="all">Semua Agent</option>
          {agents.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name}
            </option>
          ))}
        </select>
      </div>

      {/* Executions Table */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        {loading ? (
          <div className="p-8 text-center text-sm text-slate-500">Memuat riwayat eksekusi...</div>
        ) : filtered.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-500 dark:text-slate-400">
            Belum ada catatan eksekusi yang sesuai dengan filter.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-500 dark:text-slate-400">
                  <th className="py-3 px-5">Execution & Task</th>
                  <th className="py-3 px-4">Agent</th>
                  <th className="py-3 px-4">Provider / Model</th>
                  <th className="py-3 px-4 text-right">Attempt</th>
                  <th className="py-3 px-4 text-right">Durasi</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-5 text-right">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 text-sm">
                {filtered.map((exec) => (
                  <tr
                    key={exec.id}
                    onClick={() => void openDetail(exec.id)}
                    className="hover:bg-slate-50 dark:hover:bg-slate-800/40 cursor-pointer transition-colors"
                  >
                    <td className="py-3.5 px-5">
                      <div className="font-medium text-slate-900 dark:text-white line-clamp-1">
                        {exec.task_title || exec.task_id}
                      </div>
                      <div className="font-mono text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                        {exec.id} · {formatShortTime(exec.started_at)}
                      </div>
                    </td>
                    <td className="py-3.5 px-4 text-xs text-slate-700 dark:text-slate-300 whitespace-nowrap">
                      {exec.agent_name || exec.agent_id}
                    </td>
                    <td className="py-3.5 px-4 font-mono text-xs text-slate-600 dark:text-slate-400 whitespace-nowrap">
                      {exec.provider} / {exec.model}
                    </td>
                    <td className="py-3.5 px-4 text-right font-mono text-xs text-slate-700 dark:text-slate-300 tabular-nums">
                      {exec.attempt_count ?? 1}
                    </td>
                    <td className="py-3.5 px-4 text-right font-mono text-xs text-slate-500 dark:text-slate-400 whitespace-nowrap tabular-nums">
                      {formatDuration(exec.started_at, exec.completed_at)}
                    </td>
                    <td className="py-3.5 px-4 text-xs">
                      <StatusText status={exec.status} />
                    </td>
                    <td
                      className="py-3.5 px-5 text-right whitespace-nowrap"
                      onClick={(e) => e.stopPropagation()}
                    >
                      {exec.status === 'running' && (
                        <button
                          type="button"
                          disabled={busyId === exec.id}
                          onClick={() => void handleCancel(exec.id)}
                          className="px-2.5 py-1 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 text-red-700 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 inline-flex items-center gap-1"
                        >
                          <Square className="w-3 h-3" />
                          <span>Batal</span>
                        </button>
                      )}
                      {(exec.status === 'failed' || exec.status === 'cancelled') && (
                        <button
                          type="button"
                          disabled={busyId === exec.id}
                          onClick={() => void handleRetry(exec.id)}
                          className="px-2.5 py-1 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 text-blue-700 dark:text-blue-400 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1"
                        >
                          <RotateCcw className="w-3 h-3" />
                          <span>{busyId === exec.id ? 'Mengulang...' : 'Retry'}</span>
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Execution Detail Slide-Over */}
      {selectedExecution && (
        <div className="fixed inset-0 z-50 bg-slate-950/40 flex justify-end">
          <div className="w-full max-w-2xl bg-white dark:bg-slate-900 h-full overflow-y-auto border-l border-slate-200 dark:border-slate-800 flex flex-col">
            <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-4 sticky top-0 bg-white dark:bg-slate-900">
              <div className="min-w-0">
                <div className="font-mono text-xs text-slate-500 flex items-center gap-2">
                  <span>{selectedExecution.id}</span>
                  <span aria-hidden="true">·</span>
                  <StatusText status={selectedExecution.status} />
                </div>
                <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white mt-0.5 truncate">
                  {selectedExecution.task_title || selectedExecution.task_id}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setSelectedExecution(null)}
                className="p-2 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-6 space-y-6 text-sm">
              <div className="grid grid-cols-2 gap-4 text-xs">
                <div>
                  <span className="text-slate-500 dark:text-slate-400 block">Agent</span>
                  <span className="font-medium text-slate-900 dark:text-white mt-0.5 block">
                    {selectedExecution.agent_name || selectedExecution.agent_id}
                  </span>
                </div>
                <div>
                  <span className="text-slate-500 dark:text-slate-400 block">Provider / Model</span>
                  <span className="font-mono text-slate-900 dark:text-white mt-0.5 block">
                    {selectedExecution.provider} / {selectedExecution.model}
                  </span>
                </div>
                <div>
                  <span className="text-slate-500 dark:text-slate-400 block">Response ID</span>
                  <span className="font-mono text-slate-900 dark:text-white mt-0.5 block">
                    {selectedExecution.response_id || '—'}
                  </span>
                </div>
                <div>
                  <span className="text-slate-500 dark:text-slate-400 block">Waktu & Durasi</span>
                  <span className="font-mono text-slate-900 dark:text-white mt-0.5 block tabular-nums">
                    {formatDateTime(selectedExecution.started_at)} ({formatDuration(selectedExecution.started_at, selectedExecution.completed_at)})
                  </span>
                </div>
              </div>

              {selectedExecution.error_message && (
                <div className="p-3.5 rounded-lg bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
                  <strong>Error:</strong> {selectedExecution.error_message}
                </div>
              )}

              {selectedExecution.cancellation && (
                <div className="p-3.5 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900 text-xs text-amber-800 dark:text-amber-300">
                  <strong>Pembatalan:</strong> {selectedExecution.cancellation.reason} (diminta{' '}
                  {formatDateTime(selectedExecution.cancellation.requested_at)})
                </div>
              )}

              {/* Execution Attempts Table */}
              {selectedExecution.attempts && selectedExecution.attempts.length > 0 && (
                <div className="space-y-2">
                  <h4 className="font-display text-xs font-semibold text-slate-700 dark:text-slate-300">
                    Riwayat Percobaan (execution_attempts)
                  </h4>
                  <div className="border border-slate-200 dark:border-slate-800 rounded-lg divide-y divide-slate-100 dark:divide-slate-800">
                    {selectedExecution.attempts.map((att) => (
                      <div key={att.id} className="px-4 py-2.5 text-xs flex items-start justify-between gap-4">
                        <div>
                          <div className="font-mono font-medium text-slate-900 dark:text-white">
                            Attempt #{att.attempt_number} · {att.provider}/{att.model}
                          </div>
                          {att.error_message && (
                            <div className="text-red-700 dark:text-red-400 mt-1">{att.error_message}</div>
                          )}
                        </div>
                        <div className="text-right shrink-0">
                          <StatusText status={att.status} />
                          <div className="font-mono text-slate-400 mt-0.5 tabular-nums">
                            {formatDuration(att.started_at, att.completed_at)}
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Usage JSON */}
              {selectedExecution.usage_json && (
                <div className="space-y-1.5">
                  <h4 className="font-display text-xs font-semibold text-slate-700 dark:text-slate-300">
                    Usage & Token Metadata
                  </h4>
                  <pre className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 font-mono text-xs overflow-x-auto">
                    {tryPrettyJson(selectedExecution.usage_json)}
                  </pre>
                </div>
              )}

              {/* Input Prompt */}
              <div className="space-y-1.5">
                <h4 className="font-display text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Input ke AI Provider
                </h4>
                <pre className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 font-mono text-xs overflow-x-auto max-h-56 whitespace-pre-wrap">
                  {selectedExecution.input_text}
                </pre>
              </div>

              {/* Output Text */}
              {selectedExecution.output_text && (
                <div className="space-y-1.5">
                  <h4 className="font-display text-xs font-semibold text-slate-700 dark:text-slate-300">
                    Output AI
                  </h4>
                  <pre className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 font-mono text-xs overflow-x-auto max-h-80 whitespace-pre-wrap">
                    {tryPrettyJson(selectedExecution.output_text)}
                  </pre>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
