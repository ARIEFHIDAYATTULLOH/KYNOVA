import crypto from 'crypto';
import { getDb, getSettingsMap, logActivity, nowIso, runImmediateTransaction } from '../db/database.ts';
import { cancelExecution, executeTask } from './executionEngine.ts';
import { invokeAiProvider } from './geminiAdapter.ts';
import type { WorkflowRecord, WorkflowStageRecord } from '../../src/types/kynova.ts';

const activeWorkflowRuns = new Set<string>();
const cancelledWorkflows = new Set<string>();

export interface CreateWorkflowInput {
  title?: string;
  instruction: string;
  productionType: 'vector' | 'motion' | 'full_pack';
  targetPlatform?: string;
  assetCount?: number;
  executionMode?: 'gemini' | 'simulation';
  autoPlanAndStart?: boolean;
}

interface PlannedStageSpec {
  key: string;
  title: string;
  agentId: string;
  dependsOnKeys: string[];
  required: boolean;
  objective: string;
}

const VALID_AGENT_IDS = new Set([
  'manager',
  'researcher',
  'creative-director',
  'vector-assistant',
  'motion-assistant',
  'metadata-specialist',
  'quality-control',
]);

export function createWorkflow(input: CreateWorkflowInput): WorkflowRecord {
  const instruction = input.instruction?.trim();
  if (!instruction || instruction.length < 5) {
    throw new Error('Instruksi pekerjaan untuk Manager Agent minimal 5 karakter.');
  }

  const productionType =
    input.productionType === 'motion' || input.productionType === 'full_pack'
      ? input.productionType
      : 'vector';

  const title =
    input.title?.trim() ||
    (instruction.length > 72 ? `${instruction.slice(0, 69)}...` : instruction);

  const wfId = `wf_${crypto.randomUUID().slice(0, 12)}`;
  const now = nowIso();
  const requestPayload = {
    instruction,
    productionType,
    targetPlatform: input.targetPlatform?.trim() || 'Shutterstock',
    assetCount: Math.max(1, Math.min(50, Number(input.assetCount) || 5)),
    executionMode: input.executionMode || getSettingsMap().default_provider || 'gemini',
  };

  runImmediateTransaction((db) => {
    db.prepare(`
      INSERT INTO workflows (id, title, request_json, plan_json, status, current_stage, error_message, created_at, updated_at)
      VALUES (?, ?, ?, NULL, 'draft', NULL, NULL, ?, ?)
    `).run(wfId, title, JSON.stringify(requestPayload), now, now);

    logActivity({
      eventType: 'workflow_created',
      title: 'Workflow Baru Dibuat',
      description: `Manager Agent menerima instruksi: "${title}" (${productionType}).`,
      agentId: 'manager',
      metadata: { workflowId: wfId, productionType },
    });
  });

  return getWorkflowDetail(wfId)!;
}

function buildDefaultShutterstockStages(productionType: 'vector' | 'motion' | 'full_pack', instruction: string): PlannedStageSpec[] {
  const stages: PlannedStageSpec[] = [
    {
      key: 'research',
      title: 'Riset Tren Pasar & Peluang Shutterstock',
      agentId: 'researcher',
      dependsOnKeys: [],
      required: true,
      objective: `Analisis tren pasar dan celah peluang komersial Shutterstock untuk: ${instruction}`,
    },
    {
      key: 'creative_brief',
      title: 'Penyusunan Creative Brief & Arah Visual',
      agentId: 'creative-director',
      dependsOnKeys: ['research'],
      required: true,
      objective: 'Kembangkan konsep kreatif, palet warna, gaya visual, dan panduan produksi berdasarkan laporan riset.',
    },
  ];

  const productionKeys: string[] = [];

  if (productionType === 'vector' || productionType === 'full_pack') {
    stages.push({
      key: 'vector_production',
      title: 'Spesifikasi Produksi Vector (CorelDRAW Handoff)',
      agentId: 'vector-assistant',
      dependsOnKeys: ['creative_brief'],
      required: true,
      objective: 'Susun spesifikasi artboard, struktur layer, aturan kurva, dan instruksi ekspor EPS 10 untuk CorelDRAW.',
    });
    productionKeys.push('vector_production');
  }

  if (productionType === 'motion' || productionType === 'full_pack') {
    stages.push({
      key: 'motion_production',
      title: 'Storyboard & Spesifikasi Motion (Remotion Handoff)',
      agentId: 'motion-assistant',
      dependsOnKeys: ['creative_brief'],
      required: productionType === 'motion',
      objective: 'Susun storyboard scene-by-scene, spesifikasi FPS/resolusi 4K, dan struktur komponen Remotion + FFmpeg.',
    });
    productionKeys.push('motion_production');
  }

  stages.push({
    key: 'metadata',
    title: 'Pembuatan Metadata & Keyword SEO Shutterstock',
    agentId: 'metadata-specialist',
    dependsOnKeys: productionKeys,
    required: true,
    objective: 'Hasilkan judul komersial Bahasa Inggris (maks 200 karakter), deskripsi, 2 kategori, dan 30-50 keyword bebas trademark.',
  });

  stages.push({
    key: 'quality_control',
    title: 'Audit Kualitas & Kepatuhan Kurasi QC',
    agentId: 'quality-control',
    dependsOnKeys: [...productionKeys, 'metadata'],
    required: true,
    objective: 'Periksa kesesuaian dengan Creative Brief, validasi metadata Shutterstock, dan susun daftar pemeriksaan teknis final.',
  });

  stages.push({
    key: 'final_report',
    title: 'Konsolidasi & Laporan Akhir Manager Agent',
    agentId: 'manager',
    dependsOnKeys: ['quality_control'],
    required: true,
    objective: 'Rangkum seluruh hasil tahapan dan susun panduan langkah produksi fisik berikutnya bagi operator.',
  });

  return stages;
}

