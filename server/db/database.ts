import Database from 'better-sqlite3';
import fs from 'fs';
import path from 'path';
import type { AgentConfig, SettingsMap } from '../../src/types/kynova.ts';

const DB_DIR = path.resolve(process.cwd(), 'database');
const DB_PATH = path.join(DB_DIR, 'kynova.db');

let dbInstance: Database.Database | null = null;

export function nowIso(): string {
  return new Date().toISOString();
}

export function getDb(): Database.Database {
  if (dbInstance) {
    return dbInstance;
  }

  fs.mkdirSync(DB_DIR, { recursive: true });
  const db = new Database(DB_PATH);

  // PRD Section 5.3 & 8: WAL mode, foreign keys enabled, busy timeout 30,000 ms
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 30000');

  dbInstance = db;
  runMigrations(db);
  seedInitialData(db);

  // PRD Section 8: Perform foreign_key_check after migration
  const fkViolations = db.pragma('foreign_key_check') as unknown[];
  if (fkViolations.length > 0) {
    throw new Error(`SQLite foreign_key_check failed with ${fkViolations.length} violation(s).`);
  }

  return db;
}

export function runImmediateTransaction<T>(fn: (db: Database.Database) => T): T {
  const db = getDb();
  const tx = db.transaction(() => fn(db));
  return tx.immediate();
}

