import crypto from 'crypto';
import { getDb, getSettingsMap, logActivity, nowIso, runImmediateTransaction } from '../db/database.ts';
import { invokeAiProvider, ProviderExecutionError } from './geminiAdapter.ts';
import type { AgentConfig, ExecutionStatus } from '../../src/types/kynova.ts';

// Track active in-flight AbortControllers by execution_id so user cancellations abort live calls immediately
const activeControllers = new Map<string, AbortController>();

export interface ExecuteTaskOptions {
  taskId: string;
  inputOverride?: string;
  providerOverride?: 'gemini' | 'simulation';
  modelOverride?: string;
  expectJson?: boolean;
  jsonSchema?: Record<string, unknown>;
}

export interface ExecutionResult {
  executionId: string;
  status: ExecutionStatus;
  provider: string;
  model: string;
  outputText: string | null;
  responseId: string | null;
  usageJson: string | null;
  errorMessage: string | null;
  simulated: boolean;
}

function buildRuntimePrompt(agent: { name: string; role: string; config: AgentConfig }, task: { title: string; description: string; project_name: string | null }, extraInput?: string): {
  systemInstruction: string;
  inputText: string;
} {
  const instructionsBlock =
    agent.config.instructions?.length > 0
      ? agent.config.instructions.map((item, idx) => `${idx + 1}. ${item}`).join('\n')
      : 'Ikuti peran profesional Anda secara presisi.';

  const systemInstruction = [
    agent.config.systemPrompt,
    `Peran: ${agent.config.role}`,
    `Objektif: ${agent.config.objective}`,
    `Panduan Eksekusi:\n${instructionsBlock}`,
    `Format Output: ${agent.config.outputFormat} (kembalikan JSON valid yang terstruktur rapi, tanpa markdown fence).`,
    agent.config.externalToolBridge
      ? `Catatan Penting Integrasi Eksternal: Aset fisik akhir diproduksi melalui ${agent.config.externalToolBridge}. Jangan pernah mengklaim file fisik sudah selesai dirender otomatis.`
      : '',
  ]
    .filter(Boolean)
    .join('\n\n');

  const inputText = [
    `Judul Tugas: ${task.title}`,
    task.project_name ? `Proyek: ${task.project_name}` : null,
    `Deskripsi Tugas:\n${task.description}`,
    extraInput ? `\nKonteks Upstream & Instruksi Tambahan:\n${extraInput}` : null,
  ]
    .filter(Boolean)
    .join('\n\n');

  return { systemInstruction, inputText };
}

function isCancellationRequested(executionId: string): boolean {
  const db = getDb();
  const row = db
    .prepare('SELECT execution_id FROM execution_cancellations WHERE execution_id = ?')
    .get(executionId);
  return Boolean(row);
}

function sleepWithAbort(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(new ProviderExecutionError('Eksekusi dibatalkan saat jeda retry.', 'CANCELLED', false));
      return;
    }
    const timer = setTimeout(resolve, ms);
    signal.addEventListener(
      'abort',
      () => {
        clearTimeout(timer);
        reject(new ProviderExecutionError('Eksekusi dibatalkan saat jeda retry.', 'CANCELLED', false));
      },
      { once: true }
    );
  });
}

