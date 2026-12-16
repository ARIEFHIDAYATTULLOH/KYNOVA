import crypto from 'crypto';
import { Router, type Response } from 'express';
import {
  createUserAccount,
  getSetupStatus,
  loginUser,
  requireAdmin,
  requireAuth,
  revokeSessionById,
  setupInitialAdmin,
  type AuthenticatedRequest,
} from '../auth/authService.ts';
import {
  getDatabaseHealth,
  getDb,
  getSettingsMap,
  logActivity,
  nowIso,
  runImmediateTransaction,
} from '../db/database.ts';
import { cancelExecution, executeTask, recoverStaleExecutions } from '../ai/executionEngine.ts';
import { isGeminiApiKeyConfigured } from '../ai/geminiAdapter.ts';
import {
  cancelWorkflow,
  createWorkflow,
  getWorkflowDetail,
  planWorkflow,
  recoverWorkflow,
  startWorkflowAsync,
} from '../ai/workflowOrchestrator.ts';
import type { AgentConfig, AgentRecord, DashboardStatistics, UserRole } from '../../src/types/kynova.ts';

export const apiRouter = Router();

function sendError(res: Response, status: number, err: unknown) {
  const message = err instanceof Error ? err.message : String(err);
  res.status(status).json({ error: message });
}

// ============================================================================
// AUTHENTICATION ROUTES
// ============================================================================

apiRouter.get('/auth/setup-status', (_req, res) => {
  try {
    res.json(getSetupStatus());
  } catch (err) {
    sendError(res, 500, err);
  }
});

apiRouter.post('/auth/setup', (req, res) => {
  try {
    const { username, password } = req.body ?? {};
    if (typeof username !== 'string' || typeof password !== 'string') {
      res.status(400).json({ error: 'Username dan password wajib diisi.' });
      return;
    }
    const result = setupInitialAdmin(username, password);
    res.status(201).json(result);
  } catch (err) {
    sendError(res, 400, err);
  }
});

apiRouter.post('/auth/login', (req, res) => {
  try {
    const { username, password } = req.body ?? {};
    if (typeof username !== 'string' || typeof password !== 'string') {
      res.status(400).json({ error: 'Username dan password wajib diisi.' });
      return;
    }
    const result = loginUser(username, password);
    res.json(result);
  } catch (err) {
    sendError(res, 401, err);
  }
});

apiRouter.post('/auth/logout', requireAuth, (req: AuthenticatedRequest, res) => {
  try {
    if (req.sessionId) {
      revokeSessionById(req.sessionId);
    }
    res.json({ ok: true });
  } catch (err) {
    sendError(res, 500, err);
  }
});

apiRouter.get('/auth/session', requireAuth, (req: AuthenticatedRequest, res) => {
  res.json({ user: req.user, sessionId: req.sessionId });
});

apiRouter.get('/auth/sessions', requireAuth, (req: AuthenticatedRequest, res) => {
  try {
    const db = getDb();
    const isAdmin = req.user?.role === 'admin';
    const rows = isAdmin
      ? db
          .prepare(`
            SELECT s.id, s.user_id, u.username, u.role, s.expires_at, s.revoked_at, s.created_at, s.last_seen_at
            FROM user_sessions s
            INNER JOIN users u ON u.id = s.user_id
            ORDER BY s.created_at DESC
            LIMIT 40
          `)
          .all()
      : db
          .prepare(`
            SELECT s.id, s.user_id, u.username, u.role, s.expires_at, s.revoked_at, s.created_at, s.last_seen_at
            FROM user_sessions s
            INNER JOIN users u ON u.id = s.user_id
            WHERE s.user_id = ?
            ORDER BY s.created_at DESC
            LIMIT 20
          `)
          .all(req.user!.id);

    const formatted = (rows as any[]).map((r) => ({
      ...r,
      is_current: r.id === req.sessionId,
    }));
    res.json({ sessions: formatted });
  } catch (err) {
    sendError(res, 500, err);
  }
});

apiRouter.delete('/auth/sessions/:id', requireAuth, (req: AuthenticatedRequest, res) => {
  try {
    const db = getDb();
    const target = db
      .prepare('SELECT id, user_id FROM user_sessions WHERE id = ?')
      .get(req.params.id) as { id: string; user_id: string } | undefined;

    if (!target) {
      res.status(404).json({ error: 'Sesi tidak ditemukan.' });
      return;
    }

    if (req.user?.role !== 'admin' && target.user_id !== req.user?.id) {
      res.status(403).json({ error: 'Anda tidak memiliki izin untuk mencabut sesi pengguna lain.' });
      return;
    }

    revokeSessionById(target.id);
    res.json({ ok: true });
  } catch (err) {
    sendError(res, 500, err);
  }
});