export async function planWorkflow(workflowId: string): Promise<WorkflowRecord> {
  const db = getDb();
  const wf = db.prepare('SELECT * FROM workflows WHERE id = ?').get(workflowId) as WorkflowRecord | undefined;
  if (!wf) {
    throw new Error(`Workflow "${workflowId}" tidak ditemukan.`);
  }
  if (wf.status !== 'draft' && wf.status !== 'planned') {
    throw new Error(`Workflow dalam status "${wf.status}" tidak dapat direncanakan ulang.`);
  }

  const reqData = JSON.parse(wf.request_json) as {
    instruction: string;
    productionType: 'vector' | 'motion' | 'full_pack';
    targetPlatform?: string;
    assetCount?: number;
    executionMode?: 'gemini' | 'simulation';
  };

  let stagesSpec = buildDefaultShutterstockStages(reqData.productionType || 'vector', reqData.instruction);
  let plannedTitle = wf.title;
  let objectives: string[] = [
    `Menghasilkan paket produksi ${reqData.productionType} siap kerja untuk ${reqData.targetPlatform || 'Shutterstock'}`,
    'Menjaga ketertelusuran dependensi antar-Agent dari riset hingga QC',
    'Memisahkan spesifikasi AI dengan langkah eksekusi file fisik CorelDRAW/Remotion',
  ];

  // If live Gemini mode is requested, ask Manager Agent to refine workflow title, objectives, and stage objectives
  const mode = reqData.executionMode || (getSettingsMap().default_provider as 'gemini' | 'simulation');
  if (mode === 'gemini') {
    try {
      const settings = getSettingsMap();
      const plannerResp = await invokeAiProvider({
        provider: 'gemini',
        model: settings.default_model || 'gemini-4-hydrogen',
        agentId: 'manager',
        timeoutMs: Math.min(45000, Number(settings.execution_timeout_ms) || 45000),
        expectJson: true,
        systemInstruction:
          'Anda adalah Manager Agent KYNOVA AI OFFICE. Buat rencana workflow terstruktur dalam JSON Bahasa Indonesia yang ringkas untuk produksi konten Shutterstock. Pastikan setiap agentId berasal dari: researcher, creative-director, vector-assistant, motion-assistant, metadata-specialist, quality-control, manager.',
        input: `Instruksi pengguna: "${reqData.instruction}"\nJenis produksi: ${reqData.productionType}\nTarget platform: ${reqData.targetPlatform || 'Shutterstock'}\nJumlah aset target: ${reqData.assetCount || 5}\n\nKembalikan JSON dengan field: title (string), objectives (string[]), dan stageOverrides (array of { key, title, objective } sesuai key: ${stagesSpec.map((s) => s.key).join(', ')}).`,
        jsonSchema: {
          type: 'object',
          properties: {
            title: { type: 'string' },
            objectives: { type: 'array', items: { type: 'string' } },
            stageOverrides: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  key: { type: 'string' },
                  title: { type: 'string' },
                  objective: { type: 'string' },
                },
                required: ['key', 'title', 'objective'],
              },
            },
          },
          required: ['title', 'objectives'],
        },
      });

      const parsed = JSON.parse(plannerResp.outputText) as {
        title?: string;
        objectives?: string[];
        stageOverrides?: { key: string; title: string; objective: string }[];
      };

      if (parsed.title?.trim()) {
        plannedTitle = parsed.title.trim();
      }
      if (Array.isArray(parsed.objectives) && parsed.objectives.length > 0) {
        objectives = parsed.objectives.slice(0, 5);
      }
      if (Array.isArray(parsed.stageOverrides)) {
        const overrideMap = new Map(parsed.stageOverrides.map((o) => [o.key, o]));
        stagesSpec = stagesSpec.map((stage) => {
          const ov = overrideMap.get(stage.key);
          return ov
            ? {
                ...stage,
                title: ov.title?.trim() || stage.title,
                objective: ov.objective?.trim() || stage.objective,
              }
            : stage;
        });
      }
    } catch {
      // If Gemini planning fails due to transient error or missing key, still create deterministic workflow plan
      // so the real execution error surfaces transparently in Task Executions when the workflow runs.
    }
  }

  runImmediateTransaction((txDb) => {
    const now = nowIso();
    // Clean up prior draft stages if re-planned
    txDb.prepare('DELETE FROM workflow_stages WHERE workflow_id = ?').run(workflowId);

    const keyToStageId = new Map<string, string>();
    for (let i = 0; i < stagesSpec.length; i++) {
      keyToStageId.set(stagesSpec[i].key, `stg_${workflowId.slice(3, 9)}_${String(i + 1).padStart(2, '0')}_${stagesSpec[i].key}`);
    }

    const insertTask = txDb.prepare(`
      INSERT INTO tasks (id, title, description, assigned_agent_id, status, priority, project_name, due_at, created_at, updated_at)
      VALUES (?, ?, ?, ?, 'pending', 'high', ?, ?, ?, ?)
    `);

    const insertStage = txDb.prepare(`
      INSERT INTO workflow_stages (
        id, workflow_id, agent_id, title, depends_on_json, required, status,
        execution_status, task_id, error_message, started_at, completed_at, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, 'pending', NULL, ?, NULL, NULL, NULL, ?, ?)
    `);

    const dueAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();

    for (const s of stagesSpec) {
      const stageId = keyToStageId.get(s.key)!;
      const agentId = VALID_AGENT_IDS.has(s.agentId) ? s.agentId : 'manager';
      const taskId = `tsk_${crypto.randomUUID().slice(0, 10)}`;
      const dependsOnIds = s.dependsOnKeys.map((k) => keyToStageId.get(k)).filter(Boolean) as string[];

      insertTask.run(
        taskId,
        s.title,
        `${s.objective}\n\nInstruksi Utama Workflow: ${reqData.instruction}`,
        agentId,
        plannedTitle,
        dueAt,
        now,
        now
      );

      insertStage.run(
        stageId,
        workflowId,
        agentId,
        s.title,
        JSON.stringify(dependsOnIds),
        s.required ? 1 : 0,
        taskId,
        now,
        now
      );
    }

    const planSummary = {
      title: plannedTitle,
      objectives,
      productionType: reqData.productionType,
      targetPlatform: reqData.targetPlatform || 'Shutterstock',
      stageCount: stagesSpec.length,
      plannedAt: now,
    };

    txDb
      .prepare(`
        UPDATE workflows
        SET title = ?, plan_json = ?, status = 'planned', current_stage = NULL, error_message = NULL, updated_at = ?
        WHERE id = ?
      `)
      .run(plannedTitle, JSON.stringify(planSummary), now, workflowId);

    logActivity({
      eventType: 'workflow_planned',
      title: 'Rencana Workflow Disusun',
      description: `Manager Agent memetakan ${stagesSpec.length} tahapan dengan dependensi untuk "${plannedTitle}".`,
      agentId: 'manager',
      metadata: { workflowId, stageCount: stagesSpec.length },
    });
  });

  return getWorkflowDetail(workflowId)!;
}