export async function executeTask(options: ExecuteTaskOptions): Promise<ExecutionResult> {
  const db = getDb();
  const settings = getSettingsMap();

  const task = db
    .prepare('SELECT * FROM tasks WHERE id = ?')
    .get(options.taskId) as
    | {
        id: string;
        title: string;
        description: string;
        assigned_agent_id: string;
        status: string;
        project_name: string | null;
      }
    | undefined;

  if (!task) {
    throw new Error(`Task "${options.taskId}" tidak ditemukan.`);
  }

  const agentRow = db
    .prepare('SELECT * FROM agents WHERE id = ?')
    .get(task.assigned_agent_id) as
    | { id: string; name: string; role: string; status: string; config_json: string }
    | undefined;

  if (!agentRow) {
    throw new Error(`Agent "${task.assigned_agent_id}" tidak ditemukan.`);
  }

  if (agentRow.status === 'paused') {
    throw new Error(`Agent "${agentRow.name}" sedang berstatus Paused dan tidak dapat menerima eksekusi baru.`);
  }

  let agentConfig: AgentConfig;
  try {
    agentConfig = JSON.parse(agentRow.config_json) as AgentConfig;
  } catch {
    throw new Error(`Konfigurasi JSON untuk Agent "${agentRow.name}" tidak valid.`);
  }

  const provider: 'gemini' | 'simulation' =
    options.providerOverride ||
    (settings.default_provider === 'simulation' ? 'simulation' : agentConfig.providerPreference || 'gemini');

  const model =
    provider === 'simulation'
      ? 'kynova-sim-v1'
      : options.modelOverride || agentConfig.modelPreference || settings.default_model || 'gemini-4-hydrogen';

  const maxAttempts = Math.max(
    1,
    Math.min(5, Number(settings.execution_max_attempts) || agentConfig.executionLimits?.maxAttempts || 3)
  );
  const retryEnabled = settings.execution_retry_enabled !== 'false';
  const baseDelayMs = Math.max(500, Number(settings.execution_retry_base_delay_ms) || 5000);
  const timeoutMs = Math.max(5000, Number(settings.execution_timeout_ms) || agentConfig.executionLimits?.timeoutMs || 120000);

  const { systemInstruction, inputText } = buildRuntimePrompt(
    { name: agentRow.name, role: agentRow.role, config: agentConfig },
    task,
    options.inputOverride
  );

  const executionId = `exec_${crypto.randomUUID().slice(0, 12)}`;
  const startedAt = nowIso();

  // Atomically mark task in_progress and insert running execution (unique partial index enforces 1 running execution per task)
  try {
    runImmediateTransaction((txDb) => {
      const existingRunning = txDb
        .prepare("SELECT id FROM task_executions WHERE task_id = ? AND status = 'running'")
        .get(task.id) as { id: string } | undefined;

      if (existingRunning) {
        throw new Error(`Task "${task.id}" sudah memiliki eksekusi aktif (${existingRunning.id}).`);
      }

      txDb
        .prepare(`
          INSERT INTO task_executions (
            id, task_id, agent_id, status, provider, model, input_text, output_text,
            response_id, usage_json, error_message, started_at, completed_at, created_at
          ) VALUES (?, ?, ?, 'running', ?, ?, ?, NULL, NULL, NULL, NULL, ?, NULL, ?)
        `)
        .run(executionId, task.id, agentRow.id, provider, model, inputText, startedAt, startedAt);

      txDb
        .prepare("UPDATE tasks SET status = 'in_progress', updated_at = ? WHERE id = ?")
        .run(startedAt, task.id);

      logActivity({
        eventType: 'execution_started',
        title: `Eksekusi Dimulai — ${agentRow.name}`,
        description: `Menjalankan tugas "${task.title}" menggunakan ${provider} (${model}).`,
        agentId: agentRow.id,
        taskId: task.id,
        metadata: { executionId, provider, model },
      });
    });
  } catch (err) {
    throw err;
  }

  const controller = new AbortController();
  activeControllers.set(executionId, controller);

  let lastError = 'Eksekusi gagal tanpa detail tambahan.';
  const allowedAttempts = retryEnabled ? maxAttempts : 1;

  try {
    for (let attemptNumber = 1; attemptNumber <= allowedAttempts; attemptNumber++) {
      if (controller.signal.aborted || isCancellationRequested(executionId)) {
        return finalizeCancelled(executionId, task.id, agentRow.id, provider, model);
      }

      const attemptId = `att_${crypto.randomUUID().slice(0, 12)}`;
      const attemptStart = nowIso();

      db.prepare(`
        INSERT INTO execution_attempts (
          id, execution_id, attempt_number, status, provider, model, response_id,
          usage_json, error_message, started_at, completed_at, created_at
        ) VALUES (?, ?, ?, 'running', ?, ?, NULL, NULL, NULL, ?, NULL, ?)
      `).run(attemptId, executionId, attemptNumber, provider, model, attemptStart, attemptStart);

      try {
        const result = await invokeAiProvider({
          provider,
          model,
          systemInstruction,
          input: inputText,
          agentId: agentRow.id,
          expectJson: options.expectJson ?? true,
          jsonSchema: options.jsonSchema,
          timeoutMs,
          signal: controller.signal,
        });

        if (controller.signal.aborted || isCancellationRequested(executionId)) {
          db.prepare("UPDATE execution_attempts SET status = 'cancelled', completed_at = ? WHERE id = ?").run(
            nowIso(),
            attemptId
          );
          return finalizeCancelled(executionId, task.id, agentRow.id, result.provider, result.model);
        }

        const finishedAt = nowIso();
        const finalStatus: ExecutionStatus = result.simulated ? 'simulated' : 'completed';
        const usageJson = JSON.stringify(result.usage);

        runImmediateTransaction((txDb) => {
          txDb
            .prepare(`
              UPDATE execution_attempts
              SET status = ?, response_id = ?, usage_json = ?, completed_at = ?
              WHERE id = ?
            `)
            .run(finalStatus, result.responseId, usageJson, finishedAt, attemptId);

          txDb
            .prepare(`
              UPDATE task_executions
              SET status = ?, provider = ?, model = ?, output_text = ?, response_id = ?,
                  usage_json = ?, error_message = NULL, completed_at = ?
              WHERE id = ?
            `)
            .run(finalStatus, result.provider, result.model, result.outputText, result.responseId, usageJson, finishedAt, executionId);

          txDb
            .prepare("UPDATE tasks SET status = 'completed', updated_at = ? WHERE id = ?")
            .run(finishedAt, task.id);

          logActivity({
            eventType: result.simulated ? 'execution_simulated' : 'execution_completed',
            title: result.simulated
              ? `Eksekusi Simulasi Selesai — ${agentRow.name}`
              : `Eksekusi Selesai — ${agentRow.name}`,
            description: `Tugas "${task.title}" selesai pada percobaan #${attemptNumber} (${result.provider}/${result.model}).`,
            agentId: agentRow.id,
            taskId: task.id,
            metadata: { executionId, attemptNumber, simulated: result.simulated, responseId: result.responseId },
          });
        });

        return {
          executionId,
          status: finalStatus,
          provider: result.provider,
          model: result.model,
          outputText: result.outputText,
          responseId: result.responseId,
          usageJson,
          errorMessage: null,
          simulated: result.simulated,
        };
      } catch (err: unknown) {
        const finishedAt = nowIso();
        const isCancel =
          (err instanceof ProviderExecutionError && err.code === 'CANCELLED') ||
          controller.signal.aborted ||
          isCancellationRequested(executionId);

        if (isCancel) {
          db.prepare(
            "UPDATE execution_attempts SET status = 'cancelled', error_message = ?, completed_at = ? WHERE id = ?"
          ).run('Dibatalkan oleh pengguna.', finishedAt, attemptId);
          return finalizeCancelled(executionId, task.id, agentRow.id, provider, model);
        }

        const retryable = err instanceof ProviderExecutionError ? err.retryable : false;
        lastError = err instanceof Error ? err.message : String(err);

        db.prepare(
          "UPDATE execution_attempts SET status = 'failed', error_message = ?, completed_at = ? WHERE id = ?"
        ).run(lastError, finishedAt, attemptId);

        const hasMoreAttempts = retryable && attemptNumber < allowedAttempts;
        if (!hasMoreAttempts) {
          break;
        }

        const delayMs = Math.min(30000, baseDelayMs * Math.pow(2, attemptNumber - 1));
        logActivity({
          eventType: 'execution_retry_scheduled',
          title: `Retry Dijadwalkan (#${attemptNumber + 1}) — ${agentRow.name}`,
          description: `Percobaan #${attemptNumber} gagal sementara (${lastError}). Mengulang dalam ${Math.round(delayMs / 1000)} detik.`,
          agentId: agentRow.id,
          taskId: task.id,
          metadata: { executionId, attemptNumber, nextAttempt: attemptNumber + 1, delayMs },
        });

        try {
          await sleepWithAbort(delayMs, controller.signal);
        } catch {
          return finalizeCancelled(executionId, task.id, agentRow.id, provider, model);
        }
      }
    }

    // All attempts exhausted or non-retryable error
    const failedAt = nowIso();
    runImmediateTransaction((txDb) => {
      txDb
        .prepare("UPDATE task_executions SET status = 'failed', error_message = ?, completed_at = ? WHERE id = ?")
        .run(lastError, failedAt, executionId);

      txDb
        .prepare("UPDATE tasks SET status = 'failed', updated_at = ? WHERE id = ?")
        .run(failedAt, task.id);

      logActivity({
        eventType: 'execution_failed',
        title: `Eksekusi Gagal — ${agentRow.name}`,
        description: `Tugas "${task.title}" gagal: ${lastError}`,
        agentId: agentRow.id,
        taskId: task.id,
        metadata: { executionId, error: lastError },
      });
    });

    return {
      executionId,
      status: 'failed',
      provider,
      model,
      outputText: null,
      responseId: null,
      usageJson: null,
      errorMessage: lastError,
      simulated: provider === 'simulation',
    };
  } finally {
    activeControllers.delete(executionId);
  }
}

