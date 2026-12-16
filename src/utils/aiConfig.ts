/**
 * Konfigurasi koneksi asisten AI (endpoint bergaya OpenAI: /v1/models,
 * /v1/chat/completions) untuk panel HRD.
 *
 * Semua nilai disimpan di localStorage perangkat ini saja. Kunci API TIDAK
 * pernah dikirim ke Supabase, tidak masuk repo, dan tidak ikut ter-build ke
 * bundle produksi — server yang dituju diatur oleh HRD lewat
 * Pengaturan -> Asisten AI.
 */

export interface AiConfig {
  /** Contoh: http://localhost:20128/v1 */
  baseUrl: string;
  /** Boleh kosong bila server tidak meminta kunci (9router lokal). */
  apiKey: string;
  /** Id model yang dipakai /v1/chat/completions. */
  model: string;
  /** 0..1, makin kecil makin konsisten. */
  temperature: number;
}

export interface AiModelInfo {
  id: string;
  /** Grup/penyedia: bagian sebelum "/" pertama, mis. "tokenrouter". */
  provider: string;
}

export interface AiProbeResult {
  ok: boolean;
  baseUrl: string;
  latencyMs: number;
  models: AiModelInfo[];
  error: string | null;
  checkedAt: string;
}

export interface KeyValueStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export const AI_CONFIG_STORAGE_KEY = 'sbum.ai.config.v1';
export const AI_PROBE_CACHE_KEY = 'sbum.ai.probe.v1';
export const AI_DEFAULT_BASE_URL = 'http://localhost:20128/v1';
export const AI_DEFAULT_MODEL = 'tokenrouter/deepseek/deepseek-v4.1-flash-1017-free';
/**
 * 9router lokal membangun daftar 800+ model per permintaan: respons pertama
 * (cold) pernah terukur 8,4 detik dan 417 KB, jadi batas 10 detik terlalu ketat
 * dan sempat membuat panel salah menyimpulkan "base belum aktif".
 */
export const AI_PROBE_TIMEOUT_MS = 25000;

export const DEFAULT_AI_CONFIG: AiConfig = {
  baseUrl: AI_DEFAULT_BASE_URL,
  apiKey: '',
  model: AI_DEFAULT_MODEL,
  temperature: 0.3,
};

function defaultStore(): KeyValueStore | null {
  try {
    if (typeof globalThis === 'undefined') return null;
    const store = (globalThis as { localStorage?: KeyValueStore }).localStorage;
    return store ?? null;
  } catch {
    return null;
  }
}

/**
 * Rapikan base URL: buang spasi/garis miring akhir, tambahkan skema bila user
 * hanya menulis "localhost:20128", dan tambahkan "/v1" hanya bila belum ada
 * path sama sekali (…/v1 dan …/api/v1 dibiarkan apa adanya).
 */
export function normalizeBaseUrl(raw: string): string {
  const trimmed = (raw ?? '').trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `http://${trimmed}`;
  try {
    const url = new URL(withScheme);
    if (url.pathname === '' || url.pathname === '/') {
      url.pathname = '/v1';
    }
    return url.toString().replace(/\/+$/, '');
  } catch {
    return withScheme;
  }
}

function providerOf(id: string): string {
  // Sebagian gateway membocorkan id berbentuk URL penuh (…/v1/vendor/model).
  // Label-nya pakai host agar tidak tampil sebagai penyedia "https:".
  if (/^https?:\/\//i.test(id)) {
    try {
      return new URL(id).host;
    } catch {
      return 'url';
    }
  }
  const slash = id.indexOf('/');
  if (slash <= 0) return 'lainnya';
  return id.slice(0, slash);
}

/** Terima { data:[{id}] }, { models:[{id}] }, atau array polos; buang yang kosong. */
export function parseModelList(payload: unknown): AiModelInfo[] {
  const source = Array.isArray(payload)
    ? payload
    : payload && typeof payload === 'object'
      ? ((payload as { data?: unknown; models?: unknown }).data ??
        (payload as { models?: unknown }).models ??
        [])
      : [];
  if (!Array.isArray(source)) return [];

  const seen = new Set<string>();
  const models: AiModelInfo[] = [];
  for (const item of source) {
    const rawId =
      typeof item === 'string'
        ? item
        : item && typeof item === 'object'
          ? String((item as { id?: unknown; name?: unknown; model?: unknown }).id ??
            (item as { name?: unknown }).name ??
            (item as { model?: unknown }).model ??
            '')
          : '';
    const id = rawId.trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    models.push({ id, provider: providerOf(id) });
  }
  models.sort((a, b) => {
    // Id berbentuk URL penuh tidak bisa dipakai langsung oleh /chat/completions
    // (server menjawab "No active credentials for provider: https:"), jadi
    // ditaruh paling bawah setelah semua id normal.
    const aUrl = /^https?:\/\//i.test(a.id);
    const bUrl = /^https?:\/\//i.test(b.id);
    if (aUrl !== bUrl) return aUrl ? 1 : -1;
    return a.id.localeCompare(b.id);
  });
  return models;
}