export function startWorkflowAsync(workflowId: string): WorkflowRecord {
  const db = getDb();
  const wf = db.prepare('SELECT * FROM workflows WHERE id = ?').get(workflowId) as WorkflowRecord | undefined;
  if (!wf) {
    throw new Error(`Workflow "${workflowId}" tidak ditemukan.`);
  }

  const stageCount = (
    db.prepare('SELECT COUNT(*) as c FROM workflow_stages WHERE workflow_id = ?').get(workflowId) as { c: number }
  ).c;

  if (stageCount === 0) {
    throw new Error('Workflow belum memiliki tahapan. Jalankan perencanaan (Plan) terlebih dahulu.');
  }

  if (activeWorkflowRuns.has(workflowId)) {
    return getWorkflowDetail(workflowId)!;
  }

  cancelledWorkflows.delete(workflowId);
  const now = nowIso();
  db.prepare("UPDATE workflows SET status = 'running', error_message = NULL, updated_at = ? WHERE id = ?").run(
    now,
    workflowId
  );

  logActivity({
    eventType: 'workflow_started',
    title: 'Workflow Dijalankan',
    description: `Orkestrator mulai mengeksekusi tahapan workflow "${wf.title}".`,
    agentId: 'manager',
    metadata: { workflowId },
  });

  // Fire and forget so API returns immediately without blocking dashboard requests (PRD Section 22)
  void runWorkflowLoop(workflowId);

  return getWorkflowDetail(workflowId)!;
}

