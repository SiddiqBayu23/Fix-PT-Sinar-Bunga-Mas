/**
 * Klien chat untuk endpoint bergaya OpenAI (POST {base}/chat/completions).
 * Dipakai panel AI (roles/admin/AiAssistantView.tsx) dan tombol "Uji Kirim"
 * di Pengaturan -> Asisten AI.
 */

import { describeAiHttpError, normalizeBaseUrl, type AiConfig } from './aiConfig';

export interface AiChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface AiChatUsage {
  promptTokens: number;
  completionTokens: number;
}

export interface AiChatResult {
  content: string;
  model: string;
  latencyMs: number;
  usage: AiChatUsage | null;
}

export class AiRequestError extends Error {
  status: number | null;

  constructor(message: string, status: number | null = null) {
    super(message);
    this.name = 'AiRequestError';
    this.status = status;
  }
}

interface ChatCompletionChoice {
  message?: {
    content?: unknown;
    reasoning_content?: unknown;
  };
  text?: unknown;
}

interface ChatCompletionPayload {
  model?: unknown;
  choices?: unknown;
  usage?: { prompt_tokens?: unknown; completion_tokens?: unknown } | null;
  error?: { message?: unknown } | string;
}

function pickContent(payload: ChatCompletionPayload): string {
  const choices = Array.isArray(payload.choices) ? (payload.choices as ChatCompletionChoice[]) : [];
  const first = choices[0];
  if (!first) return '';
  const content = first.message?.content;
  if (typeof content === 'string' && content.trim()) return content.trim();
  if (Array.isArray(content)) {
    const joined = content
      .map((part) =>
        part && typeof part === 'object' && typeof (part as { text?: unknown }).text === 'string'
          ? (part as { text: string }).text
          : ''
      )
      .join('')
      .trim();
    if (joined) return joined;
  }
  if (typeof first.text === 'string' && first.text.trim()) return first.text.trim();
  // Sebagian model "reasoning" mengisi reasoning_content lebih dulu saat
  // max_tokens sangat kecil; lebih baik menampilkan itu daripada pesan kosong.
  const reasoning = first.message?.reasoning_content;
  if (typeof reasoning === 'string' && reasoning.trim()) return reasoning.trim();
  return '';
}

/**
 * Kirim percakapan ke model. Melempar AiRequestError berbahasa Indonesia bila
 * gagal, sehingga komponen cukup menampilkan `error.message`.
 */
export async function requestAiChat(
  config: AiConfig,
  messages: AiChatMessage[],
  options: { timeoutMs?: number; maxTokens?: number; fetchImpl?: typeof fetch; signal?: AbortSignal } = {}
): Promise<AiChatResult> {
  const baseUrl = normalizeBaseUrl(config.baseUrl);
  if (!baseUrl) throw new AiRequestError('Base URL asisten AI belum diatur (Pengaturan -> Asisten AI).');
  if (!config.model || !config.model.trim()) throw new AiRequestError('Model asisten AI belum dipilih.');

  const fetchImpl = options.fetchImpl ?? (typeof fetch === 'function' ? fetch : null);
  if (!fetchImpl) throw new AiRequestError('Browser ini tidak mendukung fetch.');

  const timeoutMs = options.timeoutMs ?? 60000;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const abortBridge = () => controller.abort();
  options.signal?.addEventListener('abort', abortBridge);
  const startedAt = Date.now();

  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (config.apiKey && config.apiKey.trim()) {
    headers.Authorization = `Bearer ${config.apiKey.trim()}`;
  }

  try {
    const response = await fetchImpl(`${baseUrl}/chat/completions`, {
      method: 'POST',
      headers,
      signal: controller.signal,
      cache: 'no-store',
      body: JSON.stringify({
        model: config.model,
        messages,
        temperature: Number.isFinite(config.temperature) ? config.temperature : 0.3,
        max_tokens: options.maxTokens ?? 900,
        stream: false,
      }),
    });

    if (!response.ok) {
      const detail = await response.text().catch(() => '');
      throw new AiRequestError(describeAiHttpError(response.status, detail), response.status);
    }

    let payload: ChatCompletionPayload;
    try {
      payload = (await response.json()) as ChatCompletionPayload;
    } catch {
      throw new AiRequestError('Server membalas 200 tetapi isinya bukan JSON chat completion.');
    }

    if (payload.error) {
      const message =
        typeof payload.error === 'string'
          ? payload.error
          : typeof payload.error.message === 'string'
            ? payload.error.message
            : 'Server AI membalas error.';
      throw new AiRequestError(message);
    }

    const content = pickContent(payload);
    if (!content) {
      throw new AiRequestError(
        'Model mengembalikan jawaban kosong. Coba lagi, atau pilih model lain di Pengaturan -> Asisten AI.'
      );
    }

    const usage = payload.usage
      ? {
          promptTokens: Number(payload.usage.prompt_tokens ?? 0),
          completionTokens: Number(payload.usage.completion_tokens ?? 0),
        }
      : null;

    return {
      content,
      model: typeof payload.model === 'string' ? payload.model : config.model,
      latencyMs: Date.now() - startedAt,
      usage,
    };
  } catch (error) {
    if (error instanceof AiRequestError) throw error;
    const aborted = error instanceof Error && (error.name === 'AbortError' || error.name === 'TimeoutError');
    if (aborted) {
      throw new AiRequestError(`Tidak ada jawaban dalam ${Math.round(timeoutMs / 1000)} detik. Server AI terlalu lama merespons.`);
    }
    if (error instanceof TypeError) {
      throw new AiRequestError(
        'Base AI tidak bisa dihubungi dari browser ini (server mati, alamat salah, atau diblokir CORS / mixed content saat situs dibuka lewat https).'
      );
    }
    throw new AiRequestError(error instanceof Error ? error.message : 'Gagal menghubungi server AI.');
  } finally {
    clearTimeout(timer);
    options.signal?.removeEventListener('abort', abortBridge);
  }
}