// ============================================================================
// USER MANAGEMENT ROUTES (ADMIN ONLY)
// ============================================================================

apiRouter.get('/users', requireAuth, requireAdmin, (_req, res) => {
  try {
    const db = getDb();
    const users = db
      .prepare('SELECT id, username, role, is_active, last_login_at, created_at, updated_at FROM users ORDER BY created_at ASC')
      .all();
    res.json({ users });
  } catch (err) {
    sendError(res, 500, err);
  }
});

apiRouter.post('/users', requireAuth, requireAdmin, (req, res) => {
  try {
    const { username, password, role } = req.body ?? {};
    if (typeof username !== 'string' || typeof password !== 'string') {
      res.status(400).json({ error: 'Username dan password wajib diisi.' });
      return;
    }
    const user = createUserAccount({
      username,
      password,
      role: (role === 'admin' ? 'admin' : 'operator') as UserRole,
    });
    res.status(201).json({ user });
  } catch (err) {
    sendError(res, 400, err);
  }
});

apiRouter.patch('/users/:id', requireAuth, requireAdmin, (req: AuthenticatedRequest, res) => {
  try {
    const db = getDb();
    const targetId = req.params.id;
    const target = db.prepare('SELECT * FROM users WHERE id = ?').get(targetId) as any;
    if (!target) {
      res.status(404).json({ error: 'Pengguna tidak ditemukan.' });
      return;
    }

    const { is_active, role } = req.body ?? {};
    if (target.id === req.user?.id && is_active === 0) {
      res.status(400).json({ error: 'Anda tidak dapat menonaktifkan akun Administrator yang sedang digunakan.' });
      return;
    }

    const nextActive = typeof is_active === 'number' ? (is_active ? 1 : 0) : target.is_active;
    const nextRole = role === 'admin' || role === 'operator' ? role : target.role;
    const now = nowIso();

    db.prepare('UPDATE users SET is_active = ?, role = ?, updated_at = ? WHERE id = ?').run(
      nextActive,
      nextRole,
      now,
      targetId
    );

    if (nextActive === 0) {
      db.prepare('UPDATE user_sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL').run(now, targetId);
    }

    const updated = db
      .prepare('SELECT id, username, role, is_active, last_login_at, created_at, updated_at FROM users WHERE id = ?')
      .get(targetId);
    res.json({ user: updated });
  } catch (err) {
    sendError(res, 400, err);
  }
});

// ============================================================================
// DASHBOARD ROUTES
// ============================================================================

function computeStatistics(): DashboardStatistics {
  const db = getDb();
  const settings = getSettingsMap();

  const agentCounts = db
    .prepare('SELECT status, COUNT(*) as c FROM agents GROUP BY status')
    .all() as { status: string; c: number }[];
  const taskCounts = db
    .prepare('SELECT status, COUNT(*) as c FROM tasks GROUP BY status')
    .all() as { status: string; c: number }[];
  const wfCounts = db
    .prepare('SELECT status, COUNT(*) as c FROM workflows GROUP BY status')
    .all() as { status: string; c: number }[];
  const execCounts = db
    .prepare('SELECT status, COUNT(*) as c FROM task_executions GROUP BY status')
    .all() as { status: string; c: number }[];

  const mapCount = (rows: { status: string; c: number }[], key: string) =>
    rows.find((r) => r.status === key)?.c ?? 0;
  const sumCount = (rows: { status: string; c: number }[]) => rows.reduce((acc, r) => acc + r.c, 0);

  return {
    agents: {
      total: sumCount(agentCounts),
      ready: mapCount(agentCounts, 'ready'),
      standby: mapCount(agentCounts, 'standby'),
      paused: mapCount(agentCounts, 'paused'),
    },
    tasks: {
      total: sumCount(taskCounts),
      pending: mapCount(taskCounts, 'pending'),
      in_progress: mapCount(taskCounts, 'in_progress'),
      completed: mapCount(taskCounts, 'completed'),
      failed: mapCount(taskCounts, 'failed'),
      cancelled: mapCount(taskCounts, 'cancelled'),
    },
    workflows: {
      total: sumCount(wfCounts),
      draft: mapCount(wfCounts, 'draft'),
      planned: mapCount(wfCounts, 'planned'),
      running: mapCount(wfCounts, 'running'),
      waiting_approval: mapCount(wfCounts, 'waiting_approval'),
      completed: mapCount(wfCounts, 'completed'),
      failed: mapCount(wfCounts, 'failed'),
      cancelled: mapCount(wfCounts, 'cancelled'),
    },
    executions: {
      total: sumCount(execCounts),
      running: mapCount(execCounts, 'running'),
      completed: mapCount(execCounts, 'completed'),
      simulated: mapCount(execCounts, 'simulated'),
      failed: mapCount(execCounts, 'failed'),
      cancelled: mapCount(execCounts, 'cancelled'),
    },
    providerStatus: {
      activeProvider: settings.default_provider === 'simulation' ? 'simulation' : 'gemini',
      defaultModel: settings.default_model || 'gemini-4-hydrogen',
      geminiKeyConfigured: isGeminiApiKeyConfigured(),
    },
    databaseHealth: getDatabaseHealth(),
  };
}

