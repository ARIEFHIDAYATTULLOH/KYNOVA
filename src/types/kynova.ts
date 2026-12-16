export type AgentStatus = 'ready' | 'standby' | 'paused';

export type TaskStatus = 'pending' | 'in_progress' | 'completed' | 'failed' | 'cancelled';
export type TaskPriority = 'low' | 'medium' | 'high';

export type ExecutionStatus = 'running' | 'completed' | 'simulated' | 'failed' | 'cancelled';

export type WorkflowStatus =
  | 'draft'
  | 'planned'
  | 'running'
  | 'waiting_approval'
  | 'completed'
  | 'failed'
  | 'cancelled';

export type StageStatus = 'pending' | 'running' | 'completed' | 'failed' | 'skipped';

export type UserRole = 'admin' | 'operator';

export interface AgentConfig {
  systemPrompt: string;
  role: string;
  objective: string;
  instructions: string[];
  modelPreference: string;
  providerPreference: 'gemini' | 'simulation';
  outputFormat: 'json' | 'structured_report' | 'metadata' | 'production_spec';
  executionLimits: {
    maxAttempts: number;
    timeoutMs: number;
  };
  capabilities: string[];
  toolPermissions: string[];
  externalToolBridge?: string | null;
}

export interface AgentRecord {
  id: string;
  name: string;
  role: string;
  description: string;
  status: AgentStatus;
  config_json: string;
  config: AgentConfig;
  created_at: string;
  updated_at: string;
  task_counts?: {
    total: number;
    pending: number;
    in_progress: number;
    completed: number;
    failed: number;
  };
  execution_count?: number;
}

export interface TaskRecord {
  id: string;
  title: string;
  description: string;
  assigned_agent_id: string;
  agent_name?: string;
  agent_role?: string;
  status: TaskStatus;
  priority: TaskPriority;
  project_name: string | null;
  due_at: string | null;
  created_at: string;
  updated_at: string;
  latest_execution_id?: string | null;
  latest_execution_status?: ExecutionStatus | null;
}

export interface ExecutionAttemptRecord {
  id: string;
  execution_id: string;
  attempt_number: number;
  status: string;
  provider: string;
  model: string;
  response_id: string | null;
  usage_json: string | null;
  error_message: string | null;
  started_at: string;
  completed_at: string | null;
  created_at: string;
}

export interface ExecutionCancellationRecord {
  execution_id: string;
  reason: string;
  requested_at: string;
  acknowledged_at: string | null;
}

export interface TaskExecutionRecord {
  id: string;
  task_id: string;
  task_title?: string;
  agent_id: string;
  agent_name?: string;
  status: ExecutionStatus;
  provider: string;
  model: string;
  input_text: string;
  output_text: string | null;
  response_id: string | null;
  usage_json: string | null;
  error_message: string | null;
  started_at: string;
  completed_at: string | null;
  created_at: string;
  attempt_count?: number;
  attempts?: ExecutionAttemptRecord[];
  cancellation?: ExecutionCancellationRecord | null;
}

export interface WorkflowStageOutputRecord {
  id: string;
  workflow_id: string;
  stage_id: string;
  task_id: string | null;
  agent_id: string;
  agent_name?: string;
  execution_id: string | null;
  execution_status?: ExecutionStatus | null;
  provider: string;
  model: string;
  output_json: string;
  artifacts_json: string | null;
  created_at: string;
}

export interface WorkflowStageRecord {
  id: string;
  workflow_id: string;
  agent_id: string;
  agent_name?: string;
  agent_role?: string;
  title: string;
  depends_on_json: string;
  depends_on: string[];
  required: number;
  status: StageStatus;
  execution_status: string | null;
  task_id: string | null;
  error_message: string | null;
  started_at: string | null;
  completed_at: string | null;
  created_at: string;
  updated_at: string;
  outputs?: WorkflowStageOutputRecord[];
}

export interface WorkflowRecord {
  id: string;
  title: string;
  request_json: string;
  plan_json: string | null;
  status: WorkflowStatus;
  current_stage: string | null;
  error_message: string | null;
  created_at: string;
  updated_at: string;
  stages?: WorkflowStageRecord[];
  stage_summary?: {
    total: number;
    completed: number;
    running: number;
    failed: number;
    pending: number;
    skipped: number;
  };
}

export interface ActivityRecord {
  id: number;
  event_type: string;
  title: string;
  description: string;
  agent_id: string | null;
  agent_name?: string | null;
  task_id: string | null;
  metadata_json: string | null;
  created_at: string;
}

export interface SettingsMap {
  workspace_name: string;
  workspace_mode: string;
  production_target: string;
  default_provider: 'gemini' | 'simulation';
  default_model: string;
  execution_max_attempts: string;
  execution_timeout_ms: string;
  execution_retry_base_delay_ms: string;
  execution_retry_enabled: string;
  execution_recovery_enabled: string;
  execution_recovery_grace_ms: string;
  [key: string]: string;
}

export interface UserRecord {
  id: string;
  username: string;
  role: UserRole;
  is_active: number;
  last_login_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface UserSessionRecord {
  id: string;
  user_id: string;
  username?: string;
  role?: UserRole;
  expires_at: string;
  revoked_at: string | null;
  created_at: string;
  last_seen_at: string;
  is_current?: boolean;
}

export interface DashboardStatistics {
  agents: {
    total: number;
    ready: number;
    standby: number;
    paused: number;
  };
  tasks: {
    total: number;
    pending: number;
    in_progress: number;
    completed: number;
    failed: number;
    cancelled: number;
  };
  workflows: {
    total: number;
    draft: number;
    planned: number;
    running: number;
    waiting_approval: number;
    completed: number;
    failed: number;
    cancelled: number;
  };
  executions: {
    total: number;
    running: number;
    completed: number;
    simulated: number;
    failed: number;
    cancelled: number;
  };
  providerStatus: {
    activeProvider: 'gemini' | 'simulation';
    defaultModel: string;
    geminiKeyConfigured: boolean;
  };
  databaseHealth: {
    schemaVersion: number;
    walMode: string;
    foreignKeysEnabled: boolean;
    foreignKeyCheckOk: boolean;
    tableCount: number;
  };
}
