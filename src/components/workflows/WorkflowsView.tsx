import React, { useEffect, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  GitBranch,
  Play,
  Plus,
  RotateCcw,
  Square,
  Wrench,
  X,
} from 'lucide-react';
import { apiRequest, formatDateTime, formatDuration, tryPrettyJson } from '../../lib/api';
import { StatusText } from '../ui/StatusText';
import type { WorkflowRecord, WorkflowStageRecord } from '../../types/kynova';

interface WorkflowsViewProps {
  initialWorkflowId?: string | null;
}

export const WorkflowsView: React.FC<WorkflowsViewProps> = ({ initialWorkflowId }) => {
  const [workflows, setWorkflows] = useState<WorkflowRecord[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(initialWorkflowId || null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [actionBusy, setActionBusy] = useState<string | null>(null);

  // Selected stage for output inspection
  const [selectedStageId, setSelectedStageId] = useState<string | null>(null);
  const [outputViewMode, setOutputViewMode] = useState<'formatted' | 'raw'>('formatted');
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Create workflow modal
  const [showCreate, setShowCreate] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [newInstruction, setNewInstruction] = useState('');
  const [newProdType, setNewProdType] = useState<'vector' | 'motion' | 'full_pack'>('vector');
  const [newAssetCount, setNewAssetCount] = useState(6);
  const [newExecMode, setNewExecMode] = useState<'gemini' | 'simulation'>('gemini');
  const [autoStart, setAutoStart] = useState(true);
  const [creating, setCreating] = useState(false);

  async function loadWorkflows(silent = false) {
    try {
      if (!silent) setError(null);
      const res = await apiRequest<{ workflows: WorkflowRecord[] }>('/api/workflows');
      setWorkflows(res.workflows);
      setSelectedId((prev) => {
        if (prev && res.workflows.some((w) => w.id === prev)) return prev;
        if (initialWorkflowId && res.workflows.some((w) => w.id === initialWorkflowId)) return initialWorkflowId;
        return res.workflows[0]?.id || null;
      });
    } catch (err: unknown) {
      if (!silent) setError(err instanceof Error ? err.message : 'Gagal memuat workflow.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadWorkflows();
  }, []);

  useEffect(() => {
    if (initialWorkflowId) {
      setSelectedId(initialWorkflowId);
    }
  }, [initialWorkflowId]);

  const selectedWorkflow = workflows.find((w) => w.id === selectedId) || null;
  const isAnyRunning = workflows.some((w) => w.status === 'running');

  // Auto-poll while any workflow is running
  useEffect(() => {
    if (!isAnyRunning) return;
    const timer = setInterval(() => {
      void loadWorkflows(true);
    }, 2500);
    return () => clearInterval(timer);
  }, [isAnyRunning]);

  // Keep selected stage synced
  useEffect(() => {
    if (!selectedWorkflow?.stages?.length) {
      setSelectedStageId(null);
      return;
    }
    setSelectedStageId((prev) => {
      if (prev && selectedWorkflow.stages!.some((s) => s.id === prev)) return prev;
      const withOutput = [...selectedWorkflow.stages!].reverse().find((s) => (s.outputs?.length ?? 0) > 0);
      return withOutput?.id || selectedWorkflow.stages![0].id;
    });
  }, [selectedWorkflow?.id, selectedWorkflow?.stages?.length]);

  async function handleCreateWorkflow(e: React.FormEvent) {
    e.preventDefault();
    setCreating(true);
    setError(null);
    try {
      const res = await apiRequest<{ workflow: WorkflowRecord }>('/api/workflows', {
        method: 'POST',
        body: {
          title: newTitle.trim() || undefined,
          instruction: newInstruction.trim(),
          productionType: newProdType,
          targetPlatform: 'Shutterstock',
          assetCount: newAssetCount,
          executionMode: newExecMode,
          autoPlanAndStart: autoStart,
        },
      });
      setShowCreate(false);
      setNewTitle('');
      setNewInstruction('');
      await loadWorkflows();
      setSelectedId(res.workflow.id);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Gagal membuat workflow.');
    } finally {
      setCreating(false);
    }
  }

  async function runWorkflowAction(workflowId: string, action: 'plan' | 'start' | 'cancel' | 'recover', stageId?: string) {
    setActionBusy(`${workflowId}:${action}`);
    setError(null);
    try {
      await apiRequest(`/api/workflows/${workflowId}/${action}`, {
        method: 'POST',
        body: stageId ? { stageId } : {},
      });
      await loadWorkflows();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : `Gagal menjalankan aksi ${action}.`);
    } finally {
      setActionBusy(null);
    }
  }

  function handleDownloadReport(wf: WorkflowRecord) {
    const blob = new Blob([JSON.stringify(wf, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${wf.id}-report.json`;
    a.click();
    URL.revokeObjectURL(url);
  }

  function handleCopyText(id: string, text: string) {
    navigator.clipboard.writeText(text).then(() => {
      setCopiedId(id);
      setTimeout(() => setCopiedId(null), 1800);
    });
  }

  const selectedStage: WorkflowStageRecord | null =
    selectedWorkflow?.stages?.find((s) => s.id === selectedStageId) || null;
  const stageNameMap = new Map((selectedWorkflow?.stages || []).map((s) => [s.id, s.title]));

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="font-display text-xl font-semibold text-slate-900 dark:text-white">
            Workflow Orchestrator
          </h2>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-0.5">
            Orkestrasi tahapan produksi konten Shutterstock antar-Agent dengan dependensi eksplisit dan pemulihan transaksional.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setShowCreate(true)}
          className="px-4 py-2 rounded-lg bg-blue-700 hover:bg-blue-800 text-white text-sm font-medium inline-flex items-center gap-2 whitespace-nowrap shrink-0 self-start sm:self-auto"
        >
          <Plus className="w-4 h-4" />
          <span>Buat Workflow Baru</span>
        </button>
      </div>

      {error && (
        <div className="p-3.5 rounded-lg bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 text-sm text-red-700 dark:text-red-300">
          {error}
        </div>
      )}

      {loading ? (
        <div className="h-96 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 animate-pulse" />
      ) : (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
          {/* Left sidebar list of workflows */}
          <aside className="xl:col-span-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-500 dark:text-slate-400">
              Daftar Workflow ({workflows.length})
            </div>
            {workflows.length === 0 ? (
              <div className="p-6 text-sm text-slate-500 dark:text-slate-400 text-center">
                Belum ada workflow. Klik "Buat Workflow Baru" untuk memulai.
              </div>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-slate-800/80 max-h-[680px] overflow-y-auto">
                {workflows.map((wf) => {
                  const isActive = wf.id === selectedWorkflow?.id;
                  return (
                    <button
                      key={wf.id}
                      type="button"
                      onClick={() => setSelectedId(wf.id)}
                      className={`w-full text-left px-5 py-4 transition-colors ${
                        isActive
                          ? 'bg-blue-50/70 dark:bg-blue-950/30'
                          : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="text-sm font-medium text-slate-900 dark:text-white line-clamp-2">
                          {wf.title}
                        </div>
                        <div className="text-xs shrink-0">
                          <StatusText status={wf.status} />
                        </div>
                      </div>
                      <div className="mt-1.5 flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                        <span>{wf.stage_summary ? `${wf.stage_summary.completed}/${wf.stage_summary.total} tahap` : 'Draft'}</span>
                        <span aria-hidden="true">·</span>
                        <span className="truncate">{wf.id}</span>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </aside>

          {/* Right detail workspace */}
          <div className="xl:col-span-8 space-y-6">
            {!selectedWorkflow ? (
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-10 text-center text-sm text-slate-500 dark:text-slate-400">
                Pilih workflow pada panel kiri untuk melihat tahapan, dependensi, dan hasil output tiap Agent.
              </div>
            ) : (
              <>
                {/* Workflow Header & Controls */}
                <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
                  <div className="flex flex-col md:flex-row md:items-start justify-between gap-4">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400 font-mono">
                        <span>{selectedWorkflow.id}</span>
                        <span aria-hidden="true">·</span>
                        <StatusText status={selectedWorkflow.status} />
                      </div>
                      <h3 className="font-display text-lg font-semibold text-slate-900 dark:text-white mt-1">
                        {selectedWorkflow.title}
                      </h3>
                      <p className="text-sm text-slate-600 dark:text-slate-400 mt-1.5">
                        {(() => {
                          try {
                            return JSON.parse(selectedWorkflow.request_json).instruction;
                          } catch {
                            return selectedWorkflow.request_json;
                          }
                        })()}
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      {(selectedWorkflow.status === 'draft' || selectedWorkflow.status === 'planned') && (
                        <button
                          type="button"
                          disabled={actionBusy !== null}
                          onClick={() => void runWorkflowAction(selectedWorkflow.id, 'plan')}
                          className="px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1.5 whitespace-nowrap"
                        >
                          <GitBranch className="w-3.5 h-3.5" />
                          <span>{actionBusy === `${selectedWorkflow.id}:plan` ? 'Menyusun...' : 'Rencanakan'}</span>
                        </button>
                      )}

                      {selectedWorkflow.status === 'planned' && (
                        <button
                          type="button"
                          disabled={actionBusy !== null}
                          onClick={() => void runWorkflowAction(selectedWorkflow.id, 'start')}
                          className="px-3.5 py-1.5 text-xs font-medium rounded-lg bg-blue-700 hover:bg-blue-800 text-white inline-flex items-center gap-1.5 whitespace-nowrap"
                        >
                          <Play className="w-3.5 h-3.5" />
                          <span>Jalankan Workflow</span>
                        </button>
                      )}

                      {selectedWorkflow.status === 'running' && (
                        <button
                          type="button"
                          disabled={actionBusy !== null}
                          onClick={() => void runWorkflowAction(selectedWorkflow.id, 'cancel')}
                          className="px-3 py-1.5 text-xs font-medium rounded-lg border border-red-300 dark:border-red-800 text-red-700 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/50 inline-flex items-center gap-1.5 whitespace-nowrap"
                        >
                          <Square className="w-3.5 h-3.5" />
                          <span>Batalkan</span>
                        </button>
                      )}

                      {selectedWorkflow.status === 'failed' && (
                        <button
                          type="button"
                          disabled={actionBusy !== null}
                          onClick={() => void runWorkflowAction(selectedWorkflow.id, 'recover')}
                          className="px-3.5 py-1.5 text-xs font-medium rounded-lg bg-amber-600 hover:bg-amber-700 text-white inline-flex items-center gap-1.5 whitespace-nowrap"
                        >
                          <RotateCcw className="w-3.5 h-3.5" />
                          <span>Pulihkan Workflow</span>
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => handleDownloadReport(selectedWorkflow)}
                        className="px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1.5 whitespace-nowrap"
                      >
                        <Download className="w-3.5 h-3.5" />
                        <span>Ekspor JSON</span>
                      </button>
                    </div>
                  </div>

                  {selectedWorkflow.error_message && (
                    <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
                      {selectedWorkflow.error_message}
                    </div>
                  )}

                  {/* Progress bar */}
                  {selectedWorkflow.stage_summary && selectedWorkflow.stage_summary.total > 0 && (
                    <div className="pt-2">
                      <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400 mb-1.5 tabular-nums">
                        <span>
                          Progres Tahapan: {selectedWorkflow.stage_summary.completed} dari {selectedWorkflow.stage_summary.total} selesai
                        </span>
                        <span className="font-mono">
                          {Math.round(
                            (selectedWorkflow.stage_summary.completed / selectedWorkflow.stage_summary.total) * 100
                          )}
                          %
                        </span>
                      </div>
                      <div className="h-1.5 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                        <div
                          className={`h-full transition-all duration-300 ${
                            selectedWorkflow.status === 'failed'
                              ? 'bg-red-600'
                              : selectedWorkflow.status === 'completed'
                                ? 'bg-emerald-600'
                                : 'bg-blue-700'
                          }`}
                          style={{
                            width: `${Math.round(
                              (selectedWorkflow.stage_summary.completed / selectedWorkflow.stage_summary.total) * 100
                            )}%`,
                          }}
                        />
                      </div>
                    </div>
                  )}
                </section>

                {/* Stage Dependency Pipeline */}
                <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
                  <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
                    <h4 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
                      Tahapan & Dependensi Workflow
                    </h4>
                    <span className="text-xs text-slate-500 dark:text-slate-400">
                      Klik tahap untuk melihat output terstruktur
                    </span>
                  </div>

                  {!selectedWorkflow.stages || selectedWorkflow.stages.length === 0 ? (
                    <div className="p-6 text-sm text-slate-500 dark:text-slate-400 text-center">
                      Workflow masih berstatus Draft. Klik tombol "Rencanakan" agar Manager Agent menyusun tahapan.
                    </div>
                  ) : (
                    <div className="divide-y divide-slate-100 dark:divide-slate-800/80">
                      {selectedWorkflow.stages.map((stage, idx) => {
                        const isPicked = stage.id === selectedStage?.id;
                        const depTitles = stage.depends_on.map((d) => stageNameMap.get(d) || d);
                        return (
                          <div
                            key={stage.id}
                            onClick={() => setSelectedStageId(stage.id)}
                            className={`px-6 py-4 cursor-pointer transition-colors ${
                              isPicked
                                ? 'bg-blue-50/60 dark:bg-blue-950/30'
                                : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                            }`}
                          >
                            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                              <div className="min-w-0">
                                <div className="flex items-center gap-2 text-sm font-medium text-slate-900 dark:text-white">
                                  <span className="font-mono text-xs text-slate-400 tabular-nums">
                                    {String(idx + 1).padStart(2, '0')}.
                                  </span>
                                  <span>{stage.title}</span>
                                </div>
                                <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500 dark:text-slate-400">
                                  <span className="font-medium text-slate-700 dark:text-slate-300">
                                    {stage.agent_name || stage.agent_id}
                                  </span>
                                  <span aria-hidden="true">·</span>
                                  <span>{stage.required === 1 ? 'Wajib' : 'Opsional'}</span>
                                  {depTitles.length > 0 && (
                                    <>
                                      <span aria-hidden="true">·</span>
                                      <span>Dependensi: {depTitles.join(', ')}</span>
                                    </>
                                  )}
                                </div>
                              </div>

                              <div className="flex items-center gap-3 text-xs shrink-0">
                                {stage.execution_status === 'simulated' && (
                                  <span className="text-amber-700 dark:text-amber-400 font-medium">
                                    Simulasi
                                  </span>
                                )}
                                <StatusText status={stage.status} />
                                {stage.started_at && (
                                  <span className="font-mono text-slate-400 tabular-nums">
                                    {formatDuration(stage.started_at, stage.completed_at)}
                                  </span>
                                )}
                                {selectedWorkflow.status === 'failed' && stage.status === 'failed' && (
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      void runWorkflowAction(selectedWorkflow.id, 'recover', stage.id);
                                    }}
                                    className="px-2.5 py-1 rounded-md bg-amber-600 hover:bg-amber-700 text-white font-medium whitespace-nowrap"
                                  >
                                    Pulihkan
                                  </button>
                                )}
                              </div>
                            </div>

                            {stage.error_message && (
                              <div className="mt-2 text-xs text-red-700 dark:text-red-400">
                                Error: {stage.error_message}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </section>

                {/* Stage Output Inspector */}
                {selectedStage && (
                  <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
                    <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div>
                        <h4 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
                          Output Tahap: {selectedStage.title}
                        </h4>
                        <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 flex items-center gap-2">
                          <span>{selectedStage.agent_name || selectedStage.agent_id}</span>
                          {selectedStage.outputs?.[0] && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="font-mono">
                                {selectedStage.outputs[0].provider} / {selectedStage.outputs[0].model}
                              </span>
                            </>
                          )}
                        </div>
                      </div>

                      {selectedStage.outputs && selectedStage.outputs.length > 0 && (
                        <div className="flex items-center gap-2">
                          <div className="flex items-center gap-1 p-0.5 bg-slate-100 dark:bg-slate-800 rounded-lg">
                            <button
                              type="button"
                              onClick={() => setOutputViewMode('formatted')}
                              className={`px-2.5 py-1 text-xs font-medium rounded-md ${
                                outputViewMode === 'formatted'
                                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white'
                                  : 'text-slate-600 dark:text-slate-400'
                              }`}
                            >
                              Terstruktur
                            </button>
                            <button
                              type="button"
                              onClick={() => setOutputViewMode('raw')}
                              className={`px-2.5 py-1 text-xs font-medium rounded-md ${
                                outputViewMode === 'raw'
                                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white'
                                  : 'text-slate-600 dark:text-slate-400'
                              }`}
                            >
                              JSON Mentah
                            </button>
                          </div>

                          <button
                            type="button"
                            onClick={() =>
                              handleCopyText(
                                selectedStage.id,
                                tryPrettyJson(selectedStage.outputs![0].output_json)
                              )
                            }
                            className="px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1"
                          >
                            {copiedId === selectedStage.id ? (
                              <>
                                <Check className="w-3.5 h-3.5 text-emerald-600" />
                                <span>Disalin</span>
                              </>
                            ) : (
                              <>
                                <Copy className="w-3.5 h-3.5" />
                                <span>Salin</span>
                              </>
                            )}
                          </button>
                        </div>
                      )}
                    </div>

                    <div className="p-6">
                      {!selectedStage.outputs || selectedStage.outputs.length === 0 ? (
                        <p className="text-sm text-slate-500 dark:text-slate-400">
                          {selectedStage.status === 'running'
                            ? 'Tahap ini sedang dieksekusi oleh AI Execution Engine...'
                            : 'Belum ada output tersimpan untuk tahap ini.'}
                        </p>
                      ) : (
                        <StageOutputRenderer
                          rawJson={selectedStage.outputs[0].output_json}
                          isSimulated={selectedStage.outputs[0].execution_status === 'simulated'}
                          mode={outputViewMode}
                          agentId={selectedStage.agent_id}
                        />
                      )}
                    </div>
                  </section>
                )}
              </>
            )}
          </div>
        </div>
      )}

      {/* Create New Workflow Modal */}
      {showCreate && (
        <div className="fixed inset-0 z-50 bg-slate-950/40 flex items-center justify-center p-4">
          <div className="w-full max-w-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                Buat Workflow Produksi Baru
              </h3>
              <button
                type="button"
                onClick={() => setShowCreate(false)}
                className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleCreateWorkflow} className="p-6 space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Nama Workflow (opsional)
                </label>
                <input
                  type="text"
                  value={newTitle}
                  onChange={(e) => setNewTitle(e.target.value)}
                  placeholder="Otomatis diringkas oleh Manager Agent bila kosong"
                  className="w-full h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Instruksi Pekerjaan untuk Manager Agent
                </label>
                <textarea
                  required
                  minLength={5}
                  rows={3}
                  value={newInstruction}
                  onChange={(e) => setNewInstruction(e.target.value)}
                  placeholder="Contoh: Research dan buatkan 10 konsep desain vector bertema modern business untuk Shutterstock."
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                    Jalur Produksi
                  </label>
                  <select
                    value={newProdType}
                    onChange={(e) => setNewProdType(e.target.value as any)}
                    className="w-full h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
                  >
                    <option value="vector">Vector (CorelDRAW)</option>
                    <option value="motion">Motion (Remotion)</option>
                    <option value="full_pack">Vector + Motion</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                    Target Jumlah Aset
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={50}
                    value={newAssetCount}
                    onChange={(e) => setNewAssetCount(Number(e.target.value))}
                    className="w-full h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm font-mono tabular-nums"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                    Mode Eksekusi
                  </label>
                  <select
                    value={newExecMode}
                    onChange={(e) => setNewExecMode(e.target.value as any)}
                    className="w-full h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
                  >
                    <option value="gemini">Gemini AI Live</option>
                    <option value="simulation">Simulasi Lokal</option>
                  </select>
                </div>
              </div>

              <label className="flex items-center gap-2.5 text-sm text-slate-700 dark:text-slate-300 pt-1">
                <input
                  type="checkbox"
                  checked={autoStart}
                  onChange={(e) => setAutoStart(e.target.checked)}
                  className="rounded border-slate-300 text-blue-700 focus:ring-blue-600"
                />
                <span>Langsung rencanakan tahapan & jalankan orkestrator</span>
              </label>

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
                  {creating ? 'Memproses...' : autoStart ? 'Buat & Jalankan' : 'Simpan Draft'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};

const StageOutputRenderer: React.FC<{
  rawJson: string;
  isSimulated: boolean;
  mode: 'formatted' | 'raw';
  agentId: string;
}> = ({ rawJson, isSimulated, mode, agentId }) => {
  const pretty = tryPrettyJson(rawJson);

  let parsed: Record<string, unknown> | null = null;
  try {
    const obj = JSON.parse(rawJson);
    if (obj && typeof obj === 'object' && !Array.isArray(obj)) {
      parsed = obj as Record<string, unknown>;
    }
  } catch {
    parsed = null;
  }

  return (
    <div className="space-y-4">
      {isSimulated && (
        <div className="p-3 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900 text-xs text-amber-800 dark:text-amber-300">
          Status Eksekusi: Simulated — Output ini dihasilkan oleh mode simulasi untuk pengujian alur kerja dan bukan merupakan hasil eksekusi AI live.
        </div>
      )}

      {(agentId === 'vector-assistant' || agentId === 'motion-assistant') && (
        <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 text-xs text-slate-700 dark:text-slate-300 flex items-start gap-2">
          <Wrench className="w-4 h-4 text-slate-500 shrink-0 mt-0.5" />
          <span>
            Batasan Produksi Fisik: Spesifikasi dan struktur kerja telah disiapkan. Pembuatan file fisik final tetap memerlukan eksekusi pada{' '}
            <strong>{agentId === 'vector-assistant' ? 'CorelDRAW (EPS/CDR)' : 'Remotion & FFmpeg (MP4/MOV)'}</strong>.
          </span>
        </div>
      )}

      {mode === 'raw' || !parsed ? (
        <pre className="p-4 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs font-mono text-slate-800 dark:text-slate-200 overflow-x-auto leading-relaxed whitespace-pre-wrap">
          {pretty}
        </pre>
      ) : (
        <div className="divide-y divide-slate-100 dark:divide-slate-800">
          {Object.entries(parsed).map(([key, value]) => (
            <div key={key} className="py-3 grid grid-cols-1 sm:grid-cols-12 gap-2 text-sm">
              <div className="sm:col-span-3 font-mono text-xs text-slate-500 dark:text-slate-400 break-words">
                {key}
              </div>
              <div className="sm:col-span-9 text-slate-800 dark:text-slate-200 break-words">
                {renderStructuredValue(key, value)}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

function renderStructuredValue(key: string, value: unknown): React.ReactNode {
  if (value === null || value === undefined) return <span className="text-slate-400">—</span>;
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
    return <span className="leading-relaxed">{String(value)}</span>;
  }
  if (Array.isArray(value)) {
    if (key.toLowerCase().includes('palette') && value.every((v) => typeof v === 'string' && v.startsWith('#'))) {
      return (
        <div className="flex flex-wrap items-center gap-3">
          {(value as string[]).map((hex) => (
            <span key={hex} className="inline-flex items-center gap-1.5 font-mono text-xs">
              <span
                className="w-4 h-4 rounded border border-slate-300 dark:border-slate-700 inline-block"
                style={{ backgroundColor: hex }}
              />
              <span>{hex}</span>
            </span>
          ))}
        </div>
      );
    }
    if (key.toLowerCase().includes('keyword')) {
      return (
        <p className="text-xs leading-relaxed text-slate-700 dark:text-slate-300">
          {value.map((v) => String(v)).join(', ')}
        </p>
      );
    }
    if (value.every((v) => typeof v === 'string' || typeof v === 'number')) {
      return (
        <ul className="list-disc pl-4 space-y-1 text-sm">
          {value.map((v, i) => (
            <li key={i}>{String(v)}</li>
          ))}
        </ul>
      );
    }
    return (
      <pre className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 font-mono text-xs overflow-x-auto whitespace-pre-wrap">
        {JSON.stringify(value, null, 2)}
      </pre>
    );
  }
  return (
    <pre className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 font-mono text-xs overflow-x-auto whitespace-pre-wrap">
      {JSON.stringify(value, null, 2)}
    </pre>
  );
}
