import crypto from 'crypto';
import { GoogleGenAI } from '@google/genai';

export interface ProviderRequest {
  provider: 'gemini' | 'simulation';
  model: string;
  systemInstruction: string;
  input: string;
  agentId: string;
  expectJson?: boolean;
  jsonSchema?: Record<string, unknown>;
  timeoutMs: number;
  signal?: AbortSignal;
}

export interface ProviderResponse {
  provider: 'gemini' | 'simulation';
  model: string;
  outputText: string;
  responseId: string;
  usage: Record<string, unknown>;
  simulated: boolean;
}

export class ProviderExecutionError extends Error {
  public readonly code: string;
  public readonly retryable: boolean;

  constructor(message: string, code: string, retryable: boolean) {
    super(message);
    this.name = 'ProviderExecutionError';
    this.code = code;
    this.retryable = retryable;
  }
}

const ALLOWED_GEMINI_MODELS = new Set(['gemini-4-hydrogen', 'gemini-3.5-flash-lite']);

let cachedGeminiClient: GoogleGenAI | null = null;

export function isGeminiApiKeyConfigured(): boolean {
  const key = process.env.GEMINI_API_KEY?.trim();
  return Boolean(key && key !== 'MY_GEMINI_API_KEY');
}

function getGeminiClient(): GoogleGenAI {
  if (!isGeminiApiKeyConfigured()) {
    throw new ProviderExecutionError(
      'GEMINI_API_KEY belum dikonfigurasi pada environment server. Periksa panel Settings > Secrets atau pilih mode Simulation untuk pengujian lokal.',
      'API_KEY_MISSING',
      false
    );
  }

  if (!cachedGeminiClient) {
    cachedGeminiClient = new GoogleGenAI({
      apiKey: process.env.GEMINI_API_KEY,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });
  }
  return cachedGeminiClient;
}

export async function invokeAiProvider(req: ProviderRequest): Promise<ProviderResponse> {
  if (req.signal?.aborted) {
    throw new ProviderExecutionError('Eksekusi dibatalkan sebelum dikirim ke provider AI.', 'CANCELLED', false);
  }

  if (req.provider === 'simulation') {
    return runSimulatedProvider(req);
  }

  const ai = getGeminiClient();
  const model = ALLOWED_GEMINI_MODELS.has(req.model) ? req.model : 'gemini-4-hydrogen';

  let timeoutId: ReturnType<typeof setTimeout> | null = null;
  const timeoutPromise = new Promise<never>((_, reject) => {
    timeoutId = setTimeout(() => {
      reject(
        new ProviderExecutionError(
          `Permintaan ke provider Gemini melewati batas timeout (${req.timeoutMs} ms).`,
          'TIMEOUT',
          true
        )
      );
    }, req.timeoutMs);
  });

  const abortPromise = new Promise<never>((_, reject) => {
    if (!req.signal) return;
    const onAbort = () => {
      reject(new ProviderExecutionError('Eksekusi dibatalkan oleh pengguna.', 'CANCELLED', false));
    };
    if (req.signal.aborted) {
      onAbort();
    } else {
      req.signal.addEventListener('abort', onAbort, { once: true });
    }
  });

  try {
    const interaction = await Promise.race([
      ai.interactions.create({
        model,
        input: req.input,
        system_instruction: req.systemInstruction,
        store: false,
        stream: false,
        ...(req.expectJson
          ? {
              response_format: {
                type: 'text' as const,
                mime_type: 'application/json' as const,
                ...(req.jsonSchema ? { schema: req.jsonSchema } : {}),
              },
            }
          : {}),
      }),
      timeoutPromise,
      abortPromise,
    ]);

    const outputText = interaction.output_text?.trim();
    if (!outputText) {
      throw new ProviderExecutionError(
        'Provider Gemini mengembalikan respons teks kosong.',
        'EMPTY_RESPONSE',
        true
      );
    }

    const usageObj =
      interaction.usage && typeof interaction.usage === 'object'
        ? (interaction.usage as Record<string, unknown>)
        : { provider: 'gemini', model };

    return {
      provider: 'gemini',
      model,
      outputText,
      responseId: interaction.id || `gem_${crypto.randomUUID().slice(0, 12)}`,
      usage: usageObj,
      simulated: false,
    };
  } catch (err: unknown) {
    if (err instanceof ProviderExecutionError) {
      throw err;
    }

    const message = err instanceof Error ? err.message : String(err);
    const upper = message.toUpperCase();

    if (upper.includes('403') || upper.includes('PERMISSION_DENIED') || upper.includes('API_KEY_INVALID')) {
      throw new ProviderExecutionError(
        'Autentikasi Gemini API ditolak (403/API_KEY_INVALID). Periksa konfigurasi API key pada panel Settings > Secrets.',
        'AUTH_ERROR',
        false
      );
    }
    if (upper.includes('404') || upper.includes('NOT_FOUND')) {
      throw new ProviderExecutionError(
        `Model "${model}" tidak ditemukan di endpoint Gemini (404).`,
        'MODEL_NOT_FOUND',
        false
      );
    }
    if (upper.includes('429') || upper.includes('RESOURCE_EXHAUSTED') || upper.includes('RATE')) {
      throw new ProviderExecutionError(
        'Batas kuota atau rate limit Gemini API tercapai (429). Sistem akan mencoba ulang sesuai kebijakan retry.',
        'RATE_LIMITED',
        true
      );
    }
    if (upper.includes('500') || upper.includes('502') || upper.includes('503') || upper.includes('FETCH') || upper.includes('NETWORK')) {
      throw new ProviderExecutionError(
        `Gangguan jaringan atau layanan sementara pada Gemini API: ${message}`,
        'TRANSIENT_UPSTREAM',
        true
      );
    }

    throw new ProviderExecutionError(`Kesalahan provider Gemini: ${message}`, 'PROVIDER_ERROR', false);
  } finally {
    if (timeoutId) {
      clearTimeout(timeoutId);
    }
  }
}