function finalizeCancelled(
  executionId: string,
  taskId: string,
  agentId: string,
  provider: string,
  model: string
): ExecutionResult {
  const now = nowIso();
  runImmediateTransaction((txDb) => {
    txDb
      .prepare(
        "UPDATE task_executions SET status = 'cancelled', error_message = 'Dibatalkan oleh pengguna', completed_at = ? WHERE id = ?"
      )
      .run(now, executionId);

    txDb
      .prepare('UPDATE execution_cancellations SET acknowledged_at = ? WHERE execution_id = ?')
      .run(now, executionId);

    txDb
      .prepare("UPDATE tasks SET status = 'cancelled', updated_at = ? WHERE id = ? AND status = 'in_progress'")
      .run(now, taskId);

    logActivity({
      eventType: 'execution_cancelled',
      title: 'Eksekusi Dibatalkan',
      description: `Eksekusi ${executionId} berhasil dihentikan atas permintaan pengguna.`,
      agentId,
      taskId,
      metadata: { executionId },
    });
  });

  return {
    executionId,
    status: 'cancelled',
    provider,
    model,
    outputText: null,
    responseId: null,
    usageJson: null,
    errorMessage: 'Dibatalkan oleh pengguna',
    simulated: provider === 'simulation',
  };
}

export function cancelExecution(executionId: string, reason = 'Permintaan pembatalan dari operator'): void {
  const db = getDb();
  const exec = db
    .prepare('SELECT id, task_id, agent_id, status FROM task_executions WHERE id = ?')
    .get(executionId) as { id: string; task_id: string; agent_id: string; status: string } | undefined;

  if (!exec) {
    throw new Error(`Execution "${executionId}" tidak ditemukan.`);
  }
  if (exec.status !== 'running') {
    throw new Error(`Execution "${executionId}" tidak sedang berjalan (status saat ini: ${exec.status}).`);
  }

  const now = nowIso();
  db.prepare(`
    INSERT INTO execution_cancellations (execution_id, reason, requested_at, acknowledged_at)
    VALUES (?, ?, ?, NULL)
    ON CONFLICT(execution_id) DO UPDATE SET reason = excluded.reason
  `).run(executionId, reason, now);

  const controller = activeControllers.get(executionId);
  if (controller) {
    controller.abort();
  } else {
    // No active in-memory worker (e.g., orphaned after restart) — acknowledge immediately
    finalizeCancelled(executionId, exec.task_id, exec.agent_id, 'unknown', 'unknown');
  }
}