async function runWorkflowLoop(workflowId: string): Promise<void> {
  if (activeWorkflowRuns.has(workflowId)) return;
  activeWorkflowRuns.add(workflowId);

  const db = getDb();

  try {
    const wfRow = db.prepare('SELECT * FROM workflows WHERE id = ?').get(workflowId) as WorkflowRecord | undefined;
    if (!wfRow) return;

    const reqData = JSON.parse(wfRow.request_json) as {
      instruction: string;
      productionType?: string;
      targetPlatform?: string;
      assetCount?: number;
      executionMode?: 'gemini' | 'simulation';
    };

    const providerOverride = reqData.executionMode;

    while (true) {
      if (cancelledWorkflows.has(workflowId)) {
        db.prepare("UPDATE workflows SET status = 'cancelled', updated_at = ? WHERE id = ?").run(nowIso(), workflowId);
        return;
      }

      const stages = db
        .prepare('SELECT * FROM workflow_stages WHERE workflow_id = ? ORDER BY created_at ASC, id ASC')
        .all(workflowId) as (Omit<WorkflowStageRecord, 'depends_on'> & { depends_on_json: string })[];

      const statusById = new Map<string, string>(stages.map((s) => [s.id, s.status]));

      // Find next pending stage whose ALL dependencies are completed
      const nextStage = stages.find((stage) => {
        if (stage.status !== 'pending') return false;
        const deps = safeParseArray(stage.depends_on_json);
        return deps.every((depId) => statusById.get(depId) === 'completed');
      });

      if (!nextStage) {
        // Check workflow finalization criteria (PRD Section 11.5)
        const requiredFailed = stages.find((s) => s.required === 1 && s.status === 'failed');
        const allRequiredCompleted = stages
          .filter((s) => s.required === 1)
          .every((s) => s.status === 'completed');

        const now = nowIso();
        if (requiredFailed) {
          const msg = `Tahapan wajib "${requiredFailed.title}" gagal: ${requiredFailed.error_message || 'Kesalahan eksekusi'}`;
          db.prepare("UPDATE workflows SET status = 'failed', error_message = ?, updated_at = ? WHERE id = ?").run(
            msg,
            now,
            workflowId
          );
          logActivity({
            eventType: 'workflow_failed',
            title: 'Workflow Gagal',
            description: `Workflow "${wfRow.title}" berhenti karena "${requiredFailed.title}" gagal.`,
            agentId: requiredFailed.agent_id,
            taskId: requiredFailed.task_id,
            metadata: { workflowId, failedStageId: requiredFailed.id },
          });
        } else if (allRequiredCompleted) {
          db.prepare("UPDATE workflows SET status = 'completed', error_message = NULL, updated_at = ? WHERE id = ?").run(
            now,
            workflowId
          );
          logActivity({
            eventType: 'workflow_completed',
            title: 'Workflow Selesai',
            description: `Seluruh tahapan wajib workflow "${wfRow.title}" berhasil diselesaikan.`,
            agentId: 'manager',
            metadata: { workflowId },
          });
        } else {
          // Deadlock / blocked by unmet dependency or paused agent
          const blockedMsg = 'Tidak ada tahapan lanjutan yang memenuhi seluruh dependensi wajib.';
          db.prepare("UPDATE workflows SET status = 'failed', error_message = ?, updated_at = ? WHERE id = ?").run(
            blockedMsg,
            now,
            workflowId
          );
        }
        return;
      }

      // Verify agent is not paused before running stage
      const agent = db.prepare('SELECT id, name, status FROM agents WHERE id = ?').get(nextStage.agent_id) as
        | { id: string; name: string; status: string }
        | undefined;

      if (!agent || agent.status === 'paused') {
        const errMsg = `Agent "${agent?.name || nextStage.agent_id}" berstatus Paused sehingga tahap "${nextStage.title}" tidak dapat dijalankan.`;
        const now = nowIso();
        runImmediateTransaction((txDb) => {
          txDb
            .prepare("UPDATE workflow_stages SET status = 'failed', execution_status = 'failed', error_message = ?, updated_at = ? WHERE id = ?")
            .run(errMsg, now, nextStage.id);
          if (nextStage.task_id) {
            txDb.prepare("UPDATE tasks SET status = 'failed', updated_at = ? WHERE id = ?").run(now, nextStage.task_id);
          }
        });
        continue;
      }

      // Mark stage running & update workflow current_stage
      const stageStart = nowIso();
      db.prepare("UPDATE workflow_stages SET status = 'running', execution_status = 'running', started_at = ?, error_message = NULL, updated_at = ? WHERE id = ?").run(
        stageStart,
        stageStart,
        nextStage.id
      );
      db.prepare('UPDATE workflows SET current_stage = ?, updated_at = ? WHERE id = ?').run(
        nextStage.id,
        stageStart,
        workflowId
      );

      // Gather upstream outputs as context for this stage
      const upstreamOutputs = db
        .prepare(`
          SELECT o.agent_id, s.title as stage_title, o.output_json
          FROM workflow_stage_outputs o
          INNER JOIN workflow_stages s ON s.id = o.stage_id
          WHERE o.workflow_id = ?
          ORDER BY o.created_at ASC
        `)
        .all(workflowId) as { agent_id: string; stage_title: string; output_json: string }[];

      const upstreamContext =
        upstreamOutputs.length > 0
          ? upstreamOutputs
              .map((u) => `--- Output dari ${u.stage_title} (${u.agent_id}) ---\n${u.output_json.slice(0, 2600)}`)
              .join('\n\n')
          : 'Ini adalah tahap awal workflow (belum ada output upstream).';

      const stageInputContext = [
        `Workflow: ${wfRow.title}`,
        `Instruksi Asli Pengguna: ${reqData.instruction}`,
        `Target Platform: ${reqData.targetPlatform || 'Shutterstock'} | Jenis Produksi: ${reqData.productionType || 'vector'} | Target Aset: ${reqData.assetCount || 5}`,
        `\nHasil Tahapan Sebelumnya:\n${upstreamContext}`,
      ].join('\n');

      try {
        const execResult = await executeTask({
          taskId: nextStage.task_id!,
          inputOverride: stageInputContext,
          providerOverride,
          expectJson: true,
        });

        const stageDone = nowIso();

        if (execResult.status === 'completed' || execResult.status === 'simulated') {
          runImmediateTransaction((txDb) => {
            // Avoid duplicate output records on recovered stages by replacing prior output for same stage
            txDb.prepare('DELETE FROM workflow_stage_outputs WHERE stage_id = ?').run(nextStage.id);

            const outputId = `out_${crypto.randomUUID().slice(0, 12)}`;
            txDb
              .prepare(`
                INSERT INTO workflow_stage_outputs (
                  id, workflow_id, stage_id, task_id, agent_id, execution_id,
                  provider, model, output_json, artifacts_json, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
              `)
              .run(
                outputId,
                workflowId,
                nextStage.id,
                nextStage.task_id,
                nextStage.agent_id,
                execResult.executionId,
                execResult.provider,
                execResult.model,
                execResult.outputText || '{}',
                JSON.stringify([]),
                stageDone
              );

            txDb
              .prepare(`
                UPDATE workflow_stages
                SET status = 'completed', execution_status = ?, error_message = NULL, completed_at = ?, updated_at = ?
                WHERE id = ?
              `)
              .run(execResult.status, stageDone, stageDone, nextStage.id);
          });
        } else if (execResult.status === 'cancelled') {
          db.prepare(
            "UPDATE workflow_stages SET status = 'failed', execution_status = 'cancelled', error_message = 'Dibatalkan oleh pengguna', updated_at = ? WHERE id = ?"
          ).run(stageDone, nextStage.id);
          db.prepare("UPDATE workflows SET status = 'cancelled', error_message = 'Dibatalkan oleh pengguna', updated_at = ? WHERE id = ?").run(
            stageDone,
            workflowId
          );
          return;
        } else {
          db.prepare(
            "UPDATE workflow_stages SET status = 'failed', execution_status = 'failed', error_message = ?, updated_at = ? WHERE id = ?"
          ).run(execResult.errorMessage || 'Eksekusi tahap gagal', stageDone, nextStage.id);

          // Optional stages (required = 0) can be marked skipped/failed without halting workflow if no downstream depends on them
          if (nextStage.required === 0) {
            db.prepare(
              "UPDATE workflow_stages SET status = 'skipped', updated_at = ? WHERE id = ?"
            ).run(stageDone, nextStage.id);
          }
        }
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        const now = nowIso();
        db.prepare(
          "UPDATE workflow_stages SET status = 'failed', execution_status = 'failed', error_message = ?, updated_at = ? WHERE id = ?"
        ).run(msg, now, nextStage.id);
        if (nextStage.task_id) {
          db.prepare("UPDATE tasks SET status = 'failed', updated_at = ? WHERE id = ?").run(now, nextStage.task_id);
        }
      }
    }
  } finally {
    activeWorkflowRuns.delete(workflowId);
  }
}

