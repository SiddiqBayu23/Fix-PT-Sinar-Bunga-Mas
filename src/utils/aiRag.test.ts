import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CHAT_STORAGE_KEY,
  buildChatSystemPrompt,
  buildRagChunks,
  buildSessionTitle,
  chunkText,
  createChatSession,
  loadChatSessions,
  retrieveContext,
  saveChatSessions,
  scoreChunks,
  tokenize,
  trimSessions,
  type ChatSession,
} from './aiRag';
import type { KeyValueStore } from './aiConfig';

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

function sessionWith(id: string, updatedAt: string, texts: Array<[('user' | 'assistant'), string]>): ChatSession {
  return {
    id,
    title: `Sesi ${id}`,
    createdAt: updatedAt,
    updatedAt,
    messages: texts.map(([role, content], index) => ({
      id: `${id}-${index}`,
      role,
      content,
      createdAt: updatedAt,
    })),
  };
}

test('tokenize membuang kata umum dan token terlalu pendek', () => {
  const tokens = tokenize('Tolong jelaskan kenapa data payroll bulan ini terlambat, dan apa solusinya?');
  assert.ok(tokens.includes('payroll'));
  assert.ok(tokens.includes('terlambat'));
  assert.ok(!tokens.includes('tolong'));
  assert.ok(!tokens.includes('dan'));
  assert.ok(!tokens.includes('ini'));
});

test('chunkText memotong teks panjang dan mempertahankan seluruh isi', () => {
  const long = 'Presensi terlambat harus direkap setiap hari. '.repeat(30);
  const chunks = chunkText(long, 120);
  assert.ok(chunks.length > 1);
  for (const chunk of chunks) {
    assert.ok(chunk.length <= 260, `chunk terlalu panjang: ${chunk.length}`);
  }
  assert.match(chunks.join(' '), /Presensi terlambat/);
  assert.equal(chunkText('   ').length, 0);
});

test('scoreChunks: chunk relevan di peringkat atas, chunk tak relevan tidak lolos', () => {
  const sessions = [
    sessionWith('a', '2026-12-01T00:00:00.000Z', [
      ['user', 'Bagaimana cara menghitung potongan PPh 21 untuk karyawan tetap?'],
      ['assistant', 'PPh 21 karyawan tetap memakai skema TER bulanan dari status PTKP.'],
    ]),
    sessionWith('b', '2026-12-02T00:00:00.000Z', [
      ['user', 'Jadwal shift divisi gudang minggu depan bagaimana?'],
      ['assistant', 'Template shift gudang dibagi tiga sif harian.'],
    ]),
  ];
  const ranked = scoreChunks('cara hitung pph 21 karyawan tetap', buildRagChunks(sessions));
  assert.ok(ranked.length > 0);
  assert.match(ranked[0].text, /PPh 21/);
  assert.ok(ranked.every((chunk) => chunk.score > 0 && chunk.score <= 1));
  assert.ok(ranked[0].matchedTerms.includes('pph'));

  // query tanpa kata kunci yang cocok -> tidak ada hasil
  assert.deepEqual(scoreChunks('zzz unik tanpa kemiripan', buildRagChunks(sessions)), []);
  assert.deepEqual(scoreChunks('', buildRagChunks(sessions)), []);
});

test('retrieveContext menyusun konteks berlabel dan bisa mengecualikan sesi aktif', () => {
  const active = sessionWith('aktif', '2026-12-03T00:00:00.000Z', [
    ['user', 'Rekap presensi terlambat bulan ini bagaimana?'],
  ]);
  const old = sessionWith('lama', '2026-11-20T00:00:00.000Z', [
    ['user', 'Cara rekap presensi terlambat tiap bulan?'],
    ['assistant', 'Buka Panel HRD lalu Presensi, filter bulan, ekspor Excel.'],
  ]);

  const withActive = retrieveContext('rekap presensi terlambat', [active, old], { topK: 4 });
  assert.ok(withActive.chunks.length > 0);
  assert.match(withActive.contextText, /HRD|Asisten/);

  const excluded = retrieveContext('rekap presensi terlambat', [active, old], {
    topK: 4,
    excludeSessionId: active.id,
  });
  assert.ok(excluded.chunks.every((chunk) => chunk.sessionId === 'lama'));

  const none = retrieveContext('topik yang sama sekali berbeda', [old], { minScore: 0.9 });
  assert.equal(none.chunks.length, 0);
  assert.equal(none.contextText, '');
});

