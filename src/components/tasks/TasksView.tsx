import React, { useEffect, useState } from 'react';
import { Play, Plus, Search, Square, X } from 'lucide-react';
import { apiRequest, formatShortTime, tryPrettyJson } from '../../lib/api';
import { StatusText } from '../ui/StatusText';
import type { AgentRecord, TaskExecutionRecord, TaskPriority, TaskRecord } from '../../types/kynova';

export const TasksView: React.FC = () => {
  const [tasks, setTasks] = useState<TaskRecord[]>([]);
  const [agents, setAgents] = useState<AgentRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Filters
  const [statusFilter, setStatusFilter] = useState('all');
  const [agentFilter, setAgentFilter] = useState('all');
  const [search, setSearch] = useState('');

  // Active actions
  const [busyTaskId, setBusyTaskId] = useState<string | null>(null);

  // Create task modal
  const [showCreate, setShowCreate] = useState(false);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [assignedAgentId, setAssignedAgentId] = useState('researcher');
  const [priority, setPriority] = useState<TaskPriority>('medium');
  const [projectName, setProjectName] = useState('Shutterstock Production');
  const [creating, setCreating] = useState(false);

  // Detail drawer
  const [selectedTask, setSelectedTask] = useState<TaskRecord | null>(null);
  const [taskExecutions, setTaskExecutions] = useState<TaskExecutionRecord[]>([]);

  async function loadAll() {
    try {
      setError(null);
      const [tasksRes, agentsRes] = await Promise.all([
        apiRequest<{ tasks: TaskRecord[] }>('/api/tasks'),
        apiRequest<{ agents: AgentRecord[] }>('/api/agents'),
      ]);
      setTasks(tasksRes.tasks);
      setAgents(agentsRes.agents);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Gagal memuat daftar Task.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadAll();
  }, []);

  async function handleCreateTask(e: React.FormEvent) {
    e.preventDefault();
    setCreating(true);
    setError(null);
    try {
      await apiRequest('/api/tasks', {
        method: 'POST',
        body: {
          title: title.trim(),
          description: description.trim(),
          assigned_agent_id: assignedAgentId,
          priority,
          project_name: projectName.trim() || null,
        },
      });
      setShowCreate(false);
      setTitle('');
      setDescription('');
      await loadAll();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Gagal membuat tugas.');
    } finally {
      setCreating(false);
    }
  }

  async function handleExecuteTask(taskId: string) {
    setBusyTaskId(taskId);
    setError(null);
    try {
      await apiRequest(`/api/tasks/${taskId}/execute`, { method: 'POST', body: {} });
      await loadAll();
      if (selectedTask?.id === taskId) {
        await openTaskDetail(tasks.find((t) => t.id === taskId)!);
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Eksekusi tugas gagal.');
    } finally {
      setBusyTaskId(null);
    }
  }

  async function handleCancelTask(taskId: string) {
    setBusyTaskId(taskId);
    setError(null);
    try {
      await apiRequest(`/api/tasks/${taskId}/cancel`, { method: 'POST', body: {} });
      await loadAll();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Gagal membatalkan tugas.');
    } finally {
      setBusyTaskId(null);
    }
  }

  async function openTaskDetail(task: TaskRecord) {
    setSelectedTask(task);
    setTaskExecutions([]);
    try {
      const res = await apiRequest<{ task: TaskRecord; executions: TaskExecutionRecord[] }>(`/api/tasks/${task.id}`);
      setSelectedTask(res.task);
      setTaskExecutions(res.executions);
    } catch {
      // Keep base view
    }
  }

  const filteredTasks = tasks.filter((t) => {
    if (statusFilter !== 'all' && t.status !== statusFilter) return false;
    if (agentFilter !== 'all' && t.assigned_agent_id !== agentFilter) return false;
    if (search.trim()) {
      const q = search.toLowerCase();
      if (
        !t.title.toLowerCase().includes(q) &&
        !t.id.toLowerCase().includes(q) &&
        !(t.project_name || '').toLowerCase().includes(q)
      ) {
        return false;
      }
    }
    return true;
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="font-display text-xl font-semibold text-slate-900 dark:text-white">
            Manajemen Task
          </h2>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-0.5">
            Daftar seluruh pekerjaan manual maupun otomatis yang ditugaskan kepada AI Agent.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setShowCreate(true)}
          className="px-4 py-2 rounded-lg bg-blue-700 hover:bg-blue-800 text-white text-sm font-medium inline-flex items-center gap-2 whitespace-nowrap shrink-0 self-start sm:self-auto"
        >
          <Plus className="w-4 h-4" />
          <span>Buat Task Manual</span>
        </button>
      </div>

      {error && (
        <div className="p-3.5 rounded-lg bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 text-sm text-red-700 dark:text-red-300">
          {error}
        </div>
      )}

      {/* Filter Bar */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg self-start">
          {[
            { id: 'all', label: 'Semua' },
            { id: 'pending', label: 'Pending' },
            { id: 'in_progress', label: 'In Progress' },
            { id: 'completed', label: 'Completed' },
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

        <div className="flex flex-wrap items-center gap-3">
          <select
            value={agentFilter}
            onChange={(e) => setAgentFilter(e.target.value)}
            className="h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-700 dark:text-slate-200"
          >
            <option value="all">Semua Agent</option>
            {agents.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>

          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Cari judul atau ID..."
              className="h-9 pl-8 pr-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs w-56"
            />
          </div>
        </div>
      </div>

      {/* Tasks Table */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        {loading ? (
          <div className="p-8 text-center text-sm text-slate-500">Memuat daftar tugas...</div>
        ) : filteredTasks.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-500 dark:text-slate-400">
            Tidak ada tugas yang cocok dengan filter saat ini.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-500 dark:text-slate-400">
                  <th className="py-3 px-5">Task</th>
                  <th className="py-3 px-4">Agent</th>
                  <th className="py-3 px-4">Prioritas</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4">Dibuat</th>
                  <th className="py-3 px-5 text-right">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 text-sm">
                {filteredTasks.map((task) => (
                  <tr
                    key={task.id}
                    onClick={() => void openTaskDetail(task)}
                    className="hover:bg-slate-50 dark:hover:bg-slate-800/40 cursor-pointer transition-colors"
                  >
                    <td className="py-3.5 px-5">
                      <div className="font-medium text-slate-900 dark:text-white line-clamp-1">
                        {task.title}
                      </div>
                      <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 flex items-center gap-2">
                        <span className="font-mono">{task.id}</span>
                        {task.project_name && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="truncate max-w-xs">{task.project_name}</span>
                          </>
                        )}
                      </div>
                    </td>
                    <td className="py-3.5 px-4 text-xs text-slate-700 dark:text-slate-300 whitespace-nowrap">
                      {task.agent_name || task.assigned_agent_id}
                    </td>
                    <td className="py-3.5 px-4 text-xs">
                      <StatusText status={task.priority} />
                    </td>
                    <td className="py-3.5 px-4 text-xs">
                      <div className="flex items-center gap-2">
                        <StatusText status={task.status} />
                        {task.latest_execution_status === 'simulated' && (
                          <span className="text-amber-700 dark:text-amber-400">(Simulasi)</span>
                        )}
                      </div>
                    </td>
                    <td className="py-3.5 px-4 font-mono text-xs text-slate-500 dark:text-slate-400 whitespace-nowrap tabular-nums">
                      {formatShortTime(task.created_at)}
                    </td>
                    <td
                      className="py-3.5 px-5 text-right whitespace-nowrap"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <div className="inline-flex items-center gap-1.5">
                        {(task.status === 'pending' || task.status === 'failed' || task.status === 'completed') && (
                          <button
                            type="button"
                            disabled={busyTaskId === task.id}
                            onClick={() => void handleExecuteTask(task.id)}
                            className="px-2.5 py-1 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 text-blue-700 dark:text-blue-400 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1"
                          >
                            <Play className="w-3 h-3" />
                            <span>{busyTaskId === task.id ? 'Menjalankan...' : 'Jalankan'}</span>
                          </button>
                        )}
                        {(task.status === 'pending' || task.status === 'in_progress') && (
                          <button
                            type="button"
                            disabled={busyTaskId === task.id}
                            onClick={() => void handleCancelTask(task.id)}
                            className="px-2.5 py-1 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 text-red-700 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 inline-flex items-center gap-1"
                          >
                            <Square className="w-3 h-3" />
                            <span>Batal</span>
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Create Task Modal */}
      {showCreate && (
        <div className="fixed inset-0 z-50 bg-slate-950/40 flex items-center justify-center p-4">
          <div className="w-full max-w-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                Buat Task Manual
              </h3>
              <button
                type="button"
                onClick={() => setShowCreate(false)}
                className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleCreateTask} className="p-6 space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Judul Pekerjaan
                </label>
                <input
                  type="text"
                  required
                  minLength={3}
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="Contoh: Riset 5 niche ilustrasi vector teknologi medis"
                  className="w-full h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Deskripsi & Instruksi Tugas
                </label>
                <textarea
                  required
                  minLength={5}
                  rows={3}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Jelaskan detail hasil yang diharapkan dari AI Agent..."
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                    Tugaskan ke Agent
                  </label>
                  <select
                    value={assignedAgentId}
                    onChange={(e) => setAssignedAgentId(e.target.value)}
                    className="w-full h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
                  >
                    {agents.map((a) => (
                      <option key={a.id} value={a.id} disabled={a.status === 'paused'}>
                        {a.name} ({a.status})
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                    Prioritas
                  </label>
                  <select
                    value={priority}
                    onChange={(e) => setPriority(e.target.value as TaskPriority)}
                    className="w-full h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
                  >
                    <option value="high">Tinggi</option>
                    <option value="medium">Sedang</option>
                    <option value="low">Rendah</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Nama Proyek
                </label>
                <input
                  type="text"
                  value={projectName}
                  onChange={(e) => setProjectName(e.target.value)}
                  className="w-full h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
                />
              </div>

              <div className="pt-3 flex items-center justify-end gap-2 border-t border-slate-200 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setShowCreate(false)}
                  className="px-4 py-2 text-sm font-medium rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={creating}
                  className="px-4 py-2 text-sm font-medium rounded-lg bg-blue-700 hover:bg-blue-800 disabled:opacity-50 text-white"
                >
                  {creating ? 'Menyimpan...' : 'Buat Task'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Task Detail Slide-Over */}
      {selectedTask && (
        <div className="fixed inset-0 z-50 bg-slate-950/40 flex justify-end">
          <div className="w-full max-w-2xl bg-white dark:bg-slate-900 h-full overflow-y-auto border-l border-slate-200 dark:border-slate-800 flex flex-col">
            <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-4 sticky top-0 bg-white dark:bg-slate-900">
              <div className="min-w-0">
                <div className="font-mono text-xs text-slate-500 flex items-center gap-2">
                  <span>{selectedTask.id}</span>
                  <span aria-hidden="true">·</span>
                  <StatusText status={selectedTask.status} />
                </div>
                <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white mt-0.5 truncate">
                  {selectedTask.title}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setSelectedTask(null)}
                className="p-2 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-6 space-y-6">
              <div>
                <div className="text-xs font-medium text-slate-500 dark:text-slate-400 mb-1">Deskripsi</div>
                <p className="text-sm text-slate-800 dark:text-slate-200 whitespace-pre-wrap leading-relaxed">
                  {selectedTask.description}
                </p>
              </div>

              <div className="grid grid-cols-2 gap-4 text-xs pt-4 border-t border-slate-100 dark:border-slate-800">
                <div>
                  <span className="text-slate-500 dark:text-slate-400">Agent:</span>{' '}
                  <span className="font-medium text-slate-900 dark:text-white">
                    {selectedTask.agent_name || selectedTask.assigned_agent_id}
                  </span>
                </div>
                <div>
                  <span className="text-slate-500 dark:text-slate-400">Prioritas:</span>{' '}
                  <StatusText status={selectedTask.priority} />
                </div>
              </div>

              <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-3">
                <div className="flex items-center justify-between">
                  <h4 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
                    Riwayat Eksekusi ({taskExecutions.length})
                  </h4>
                  <button
                    type="button"
                    disabled={busyTaskId === selectedTask.id}
                    onClick={() => void handleExecuteTask(selectedTask.id)}
                    className="px-3 py-1.5 text-xs font-medium rounded-lg bg-blue-700 hover:bg-blue-800 text-white inline-flex items-center gap-1.5"
                  >
                    <Play className="w-3.5 h-3.5" />
                    <span>{busyTaskId === selectedTask.id ? 'Menjalankan...' : 'Jalankan Sekarang'}</span>
                  </button>
                </div>

                {taskExecutions.length === 0 ? (
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Tugas ini belum pernah dieksekusi.
                  </p>
                ) : (
                  <div className="space-y-4">
                    {taskExecutions.map((exec) => (
                      <div
                        key={exec.id}
                        className="p-4 rounded-lg border border-slate-200 dark:border-slate-800 space-y-2"
                      >
                        <div className="flex items-center justify-between gap-2 text-xs">
                          <span className="font-mono text-slate-500">
                            {exec.id} · {exec.provider}/{exec.model}
                          </span>
                          <StatusText status={exec.status} />
                        </div>
                        {exec.error_message && (
                          <div className="text-xs text-red-700 dark:text-red-400">{exec.error_message}</div>
                        )}
                        {exec.output_text && (
                          <pre className="p-3 rounded-md bg-slate-50 dark:bg-slate-950 font-mono text-xs overflow-x-auto max-h-64 whitespace-pre-wrap">
                            {tryPrettyJson(exec.output_text)}
                          </pre>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
