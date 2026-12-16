import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AI_CONFIG_STORAGE_KEY,
  DEFAULT_AI_CONFIG,
  normalizeBaseUrl,
  parseModelList,
  probeAiBase,
  saveAiConfig,
  loadAiConfig,
  summarizeProviders,
  loadProbeCache,
  saveProbeCache,
  isProbeCacheFresh,
  AI_PROBE_CACHE_KEY,
  type KeyValueStore,
} from './aiConfig';

function memStore(): KeyValueStore {
  const map = new Map<string, string>();
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => {
      map.set(key, value);
    },
    removeItem: (key) => {
      map.delete(key);
    },
  };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

test('normalizeBaseUrl merapikan alamat tanpa path dan tanpa skema', () => {
  assert.equal(normalizeBaseUrl('localhost:20128'), 'http://localhost:20128/v1');
  assert.equal(normalizeBaseUrl('http://localhost:20128/v1/'), 'http://localhost:20128/v1');
  assert.equal(normalizeBaseUrl('  http://localhost:20128  '), 'http://localhost:20128/v1');
  // path yang sudah ada dibiarkan apa adanya (jangan dobel /v1)
  assert.equal(normalizeBaseUrl('https://router.example.com/api/v1'), 'https://router.example.com/api/v1');
  assert.equal(normalizeBaseUrl(''), '');
});

test('parseModelList menerima bentuk data/models/array dan membuang duplikat', () => {
  const fromData = parseModelList({
    object: 'list',
    data: [{ id: 'bandel/deepseek-v4.1-flash' }, { id: 'bandel/deepseek-v4.1-flash' }, { id: '' }],
  });
  assert.deepEqual(fromData, [{ id: 'bandel/deepseek-v4.1-flash', provider: 'bandel' }]);

  const fromModels = parseModelList({ models: [{ id: 'tokenrouter/openai/gpt-5.5' }] });
  assert.equal(fromModels[0].provider, 'tokenrouter');

  const fromArray = parseModelList(['claude-opus-5', { name: 'gemini-3.5-flash' }]);
  assert.deepEqual(
    fromArray.map((model) => model.id),
    ['claude-opus-5', 'gemini-3.5-flash']
  );

  assert.deepEqual(parseModelList(null), []);
  assert.deepEqual(parseModelList({ data: 'bukan array' }), []);
});

test('summarizeProviders menghitung model per penyedia', () => {
  const summary = summarizeProviders([
    { id: 'cl/a', provider: 'cl' },
    { id: 'cl/b', provider: 'cl' },
    { id: 'tokenrouter/x', provider: 'tokenrouter' },
  ]);
  assert.deepEqual(summary, [
    { provider: 'cl', count: 2 },
    { provider: 'tokenrouter', count: 1 },
  ]);
});

test('probeAiBase: base hidup -> ok beserta daftar model', async () => {
  const result = await probeAiBase(
    { ...DEFAULT_AI_CONFIG, baseUrl: 'localhost:20128' },
    {
      fetchImpl: (async (input: RequestInfo | URL, init?: RequestInit) => {
        assert.equal(String(input), 'http://localhost:20128/v1/models');
        assert.equal((init?.headers as Record<string, string>).Authorization, undefined);
        return jsonResponse({ data: [{ id: 'a/one' }, { id: 'b/two' }] });
      }) as typeof fetch,
    }
  );
  assert.equal(result.ok, true);
  assert.equal(result.baseUrl, 'http://localhost:20128/v1');
  assert.deepEqual(
    result.models.map((model) => model.id),
    ['a/one', 'b/two']
  );
  assert.equal(result.error, null);
});