test('buildChatSystemPrompt memuat konteks RAG, data agregat, snapshot karyawan, dan aturan PII', () => {
  const prompt = buildChatSystemPrompt({
    contextText: '[1] (2026-12-01 · Sesi lama) HRD: rekap terlambat',
    dataContext: 'Total karyawan terdaftar: 50.',
    employeeContext: '- Budi | Security | Aktif | Cek: Lengkap',
    divisionShiftsSummary: '- Security: PAGI, SIANG, MALAM',
    userName: 'Bagus Prakoso',
    today: '2026-12-13',
  });
  assert.match(prompt, /Asisten HRIS SBUM/);
  assert.match(prompt, /2026-12-13/);
  assert.match(prompt, /Total karyawan terdaftar: 50\./);
  assert.match(prompt, /Snapshot data karyawan aman/);
  assert.match(prompt, /Aturan shift aktif per divisi/);
  assert.match(prompt, /Konteks dari histori percakapan lama/);
  assert.match(prompt, /rekap terlambat/);
  assert.match(prompt, /NIK/);
  assert.match(prompt, /Bagus Prakoso/);

  const withoutContext = buildChatSystemPrompt({ contextText: '' });
  assert.match(withoutContext, /Tidak ada potongan histori lama/);
});

test('schedule_plan AI entries, reasoning, dan admin actions ikut tersimpan dan dimuat ulang', () => {
  const store = memStore();
  const session = createChatSession('Jadwal AI Security');
  saveChatSessions(
    [
      {
        ...session,
        messages: [
          {
            id: 'm-sched',
            role: 'assistant',
            content: 'Jadwal siap.',
            createdAt: session.createdAt,
            action: {
              kind: 'schedule_plan',
              state: 'pending',
              division: 'Security',
              startDate: '2026-12-21',
              endDate: '2026-12-22',
              source: 'ai',
              model: 'deepseek-test',
              reasoning: 'Rotasi merata Pagi ke Siang.',
              entries: [{ date: '2026-12-21', shiftCode: 'PAGI', primaryUids: ['u1'] }],
            },
          },
          {
            id: 'm-div',
            role: 'assistant',
            content: 'Tambah divisi.',
            createdAt: session.createdAt,
            action: { kind: 'create_division', state: 'pending', name: 'Marketing' },
          },
        ],
      },
    ],
    store
  );
  const loaded = loadChatSessions(store);
  assert.equal(loaded.length, 1);
  const sched = loaded[0].messages[0].action;
  assert.equal(sched?.kind, 'schedule_plan');
  if (sched?.kind === 'schedule_plan') {
    assert.equal(sched.source, 'ai');
    assert.equal(sched.model, 'deepseek-test');
    assert.equal(sched.entries?.length, 1);
  }
  assert.equal(loaded[0].messages[1].action?.kind, 'create_division');
});

test('buildSessionTitle memotong judul panjang', () => {
  assert.equal(buildSessionTitle('  Halo   dunia  '), 'Halo dunia');
  assert.equal(buildSessionTitle(''), 'Percakapan baru');
  const long = buildSessionTitle('a'.repeat(120));
  assert.ok(long.length <= 48);
  assert.match(long, /…$/);
});