async function runSimulatedProvider(req: ProviderRequest): Promise<ProviderResponse> {
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(resolve, 650);
    if (req.signal) {
      req.signal.addEventListener(
        'abort',
        () => {
          clearTimeout(timer);
          reject(new ProviderExecutionError('Eksekusi simulasi dibatalkan oleh pengguna.', 'CANCELLED', false));
        },
        { once: true }
      );
    }
  });

  const topicPreview = req.input.replace(/\s+/g, ' ').slice(0, 140);
  const responseId = `sim_${crypto.randomUUID().slice(0, 12)}`;

  const payload = buildSimulatedPayload(req.agentId, topicPreview);
  return {
    provider: 'simulation',
    model: 'kynova-sim-v1',
    outputText: JSON.stringify(payload, null, 2),
    responseId,
    usage: {
      simulated: true,
      promptTokens: Math.max(180, Math.round(req.input.length / 4)),
      outputTokens: 480,
      totalTokens: Math.max(660, Math.round(req.input.length / 4) + 480),
    },
    simulated: true,
  };
}

function buildSimulatedPayload(agentId: string, topicPreview: string): Record<string, unknown> {
  switch (agentId) {
    case 'researcher':
      return {
        type: 'market_research_report',
        simulatedNotice: 'Output simulasi untuk pengujian alur kerja — bukan hasil riset AI live.',
        topicContext: topicPreview,
        trendSummary:
          'Tema bisnis modern, teknologi ramah lingkungan, dan kolaborasi digital menunjukkan rasio unduhan komersial stabil di Shutterstock.',
        highDemandSubthemes: [
          'Minimalist Isometric SaaS Architecture',
          'Clean Geometric Data & KPI Visuals',
          'Abstract Corporate Network Patterns',
        ],
        targetBuyers: ['Agensi Digital', 'Perusahaan Teknologi B2B', 'Tim Presentasi Korporat'],
      };
    case 'creative-director':
      return {
        type: 'creative_brief',
        simulatedNotice: 'Output simulasi — aktifkan provider Gemini untuk ideasi kreatif live.',
        title: 'Commercial Stock Visual Direction',
        objective: 'Menghasilkan paket konsep visual kohesif siap produksi untuk Shutterstock.',
        style: 'Clean Swiss Geometric Vector / Precision Editorial Motion',
        colorPalette: ['#0F172A', '#1D4ED8', '#0EA5E9', '#E2E8F0', '#FFFFFF'],
        deliverables: ['Master Vector/Motion Specification', 'Commercial Preview Frames', 'Shutterstock Metadata Package'],
      };
    case 'vector-assistant':
      return {
        type: 'vector_production_spec',
        simulatedNotice: 'Output simulasi — file fisik EPS/CDR wajib diproduksi di CorelDRAW.',
        productionBridge: 'CorelDRAW',
        physicalRenderStatus: 'PENDING_EXTERNAL_TOOL_EXECUTION',
        canvasSpec: { widthPx: 4000, heightPx: 4000, colorProfile: 'sRGB', exportFormat: 'EPS 10 + JPG Preview' },
        layerHierarchy: ['01_Background_Canvas', '02_Primary_Shapes', '03_Structural_Lines', '04_Accent_Highlights'],
        technicalChecklist: [
          'Expand seluruh stroke dan convert font ke kurva',
          'Pastikan 0 bitmap embedded dan 0 open filled paths',
        ],
      };
    case 'motion-assistant':
      return {
        type: 'motion_production_spec',
        simulatedNotice: 'Output simulasi — file video MP4/MOV wajib dirender melalui Remotion & FFmpeg.',
        productionBridge: 'Remotion / FFmpeg',
        physicalRenderStatus: 'PENDING_EXTERNAL_TOOL_EXECUTION',
        videoSpec: { resolution: '3840x2160', fps: 30, durationSeconds: 12, loopable: true },
        scenes: [
          { range: '0.0s - 3.5s', action: 'Intro grid reveal dengan cubic-bezier(0.16, 1, 0.3, 1)' },
          { range: '3.5s - 9.0s', action: 'Animasi elemen utama dengan transisi modular halus' },
          { range: '9.0s - 12.0s', action: 'Seamless loop reset ke frame 0' },
        ],
      };
    case 'metadata-specialist':
      return {
        type: 'shutterstock_metadata',
        simulatedNotice: 'Output simulasi — verifikasi ulang keyword sebelum unggah Shutterstock.',
        title: 'Modern minimalist commercial digital design concept illustration on clean studio background',
        description:
          'Clean commercial stock asset collection crafted for modern business presentations, editorial layouts, and digital campaigns.',
        categories: ['Business/Finance', 'Abstract'],
        keywords: [
          'modern', 'minimalist', 'business', 'vector', 'design', 'corporate', 'concept', 'clean',
          'abstract', 'geometric', 'digital', 'commercial', 'stock', 'background', 'layout',
          'infographic', 'presentation', 'strategy', 'technology', 'workflow', 'creative', 'flat',
          'studio', 'professional', 'graphic',
        ],
      };
    case 'quality-control':
      return {
        type: 'qc_audit_report',
        simulatedNotice: 'Output simulasi — pemeriksaan kualitas teknis file fisik tetap diperlukan pasca-ekspor.',
        verdict: 'APPROVED_FOR_EXTERNAL_PRODUCTION',
        briefAlignment: 'Seluruh elemen brief, spesifikasi produksi, dan metadata sinkron.',
        metadataCompliance: 'Judul sesuai batas 200 karakter, bebas trademark terdaftar.',
        requiredManualChecks: [
          'Validasi file hasil CorelDRAW/Remotion secara visual sebelum publikasi.',
        ],
      };
    default:
      return {
        type: 'manager_final_report',
        simulatedNotice: 'Output simulasi — seluruh tahapan tercatat sebagai simulated.',
        summary: 'Konsolidasi workflow selesai dalam mode simulasi. Siap dilanjutkan ke alat produksi eksternal.',
        context: topicPreview,
      };
  }
}