export function cancelWorkflow(workflowId: string, reason = 'Dibatalkan oleh operator'): WorkflowRecord {
  const db = getDb();
  const wf = db.prepare('SELECT * FROM workflows WHERE id = ?').get(workflowId) as WorkflowRecord | undefined;
  if (!wf) {
    throw new Error(`Workflow "${workflowId}" tidak ditemukan.`);
  }

  cancelledWorkflows.add(workflowId);

  // Cancel any running task_executions linked to this workflow's stages
  const runningExecs = db
    .prepare(`
      SELECT e.id
      FROM task_executions e
      INNER JOIN workflow_stages s ON s.task_id = e.task_id
      WHERE s.workflow_id = ? AND e.status = 'running'
    `)
    .all(workflowId) as { id: string }[];

  for (const row of runningExecs) {
    try {
      cancelExecution(row.id, reason);
    } catch {
      // Ignore if already finished
    }
  }

  const now = nowIso();
  db.prepare("UPDATE workflows SET status = 'cancelled', error_message = ?, updated_at = ? WHERE id = ?").run(
    reason,
    now,
    workflowId
  );

  logActivity({
    eventType: 'workflow_cancelled',
    title: 'Workflow Dibatalkan',
    description: `Workflow "${wf.title}" dibatalkan: ${reason}`,
    agentId: 'manager',
    metadata: { workflowId, reason },
  });

  return getWorkflowDetail(workflowId)!;
}