test('aksi chat (kartu buat akun) ikut tersimpan dan terbaca kembali', () => {
  const store = memStore();
  const session = createChatSession('Buatkan user baru');
  const withAction = {
    ...session,
    messages: [
      {
        id: 'msg-1',
        role: 'assistant' as const,
        content: 'Baik, isi formulir berikut.',
        createdAt: session.createdAt,
        action: { kind: 'create_employees' as const, drafts: [], state: 'collecting' as const },
      },
      {
        id: 'msg-2',
        role: 'assistant' as const,
        content: 'Usulan siap.',
        createdAt: session.createdAt,
        action: {
          kind: 'create_employees' as const,
          drafts: [{ name: 'Budi', email: 'budi@sbm.local', division: 'Operasional', position: 'Staf' }],
          state: 'done' as const,
          results: [{ name: 'Budi', ok: true, message: 'Akun dibuat. Kata sandi awal: Rahasia12345' }],
        },
      },
    ],
  };
  saveChatSessions([withAction], store);
  const loaded = loadChatSessions(store);
  assert.equal(loaded.length, 1);
  const firstAction = loaded[0].messages[0].action;
  const secondAction = loaded[0].messages[1].action;
  assert.equal(firstAction?.kind, 'create_employees');
  assert.equal(secondAction?.kind, 'create_employees');
  if (firstAction?.kind !== 'create_employees' || secondAction?.kind !== 'create_employees') {
    throw new Error('aksi tersimpan harus berjenis create_employees');
  }
  assert.equal(firstAction.state, 'collecting');
  assert.deepEqual(firstAction.drafts, []);
  assert.equal(secondAction.state, 'done');
  assert.equal(secondAction.results?.[0].message, 'Akun dibuat. Kata sandi awal: Rahasia12345');

  // aksi rusak tidak boleh menghilangkan pesannya
  store.setItem(
    CHAT_STORAGE_KEY,
    JSON.stringify([
      {
        id: 'sesi-x',
        title: 'Rusak',
        createdAt: session.createdAt,
        updatedAt: session.createdAt,
        messages: [
          { id: 'm1', role: 'assistant', content: 'halo', createdAt: session.createdAt, action: { kind: 'lain' } },
          { id: 'm2', role: 'assistant', content: 'hai', createdAt: session.createdAt, action: { kind: 'create_employees', drafts: [], state: 'pending' } },
        ],
      },
    ])
  );
  const cleaned = loadChatSessions(store);
  assert.equal(cleaned[0].messages.length, 2);
  assert.equal(cleaned[0].messages[0].action, undefined);
  assert.equal(cleaned[0].messages[1].action, undefined, 'pending tanpa draft dibuang');
});

test('trimSessions mengurutkan terbaru di depan dan membatasi jumlah sesi', () => {
  const sessions = [
    sessionWith('lama', '2026-01-01T00:00:00.000Z', [['user', 'a']]),
    sessionWith('baru', '2026-12-01T00:00:00.000Z', [['user', 'b']]),
    sessionWith('tengah', '2026-06-01T00:00:00.000Z', [['user', 'c']]),
  ];
  const trimmed = trimSessions(sessions, 2);
  assert.deepEqual(
    trimmed.map((session) => session.id),
    ['baru', 'tengah']
  );
});

test('saveChatSessions + loadChatSessions bertahan di perangkat dan tahan data rusak', () => {
  const store = memStore();
  const session = createChatSession('Rekap presensi');
  const saved = saveChatSessions(
    [{ ...session, messages: [{ id: 'm1', role: 'user', content: 'halo', createdAt: session.createdAt }] }],
    store
  );
  const loaded = loadChatSessions(store);
  assert.equal(loaded.length, 1);
  assert.equal(loaded[0].title, 'Rekap presensi');
  assert.equal(loaded[0].messages.length, 1);
  assert.deepEqual(saved[0].id, loaded[0].id);

  store.setItem(CHAT_STORAGE_KEY, 'bukan json');
  assert.deepEqual(loadChatSessions(store), []);

  store.setItem(CHAT_STORAGE_KEY, JSON.stringify([{ id: 1 }, { id: 'ok', messages: 'bukan array' }]));
  assert.deepEqual(loadChatSessions(store), []);

  // pesan dengan peran tak dikenal dibuang, bukan membuat seluruh histori hilang
  store.setItem(
    CHAT_STORAGE_KEY,
    JSON.stringify([
      {
        id: 'sesi-1',
        title: 'Campur',
        createdAt: '2026-12-01T00:00:00.000Z',
        updatedAt: '2026-12-01T00:00:00.000Z',
        messages: [
          { id: 'a', role: 'user', content: 'pertanyaan', createdAt: '2026-12-01T00:00:00.000Z' },
          { id: 'b', role: 'system', content: 'abaikan', createdAt: '2026-12-01T00:00:00.000Z' },
        ],
      },
    ])
  );
  const cleaned = loadChatSessions(store);
  assert.equal(cleaned.length, 1);
  assert.deepEqual(
    cleaned[0].messages.map((message) => message.content),
    ['pertanyaan']
  );
});