/** Daftar penyedia + jumlah modelnya, untuk ringkasan "ada model apa saja". */
export function summarizeProviders(models: AiModelInfo[]): Array<{ provider: string; count: number }> {
  const counts = new Map<string, number>();
  for (const model of models) {
    counts.set(model.provider, (counts.get(model.provider) ?? 0) + 1);
  }
  return Array.from(counts, ([provider, count]) => ({ provider, count })).sort(
    (a, b) => b.count - a.count || a.provider.localeCompare(b.provider)
  );
}

export function loadAiConfig(store: KeyValueStore | null = defaultStore()): AiConfig {
  if (!store) return { ...DEFAULT_AI_CONFIG };
  try {
    const raw = store.getItem(AI_CONFIG_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_AI_CONFIG };
    const parsed = JSON.parse(raw) as Partial<AiConfig> | null;
    if (!parsed || typeof parsed !== 'object') return { ...DEFAULT_AI_CONFIG };
    const temperature = Number(parsed.temperature);
    return {
      baseUrl:
        typeof parsed.baseUrl === 'string' && parsed.baseUrl.trim()
          ? normalizeBaseUrl(parsed.baseUrl)
          : DEFAULT_AI_CONFIG.baseUrl,
      apiKey: typeof parsed.apiKey === 'string' ? parsed.apiKey : '',
      model:
        typeof parsed.model === 'string' && parsed.model.trim()
          ? parsed.model.trim()
          : DEFAULT_AI_CONFIG.model,
      temperature: Number.isFinite(temperature)
        ? Math.min(1, Math.max(0, temperature))
        : DEFAULT_AI_CONFIG.temperature,
    };
  } catch {
    return { ...DEFAULT_AI_CONFIG };
  }
}

export function saveAiConfig(config: AiConfig, store: KeyValueStore | null = defaultStore()): AiConfig {
  const clean: AiConfig = {
    baseUrl: normalizeBaseUrl(config.baseUrl) || DEFAULT_AI_CONFIG.baseUrl,
    apiKey: (config.apiKey ?? '').trim(),
    model: (config.model ?? '').trim() || DEFAULT_AI_CONFIG.model,
    temperature: Number.isFinite(config.temperature)
      ? Math.min(1, Math.max(0, config.temperature))
      : DEFAULT_AI_CONFIG.temperature,
  };
  try {
    store?.setItem(AI_CONFIG_STORAGE_KEY, JSON.stringify(clean));
  } catch {
    /* kuota penuh / mode privat: konfigurasi tetap berlaku di sesi ini */
  }
  return clean;
}

export function clearAiConfig(store: KeyValueStore | null = defaultStore()): void {
  try {
    store?.removeItem(AI_CONFIG_STORAGE_KEY);
  } catch {
    /* diabaikan */
  }
}

/** Hasil cek base terakhir disimpan agar panel AI langsung menampilkan status. */
export function saveProbeCache(result: AiProbeResult, store: KeyValueStore | null = defaultStore()): void {
  try {
    store?.setItem(AI_PROBE_CACHE_KEY, JSON.stringify(result));
  } catch {
    /* kuota penuh: cache diabaikan, cek ulang manual */
  }
}