apiRouter.get('/dashboard/statistics', requireAuth, (_req, res) => {
  try {
    res.json(computeStatistics());
  } catch (err) {
    sendError(res, 500, err);
  }
});

apiRouter.get('/dashboard', requireAuth, (_req, res) => {
  try {
    const db = getDb();
    const statistics = computeStatistics();
    const agents = listAgentsWithCounts();

    const recentWorkflowIds = (
      db.prepare('SELECT id FROM workflows ORDER BY updated_at DESC LIMIT 6').all() as { id: string }[]
    ).map((r) => r.id);
    const recentWorkflows = recentWorkflowIds.map((id) => getWorkflowDetail(id)).filter(Boolean);

    const recentActivities = db
      .prepare(`
        SELECT act.*, a.name as agent_name
        FROM activities act
        LEFT JOIN agents a ON a.id = act.agent_id
        ORDER BY act.created_at DESC, act.id DESC
        LIMIT 14
      `)
      .all();

    res.json({
      statistics,
      agents,
      recentWorkflows,
      recentActivities,
    });
  } catch (err) {
    sendError(res, 500, err);
  }
});

// ============================================================================
// AGENT MANAGEMENT ROUTES
// ============================================================================

function listAgentsWithCounts(): AgentRecord[] {
  const db = getDb();
  const rows = db.prepare('SELECT * FROM agents ORDER BY created_at ASC').all() as any[];

  const taskAgg = db
    .prepare('SELECT assigned_agent_id, status, COUNT(*) as c FROM tasks GROUP BY assigned_agent_id, status')
    .all() as { assigned_agent_id: string; status: string; c: number }[];

  const execAgg = db
    .prepare('SELECT agent_id, COUNT(*) as c FROM task_executions GROUP BY agent_id')
    .all() as { agent_id: string; c: number }[];

  const execMap = new Map(execAgg.map((e) => [e.agent_id, e.c]));

  return rows.map((row) => {
    const agentTasks = taskAgg.filter((t) => t.assigned_agent_id === row.id);
    const countOf = (st: string) => agentTasks.find((t) => t.status === st)?.c ?? 0;
    let parsedConfig: AgentConfig;
    try {
      parsedConfig = JSON.parse(row.config_json);
    } catch {
      parsedConfig = {} as AgentConfig;
    }

    return {
      ...row,
      config: parsedConfig,
      task_counts: {
        total: agentTasks.reduce((s, r) => s + r.c, 0),
        pending: countOf('pending'),
        in_progress: countOf('in_progress'),
        completed: countOf('completed'),
        failed: countOf('failed'),
      },
      execution_count: execMap.get(row.id) ?? 0,
    };
  });
}

apiRouter.get('/agents', requireAuth, (_req, res) => {
  try {
    res.json({ agents: listAgentsWithCounts() });
  } catch (err) {
    sendError(res, 500, err);
  }
});

apiRouter.get('/agents/:id', requireAuth, (req, res) => {
  try {
    const db = getDb();
    const agent = listAgentsWithCounts().find((a) => a.id === req.params.id);
    if (!agent) {
      res.status(404).json({ error: 'Agent tidak ditemukan.' });
      return;
    }

    const recentTasks = db
      .prepare('SELECT * FROM tasks WHERE assigned_agent_id = ? ORDER BY updated_at DESC LIMIT 15')
      .all(agent.id);
    const recentExecutions = db
      .prepare('SELECT * FROM task_executions WHERE agent_id = ? ORDER BY created_at DESC LIMIT 15')
      .all(agent.id);
    const recentActivities = db
      .prepare('SELECT * FROM activities WHERE agent_id = ? ORDER BY created_at DESC LIMIT 15')
      .all(agent.id);

    res.json({ agent, recentTasks, recentExecutions, recentActivities });
  } catch (err) {
    sendError(res, 500, err);
  }
});

