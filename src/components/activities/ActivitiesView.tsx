import React, { useEffect, useState } from 'react';
import { RefreshCw, Search } from 'lucide-react';
import { apiRequest, formatDateTime } from '../../lib/api';
import type { ActivityRecord, AgentRecord } from '../../types/kynova';

export const ActivitiesView: React.FC = () => {
  const [activities, setActivities] = useState<ActivityRecord[]>([]);
  const [agents, setAgents] = useState<AgentRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [agentFilter, setAgentFilter] = useState('all');
  const [eventFilter, setEventFilter] = useState('all');
  const [search, setSearch] = useState('');

  async function loadActivities() {
    try {
      setError(null);
      const params = new URLSearchParams();
      if (agentFilter !== 'all') params.set('agent_id', agentFilter);
      if (eventFilter !== 'all') params.set('event_type', eventFilter);
      if (search.trim()) params.set('q', search.trim());

      const [actRes, agRes] = await Promise.all([
        apiRequest<{ activities: ActivityRecord[] }>(`/api/activities?${params.toString()}`),
        apiRequest<{ agents: AgentRecord[] }>('/api/agents'),
      ]);
      setActivities(actRes.activities);
      setAgents(agRes.agents);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Gagal memuat log aktivitas.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadActivities();
  }, [agentFilter, eventFilter]);

  const eventTypes = Array.from(new Set(activities.map((a) => a.event_type))).sort();

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="font-display text-xl font-semibold text-slate-900 dark:text-white">
            Log Aktivitas & Audit Trail
          </h2>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-0.5">
            Catatan kronologis perubahan status Agent, pembuatan Task, perjalanan Workflow, eksekusi, dan autentikasi.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadActivities()}
          className="px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1.5 self-start sm:self-auto"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          <span>Segarkan</span>
        </button>
      </div>

      {error && (
        <div className="p-3.5 rounded-lg bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 text-sm text-red-700 dark:text-red-300">
          {error}
        </div>
      )}

      {/* Filter Bar */}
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

        <select
          value={eventFilter}
          onChange={(e) => setEventFilter(e.target.value)}
          className="h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-700 dark:text-slate-200"
        >
          <option value="all">Semua Jenis Event</option>
          {eventTypes.map((ev) => (
            <option key={ev} value={ev}>
              {ev}
            </option>
          ))}
        </select>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            void loadActivities();
          }}
          className="relative flex-1 min-w-[220px] max-w-sm"
        >
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Cari judul atau deskripsi..."
            className="w-full h-9 pl-8 pr-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
          />
        </form>
      </div>

      {/* Activity Table */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        {loading ? (
          <div className="p-8 text-center text-sm text-slate-500">Memuat aktivitas...</div>
        ) : activities.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-500 dark:text-slate-400">
            Tidak ada aktivitas tercatat untuk filter yang dipilih.
          </div>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-slate-800/80">
            {activities.map((act) => (
              <div
                key={act.id}
                className="px-6 py-4 flex flex-col md:flex-row md:items-start justify-between gap-2 hover:bg-slate-50 dark:hover:bg-slate-800/30 transition-colors"
              >
                <div className="min-w-0">
                  <div className="text-sm font-medium text-slate-900 dark:text-white">
                    {act.title}
                  </div>
                  <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5 leading-relaxed">
                    {act.description}
                  </p>
                  <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400 font-mono">
                    <span>{act.event_type}</span>
                    {act.agent_name && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="font-sans text-slate-700 dark:text-slate-300">{act.agent_name}</span>
                      </>
                    )}
                    {act.task_id && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>{act.task_id}</span>
                      </>
                    )}
                  </div>
                </div>
                <div className="font-mono text-xs text-slate-500 dark:text-slate-400 shrink-0 tabular-nums whitespace-nowrap">
                  {formatDateTime(act.created_at)}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