export function loadProbeCache(store: KeyValueStore | null = defaultStore()): AiProbeResult | null {
  if (!store) return null;
  try {
    const raw = store.getItem(AI_PROBE_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<AiProbeResult> | null;
    if (!parsed || typeof parsed !== 'object') return null;
    if (typeof parsed.baseUrl !== 'string' || typeof parsed.ok !== 'boolean') return null;
    const models = Array.isArray(parsed.models)
      ? parsed.models.filter(
          (model): model is AiModelInfo =>
            !!model && typeof model === 'object' && typeof (model as AiModelInfo).id === 'string'
        )
      : [];
    return {
      ok: parsed.ok,
      baseUrl: parsed.baseUrl,
      latencyMs: Number(parsed.latencyMs ?? 0) || 0,
      models,
      error: typeof parsed.error === 'string' ? parsed.error : null,
      checkedAt: typeof parsed.checkedAt === 'string' ? parsed.checkedAt : new Date(0).toISOString(),
    };
  } catch {
    return null;
  }
}

/** Umur cache: status "base aktif" tidak boleh dipercaya selamanya. */
export function isProbeCacheFresh(result: AiProbeResult, maxAgeMs = 10 * 60 * 1000): boolean {
  const checked = new Date(result.checkedAt).getTime();
  if (!Number.isFinite(checked)) return false;
  return Date.now() - checked <= maxAgeMs;
}

/** Pesan Indonesia untuk status HTTP yang umum, bukan "Failed to fetch". */
export function describeAiHttpError(status: number, detail: string): string {
  const tail = detail ? ` (${detail.slice(0, 160)})` : '';
  if (status === 401 || status === 403) {
    return `Kunci API ditolak server (HTTP ${status}). Periksa kolom "API Key".${tail}`;
  }
  if (status === 404) {
    return `Endpoint tidak ditemukan (HTTP 404). Pastikan base berakhiran /v1 dan server mendukung /models.${tail}`;
  }
  if (status === 429) {
    return `Server membatasi permintaan (HTTP 429). Tunggu sebentar lalu coba lagi.${tail}`;
  }
  if (status >= 500) {
    return `Server AI bermasalah (HTTP ${status}). Coba lagi beberapa saat.${tail}`;
  }
  return `Server membalas HTTP ${status}.${tail}`;
}

/** Baca potongan teks error dari respons HTTP tanpa melempar. */
async function readErrorDetail(response: Response): Promise<string> {
  try {
    const text = await response.text();
    if (!text) return '';
    try {
      const json = JSON.parse(text) as { error?: { message?: string } | string; message?: string };
      if (typeof json.error === 'string') return json.error;
      if (json.error && typeof json.error === 'object' && json.error.message) return json.error.message;
      if (json.message) return json.message;
    } catch {
      /* bukan JSON */
    }
    return text;
  } catch {
    return '';
  }
}

/**
 * Cek apakah base benar-benar hidup: GET {base}/models.
 * Tidak pernah melempar — hasilnya AiProbeResult supaya panel bisa menampilkan
 * status apa adanya (latensi, jumlah model, atau pesan gagal yang jelas).
 */
export async function probeAiBase(
  config: AiConfig,
  options: { timeoutMs?: number; fetchImpl?: typeof fetch } = {}
): Promise<AiProbeResult> {
  const baseUrl = normalizeBaseUrl(config.baseUrl);
  const checkedAt = new Date().toISOString();
  if (!baseUrl) {
    return { ok: false, baseUrl, latencyMs: 0, models: [], error: 'Base URL belum diisi.', checkedAt };
  }
  const fetchImpl = options.fetchImpl ?? (typeof fetch === 'function' ? fetch : null);
  if (!fetchImpl) {
    return { ok: false, baseUrl, latencyMs: 0, models: [], error: 'Browser ini tidak mendukung fetch.', checkedAt };
  }

  const timeoutMs = options.timeoutMs ?? AI_PROBE_TIMEOUT_MS;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const startedAt = Date.now();

  const headers: Record<string, string> = { Accept: 'application/json' };
  if (config.apiKey && config.apiKey.trim()) {
    headers.Authorization = `Bearer ${config.apiKey.trim()}`;
  }

  try {
    const response = await fetchImpl(`${baseUrl}/models`, {
      method: 'GET',
      headers,
      signal: controller.signal,
      cache: 'no-store',
    });
    const latencyMs = Date.now() - startedAt;
    if (!response.ok) {
      return {
        ok: false,
        baseUrl,
        latencyMs,
        models: [],
        error: describeAiHttpError(response.status, await readErrorDetail(response)),
        checkedAt,
      };
    }
    let payload: unknown = null;
    try {
      payload = await response.json();
    } catch {
      return {
        ok: false,
        baseUrl,
        latencyMs,
        models: [],
        error: 'Server membalas 200 tetapi isinya bukan JSON model list.',
        checkedAt,
      };
    }
    return {
      ok: true,
      baseUrl,
      latencyMs: Date.now() - startedAt,
      models: parseModelList(payload),
      error: null,
      checkedAt,
    };
  } catch (error) {
    const latencyMs = Date.now() - startedAt;
    const aborted = error instanceof Error && (error.name === 'AbortError' || error.name === 'TimeoutError');
    const message = aborted
      ? `Tidak ada jawaban dalam ${Math.round(timeoutMs / 1000)} detik — server tidak merespons.`
      : error instanceof TypeError
        ? 'Base tidak bisa dihubungi dari browser ini (server mati, alamat salah, atau diblokir CORS/mixed content).'
        : error instanceof Error
          ? error.message
          : 'Gagal menghubungi base AI.';
    return { ok: false, baseUrl, latencyMs, models: [], error: message, checkedAt };
  } finally {
    clearTimeout(timer);
  }
}