apiRouter.patch('/agents/:id', requireAuth, requireAdmin, (req, res) => {
  try {
    const db = getDb();
    const agent = db.prepare('SELECT * FROM agents WHERE id = ?').get(req.params.id) as any;
    if (!agent) {
      res.status(404).json({ error: 'Agent tidak ditemukan.' });
      return;
    }

    const { name, role, description, status, config } = req.body ?? {};
    const validStatuses = new Set(['ready', 'standby', 'paused']);
    const nextStatus = status && validStatuses.has(status) ? status : agent.status;

    let nextConfigJson = agent.config_json;
    if (config && typeof config === 'object') {
      const existingConfig = JSON.parse(agent.config_json);
      const merged: AgentConfig = {
        ...existingConfig,
        ...config,
        executionLimits: {
          ...existingConfig.executionLimits,
          ...(config.executionLimits || {}),
        },
      };
      if (!merged.systemPrompt || typeof merged.systemPrompt !== 'string' || merged.systemPrompt.trim().length < 10) {
        res.status(400).json({ error: 'System prompt Agent minimal 10 karakter.' });
        return;
      }
      nextConfigJson = JSON.stringify(merged);
    }

    const now = nowIso();
    db.prepare(`
      UPDATE agents
      SET name = ?, role = ?, description = ?, status = ?, config_json = ?, updated_at = ?
      WHERE id = ?
    `).run(
      typeof name === 'string' && name.trim() ? name.trim() : agent.name,
      typeof role === 'string' && role.trim() ? role.trim() : agent.role,
      typeof description === 'string' && description.trim() ? description.trim() : agent.description,
      nextStatus,
      nextConfigJson,
      now,
      agent.id
    );

    logActivity({
      eventType: 'agent_updated',
      title: `Konfigurasi Agent Diperbarui — ${agent.name}`,
      description: `Status dan/atau konfigurasi runtime prompt untuk ${agent.name} diperbarui.`,
      agentId: agent.id,
      metadata: { status: nextStatus },
    });

    const updated = listAgentsWithCounts().find((a) => a.id === agent.id);
    res.json({ agent: updated });
  } catch (err) {
    sendError(res, 400, err);
  }
});

apiRouter.post('/agents/:id/activate', requireAuth, requireAdmin, (req, res) => {
  updateAgentStatus(req.params.id, 'ready', 'agent_activated', 'Diaktifkan (Ready)', res);
});

apiRouter.post('/agents/:id/standby', requireAuth, requireAdmin, (req, res) => {
  updateAgentStatus(req.params.id, 'standby', 'agent_standby', 'Diubah ke Standby', res);
});

apiRouter.post('/agents/:id/pause', requireAuth, requireAdmin, (req, res) => {
  updateAgentStatus(req.params.id, 'paused', 'agent_paused', 'Dijeda (Paused)', res);
});

function updateAgentStatus(agentId: string, status: 'ready' | 'standby' | 'paused', eventType: string, label: string, res: Response) {
  try {
    const db = getDb();
    const agent = db.prepare('SELECT id, name FROM agents WHERE id = ?').get(agentId) as
      | { id: string; name: string }
      | undefined;
    if (!agent) {
      res.status(404).json({ error: 'Agent tidak ditemukan.' });
      return;
    }

    db.prepare('UPDATE agents SET status = ?, updated_at = ? WHERE id = ?').run(status, nowIso(), agentId);
    logActivity({
      eventType,
      title: `${agent.name} ${label}`,
      description: `Status runtime ${agent.name} diubah menjadi "${status}".`,
      agentId,
      metadata: { status },
    });

    const updated = listAgentsWithCounts().find((a) => a.id === agentId);
    res.json({ agent: updated });
  } catch (err) {
    sendError(res, 500, err);
  }
}

// ============================================================================
// TASK MANAGEMENT ROUTES
// ============================================================================