/**
 * PRD Section 11.6 Transactional Workflow Recovery:
 * 1. Workflow must be 'failed'
 * 2. Stage to recover must be 'failed'
 * 3. Associated task must be 'failed'
 * 4. All stage dependencies must be 'completed'
 * 5. Prior outputs must not duplicate
 * 6. Reset Task & Stage to 'pending'
 * 7. Set Workflow back to 'running'
 * 8. Resume execution from recovered stage
 */
export function recoverWorkflow(workflowId: string, stageId?: string): WorkflowRecord {
  runImmediateTransaction((db) => {
    const wf = db.prepare('SELECT * FROM workflows WHERE id = ?').get(workflowId) as WorkflowRecord | undefined;
    if (!wf) {
      throw new Error(`Workflow "${workflowId}" tidak ditemukan.`);
    }
    if (wf.status !== 'failed') {
      throw new Error(`Recovery hanya berlaku untuk workflow berstatus failed (status saat ini: ${wf.status}).`);
    }

    const stages = db
      .prepare('SELECT * FROM workflow_stages WHERE workflow_id = ? ORDER BY created_at ASC')
      .all(workflowId) as (Omit<WorkflowStageRecord, 'depends_on'> & { depends_on_json: string })[];

    const targetStage = stageId
      ? stages.find((s) => s.id === stageId)
      : stages.find((s) => s.status === 'failed');

    if (!targetStage) {
      throw new Error('Tidak ditemukan tahap berstatus failed untuk dipulihkan.');
    }
    if (targetStage.status !== 'failed') {
      throw new Error(`Tahap "${targetStage.title}" tidak berstatus failed.`);
    }

    if (targetStage.task_id) {
      const task = db.prepare('SELECT status FROM tasks WHERE id = ?').get(targetStage.task_id) as
        | { status: string }
        | undefined;
      if (!task || task.status !== 'failed') {
        throw new Error('Task terkait tahap yang gagal harus berstatus failed agar recovery valid.');
      }
    }

    const stageStatusMap = new Map(stages.map((s) => [s.id, s.status]));
    const deps = safeParseArray(targetStage.depends_on_json);
    const unmetDep = deps.find((depId) => stageStatusMap.get(depId) !== 'completed');
    if (unmetDep) {
      throw new Error(`Dependensi "${unmetDep}" belum selesai (completed). Recovery tidak dapat dilanjutkan.`);
    }

    const now = nowIso();
    // Prevent duplicate outputs for the recovered stage
    db.prepare('DELETE FROM workflow_stage_outputs WHERE stage_id = ?').run(targetStage.id);

    db.prepare(`
      UPDATE workflow_stages
      SET status = 'pending', execution_status = NULL, error_message = NULL, started_at = NULL, completed_at = NULL, updated_at = ?
      WHERE id = ?
    `).run(now, targetStage.id);

    if (targetStage.task_id) {
      db.prepare("UPDATE tasks SET status = 'pending', updated_at = ? WHERE id = ?").run(now, targetStage.task_id);
    }

    db.prepare("UPDATE workflows SET status = 'running', error_message = NULL, current_stage = ?, updated_at = ? WHERE id = ?").run(
      targetStage.id,
      now,
      workflowId
    );

    logActivity({
      eventType: 'workflow_recovered',
      title: 'Workflow Dipulihkan',
      description: `Tahap "${targetStage.title}" pada workflow "${wf.title}" dikembalikan ke pending dan dilanjutkan.`,
      agentId: targetStage.agent_id,
      taskId: targetStage.task_id,
      metadata: { workflowId, stageId: targetStage.id },
    });
  });

  cancelledWorkflows.delete(workflowId);
  void runWorkflowLoop(workflowId);
  return getWorkflowDetail(workflowId)!;
}

