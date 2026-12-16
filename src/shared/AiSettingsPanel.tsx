import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  CircleAlert,
  Cloud,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  Plug,
  RefreshCw,
  Save,
  Send,
  Server,
  Sparkles,
  Trash2,
} from 'lucide-react';
import {
  DEFAULT_AI_CONFIG,
  isProbeCacheFresh,
  loadAiConfig,
  loadProbeCache,
  normalizeBaseUrl,
  probeAiBase,
  saveAiConfig,
  saveProbeCache,
  summarizeProviders,
  type AiConfig,
  type AiProbeResult,
} from '../utils/aiConfig';
import { requestAiChat } from '../utils/aiClient';

interface AiSettingsPanelProps {
  className?: string;
}

type ProbeState =
  | { status: 'idle' }
  | { status: 'checking' }
  | { status: 'done'; result: AiProbeResult };

type TestState =
  | { status: 'idle' }
  | { status: 'running' }
  | { status: 'ok'; message: string; latencyMs: number }
  | { status: 'error'; message: string };

function formatTime(iso: string | undefined): string {
  if (!iso) return '-';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '-';
  return date.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

/**
 * Panel Pengaturan -> Asisten AI (khusus HRD/Admin).
 * Menyimpan base URL, kunci API, dan model di perangkat ini, lalu membuktikan
 * apakah base benar-benar hidup (GET /models) dan model apa saja yang tersedia.
 */
export function AiSettingsPanel({ className = '' }: AiSettingsPanelProps) {
  const [saved, setSaved] = useState<AiConfig>(() => loadAiConfig());
  const [form, setForm] = useState<AiConfig>(() => loadAiConfig());
  const [showKey, setShowKey] = useState(false);
  const [probe, setProbe] = useState<ProbeState>(() => {
    const cache = loadProbeCache();
    return cache && isProbeCacheFresh(cache) ? { status: 'done', result: cache } : { status: 'idle' };
  });
  const [test, setTest] = useState<TestState>({ status: 'idle' });
  const [notice, setNotice] = useState<string | null>(null);
  const [modelQuery, setModelQuery] = useState('');

  const runProbe = useCallback(async (config: AiConfig) => {
    setProbe({ status: 'checking' });
    const result = await probeAiBase(config);
    saveProbeCache(result);
    setProbe({ status: 'done', result });
    return result;
  }, []);

  // Cek base otomatis saat panel dibuka, kecuali sudah ada hasil < 10 menit
  // (cek ulang bisa dipicu tombol "Cek Base & Muat Model").
  useEffect(() => {
    const cached = loadProbeCache();
    if (cached && isProbeCacheFresh(cached)) return;
    void runProbe(loadAiConfig());
  }, [runProbe]);

  const models = probe.status === 'done' ? probe.result.models : [];
  const providers = useMemo(() => summarizeProviders(models).slice(0, 8), [models]);
  const filteredModels = useMemo(() => {
    const query = modelQuery.trim().toLowerCase();
    const base = query ? models.filter((model) => model.id.toLowerCase().includes(query)) : models;
    return base.slice(0, 300);
  }, [modelQuery, models]);

  const updateField = <K extends keyof AiConfig>(key: K, value: AiConfig[K]) => {
    setForm((previous) => ({ ...previous, [key]: value }));
    setNotice(null);
    setTest({ status: 'idle' });
  };

  const handleCheck = async () => {
    setNotice(null);
    setTest({ status: 'idle' });
    const result = await runProbe({ ...form, baseUrl: normalizeBaseUrl(form.baseUrl) });
    if (result.ok && result.models.length > 0 && !form.model) {
      updateField('model', result.models[0].id);
    }
  };

  const handleSave = () => {
    const clean = saveAiConfig(form);
    setSaved(clean);
    setForm(clean);
    setNotice('Konfigurasi asisten AI disimpan di perangkat ini.');
  };

  const handleTest = async () => {
    setTest({ status: 'running' });
    setNotice(null);
    try {
      const result = await requestAiChat(
        { ...form, baseUrl: normalizeBaseUrl(form.baseUrl) },
        [
          { role: 'system', content: 'Anda asisten uji koneksi. Jawab sangat singkat.' },
          { role: 'user', content: 'Balas satu kata: siap' },
        ],
        { maxTokens: 60, timeoutMs: 45000 }
      );
      setTest({
        status: 'ok',
        message: result.content.replace(/\s+/g, ' ').slice(0, 160),
        latencyMs: result.latencyMs,
      });
    } catch (error) {
      setTest({
        status: 'error',
        message: error instanceof Error ? error.message : 'Uji kirim gagal.',
      });
    }
  };

  const handleReset = () => {
    setForm({ ...DEFAULT_AI_CONFIG });
    setNotice('Formulir dikembalikan ke nilai bawaan. Klik Simpan untuk memakai nilai ini.');
    setTest({ status: 'idle' });
  };

  const dirty =
    form.baseUrl !== saved.baseUrl ||
    form.apiKey !== saved.apiKey ||
    form.model !== saved.model ||
    form.temperature !== saved.temperature;

  const baseOk = probe.status === 'done' && probe.result.ok;
  const baseError = probe.status === 'done' && !probe.result.ok ? probe.result.error : null;

  return (
    <section
      aria-labelledby="settings-ai-heading"
      className={`rounded-3xl border border-slate-200/80 bg-white p-5 shadow-xs sm:p-6 space-y-5 ${className}`}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <span className="w-10 h-10 rounded-2xl grid place-items-center bg-[#0B2453] text-[#F3CA62] shrink-0">
            <Sparkles className="w-5 h-5" />
          </span>
          <div>
            <h2 id="settings-ai-heading" className="text-base sm:text-lg font-extrabold text-[#0B2453]">
              Asisten AI (HRD)
            </h2>
            <p className="text-xs text-slate-600 mt-0.5 max-w-2xl">
              Sambungkan panel <strong>AI</strong> ke server bergaya OpenAI (mis. 9router lokal di
              <code className="mx-1 rounded bg-slate-100 px-1 py-0.5 text-[11px] text-[#0B2453]">http://localhost:20128/v1</code>).
              Base, kunci API, dan model disimpan di perangkat ini saja &mdash; tidak dikirim ke Supabase.
            </p>
          </div>
        </div>
        <span
          className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-[11px] font-extrabold ${
            probe.status === 'checking'
              ? 'border-slate-200 bg-slate-50 text-slate-600'
              : baseOk
                ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                : baseError
                  ? 'border-rose-200 bg-rose-50 text-rose-700'
                  : 'border-slate-200 bg-slate-50 text-slate-600'
          }`}
        >
          {probe.status === 'checking' ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
          ) : baseOk ? (
            <CheckCircle2 className="w-3.5 h-3.5" />
          ) : (
            <CircleAlert className="w-3.5 h-3.5" />
          )}
          <span>
            {probe.status === 'checking'
              ? 'Mengecek base…'
              : baseOk
                ? 'Base aktif'
                : baseError
                  ? 'Base tidak aktif'
                  : 'Belum dicek'}
          </span>
        </span>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {/* 1. BASE */}
        <div className="space-y-2">
          <label htmlFor="ai-base-url" className="flex items-center gap-1.5 text-xs font-extrabold text-[#0B2453]">
            <Server className="w-3.5 h-3.5 text-[#C69214]" />
            1. Base URL
          </label>
          <input
            id="ai-base-url"
            type="text"
            inputMode="url"
            spellCheck={false}
            value={form.baseUrl}
            onChange={(event) => updateField('baseUrl', event.target.value)}
            placeholder="http://localhost:20128/v1"
            className="w-full h-11 rounded-xl border border-slate-300 bg-[#F9FBFE] px-3 text-sm font-semibold text-[#0B2453] focus:outline-none focus:ring-2 focus:ring-[#C69214]/40"
          />
          <p className="text-[11px] text-slate-500">
            Ditulis tanpa <code className="rounded bg-slate-100 px-1">/v1</code> pun tetap dirapikan otomatis.
            Base diuji dengan <code className="rounded bg-slate-100 px-1">GET /models</code>.
          </p>
        </div>

        {/* 2. API */}
        <div className="space-y-2">
          <label htmlFor="ai-api-key" className="flex items-center gap-1.5 text-xs font-extrabold text-[#0B2453]">
            <KeyRound className="w-3.5 h-3.5 text-[#C69214]" />
            2. API Key
          </label>
          <div className="relative">
            <input
              id="ai-api-key"
              type={showKey ? 'text' : 'password'}
              autoComplete="off"
              spellCheck={false}
              value={form.apiKey}
              onChange={(event) => updateField('apiKey', event.target.value)}
              placeholder="kosongkan bila server tidak meminta kunci"
              className="w-full h-11 rounded-xl border border-slate-300 bg-[#F9FBFE] pl-3 pr-11 text-sm font-semibold text-[#0B2453] focus:outline-none focus:ring-2 focus:ring-[#C69214]/40"
            />
            <button
              type="button"
              onClick={() => setShowKey((value) => !value)}
              aria-label={showKey ? 'Sembunyikan kunci API' : 'Tampilkan kunci API'}
              className="absolute right-1.5 top-1/2 -translate-y-1/2 p-2 rounded-lg text-slate-500 hover:bg-slate-100 cursor-pointer"
            >
              {showKey ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
            </button>
          </div>
          <p className="text-[11px] text-slate-500">
            Dikirim sebagai header <code className="rounded bg-slate-100 px-1">Authorization: Bearer …</code> ke base di atas saja.
          </p>
        </div>
      </div>

      {/* Status base */}
      <div
        className={`rounded-2xl border px-4 py-3 text-xs ${
          baseOk
            ? 'border-emerald-200 bg-emerald-50/70 text-emerald-800'
            : baseError
              ? 'border-rose-200 bg-rose-50/70 text-rose-800'
              : 'border-slate-200 bg-slate-50 text-slate-600'
        }`}
      >
        {probe.status === 'checking' && (
          <span className="inline-flex items-center gap-2 font-bold">
            <Loader2 className="w-4 h-4 animate-spin" />
            Menghubungi {normalizeBaseUrl(form.baseUrl) || '…'} …
          </span>
        )}
        {probe.status === 'idle' && <span className="font-semibold">Base belum dicek.</span>}
        {probe.status === 'done' && probe.result.ok && (
          <div className="space-y-1">
            <p className="font-extrabold">
              Base jalan: {probe.result.baseUrl} &bull; HTTP 200 &bull; {probe.result.latencyMs} ms &bull;{' '}
              {probe.result.models.length} model tersedia
            </p>
            <p className="text-[11px] opacity-90">
              Dicek {formatTime(probe.result.checkedAt)} WIB
              {providers.length > 0 && (
                <>
                  {' · '}penyedia: {providers.map((item) => `${item.provider} (${item.count})`).join(', ')}
                </>
              )}
            </p>
            {probe.result.models.length === 0 && (
              <p className="text-[11px] font-bold">
                Server menjawab tetapi daftar model kosong — isi id model secara manual di bagian 3.
              </p>
            )}
          </div>
        )}
        {probe.status === 'done' && !probe.result.ok && (
          <div className="space-y-1">
            <p className="font-extrabold">Base gagal dipakai: {probe.result.error}</p>
            <p className="text-[11px] opacity-90">
              Diuji {probe.result.baseUrl || '(kosong)'} &bull; {probe.result.latencyMs} ms. Pastikan server AI menyala dan
              situs ini tidak dibuka lewat <strong>https</strong> sementara base masih <strong>http</strong> (mixed content diblokir browser).
            </p>
          </div>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => void handleCheck()}
          disabled={probe.status === 'checking'}
          className="h-10 px-4 rounded-xl bg-[#0B2453] hover:bg-[#163A7A] disabled:opacity-60 text-white text-xs font-extrabold inline-flex items-center gap-1.5 shadow-xs cursor-pointer"
        >
          {probe.status === 'checking' ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
          ) : (
            <RefreshCw className="w-3.5 h-3.5 text-[#F3CA62]" />
          )}
          <span>Cek Base &amp; Muat Model</span>
        </button>
        <button
          type="button"
          onClick={() => void handleTest()}
          disabled={test.status === 'running'}
          className="h-10 px-4 rounded-xl border border-[#0B2453]/20 bg-white hover:bg-slate-50 disabled:opacity-60 text-[#0B2453] text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer"
        >
          {test.status === 'running' ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
          ) : (
            <Send className="w-3.5 h-3.5" />
          )}
          <span>Uji Kirim ke Model</span>
        </button>
        <button
          type="button"
          onClick={handleSave}
          className="h-10 px-4 rounded-xl bg-[#C69214] hover:bg-[#b18212] text-[#0B2453] text-xs font-extrabold inline-flex items-center gap-1.5 shadow-xs cursor-pointer"
        >
          <Save className="w-3.5 h-3.5" />
          <span>Simpan</span>
        </button>
        <button
          type="button"
          onClick={handleReset}
          className="h-10 px-4 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-600 text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer"
        >
          <Trash2 className="w-3.5 h-3.5" />
          <span>Bawaan</span>
        </button>
        {dirty && (
          <span className="text-[11px] font-bold text-[#C69214]">Ada perubahan belum disimpan.</span>
        )}
      </div>

      {notice && (
        <p className="rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-700">
          {notice}
        </p>
      )}
      {test.status === 'ok' && (
        <p className="rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-700">
          Uji kirim berhasil ({test.latencyMs} ms): &ldquo;{test.message}&rdquo;
        </p>
      )}
      {test.status === 'error' && (
        <p className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-700">
          Uji kirim gagal: {test.message}
        </p>
      )}

      {/* 3. MODEL */}
      <div className="space-y-2 border-t border-slate-200/80 pt-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="flex items-center gap-1.5 text-xs font-extrabold text-[#0B2453]">
            <Cloud className="w-3.5 h-3.5 text-[#C69214]" />
            3. Model &mdash; terisi otomatis dari base
          </span>
          <span className="text-[11px] font-bold text-slate-500">
            {models.length > 0 ? `${models.length} model terdeteksi` : 'belum ada daftar model'}
          </span>
        </div>

        <div className="rounded-xl border border-slate-200 bg-[#F9FBFE] px-3 py-2 flex items-center gap-2">
          <Plug className="w-3.5 h-3.5 text-[#C69214] shrink-0" />
          <span className="text-[11px] font-bold text-slate-600">Model terpakai:</span>
          <code className="text-[11px] font-extrabold text-[#0B2453] truncate">{form.model || '(belum dipilih)'}</code>
        </div>

        {models.length > 0 ? (
          <div className="space-y-2">
            <input
              type="search"
              value={modelQuery}
              onChange={(event) => setModelQuery(event.target.value)}
              placeholder="Cari model (mis. deepseek, tokenrouter, gemini)…"
              className="w-full h-10 rounded-xl border border-slate-300 bg-white px-3 text-xs font-semibold text-[#0B2453] focus:outline-none focus:ring-2 focus:ring-[#C69214]/40"
            />
            <div className="max-h-56 overflow-y-auto overscroll-contain rounded-xl border border-slate-200 bg-white divide-y divide-slate-100">
              {filteredModels.length === 0 && (
                <p className="px-3 py-3 text-xs text-slate-500">Tidak ada model yang cocok dengan pencarian.</p>
              )}
              {filteredModels.map((model) => {
                const active = model.id === form.model;
                return (
                  <button
                    key={model.id}
                    type="button"
                    onClick={() => updateField('model', model.id)}
                    aria-pressed={active}
                    className={`w-full text-left px-3 py-2 text-[11px] font-semibold transition-colors cursor-pointer ${
                      active ? 'bg-[#FFFBEB] text-[#0B2453]' : 'text-slate-600 hover:bg-slate-50'
                    }`}
                  >
                    <span className="flex items-center justify-between gap-2">
                      <span className="truncate">{model.id}</span>
                      {active && <CheckCircle2 className="w-3.5 h-3.5 text-[#C69214] shrink-0" />}
                    </span>
                    <span className="block text-[10px] font-bold uppercase tracking-wide text-slate-400">
                      {model.provider}
                    </span>
                  </button>
                );
              })}
            </div>
            {models.length > filteredModels.length && (
              <p className="text-[10px] text-slate-500">
                Menampilkan {filteredModels.length} dari {models.length} model &mdash; persempit dengan pencarian.
              </p>
            )}
          </div>
        ) : (
          <input
            type="text"
            value={form.model}
            onChange={(event) => updateField('model', event.target.value)}
            placeholder="tokenrouter/deepseek/deepseek-v4.1-flash-1017-free"
            className="w-full h-11 rounded-xl border border-slate-300 bg-white px-3 text-sm font-semibold text-[#0B2453] focus:outline-none focus:ring-2 focus:ring-[#C69214]/40"
          />
        )}

        <div className="flex items-center gap-3">
          <label htmlFor="ai-temperature" className="text-[11px] font-extrabold text-[#0B2453] shrink-0">
            Kreativitas (temperature): {form.temperature.toFixed(1)}
          </label>
          <input
            id="ai-temperature"
            type="range"
            min={0}
            max={1}
            step={0.1}
            value={form.temperature}
            onChange={(event) => updateField('temperature', Number(event.target.value))}
            className="w-full max-w-xs accent-[#C69214]"
          />
        </div>
      </div>
    </section>
  );
}