test('probeAiBase: kunci API dikirim sebagai Bearer dan HTTP 401 dijelaskan', async () => {
  let seenAuth = '';
  const unauthorized = await probeAiBase(
    { baseUrl: 'http://localhost:20128/v1', apiKey: ' rahasia ', model: 'm', temperature: 0 },
    {
      fetchImpl: (async (_input: RequestInfo | URL, init?: RequestInit) => {
        seenAuth = String((init?.headers as Record<string, string>).Authorization);
        return new Response(JSON.stringify({ error: { message: 'invalid api key' } }), { status: 401 });
      }) as typeof fetch,
    }
  );
  assert.equal(seenAuth, 'Bearer rahasia');
  assert.equal(unauthorized.ok, false);
  assert.match(String(unauthorized.error), /Kunci API ditolak/);
});

test('probeAiBase: server mati (TypeError) dan timeout (abort) tidak melempar', async () => {
  const offline = await probeAiBase(
    { ...DEFAULT_AI_CONFIG, baseUrl: 'http://localhost:1/v1' },
    {
      fetchImpl: (async () => {
        throw new TypeError('Failed to fetch');
      }) as typeof fetch,
    }
  );
  assert.equal(offline.ok, false);
  assert.match(String(offline.error), /tidak bisa dihubungi/);

  const slow = await probeAiBase(
    { ...DEFAULT_AI_CONFIG, baseUrl: 'http://localhost:20128/v1' },
    {
      timeoutMs: 30,
      fetchImpl: ((_input: RequestInfo | URL, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            const error = new Error('aborted');
            error.name = 'AbortError';
            reject(error);
          });
        })) as typeof fetch,
    }
  );
  assert.equal(slow.ok, false);
  assert.match(String(slow.error), /tidak merespons/);
});

test('probeAiBase: 200 tanpa model tetap dianggap base hidup', async () => {
  const empty = await probeAiBase(DEFAULT_AI_CONFIG, {
    fetchImpl: (async () => jsonResponse({ object: 'list', data: [] })) as typeof fetch,
  });
  assert.equal(empty.ok, true);
  assert.equal(empty.models.length, 0);
});

test('saveAiConfig + loadAiConfig menyimpan di perangkat dan merapikan nilai', () => {
  const store = memStore();
  const saved = saveAiConfig(
    { baseUrl: 'localhost:20128', apiKey: '  kunci  ', model: '  bandel/x  ', temperature: 7 },
    store
  );
  assert.deepEqual(saved, {
    baseUrl: 'http://localhost:20128/v1',
    apiKey: 'kunci',
    model: 'bandel/x',
    temperature: 1,
  });
  assert.deepEqual(loadAiConfig(store), saved);

  store.setItem(AI_CONFIG_STORAGE_KEY, 'bukan json');
  assert.deepEqual(loadAiConfig(store), DEFAULT_AI_CONFIG);

  store.setItem(AI_CONFIG_STORAGE_KEY, JSON.stringify({ baseUrl: 'x', model: '' }));
  const fallback = loadAiConfig(store);
  assert.equal(fallback.baseUrl, 'http://x/v1');
  assert.equal(fallback.model, DEFAULT_AI_CONFIG.model);
});

test('cache hasil cek base: dibaca ulang, ditolak bila kedaluwarsa atau rusak', () => {
  const store = memStore();
  const result = {
    ok: true,
    baseUrl: 'http://localhost:20128/v1',
    latencyMs: 8400,
    models: [{ id: 'bandel/x', provider: 'bandel' }],
    error: null,
    checkedAt: new Date().toISOString(),
  };
  saveProbeCache(result, store);
  assert.deepEqual(loadProbeCache(store), result);
  assert.equal(isProbeCacheFresh(loadProbeCache(store) as never), true);

  saveProbeCache({ ...result, checkedAt: new Date(Date.now() - 60 * 60 * 1000).toISOString() }, store);
  assert.equal(isProbeCacheFresh(loadProbeCache(store) as never), false);

  store.setItem(AI_PROBE_CACHE_KEY, JSON.stringify({ baseUrl: 'x' }));
  assert.equal(loadProbeCache(store), null);
  store.setItem(AI_PROBE_CACHE_KEY, '{rusak');
  assert.equal(loadProbeCache(store), null);
});