function runMigrations(db: Database.Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      description TEXT NOT NULL,
      applied_at TEXT NOT NULL
    );
  `);

  const appliedVersions = new Set<number>(
    (db.prepare('SELECT version FROM schema_migrations').all() as { version: number }[]).map(
      (r) => r.version
    )
  );

  const migrations: { version: number; description: string; sql: string }[] = [
    {
      version: 1,
      description: 'Core 13 KYNOVA AI OFFICE tables and 24 performance indexes',
      sql: `
        CREATE TABLE IF NOT EXISTS agents (
          id TEXT PRIMARY KEY,
          name TEXT NOT NULL,
          role TEXT NOT NULL,
          description TEXT NOT NULL,
          status TEXT NOT NULL CHECK (status IN ('ready', 'standby', 'paused')),
          config_json TEXT NOT NULL,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS tasks (
          id TEXT PRIMARY KEY,
          title TEXT NOT NULL,
          description TEXT NOT NULL,
          assigned_agent_id TEXT NOT NULL,
          status TEXT NOT NULL CHECK (status IN ('pending', 'in_progress', 'completed', 'failed', 'cancelled')),
          priority TEXT NOT NULL CHECK (priority IN ('low', 'medium', 'high')),
          project_name TEXT,
          due_at TEXT,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          FOREIGN KEY (assigned_agent_id) REFERENCES agents(id)
        );

        CREATE TABLE IF NOT EXISTS activities (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          event_type TEXT NOT NULL,
          title TEXT NOT NULL,
          description TEXT NOT NULL,
          agent_id TEXT,
          task_id TEXT,
          metadata_json TEXT,
          created_at TEXT NOT NULL,
          FOREIGN KEY (agent_id) REFERENCES agents(id) ON DELETE SET NULL,
          FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE SET NULL
        );

        CREATE TABLE IF NOT EXISTS settings (
          key TEXT PRIMARY KEY,
          value TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS task_executions (
          id TEXT PRIMARY KEY,
          task_id TEXT NOT NULL,
          agent_id TEXT NOT NULL,
          status TEXT NOT NULL CHECK (status IN ('running', 'completed', 'simulated', 'failed', 'cancelled')),
          provider TEXT NOT NULL,
          model TEXT NOT NULL,
          input_text TEXT NOT NULL,
          output_text TEXT,
          response_id TEXT,
          usage_json TEXT,
          error_message TEXT,
          started_at TEXT NOT NULL,
          completed_at TEXT,
          created_at TEXT NOT NULL,
          FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE CASCADE,
          FOREIGN KEY (agent_id) REFERENCES agents(id)
        );

        CREATE TABLE IF NOT EXISTS execution_attempts (
          id TEXT PRIMARY KEY,
          execution_id TEXT NOT NULL,
          attempt_number INTEGER NOT NULL,
          status TEXT NOT NULL,
          provider TEXT NOT NULL,
          model TEXT NOT NULL,
          response_id TEXT,
          usage_json TEXT,
          error_message TEXT,
          started_at TEXT NOT NULL,
          completed_at TEXT,
          created_at TEXT NOT NULL,
          UNIQUE (execution_id, attempt_number),
          FOREIGN KEY (execution_id) REFERENCES task_executions(id) ON DELETE CASCADE
        );

        CREATE TABLE IF NOT EXISTS execution_cancellations (
          execution_id TEXT PRIMARY KEY,
          reason TEXT NOT NULL,
          requested_at TEXT NOT NULL,
          acknowledged_at TEXT,
          FOREIGN KEY (execution_id) REFERENCES task_executions(id) ON DELETE CASCADE
        );

        CREATE TABLE IF NOT EXISTS workflows (
          id TEXT PRIMARY KEY,
          title TEXT NOT NULL,
          request_json TEXT NOT NULL,
          plan_json TEXT,
          status TEXT NOT NULL CHECK (status IN ('draft', 'planned', 'running', 'waiting_approval', 'completed', 'failed', 'cancelled')),
          current_stage TEXT,
          error_message TEXT,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS workflow_stages (
          id TEXT PRIMARY KEY,
          workflow_id TEXT NOT NULL,
          agent_id TEXT NOT NULL,
          title TEXT NOT NULL,
          depends_on_json TEXT NOT NULL DEFAULT '[]',
          required INTEGER NOT NULL DEFAULT 1,
          status TEXT NOT NULL CHECK (status IN ('pending', 'running', 'completed', 'failed', 'skipped')),
          execution_status TEXT,
          task_id TEXT,
          error_message TEXT,
          started_at TEXT,
          completed_at TEXT,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          FOREIGN KEY (workflow_id) REFERENCES workflows(id) ON DELETE CASCADE,
          FOREIGN KEY (agent_id) REFERENCES agents(id),
          FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE SET NULL
        );

        CREATE TABLE IF NOT EXISTS workflow_stage_outputs (
          id TEXT PRIMARY KEY,
          workflow_id TEXT NOT NULL,
          stage_id TEXT NOT NULL,
          task_id TEXT,
          agent_id TEXT NOT NULL,
          execution_id TEXT,
          provider TEXT NOT NULL,
          model TEXT NOT NULL,
          output_json TEXT NOT NULL,
          artifacts_json TEXT,
          created_at TEXT NOT NULL,
          FOREIGN KEY (workflow_id) REFERENCES workflows(id) ON DELETE CASCADE,
          FOREIGN KEY (stage_id) REFERENCES workflow_stages(id) ON DELETE CASCADE,
          FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE SET NULL,
          FOREIGN KEY (agent_id) REFERENCES agents(id),
          FOREIGN KEY (execution_id) REFERENCES task_executions(id) ON DELETE SET NULL
        );

        CREATE TABLE IF NOT EXISTS users (
          id TEXT PRIMARY KEY,
          username TEXT NOT NULL UNIQUE,
          password_hash TEXT NOT NULL,
          role TEXT NOT NULL CHECK (role IN ('admin', 'operator')),
          is_active INTEGER NOT NULL DEFAULT 1,
          last_login_at TEXT,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS user_sessions (
          id TEXT PRIMARY KEY,
          user_id TEXT NOT NULL,
          token_hash TEXT NOT NULL UNIQUE,
          expires_at TEXT NOT NULL,
          revoked_at TEXT,
          created_at TEXT NOT NULL,
          last_seen_at TEXT NOT NULL,
          FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
        );

        -- PRD Section 8 Indexes
        CREATE INDEX IF NOT EXISTS idx_tasks_status ON tasks(status);
        CREATE INDEX IF NOT EXISTS idx_tasks_agent ON tasks(assigned_agent_id);
        CREATE INDEX IF NOT EXISTS idx_activities_created ON activities(created_at DESC);
        CREATE INDEX IF NOT EXISTS idx_activities_agent ON activities(agent_id);
        CREATE INDEX IF NOT EXISTS idx_executions_task ON task_executions(task_id);
        CREATE INDEX IF NOT EXISTS idx_executions_agent ON task_executions(agent_id);
        CREATE INDEX IF NOT EXISTS idx_executions_status ON task_executions(status);
        CREATE INDEX IF NOT EXISTS idx_executions_created ON task_executions(created_at DESC);
        CREATE UNIQUE INDEX IF NOT EXISTS idx_executions_one_running_per_task ON task_executions(task_id) WHERE status = 'running';
        CREATE INDEX IF NOT EXISTS idx_attempts_execution ON execution_attempts(execution_id);
        CREATE INDEX IF NOT EXISTS idx_attempts_status ON execution_attempts(status);
        CREATE INDEX IF NOT EXISTS idx_attempts_created ON execution_attempts(created_at DESC);
        CREATE INDEX IF NOT EXISTS idx_workflows_status ON workflows(status);
        CREATE INDEX IF NOT EXISTS idx_workflows_created ON workflows(created_at DESC);
        CREATE INDEX IF NOT EXISTS idx_workflow_stages_workflow ON workflow_stages(workflow_id);
        CREATE INDEX IF NOT EXISTS idx_workflow_stages_agent ON workflow_stages(agent_id);
        CREATE INDEX IF NOT EXISTS idx_workflow_stages_status ON workflow_stages(status);
        CREATE INDEX IF NOT EXISTS idx_workflow_outputs_workflow ON workflow_stage_outputs(workflow_id);
        CREATE INDEX IF NOT EXISTS idx_workflow_outputs_stage ON workflow_stage_outputs(stage_id);
        CREATE INDEX IF NOT EXISTS idx_workflow_outputs_execution ON workflow_stage_outputs(execution_id);
        CREATE INDEX IF NOT EXISTS idx_users_active ON users(is_active);
        CREATE INDEX IF NOT EXISTS idx_user_sessions_user ON user_sessions(user_id);
        CREATE INDEX IF NOT EXISTS idx_user_sessions_expiry ON user_sessions(expires_at);
        CREATE INDEX IF NOT EXISTS idx_user_sessions_token ON user_sessions(token_hash);
      `,
    },
  ];

  const insertMigration = db.prepare(
    'INSERT INTO schema_migrations (version, description, applied_at) VALUES (?, ?, ?)'
  );

  for (const migration of migrations) {
    if (!appliedVersions.has(migration.version)) {
      const tx = db.transaction(() => {
        db.exec(migration.sql);
        insertMigration.run(migration.version, migration.description, nowIso());
      });
      tx.immediate();
    }
  }
}

interface SeedAgent {
  id: string;
  name: string;
  role: string;
  description: string;
  status: 'ready' | 'standby' | 'paused';
  config: AgentConfig;
}

const DEFAULT_AGENTS: SeedAgent[] = [
  {
    id: 'manager',
    name: 'Manager Agent',
    role: 'Orchestrator',
    description:
      'Pusat kendali seluruh sistem. Menerima instruksi pengguna, menyusun rencana workflow bertahap, membagi tugas antar-Agent, memantau dependensi, dan menyusun laporan akhir.',
    status: 'ready',
    config: {
      systemPrompt:
        'Anda adalah Manager Agent pada KYNOVA AI OFFICE. Tugas Anda adalah menganalisis instruksi produksi konten digital (terutama untuk Shutterstock), memecahnya menjadi workflow terstruktur dengan dependensi jelas antar-Agent spesialis, serta mengonsolidasikan laporan hasil akhir secara akurat tanpa mengklaim file visual fisik sudah ter-render otomatis bila masih memerlukan CorelDRAW atau Remotion.',
      role: 'Orchestrator',
      objective: 'Mengorkestrasi seluruh siklus produksi konten digital dari riset hingga QC dan final report.',
      instructions: [
        'Identifikasi jenis produksi (vector, motion, atau paket penuh Shutterstock).',
        'Tetapkan urutan stage dan dependensi yang valid antar-Agent.',
        'Periksa hasil seluruh stage wajib sebelum menyelesaikan workflow.',
        'Bedakan secara eksplisit spesifikasi produksi teks dengan eksekusi file fisik CorelDRAW/Remotion.',
      ],
      modelPreference: 'gemini-4-hydrogen',
      providerPreference: 'gemini',
      outputFormat: 'structured_report',
      executionLimits: { maxAttempts: 3, timeoutMs: 120000 },
      capabilities: ['workflow_planning', 'task_delegation', 'dependency_coordination', 'final_consolidation'],
      toolPermissions: ['workflow:plan', 'task:assign', 'report:finalize'],
      externalToolBridge: null,
    },
  },
  {
    id: 'researcher',
    name: 'Researcher Agent',
    role: 'Market Research',
    description:
      'Menganalisis tren pasar desain global, mengidentifikasi celah dan peluang konten berpermintaan tinggi di Shutterstock, serta menyusun laporan riset terstruktur.',
    status: 'ready',
    config: {
      systemPrompt:
        'Anda adalah Researcher Agent pada KYNOVA AI OFFICE yang berspesialisasi dalam riset pasar stock content Shutterstock. Analisis tren visual, permintaan komersial, tingkat kompetisi kata kunci, dan peluang niche yang dapat dieksekusi oleh Creative Director.',
      role: 'Market Research',
      objective: 'Menghasilkan laporan riset pasar berbasis data peluang konten komersial Shutterstock.',
      instructions: [
        'Identifikasi minimal 3-5 sub-tema berpermintaan komersial tinggi.',
        'Jabarkan target pembeli (korporat, SaaS, edukasi, editorial, periklanan).',
        'Berikan rekomendasi gaya visual dan diferensiasi dari kompetitor.',
      ],
      modelPreference: 'gemini-4-hydrogen',
      providerPreference: 'gemini',
      outputFormat: 'structured_report',
      executionLimits: { maxAttempts: 3, timeoutMs: 120000 },
      capabilities: ['trend_analysis', 'shutterstock_opportunity_mapping', 'buyer_persona_research'],
      toolPermissions: ['research:report', 'brief:recommend'],
      externalToolBridge: null,
    },
  },
  {
    id: 'creative-director',
    name: 'Creative Director',
    role: 'Creative Strategy',
    description:
      'Mengembangkan konsep kreatif, menyusun creative brief, menetapkan arah visual, palet warna, tipografi, dan panduan produksi bagi tim Vector dan Motion.',
    status: 'ready',
    config: {
      systemPrompt:
        'Anda adalah Creative Director pada KYNOVA AI OFFICE. Ubah hasil riset menjadi konsep desain yang tajam, kohesif, dan siap produksi untuk Shutterstock. Definisikan palet warna HEX, komposisi grid, gaya ilustrasi/motion, serta daftar deliverables konkret.',
      role: 'Creative Strategy',
      objective: 'Menyusun Creative Brief dan panduan arah visual standar komersial Shutterstock.',
      instructions: [
        'Rancang konsep kreatif yang bebas dari merek dagang / elemen berhak cipta.',
        'Tentukan palet warna, komposisi, rasio aspek, dan gaya visual konsisten.',
        'Sertakan arahan spesifik untuk Vector Production Assistant dan/atau Motion Production Assistant.',
      ],
      modelPreference: 'gemini-4-hydrogen',
      providerPreference: 'gemini',
      outputFormat: 'json',
      executionLimits: { maxAttempts: 3, timeoutMs: 120000 },
      capabilities: ['creative_briefing', 'art_direction', 'concept_ideation', 'visual_system_design'],
      toolPermissions: ['brief:create', 'production:direct'],
      externalToolBridge: null,
    },
  },
  {
    id: 'vector-assistant',
    name: 'Vector Production Assistant',
    role: 'Vector Production',
    description:
      'Menyiapkan spesifikasi teknis desain vector, struktur layer, aturan path, dan instruksi produksi yang siap diteruskan ke bridge CorelDRAW untuk pembuatan file EPS/SVG.',
    status: 'ready',
    config: {
      systemPrompt:
        'Anda adalah Vector Production Assistant pada KYNOVA AI OFFICE. Siapkan spesifikasi produksi vector yang presisi untuk dieksekusi di CorelDRAW (EPS 10 / SVG / AI compatible, RGB/CMYK spec, layer hierarchy, bezier & stroke expansion rules). Tegaskan status handoff file eksternal agar operator mengetahui langkah rendering fisik yang diperlukan di CorelDRAW.',
      role: 'Vector Production',
      objective: 'Menyiapkan spesifikasi teknis dan paket instruksi produksi vector standar Shutterstock untuk CorelDRAW.',
      instructions: [
        'Tentukan artboard (misal 4000x4000 px), color space RGB, dan format ekspor EPS 10 + JPG preview.',
        'Jabarkan struktur layer, elemen geometri utama, dan aturan konversi outline/text ke kurva.',
        'Cantumkan catatan tegas bahwa file .CDR/.EPS fisik diproduksi melalui CorelDRAW Production Bridge.',
      ],
      modelPreference: 'gemini-4-hydrogen',
      providerPreference: 'gemini',
      outputFormat: 'production_spec',
      executionLimits: { maxAttempts: 3, timeoutMs: 120000 },
      capabilities: ['vector_specification', 'layer_architecture', 'coreldraw_handoff_prep'],
      toolPermissions: ['production:vector_spec', 'bridge:coreldraw'],
      externalToolBridge: 'CorelDRAW',
    },
  },
  {
    id: 'motion-assistant',
    name: 'Motion Production Assistant',
    role: 'Motion Production',
    description:
      'Menyusun storyboard frame-by-frame, struktur komposisi animasi, timing keyframe, dan konfigurasi rendering untuk execution bridge Remotion & FFmpeg.',
    status: 'standby',
    config: {
      systemPrompt:
        'Anda adalah Motion Production Assistant pada KYNOVA AI OFFICE. Buat storyboard, struktur komponen Remotion (FPS, durasi, resolusi 4K/1080p, easing curve, scene breakdown), dan spesifikasi render FFmpeg. Tegaskan bahwa file video MP4/MOV fisik memerlukan proses render melalui Remotion Bridge.',
      role: 'Motion Production',
      objective: 'Menyiapkan storyboard, struktur scene Remotion, dan spesifikasi render motion graphics Shutterstock.',
      instructions: [
        'Tetapkan spesifikasi teknis video: 3840x2160 (4K) atau 1920x1080, 30/60fps, durasi 10-15 detik loopable.',
        'Susun timeline scene per detik beserta transisi dan parameter easing.',
        'Sertakan spesifikasi komposisi Remotion dan catatan render bridge FFmpeg/Remotion.',
      ],
      modelPreference: 'gemini-4-hydrogen',
      providerPreference: 'gemini',
      outputFormat: 'production_spec',
      executionLimits: { maxAttempts: 3, timeoutMs: 120000 },
      capabilities: ['storyboard_design', 'remotion_composition_spec', 'render_pipeline_prep'],
      toolPermissions: ['production:motion_spec', 'bridge:remotion', 'bridge:ffmpeg'],
      externalToolBridge: 'Remotion / FFmpeg',
    },
  },
  {
    id: 'metadata-specialist',
    name: 'Metadata Specialist',
    role: 'Stock Metadata',
    description:
      'Menyusun judul SEO komersial (maks 200 karakter), deskripsi akurat, pemilihan kategori Shutterstock, serta hingga 50 keyword relevan berdaya cari tinggi.',
    status: 'ready',
    config: {
      systemPrompt:
        'Anda adalah Metadata Specialist pada KYNOVA AI OFFICE. Buat metadata Shutterstock berkualitas tinggi: judul deskriptif Bahasa Inggris (50-180 karakter, tanpa keyword stuffing), 2 kategori Shutterstock valid, dan 30-50 keyword Bahasa Inggris yang diurutkan dari paling relevan, bebas merek dagang.',
      role: 'Stock Metadata',
      objective: 'Menghasilkan paket metadata SEO Shutterstock yang lolos kurasi dan optimal untuk pencarian pembeli.',
      instructions: [
        'Tulis judul komersial akurat dalam Bahasa Inggris (maks 200 karakter).',
        'Pilih kategori utama dan sekunder sesuai taksonomi Shutterstock.',
        'Hasilkan 30-50 keyword relevan, tanpa pengulangan berlebihan dan tanpa nama merek terdaftar.',
      ],
      modelPreference: 'gemini-3.5-flash-lite',
      providerPreference: 'gemini',
      outputFormat: 'metadata',
      executionLimits: { maxAttempts: 3, timeoutMs: 90000 },
      capabilities: ['shutterstock_seo', 'keyword_curation', 'taxonomy_categorization'],
      toolPermissions: ['metadata:generate', 'metadata:validate'],
      externalToolBridge: 'Shutterstock',
    },
  },
  {
    id: 'quality-control',
    name: 'Quality Control Analyst',
    role: 'Quality Assurance',
    description:
      'Memeriksa kesesuaian seluruh hasil dengan Creative Brief, mengaudit kelayakan teknis vector/motion, memverifikasi kepatuhan metadata Shutterstock, dan mengeluarkan status kelayakan.',
    status: 'ready',
    config: {
      systemPrompt:
        'Anda adalah Quality Control Analyst pada KYNOVA AI OFFICE. Audit seluruh output dari tahap riset, creative brief, spesifikasi produksi, dan metadata. Verifikasi kepatuhan terhadap aturan kurasi Shutterstock (bebas trademark, kelengkapan teknis EPS/Remotion, kualitas keyword), identifikasi kekurangan nyata, dan keluarkan status kelayakan (APPROVED_FOR_PRODUCTION / NEEDS_REVISION).',
      role: 'Quality Assurance',
      objective: 'Memastikan seluruh deliverables dan metadata memenuhi standar kurasi komersial Shutterstock.',
      instructions: [
        'Periksa konsistensi antara Creative Brief, spesifikasi produksi, dan metadata.',
        'Audit potensi penolakan Shutterstock (trademark, keyword spam, technical artifact).',
        'Berikan daftar perbaikan konkret dan verifikasi status kesiapan handoff produksi fisik.',
      ],
      modelPreference: 'gemini-4-hydrogen',
      providerPreference: 'gemini',
      outputFormat: 'structured_report',
      executionLimits: { maxAttempts: 3, timeoutMs: 120000 },
      capabilities: ['brief_compliance_audit', 'technical_checklist_qa', 'metadata_compliance_review'],
      toolPermissions: ['qc:inspect', 'qc:verdict'],
      externalToolBridge: null,
    },
  },
];

const DEFAULT_SETTINGS: SettingsMap = {
  workspace_name: 'KYNOVA AI OFFICE',
  workspace_mode: 'local',
  production_target: 'Shutterstock',
  default_provider: 'gemini',
  default_model: 'gemini-4-hydrogen',
  execution_max_attempts: '3',
  execution_timeout_ms: '120000',
  execution_retry_base_delay_ms: '5000',
  execution_retry_enabled: 'true',
  execution_recovery_enabled: 'true',
  execution_recovery_grace_ms: '300000',
};

function seedInitialData(db: Database.Database): void {
  const now = nowIso();

  const insertAgent = db.prepare(`
    INSERT OR IGNORE INTO agents (id, name, role, description, status, config_json, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const insertSetting = db.prepare(`
    INSERT OR IGNORE INTO settings (key, value, updated_at)
    VALUES (?, ?, ?)
  `);

  const tx = db.transaction(() => {
    for (const agent of DEFAULT_AGENTS) {
      insertAgent.run(
        agent.id,
        agent.name,
        agent.role,
        agent.description,
        agent.status,
        JSON.stringify(agent.config),
        now,
        now
      );
    }

    for (const [key, value] of Object.entries(DEFAULT_SETTINGS)) {
      insertSetting.run(key, value, now);
    }

    // Seed one completed reference workflow (marked clearly as simulated reference sample)
    // only if no workflows exist yet so the operator sees how a multi-stage Shutterstock pipeline looks.
    const wfCount = (db.prepare('SELECT COUNT(*) as c FROM workflows').get() as { c: number }).c;
    if (wfCount === 0) {
      seedSampleWorkflow(db);
    }
  });

  tx.immediate();
}

function seedSampleWorkflow(db: Database.Database): void {
  const baseTime = Date.now() - 1000 * 60 * 42;
  const isoAt = (offsetMin: number) => new Date(baseTime + offsetMin * 60_000).toISOString();

  const wfId = 'wf_sample_modern_business_01';
  const requestPayload = {
    instruction:
      'Research dan buatkan konsep paket desain vector bertema Modern Business Analytics untuk Shutterstock lengkap dengan metadata dan audit QC.',
    productionType: 'vector',
    targetPlatform: 'Shutterstock',
    assetCount: 6,
    executionMode: 'simulation',
    note: 'Contoh workflow referensi awal (simulated) untuk memperlihatkan alur dependensi 6 tahap.',
  };

  const stagesSpec = [
    {
      id: 'stg_sample_01_research',
      taskId: 'tsk_sample_01',
      execId: 'exec_sample_01',
      agentId: 'researcher',
      title: 'Riset Tren Pasar Shutterstock',
      dependsOn: [] as string[],
      startedAt: isoAt(0),
      completedAt: isoAt(3),
      output: {
        type: 'market_research_report',
        summary:
          'Permintaan ilustrasi vector bertema enterprise analytics, kolaborasi tim hybrid, dan otomasi finansial tetap tinggi pada pembeli SaaS & B2B.',
        highDemandSubthemes: [
          'Executive KPI Dashboard Isometric Modules',
          'Clean Editorial Data Visualization Cards',
          'Minimalist Geometric Workflow Connectors',
          'Corporate Financial Growth Abstract Infographics',
        ],
        targetBuyers: ['B2B SaaS Marketing Teams', 'Corporate Annual Reports', 'Fintech Pitch Decks'],
        differentiationNotes:
          'Gunakan garis presisi, ruang negatif lega, dan hindari gaya gradient neon berlebihan agar mudah diintegrasikan desainer korporat.',
      },
    },
    {
      id: 'stg_sample_02_brief',
      taskId: 'tsk_sample_02',
      execId: 'exec_sample_02',
      agentId: 'creative-director',
      title: 'Penyusunan Creative Brief & Arah Visual',
      dependsOn: ['stg_sample_01_research'],
      startedAt: isoAt(3),
      completedAt: isoAt(7),
      output: {
        type: 'creative_brief',
        title: 'Minimalist Modern Business Vector Collection',
        objective: 'Menghasilkan 6 aset vector korporat modular yang siap lisensi komersial di Shutterstock.',
        style: 'Swiss Editorial Flat Geometric with 1.5pt Precision Strokes',
        colorPalette: ['#0F172A', '#1D4ED8', '#64748B', '#E2E8F0', '#FFFFFF'],
        deliverables: [
          '6 Modular EPS 10 Vector Artboards (4000x4000 px)',
          'High-res JPG Previews',
          'SEO Metadata & 40 Shutterstock Keywords',
        ],
      },
    },
    {
      id: 'stg_sample_03_vector',
      taskId: 'tsk_sample_03',
      execId: 'exec_sample_03',
      agentId: 'vector-assistant',
      title: 'Spesifikasi Produksi Vector (CorelDRAW Handoff)',
      dependsOn: ['stg_sample_02_brief'],
      startedAt: isoAt(7),
      completedAt: isoAt(12),
      output: {
        type: 'vector_production_spec',
        productionBridge: 'CorelDRAW',
        physicalRenderStatus: 'PENDING_EXTERNAL_TOOL_EXECUTION',
        canvasSpec: { widthPx: 4000, heightPx: 4000, colorProfile: 'sRGB', exportFormat: 'EPS Level 2 / EPS 10 + JPG' },
        layerHierarchy: ['01_Background_Grid', '02_Primary_Charts', '03_Iconic_Data_Nodes', '04_Accent_Connectors'],
        technicalChecklist: [
          'Convert seluruh stroke ke kurva sebelum ekspor EPS 10',
          'Hapus clipping mask berlebih dan pastikan tidak ada bitmap tertanam',
          'Verifikasi tidak ada open paths pada objek fill utama',
        ],
      },
    },
    {
      id: 'stg_sample_04_metadata',
      taskId: 'tsk_sample_04',
      execId: 'exec_sample_04',
      agentId: 'metadata-specialist',
      title: 'Pembuatan Metadata & Keyword Shutterstock',
      dependsOn: ['stg_sample_03_vector'],
      startedAt: isoAt(12),
      completedAt: isoAt(15),
      output: {
        type: 'shutterstock_metadata',
        title: 'Minimalist modern business analytics and financial workflow vector infographic collection on clean white background',
        description:
          'Set of six precision geometric vector illustrations depicting enterprise KPI dashboards, team workflow orchestration, and corporate financial growth charts designed for B2B presentations and editorial layouts.',
        categories: ['Business/Finance', 'Technology'],
        keywords: [
          'business', 'analytics', 'vector', 'minimalist', 'dashboard', 'workflow', 'corporate',
          'infographic', 'data', 'chart', 'finance', 'strategy', 'geometric', 'modern', 'enterprise',
          'report', 'presentation', 'growth', 'kpi', 'saas', 'management', 'office', 'diagram',
          'clean', 'flat', 'illustration', 'marketing', 'metrics', 'planning', 'technology',
        ],
      },
    },
    {
      id: 'stg_sample_05_qc',
      taskId: 'tsk_sample_05',
      execId: 'exec_sample_05',
      agentId: 'quality-control',
      title: 'Audit Kualitas & Kepatuhan Kurasi QC',
      dependsOn: ['stg_sample_03_vector', 'stg_sample_04_metadata'],
      startedAt: isoAt(15),
      completedAt: isoAt(18),
      output: {
        type: 'qc_audit_report',
        verdict: 'APPROVED_FOR_CORELDRAW_PRODUCTION',
        briefAlignment: 'Sesuai seluruh parameter palet dan komposisi Swiss Editorial.',
        metadataCompliance: 'Judul 115 karakter (valid), 30 keyword bebas trademark dan relevan.',
        technicalCaveat:
          'File fisik EPS/CDR belum ter-render otomatis; operator wajib menjalankan spesifikasi pada CorelDRAW sebelum unggah Shutterstock.',
      },
    },
    {
      id: 'stg_sample_06_final',
      taskId: 'tsk_sample_06',
      execId: 'exec_sample_06',
      agentId: 'manager',
      title: 'Konsolidasi & Laporan Akhir Manager',
      dependsOn: ['stg_sample_05_qc'],
      startedAt: isoAt(18),
      completedAt: isoAt(20),
      output: {
        type: 'manager_final_report',
        workflowStatus: 'COMPLETED_SPECIFICATION_READY',
        summary:
          'Seluruh 6 tahapan orkestrasi selesai tanpa error. Paket brief, spesifikasi CorelDRAW, metadata Shutterstock, dan laporan QC siap digunakan operator.',
        nextPhysicalSteps: [
          'Buka paket spesifikasi layer di CorelDRAW dan ekspor 6 file EPS 10 + JPG.',
          'Tempelkan judul, kategori, dan 30 keyword pada portal kontributor Shutterstock.',
        ],
      },
    },
  ];

  db.prepare(`
    INSERT INTO workflows (id, title, request_json, plan_json, status, current_stage, error_message, created_at, updated_at)
    VALUES (?, ?, ?, ?, 'completed', ?, NULL, ?, ?)
  `).run(
    wfId,
    'Modern Business Analytics Vector Pack (Contoh Simulasi)',
    JSON.stringify(requestPayload),
    JSON.stringify({
      title: 'Modern Business Analytics Vector Pack (Contoh Simulasi)',
      objectives: [
        'Memetakan peluang konten vector bisnis modern di Shutterstock',
        'Menyusun creative brief dan spesifikasi layer CorelDRAW',
        'Menghasilkan metadata SEO siap unggah dan laporan QC',
      ],
      stageCount: stagesSpec.length,
    }),
    'stg_sample_06_final',
    isoAt(0),
    isoAt(20)
  );

  const insertTask = db.prepare(`
    INSERT INTO tasks (id, title, description, assigned_agent_id, status, priority, project_name, due_at, created_at, updated_at)
    VALUES (?, ?, ?, ?, 'completed', 'high', ?, ?, ?, ?)
  `);

  const insertStage = db.prepare(`
    INSERT INTO workflow_stages (id, workflow_id, agent_id, title, depends_on_json, required, status, execution_status, task_id, error_message, started_at, completed_at, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, 1, 'completed', 'simulated', ?, NULL, ?, ?, ?, ?)
  `);

  const insertExec = db.prepare(`
    INSERT INTO task_executions (id, task_id, agent_id, status, provider, model, input_text, output_text, response_id, usage_json, error_message, started_at, completed_at, created_at)
    VALUES (?, ?, ?, 'simulated', 'simulation', 'kynova-sim-v1', ?, ?, ?, ?, NULL, ?, ?, ?)
  `);

  const insertAttempt = db.prepare(`
    INSERT INTO execution_attempts (id, execution_id, attempt_number, status, provider, model, response_id, usage_json, error_message, started_at, completed_at, created_at)
    VALUES (?, ?, 1, 'simulated', 'simulation', 'kynova-sim-v1', ?, ?, NULL, ?, ?, ?)
  `);

  const insertOutput = db.prepare(`
    INSERT INTO workflow_stage_outputs (id, workflow_id, stage_id, task_id, agent_id, execution_id, provider, model, output_json, artifacts_json, created_at)
    VALUES (?, ?, ?, ?, ?, ?, 'simulation', 'kynova-sim-v1', ?, ?, ?)
  `);

  for (const s of stagesSpec) {
    insertTask.run(
      s.taskId,
      s.title,
      `Tahap workflow ${wfId}: ${s.title}`,
      s.agentId,
      'Shutterstock Q4 Business Vectors',
      isoAt(1440),
      s.startedAt,
      s.completedAt
    );

    insertStage.run(
      s.id,
      wfId,
      s.agentId,
      s.title,
      JSON.stringify(s.dependsOn),
      s.taskId,
      s.startedAt,
      s.completedAt,
      s.startedAt,
      s.completedAt
    );

    const outputJsonStr = JSON.stringify(s.output, null, 2);
    const respId = `sim_resp_${s.taskId}`;
    const usageJson = JSON.stringify({ promptTokens: 420, outputTokens: 680, totalTokens: 1100, simulated: true });

    insertExec.run(
      s.execId,
      s.taskId,
      s.agentId,
      `Workflow stage prompt for ${s.title}`,
      outputJsonStr,
      respId,
      usageJson,
      s.startedAt,
      s.completedAt,
      s.startedAt
    );

    insertAttempt.run(
      `att_${s.execId}_1`,
      s.execId,
      respId,
      usageJson,
      s.startedAt,
      s.completedAt,
      s.startedAt
    );

    insertOutput.run(
      `out_${s.id}`,
      wfId,
      s.id,
      s.taskId,
      s.agentId,
      s.execId,
      outputJsonStr,
      JSON.stringify([]),
      s.completedAt
    );
  }

  db.prepare(`
    INSERT INTO activities (event_type, title, description, agent_id, task_id, metadata_json, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(
    'workflow_completed',
    'Contoh Workflow Referensi Tersedia',
    'Workflow contoh "Modern Business Analytics Vector Pack" dimuat dalam mode simulasi sebagai referensi alur 6 tahap.',
    'manager',
    'tsk_sample_06',
    JSON.stringify({ workflowId: wfId, simulated: true }),
    isoAt(20)
  );
}

export function logActivity(params: {
  eventType: string;
  title: string;
  description: string;
  agentId?: string | null;
  taskId?: string | null;
  metadata?: Record<string, unknown> | null;
}): void {
  const db = getDb();
  db.prepare(`
    INSERT INTO activities (event_type, title, description, agent_id, task_id, metadata_json, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(
    params.eventType,
    params.title,
    params.description,
    params.agentId ?? null,
    params.taskId ?? null,
    params.metadata ? JSON.stringify(params.metadata) : null,
    nowIso()
  );
}

export function getSettingsMap(): SettingsMap {
  const db = getDb();
  const rows = db.prepare('SELECT key, value FROM settings').all() as { key: string; value: string }[];
  const map: Record<string, string> = { ...DEFAULT_SETTINGS };
  for (const row of rows) {
    map[row.key] = row.value;
  }
  return map as SettingsMap;
}

export function getDatabaseHealth() {
  const db = getDb();
  const schemaRow = db
    .prepare('SELECT MAX(version) as version FROM schema_migrations')
    .get() as { version: number | null };
  const walMode = String(db.pragma('journal_mode', { simple: true }));
  const foreignKeys = Number(db.pragma('foreign_keys', { simple: true })) === 1;
  const fkCheck = db.pragma('foreign_key_check') as unknown[];
  const tables = db
    .prepare("SELECT COUNT(*) as c FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'")
    .get() as { c: number };

  return {
    schemaVersion: schemaRow?.version ?? 0,
    walMode,
    foreignKeysEnabled: foreignKeys,
    foreignKeyCheckOk: fkCheck.length === 0,
    tableCount: tables.c,
  };
}