apiRouter.get('/tasks', requireAuth, (req, res) => {
  try {
    const db = getDb();
    const { status, agent_id, priority } = req.query;
    const conditions: string[] = [];
    const params: unknown[] = [];

    if (typeof status === 'string' && status && status !== 'all') {
      conditions.push('t.status = ?');
      params.push(status);
    }
    if (typeof agent_id === 'string' && agent_id && agent_id !== 'all') {
      conditions.push('t.assigned_agent_id = ?');
      params.push(agent_id);
    }
    if (typeof priority === 'string' && priority && priority !== 'all') {
      conditions.push('t.priority = ?');
      params.push(priority);
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const tasks = db
      .prepare(`
        SELECT
          t.*,
          a.name as agent_name,
          a.role as agent_role,
          (SELECT e.id FROM task_executions e WHERE e.task_id = t.id ORDER BY e.created_at DESC LIMIT 1) as latest_execution_id,
          (SELECT e.status FROM task_executions e WHERE e.task_id = t.id ORDER BY e.created_at DESC LIMIT 1) as latest_execution_status
        FROM tasks t
        LEFT JOIN agents a ON a.id = t.assigned_agent_id
        ${whereClause}
        ORDER BY t.created_at DESC
        LIMIT 200
      `)
      .all(...params);

    res.json({ tasks });
  } catch (err) {
    sendError(res, 500, err);
  }
});

apiRouter.post('/tasks', requireAuth, (req, res) => {
  try {
    const db = getDb();
    const { title, description, assigned_agent_id, priority, project_name, due_at } = req.body ?? {};

    if (typeof title !== 'string' || title.trim().length < 3) {
      res.status(400).json({ error: 'Judul tugas minimal 3 karakter.' });
      return;
    }
    if (typeof description !== 'string' || description.trim().length < 5) {
      res.status(400).json({ error: 'Deskripsi tugas minimal 5 karakter.' });
      return;
    }

    const agent = db
      .prepare('SELECT id, name, status FROM agents WHERE id = ?')
      .get(assigned_agent_id) as { id: string; name: string; status: string } | undefined;

    if (!agent) {
      res.status(400).json({ error: 'Agent yang ditugaskan tidak valid.' });
      return;
    }
    if (agent.status === 'paused') {
      res.status(400).json({ error: `Agent "${agent.name}" sedang Paused dan tidak dapat menerima tugas baru.` });
      return;
    }

    const validPriorities = new Set(['low', 'medium', 'high']);
    const safePriority = validPriorities.has(priority) ? priority : 'medium';
    const taskId = `tsk_${crypto.randomUUID().slice(0, 10)}`;
    const now = nowIso();

    db.prepare(`
      INSERT INTO tasks (id, title, description, assigned_agent_id, status, priority, project_name, due_at, created_at, updated_at)
      VALUES (?, ?, ?, ?, 'pending', ?, ?, ?, ?, ?)
    `).run(
      taskId,
      title.trim(),
      description.trim(),
      agent.id,
      safePriority,
      typeof project_name === 'string' && project_name.trim() ? project_name.trim() : null,
      typeof due_at === 'string' && due_at.trim() ? due_at.trim() : null,
      now,
      now
    );

    logActivity({
      eventType: 'task_created',
      title: 'Task Baru Dibuat',
      description: `Tugas "${title.trim()}" ditugaskan kepada ${agent.name} (prioritas ${safePriority}).`,
      agentId: agent.id,
      taskId,
      metadata: { priority: safePriority },
    });

    const created = db
      .prepare('SELECT t.*, a.name as agent_name, a.role as agent_role FROM tasks t LEFT JOIN agents a ON a.id = t.assigned_agent_id WHERE t.id = ?')
      .get(taskId);

    res.status(201).json({ task: created });
  } catch (err) {
    sendError(res, 400, err);
  }
});

apiRouter.get('/tasks/:id', requireAuth, (req, res) => {
  try {
    const db = getDb();
    const task = db
      .prepare('SELECT t.*, a.name as agent_name, a.role as agent_role FROM tasks t LEFT JOIN agents a ON a.id = t.assigned_agent_id WHERE t.id = ?')
      .get(req.params.id);
    if (!task) {
      res.status(404).json({ error: 'Task tidak ditemukan.' });
      return;
    }
    const executions = db
      .prepare('SELECT * FROM task_executions WHERE task_id = ? ORDER BY created_at DESC')
      .all(req.params.id);
    res.json({ task, executions });
  } catch (err) {
    sendError(res, 500, err);
  }
});

apiRouter.patch('/tasks/:id', requireAuth, (req, res) => {
  try {
    const db = getDb();
    const existing = db.prepare('SELECT * FROM tasks WHERE id = ?').get(req.params.id) as any;
    if (!existing) {
      res.status(404).json({ error: 'Task tidak ditemukan.' });
      return;
    }

    const { title, description, assigned_agent_id, priority, project_name, due_at } = req.body ?? {};
    let nextAgentId = existing.assigned_agent_id;

    if (typeof assigned_agent_id === 'string' && assigned_agent_id !== existing.assigned_agent_id) {
      const agent = db.prepare('SELECT id, name, status FROM agents WHERE id = ?').get(assigned_agent_id) as
        | { id: string; name: string; status: string }
        | undefined;
      if (!agent) {
        res.status(400).json({ error: 'Agent tujuan tidak ditemukan.' });
        return;
      }
      if (agent.status === 'paused') {
        res.status(400).json({ error: `Agent "${agent.name}" sedang Paused.` });
        return;
      }
      nextAgentId = agent.id;
    }

    const validPriorities = new Set(['low', 'medium', 'high']);
    const nextPriority = validPriorities.has(priority) ? priority : existing.priority;

    db.prepare(`
      UPDATE tasks
      SET title = ?, description = ?, assigned_agent_id = ?, priority = ?, project_name = ?, due_at = ?, updated_at = ?
      WHERE id = ?
    `).run(
      typeof title === 'string' && title.trim() ? title.trim() : existing.title,
      typeof description === 'string' && description.trim() ? description.trim() : existing.description,
      nextAgentId,
      nextPriority,
      project_name !== undefined ? project_name : existing.project_name,
      due_at !== undefined ? due_at : existing.due_at,
      nowIso(),
      existing.id
    );

    const updated = db
      .prepare('SELECT t.*, a.name as agent_name, a.role as agent_role FROM tasks t LEFT JOIN agents a ON a.id = t.assigned_agent_id WHERE t.id = ?')
      .get(existing.id);

    res.json({ task: updated });
  } catch (err) {
    sendError(res, 400, err);
  }
});

apiRouter.post('/tasks/:id/execute', requireAuth, async (req, res) => {
  try {
    const providerOverride =
      req.body?.provider === 'simulation' || req.body?.provider === 'gemini' ? req.body.provider : undefined;
    const result = await executeTask({
      taskId: req.params.id,
      providerOverride,
      expectJson: true,
    });
    res.json({ execution: result });
  } catch (err) {
    sendError(res, 400, err);
  }
});

apiRouter.post('/tasks/:id/cancel', requireAuth, (req, res) => {
  try {
    const db = getDb();
    const task = db.prepare('SELECT * FROM tasks WHERE id = ?').get(req.params.id) as any;
    if (!task) {
      res.status(404).json({ error: 'Task tidak ditemukan.' });
      return;
    }

    const runningExec = db
      .prepare("SELECT id FROM task_executions WHERE task_id = ? AND status = 'running'")
      .get(task.id) as { id: string } | undefined;

    if (runningExec) {
      cancelExecution(runningExec.id, req.body?.reason || 'Task dibatalkan oleh pengguna');
    } else {
      db.prepare("UPDATE tasks SET status = 'cancelled', updated_at = ? WHERE id = ?").run(nowIso(), task.id);
      logActivity({
        eventType: 'task_cancelled',
        title: 'Task Dibatalkan',
        description: `Tugas "${task.title}" dibatalkan oleh operator.`,
        agentId: task.assigned_agent_id,
        taskId: task.id,
      });
    }

    res.json({ ok: true });
  } catch (err) {
    sendError(res, 400, err);
  }
});

// ============================================================================
// WORKFLOW MANAGEMENT & ORCHESTRATION ROUTES
// ============================================================================

apiRouter.get('/workflows', requireAuth, (_req, res) => {
  try {
    const db = getDb();
    const ids = (db.prepare('SELECT id FROM workflows ORDER BY created_at DESC LIMIT 60').all() as { id: string }[]).map(
      (r) => r.id
    );
    const workflows = ids.map((id) => getWorkflowDetail(id)).filter(Boolean);
    res.json({ workflows });
  } catch (err) {
    sendError(res, 500, err);
  }
});

apiRouter.post('/workflows', requireAuth, async (req, res) => {
  try {
    const { title, instruction, productionType, targetPlatform, assetCount, executionMode, autoPlanAndStart } =
      req.body ?? {};
    let workflow = createWorkflow({
      title,
      instruction,
      productionType,
      targetPlatform,
      assetCount,
      executionMode,
    });

    if (autoPlanAndStart) {
      workflow = await planWorkflow(workflow.id);
      workflow = startWorkflowAsync(workflow.id);
    }

    res.status(201).json({ workflow });
  } catch (err) {
    sendError(res, 400, err);
  }
});

apiRouter.get('/workflows/:id', requireAuth, (req, res) => {
  try {
    const workflow = getWorkflowDetail(req.params.id);
    if (!workflow) {
      res.status(404).json({ error: 'Workflow tidak ditemukan.' });
      return;
    }
    res.json({ workflow });
  } catch (err) {
    sendError(res, 500, err);
  }
});

apiRouter.post('/workflows/:id/plan', requireAuth, async (req, res) => {
  try {
    const workflow = await planWorkflow(req.params.id);
    res.json({ workflow });
  } catch (err) {
    sendError(res, 400, err);
  }
});

apiRouter.post('/workflows/:id/start', requireAuth, (req, res) => {
  try {
    const workflow = startWorkflowAsync(req.params.id);
    res.json({ workflow });
  } catch (err) {
    sendError(res, 400, err);
  }
});

apiRouter.post('/workflows/:id/cancel', requireAuth, (req, res) => {
  try {
    const workflow = cancelWorkflow(req.params.id, req.body?.reason || 'Dibatalkan oleh operator');
    res.json({ workflow });
  } catch (err) {
    sendError(res, 400, err);
  }
});

apiRouter.post('/workflows/:id/recover', requireAuth, (req, res) => {
  try {
    const workflow = recoverWorkflow(req.params.id, req.body?.stageId);
    res.json({ workflow });
  } catch (err) {
    sendError(res, 400, err);
  }
});

// ============================================================================
// EXECUTION ENGINE ROUTES
// ============================================================================

apiRouter.get('/executions', requireAuth, (req, res) => {
  try {
    const db = getDb();
    const { status, agent_id } = req.query;
    const conditions: string[] = [];
    const params: unknown[] = [];

    if (typeof status === 'string' && status && status !== 'all') {
      conditions.push('e.status = ?');
      params.push(status);
    }
    if (typeof agent_id === 'string' && agent_id && agent_id !== 'all') {
      conditions.push('e.agent_id = ?');
      params.push(agent_id);
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const executions = db
      .prepare(`
        SELECT
          e.*,
          t.title as task_title,
          a.name as agent_name,
          (SELECT COUNT(*) FROM execution_attempts att WHERE att.execution_id = e.id) as attempt_count
        FROM task_executions e
        LEFT JOIN tasks t ON t.id = e.task_id
        LEFT JOIN agents a ON a.id = e.agent_id
        ${whereClause}
        ORDER BY e.created_at DESC
        LIMIT 150
      `)
      .all(...params);

    res.json({ executions });
  } catch (err) {
    sendError(res, 500, err);
  }
});

apiRouter.get('/executions/:id', requireAuth, (req, res) => {
  try {
    const db = getDb();
    const execution = db
      .prepare(`
        SELECT e.*, t.title as task_title, a.name as agent_name
        FROM task_executions e
        LEFT JOIN tasks t ON t.id = e.task_id
        LEFT JOIN agents a ON a.id = e.agent_id
        WHERE e.id = ?
      `)
      .get(req.params.id);

    if (!execution) {
      res.status(404).json({ error: 'Execution tidak ditemukan.' });
      return;
    }

    const attempts = db
      .prepare('SELECT * FROM execution_attempts WHERE execution_id = ? ORDER BY attempt_number ASC')
      .all(req.params.id);
    const cancellation =
      db.prepare('SELECT * FROM execution_cancellations WHERE execution_id = ?').get(req.params.id) || null;

    res.json({ execution: { ...(execution as object), attempts, cancellation } });
  } catch (err) {
    sendError(res, 500, err);
  }
});

apiRouter.post('/executions/:id/retry', requireAuth, async (req, res) => {
  try {
    const db = getDb();
    const exec = db
      .prepare('SELECT id, task_id, provider, status FROM task_executions WHERE id = ?')
      .get(req.params.id) as { id: string; task_id: string; provider: string; status: string } | undefined;

    if (!exec) {
      res.status(404).json({ error: 'Execution tidak ditemukan.' });
      return;
    }

    const providerOverride =
      req.body?.provider === 'simulation' || req.body?.provider === 'gemini'
        ? req.body.provider
        : exec.provider === 'simulation'
          ? 'simulation'
          : 'gemini';

    const result = await executeTask({
      taskId: exec.task_id,
      providerOverride,
      expectJson: true,
    });
    res.json({ execution: result });
  } catch (err) {
    sendError(res, 400, err);
  }
});

apiRouter.post('/executions/:id/cancel', requireAuth, (req, res) => {
  try {
    cancelExecution(req.params.id, req.body?.reason || 'Dibatalkan oleh operator');
    res.json({ ok: true });
  } catch (err) {
    sendError(res, 400, err);
  }
});

apiRouter.post('/executions/recover-stale', requireAuth, requireAdmin, (req, res) => {
  try {
    const force = Boolean(req.body?.force);
    const result = recoverStaleExecutions(force);
    res.json(result);
  } catch (err) {
    sendError(res, 500, err);
  }
});

// ============================================================================
// ACTIVITY LOG ROUTES
// ============================================================================

apiRouter.get('/activities', requireAuth, (req, res) => {
  try {
    const db = getDb();
    const { agent_id, event_type, q } = req.query;
    const conditions: string[] = [];
    const params: unknown[] = [];

    if (typeof agent_id === 'string' && agent_id && agent_id !== 'all') {
      conditions.push('act.agent_id = ?');
      params.push(agent_id);
    }
    if (typeof event_type === 'string' && event_type && event_type !== 'all') {
      conditions.push('act.event_type = ?');
      params.push(event_type);
    }
    if (typeof q === 'string' && q.trim()) {
      conditions.push('(act.title LIKE ? OR act.description LIKE ?)');
      const term = `%${q.trim()}%`;
      params.push(term, term);
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const activities = db
      .prepare(`
        SELECT act.*, a.name as agent_name
        FROM activities act
        LEFT JOIN agents a ON a.id = act.agent_id
        ${whereClause}
        ORDER BY act.created_at DESC, act.id DESC
        LIMIT 250
      `)
      .all(...params);

    res.json({ activities });
  } catch (err) {
    sendError(res, 500, err);
  }
});

// ============================================================================
// SYSTEM SETTINGS ROUTES
// ============================================================================

const EDITABLE_SETTING_KEYS = new Set([
  'workspace_name',
  'workspace_mode',
  'production_target',
  'default_provider',
  'default_model',
  'execution_max_attempts',
  'execution_timeout_ms',
  'execution_retry_base_delay_ms',
  'execution_retry_enabled',
  'execution_recovery_enabled',
  'execution_recovery_grace_ms',
]);

apiRouter.get('/settings', requireAuth, (_req, res) => {
  try {
    res.json({
      settings: getSettingsMap(),
      providerStatus: {
        geminiKeyConfigured: isGeminiApiKeyConfigured(),
        supportedGeminiModels: ['gemini-4-hydrogen', 'gemini-3.5-flash-lite'],
      },
      databaseHealth: getDatabaseHealth(),
    });
  } catch (err) {
    sendError(res, 500, err);
  }
});

apiRouter.patch('/settings', requireAuth, requireAdmin, (req, res) => {
  try {
    const updates = req.body?.settings ?? req.body ?? {};
    if (!updates || typeof updates !== 'object') {
      res.status(400).json({ error: 'Payload pengaturan tidak valid.' });
      return;
    }

    runImmediateTransaction((db) => {
      const now = nowIso();
      const upsert = db.prepare(`
        INSERT INTO settings (key, value, updated_at)
        VALUES (?, ?, ?)
        ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
      `);

      for (const [key, rawValue] of Object.entries(updates)) {
        if (!EDITABLE_SETTING_KEYS.has(key)) continue;
        const val = String(rawValue).trim();
        if (key === 'default_provider' && val !== 'gemini' && val !== 'simulation') {
          throw new Error('default_provider harus "gemini" atau "simulation".');
        }
        if (key === 'default_model' && val !== 'gemini-4-hydrogen' && val !== 'gemini-3.5-flash-lite') {
          throw new Error('Model tidak valid. Pilih gemini-4-hydrogen atau gemini-3.5-flash-lite.');
        }
        upsert.run(key, val, now);
      }

      logActivity({
        eventType: 'settings_updated',
        title: 'Pengaturan Sistem Diperbarui',
        description: 'Administrator menyimpan konfigurasi workspace, provider, dan kebijakan reliability.',
        metadata: { keys: Object.keys(updates).filter((k) => EDITABLE_SETTING_KEYS.has(k)) },
      });
    });

    res.json({
      settings: getSettingsMap(),
      providerStatus: {
        geminiKeyConfigured: isGeminiApiKeyConfigured(),
        supportedGeminiModels: ['gemini-4-hydrogen', 'gemini-3.5-flash-lite'],
      },
      databaseHealth: getDatabaseHealth(),
    });
  } catch (err) {
    sendError(res, 400, err);
  }
});