export function recoverStaleExecutions(forceIgnoreGrace = false): { recoveredCount: number; recoveredIds: string[] } {
  const settings = getSettingsMap();
  if (!forceIgnoreGrace && settings.execution_recovery_enabled === 'false') {
    return { recoveredCount: 0, recoveredIds: [] };
  }

  const graceMs = Math.max(0, Number(settings.execution_recovery_grace_ms) || 300000);
  const cutoffIso = new Date(Date.now() - (forceIgnoreGrace ? 0 : graceMs)).toISOString();

  return runImmediateTransaction((db) => {
    const staleRows = db
      .prepare(`
        SELECT id, task_id, agent_id, started_at
        FROM task_executions
        WHERE status = 'running' AND started_at <= ?
      `)
      .all(cutoffIso) as { id: string; task_id: string; agent_id: string; started_at: string }[];

    const recoveredIds: string[] = [];
    const now = nowIso();

    for (const row of staleRows) {
      if (activeControllers.has(row.id)) {
        continue; // Still actively running in this process
      }

      const reason = 'Eksekusi terhenti tidak terduga (melewati recovery grace period atau aplikasi restart).';
      db.prepare("UPDATE task_executions SET status = 'failed', error_message = ?, completed_at = ? WHERE id = ?").run(
        reason,
        now,
        row.id
      );
      db.prepare("UPDATE execution_attempts SET status = 'failed', error_message = ?, completed_at = ? WHERE execution_id = ? AND status = 'running'").run(
        reason,
        now,
        row.id
      );
      db.prepare("UPDATE tasks SET status = 'failed', updated_at = ? WHERE id = ? AND status = 'in_progress'").run(
        now,
        row.task_id
      );
      db.prepare("UPDATE workflow_stages SET status = 'failed', execution_status = 'failed', error_message = ?, updated_at = ? WHERE task_id = ? AND status = 'running'").run(
        reason,
        now,
        row.task_id
      );

      logActivity({
        eventType: 'execution_recovered',
        title: 'Recovery Eksekusi Tertinggal',
        description: `Eksekusi ${row.id} yang tertinggal dalam status running ditandai gagal oleh Recovery Handler.`,
        agentId: row.agent_id,
        taskId: row.task_id,
        metadata: { executionId: row.id },
      });

      recoveredIds.push(row.id);
    }

    return { recoveredCount: recoveredIds.length, recoveredIds };
  });
}