export function getWorkflowDetail(workflowId: string): WorkflowRecord | null {
  const db = getDb();
  const wf = db.prepare('SELECT * FROM workflows WHERE id = ?').get(workflowId) as WorkflowRecord | undefined;
  if (!wf) return null;

  const stageRows = db
    .prepare(`
      SELECT s.*, a.name as agent_name, a.role as agent_role
      FROM workflow_stages s
      LEFT JOIN agents a ON a.id = s.agent_id
      WHERE s.workflow_id = ?
      ORDER BY s.created_at ASC, s.id ASC
    `)
    .all(workflowId) as (Omit<WorkflowStageRecord, 'depends_on' | 'outputs'> & { depends_on_json: string })[];

  const outputRows = db
    .prepare(`
      SELECT o.*, a.name as agent_name, e.status as execution_status
      FROM workflow_stage_outputs o
      LEFT JOIN agents a ON a.id = o.agent_id
      LEFT JOIN task_executions e ON e.id = o.execution_id
      WHERE o.workflow_id = ?
      ORDER BY o.created_at ASC
    `)
    .all(workflowId) as any[];

  const outputsByStage = new Map<string, any[]>();
  for (const out of outputRows) {
    const arr = outputsByStage.get(out.stage_id) || [];
    arr.push(out);
    outputsByStage.set(out.stage_id, arr);
  }

  const stages: WorkflowStageRecord[] = stageRows.map((s) => ({
    ...s,
    depends_on: safeParseArray(s.depends_on_json),
    outputs: outputsByStage.get(s.id) || [],
  }));

  return {
    ...wf,
    stages,
    stage_summary: {
      total: stages.length,
      completed: stages.filter((s) => s.status === 'completed').length,
      running: stages.filter((s) => s.status === 'running').length,
      failed: stages.filter((s) => s.status === 'failed').length,
      pending: stages.filter((s) => s.status === 'pending').length,
      skipped: stages.filter((s) => s.status === 'skipped').length,
    },
  };
}

function safeParseArray(raw: string | null | undefined): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}
