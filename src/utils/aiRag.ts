/**
 * Histori percakapan asisten AI + pengambilan konteks (RAG) sederhana.
 *
 * RAG di sini berjalan 100% di perangkat: seluruh percakapan lama dipotong
 * menjadi chunk, lalu chunk yang paling mirip dengan pertanyaan baru diambil
 * dengan TF-IDF + cosine similarity dan disisipkan ke system prompt. Tidak ada
 * indeks vektor eksternal dan tidak ada data yang dikirim selain potongan teks
 * yang benar-benar dipakai untuk menjawab.
 */

import { normalizeCustomTable, type ExportFormat } from './aiExport';
import type { KeyValueStore } from './aiConfig';

export type ChatRole = 'user' | 'assistant';

/** Dokumen yang diunggah ke chat dan sudah dikonversi menjadi Markdown. */
export interface ChatDocument {
  id: string;
  /** Nama berkas asli (mis. `kontrak-budi.pdf`). */
  name: string;
  /** Nama berkas Markdown hasil konversi (mis. `kontrak-budi.md`). */
  markdownName: string;
  mime: string;
  size: number;
  /** Isi Markdown (dipotong agar hemat localStorage). */
  markdown: string;
  createdAt: string;
}

export interface ChatMessage {
  id: string;
  role: ChatRole;
  content: string;
  createdAt: string;
  /** Dokumen terlampir (hanya pada pesan pengguna). */
  documents?: ChatDocument[];
  /**
   * Aksi yang menunggu konfirmasi HRD (mis. usulan pembuatan akun karyawan dari
   * model atau dari format cepat `Nama | email | Divisi | Jabatan`). Model tidak
   * pernah menulis langsung ke database — kartu inilah satu-satunya jalur.
   */
  action?: ChatMessageAction;
}

export interface ChatMessageActionResult {
  name: string;
  ok: boolean;
  message: string;
}

export interface ChatEmployeeAction {
  kind: 'create_employees';
  /** Nilai mentah per calon karyawan (divalidasi ulang saat kartu dirender). */
  drafts: Array<Record<string, unknown>>;
  /**
   * `collecting` = formulir singkat ditampilkan karena HRD minta "buatkan user"
   * tanpa menyebut data wajibnya; `pending` = menunggu tombol konfirmasi.
   */
  state: 'collecting' | 'pending' | 'done' | 'cancelled';
  results?: ChatMessageActionResult[];
}

/**
 * Permintaan ekspor data karyawan. Barisnya dibangun aplikasi dari data HRIS asli
 * (model tidak menuliskan nama/gaji), jadi angka di kartu selalu sesuai database.
 */
export interface ChatExportEmployeesAction {
  kind: 'export_employees';
  state: 'ready' | 'done';
  division?: string;
  onlyActive: boolean;
  format?: ExportFormat;
}

/** Tabel hasil ketikan pengguna yang dirapikan model menjadi siap unduh. */
export interface ChatExportTableAction {
  kind: 'export_table';
  state: 'ready' | 'done';
  title: string;
  headers: string[];
  rows: string[][];
  format?: ExportFormat;
}

/** Usulan jadwal shift: menyimpan hasil susunan AI (atau fallback lokal) + parameternya. */
export interface ChatSchedulePlanAction {
  kind: 'schedule_plan';
  state: 'pending' | 'done' | 'cancelled';
  division: string;
  startDate: string;
  endDate: string;
  /** Entri hasil penyusunan AI agar pratinjau & simpan konsisten. */
  entries?: Array<{ date: string; shiftCode: string; primaryUids: string[] }>;
  source?: 'ai' | 'ai_repaired' | 'local_fallback';
  model?: string;
  reasoning?: string;
  /** Instruksi awal HRD (untuk tombol "Susun Ulang AI"). */
  instruction?: string;
  /** Jumlah entri jadwal yang tersimpan setelah konfirmasi. */
  created?: number;
  /** Penugasan yang dilewati karena bentrok dengan jadwal lama. */
  skippedConflicts?: number;
}

/** Usulan menambah divisi baru; dieksekusi lewat tombol konfirmasi. */
export interface ChatCreateDivisionAction {
  kind: 'create_division';
  state: 'pending' | 'done' | 'cancelled';
  name: string;
  error?: string;
}

/** Usulan menambah shift/jam kerja untuk divisi tertentu. */
export interface ChatDivisionShiftAction {
  kind: 'division_shift';
  state: 'pending' | 'done' | 'cancelled';
  division: string;
  name: string;
  startTime: string;
  endTime: string;
  toleranceMinutes: number;
  error?: string;
}

export type ChatMessageAction =
  | ChatEmployeeAction
  | ChatExportEmployeesAction
  | ChatExportTableAction
  | ChatSchedulePlanAction
  | ChatCreateDivisionAction
  | ChatDivisionShiftAction;

export interface ChatSession {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  messages: ChatMessage[];
}

export interface RagChunk {
  id: string;
  sessionId: string;
  sessionTitle: string;
  role: ChatRole;
  text: string;
  createdAt: string;
}

export interface ScoredChunk extends RagChunk {
  score: number;
  matchedTerms: string[];
}

export const CHAT_STORAGE_KEY = 'sbum.ai.chat.v1';
export const MAX_SESSIONS = 20;
export const MAX_MESSAGES_PER_SESSION = 120;

const STOPWORDS = new Set([
  // Indonesia
  'yang', 'untuk', 'dengan', 'dari', 'pada', 'adalah', 'itu', 'ini', 'dan', 'atau', 'juga',
  'akan', 'tidak', 'bisa', 'sudah', 'belum', 'saya', 'kamu', 'anda', 'kami', 'kita', 'mereka',
  'apa', 'apakah', 'bagaimana', 'kenapa', 'mengapa', 'berapa', 'kapan', 'dimana', 'mana',
  'tolong', 'mohon', 'bantu', 'bisa', 'ada', 'oleh', 'agar', 'supaya', 'dalam', 'ke', 'di',
  'per', 'para', 'sebagai', 'tetapi', 'tapi', 'namun', 'jika', 'kalau', 'karena', 'sebab',
  'lebih', 'paling', 'sangat', 'masih', 'perlu', 'harus', 'nya', 'pun', 'lah', 'kah',
  // Inggris
  'the', 'and', 'for', 'with', 'that', 'this', 'you', 'your', 'are', 'was', 'were', 'have',
  'has', 'had', 'will', 'would', 'can', 'could', 'should', 'what', 'which', 'who', 'how',
  'why', 'when', 'where', 'from', 'into', 'about', 'there', 'their', 'them', 'then', 'than',
  'please', 'help', 'give', 'tell',
]);

/** Token kata bermakna: huruf kecil, tanpa tanda baca, tanpa kata umum. */
export function tokenize(input: string): string[] {
  return (input ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9\u00C0-\u024F]+/g, ' ')
    .split(/\s+/)
    .filter((token) => token.length > 2 && !STOPWORDS.has(token));
}

/** Potong teks panjang menjadi chunk kalimat (maks kira-kira maxChars). */
export function chunkText(text: string, maxChars = 320): string[] {
  const clean = (text ?? '').replace(/\s+/g, ' ').trim();
  if (!clean) return [];
  if (clean.length <= maxChars) return [clean];

  const sentences = clean.split(/(?<=[.!?;:])\s+/);
  const chunks: string[] = [];
  let current = '';
  for (const sentence of sentences) {
    if (sentence.length > maxChars) {
      if (current) {
        chunks.push(current);
        current = '';
      }
      for (let i = 0; i < sentence.length; i += maxChars) {
        chunks.push(sentence.slice(i, i + maxChars).trim());
      }
      continue;
    }
    if ((current ? `${current} ${sentence}` : sentence).length > maxChars) {
      if (current) chunks.push(current);
      current = sentence;
    } else {
      current = current ? `${current} ${sentence}` : sentence;
    }
  }
  if (current) chunks.push(current);
  return chunks.filter(Boolean);
}

/** Semua percakapan -> daftar chunk yang bisa dicari (indeks RAG). */
export function buildRagChunks(sessions: ChatSession[]): RagChunk[] {
  const chunks: RagChunk[] = [];
  for (const session of sessions) {
    for (const message of session.messages) {
      const pieces = chunkText(message.content);
      pieces.forEach((text, index) => {
        chunks.push({
          id: `${message.id}#${index}`,
          sessionId: session.id,
          sessionTitle: session.title,
          role: message.role,
          text,
          createdAt: message.createdAt,
        });
      });
    }
  }
  return chunks;
}

function termVector(terms: string[], idf: (term: string) => number): Map<string, number> {
  const vector = new Map<string, number>();
  for (const term of terms) {
    vector.set(term, (vector.get(term) ?? 0) + 1);
  }
  for (const [term, count] of vector) {
    vector.set(term, count * idf(term));
  }
  return vector;
}

function cosine(a: Map<string, number>, b: Map<string, number>): number {
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (const [term, weight] of a) {
    normA += weight * weight;
    const other = b.get(term);
    if (other) dot += weight * other;
  }
  for (const weight of b.values()) normB += weight * weight;
  if (!normA || !normB) return 0;
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}

/**
 * Peringkat chunk terhadap query memakai TF-IDF + cosine.
 * Skor 0..1; chunk tanpa satu pun kata kunci tidak ikut dikembalikan.
 */
export function scoreChunks(query: string, chunks: RagChunk[]): ScoredChunk[] {
  const queryTerms = Array.from(new Set(tokenize(query)));
  if (!queryTerms.length || !chunks.length) return [];

  const chunkTerms = chunks.map((chunk) => tokenize(chunk.text));
  const documentFrequency = new Map<string, number>();
  for (const terms of chunkTerms) {
    for (const term of new Set(terms)) {
      documentFrequency.set(term, (documentFrequency.get(term) ?? 0) + 1);
    }
  }
  const total = chunks.length;
  const idf = (term: string) => Math.log((total + 1) / ((documentFrequency.get(term) ?? 0) + 1)) + 1;
  const queryVector = termVector(queryTerms, idf);

  const scored: ScoredChunk[] = [];
  chunks.forEach((chunk, index) => {
    const terms = chunkTerms[index];
    if (!terms.length) return;
    const matchedTerms = queryTerms.filter((term) => terms.includes(term));
    if (!matchedTerms.length) return;
    const score = cosine(queryVector, termVector(terms, idf));
    if (score <= 0) return;
    scored.push({ ...chunk, score, matchedTerms });
  });

  return scored.sort((a, b) => b.score - a.score);
}

export interface RetrievalResult {
  chunks: ScoredChunk[];
  contextText: string;
}

/**
 * Ambil konteks RAG untuk satu pertanyaan.
 * `excludeSessionId` dipakai saat melanjutkan percakapan yang sama agar chunk
 * dari sesi aktif tidak mendominasi (percakapan berjalan sudah dikirim utuh
 * sebagai riwayat pesan).
 */
export function retrieveContext(
  query: string,
  sessions: ChatSession[],
  options: { topK?: number; minScore?: number; excludeSessionId?: string; maxCharsPerChunk?: number } = {}
): RetrievalResult {
  const { topK = 4, minScore = 0.05, excludeSessionId, maxCharsPerChunk = 420 } = options;
  const source = excludeSessionId ? sessions.filter((s) => s.id !== excludeSessionId) : sessions;
  const ranked = scoreChunks(query, buildRagChunks(source)).filter((chunk) => chunk.score >= minScore);
  const chunks = ranked.slice(0, topK);
  const contextText = chunks
    .map((chunk, index) => {
      const when = chunk.createdAt.slice(0, 10);
      const who = chunk.role === 'user' ? 'HRD' : 'Asisten';
      const text = chunk.text.length > maxCharsPerChunk ? `${chunk.text.slice(0, maxCharsPerChunk)}…` : chunk.text;
      return `[${index + 1}] (${when} · ${chunk.sessionTitle}) ${who}: ${text}`;
    })
    .join('\n');
  return { chunks, contextText };
}

/** System prompt: persona HRIS + konteks RAG + konteks data aman (tanpa PII sensitif). */
export function buildChatSystemPrompt(params: {
  contextText: string;
  dataContext?: string;
  employeeContext?: string;
  divisionShiftsSummary?: string;
  userName?: string;
  today?: string;
  /** Daftar divisi sah, supaya usulan aksi memakai nama divisi yang benar. */
  divisions?: string[];
}): string {
  const lines = [
    'Anda "Asisten HRIS SBUM", asisten cerdas untuk tim HRD/Admin PT Sinar Bunga Mas.',
    'Jawab dalam bahasa Indonesia yang ringkas, jelas, akurat, dan praktis.',
    `Tanggal hari ini: ${params.today ?? new Date().toISOString().slice(0, 10)}.`,
  ];
  if (params.userName) {
    lines.push(`Pengguna yang sedang bertanya: ${params.userName} (peran HRD/Admin).`);
  }
  if (params.dataContext) {
    lines.push(
      '',
      'Ringkasan data HRIS saat ini:',
      params.dataContext
    );
  }
  if (params.divisionShiftsSummary) {
    lines.push(
      '',
      'Aturan shift aktif per divisi:',
      params.divisionShiftsSummary
    );
  }
  if (params.employeeContext) {
    lines.push(
      '',
      'Snapshot data karyawan aman (TANPA NIK/KK/rekening/NPWP/gaji — gunakan ini untuk menjawab cek data karyawan):',
      params.employeeContext
    );
  }
  if (params.contextText) {
    lines.push(
      '',
      'Konteks dari histori percakapan lama (RAG). Pakai bila relevan, dan sebutkan bila Anda mengutipnya:',
      params.contextText
    );
  } else {
    lines.push('', 'Tidak ada potongan histori lama yang relevan untuk pertanyaan ini.');
  }
  lines.push(
    '',
    'Format jawaban dengan **Markdown**: tebal untuk istilah penting, daftar berpoin untuk langkah,',
    'dan tabel pipa GFM (header | pemisah | baris) bila membandingkan beberapa item — misalnya',
    'rekap karyawan, kekurangan data, atau status kontrak. Jangan membungkus seluruh jawaban dalam blok kode.',
    '',
    'KEMAMPUAN 1 — INPUT USER / BUAT AKUN KARYAWAN:',
    'Anda boleh MENGAJUKAN pembuatan akun karyawan dari bahasa alami atau dokumen lampiran.',
    `Divisi yang terdaftar: ${params.divisions?.length ? params.divisions.join(', ') : '(lihat aplikasi)'}.`,
    'Ekstrak sebanyak mungkin kolom yang disebut pengguna: name, email, division, position, role (Karyawan/Supervisor/HRD), baseSalary, joinDate (YYYY-MM-DD), contractType (PKWT/PKO/PKWTT), contractEnd, phone, address, shiftCode.',
    'Bila pengguna sudah menyebut nama/email/divisi/jabatan (walau salah satunya belum lengkap), TETAP keluarkan blok JSON `create_employees` agar kartu konfirmasi interaktif langsung muncul (HRD bisa melengkapi langsung di kartu), sambil sebutkan kolom apa yang masih kosong.',
    'Akhiri jawaban dengan SATU blok kode berisi JSON persis:',
    '```json',
    '{"action":"create_employees","employees":[{"name":"Nama Lengkap","email":"email@sbm.local","division":"Operasional","position":"Staf Operasional","baseSalary":4500000}]}',
    '```',
    'Aturan: blok ini hanya usulan — HRD menekan tombol konfirmasi di kartu. Jangan mengarang email yang tidak disebut pengguna, dan jangan menyertakan NIK, kata sandi, atau nomor rekening.',
    '',
    'KEMAMPUAN 2 — MENYUSUN JADWAL SHIFT DENGAN AI (ADIL & ANTI-MONOTON):',
    'Bila HRD minta membuat/menyusun jadwal untuk divisi dan rentang tanggal tertentu (mis. "buat jadwal Security minggu depan agar tidak malam terus"), akhiri jawaban dengan SATU blok kode:',
    '```json',
    '{"action":"schedule_plan","division":"Security","startDate":"2026-12-15","endDate":"2026-12-21"}',
    '```',
    'Aplikasi lalu memanggil modul Penjadwal AI khusus yang membaca riwayat shift 14 hari terakhir, jam shift, cuti disetujui, dan instruksi HRD untuk merotasi shift secara adil (menghindari shift siang/malam terus-menerus dan transisi Malam→Pagi).',
    'Bila divisi atau rentang tanggal belum jelas, tanyakan dengan singkat.',
    '',
    'KEMAMPUAN 3 — CEK DATA KARYAWAN & EKSPOR BERKAS:',
    'Gunakan Snapshot Data Karyawan Aman di atas untuk menjawab pertanyaan tentang kelengkapan data karyawan, kontrak habis/hampir habis, keterlambatan, status aktif, atau kondisi divisi tertentu.',
    'Bila pengguna minta hasilnya diunduh sebagai Excel/CSV/Markdown, akhiri dengan blok `export_employees` atau `export_table`:',
    '```json',
    '{"action":"export_employees","division":"Security","onlyActive":true,"format":"xlsx"}',
    '```',
    'Atau untuk tabel analisis khusus dari data snapshot / data yang ditempel pengguna:',
    '```json',
    '{"action":"export_table","title":"Rekap Cek Karyawan","columns":["Nama","Divisi","Temuan"],"rows":[["Budi","Operasional","Kontrak habis"]]}',
    '```',
    'Isi `rows` hanya dari data nyata di konteks/pesan — jangan menambah baris karangan.',
    '',
    'KEMAMPUAN AKSI — cek data karyawan dari Excel/lampiran:',
    'Bila HRD melampirkan Excel/CSV untuk diperiksa sebelum impor, aplikasi membaca lampiran dan menyusun tabel validasi.',
    '',
    'KEMAMPUAN AKSI — tambah divisi & jam kerja divisi:',
    'Bila HRD minta menambah divisi, akhiri jawaban dengan SATU blok kode:',
    '```json',
    '{"action":"create_division","name":"Marketing"}',
    '```',
    'Bila HRD minta menambah shift/jam kerja untuk divisi (mis. "shift Malam jam 22:00-06:00"), akhiri dengan:',
    '```json',
    '{"action":"division_shift","division":"Security","name":"Shift Malam","startTime":"22:00","endTime":"06:00"}',
    '```',
    `Untuk division_shift, divisi harus salah satu dari: ${params.divisions?.length ? params.divisions.join(', ') : '(lihat aplikasi)'}. Nama divisi pada create_division boleh baru. Jam wajib format HH:mm 24 jam.`,
    'Kedua aksi hanya usulan: HRD menekan tombol konfirmasi di aplikasi. Jangan bilang "sudah ditambahkan" sebelum dikonfirmasi.',
    '',
    'KEMAMPUAN AUDIT HARI KERJA & SLIP GAJI:',
    'Permintaan seperti "cek 26 hari kerja bulan ini" atau "cek slip gaji masuk" dihitung aplikasi dari jadwal, absensi,',
    'cuti, dan pengaturan payroll. Jangan mengarang angka hari kerja, nominal gaji, atau nama karyawan yang bermasalah;',
    'jawab hanya dari ringkasan yang diberikan aplikasi. Bila belum ada ringkasan, arahkan HRD mengetik ulang perintah itu.',
    'Penyusunan jadwal otomatis melewati penugasan yang bentrok dengan jadwal lama (tidak menimpa), dan aplikasi',
    'menampilkan berapa penugasan dilewati.',
    '',
    'KEMAMPUAN AUDIT IDENTITAS (NIK/KTP & KK):',
    'Bila HRD meminta cek/validasi NIK, KTP, atau KK, aplikasi yang menjalankan audit lokal dan menampilkan',
    'hasilnya; Anda tidak menerima nomor identitas. Jangan menilai sendiri valid/tidaknya sebuah NIK dan jangan',
    'meminta HRD menempelkan NIK atau nomor KK di chat — arahkan ke menu Detail Karyawan / Validasi KTP/KK.',
    '',
    'Keamanan: JANGAN pernah meminta kata sandi, PIN, OTP, atau kredensial lain di chat. Untuk pembuatan akun',
    'massal, aplikasi sendiri menampilkan dialog verifikasi kata sandi pemilik sesi dan memeriksanya ke Supabase Auth;',
    'kata sandi tidak pernah dikirim ke model, tidak disimpan, dan tidak masuk histori percakapan.',
    '',
    'Aturan: jangan mengarang angka atau kebijakan yang tidak ada di konteks. Bila informasi tidak tersedia,',
    'katakan apa adanya dan sebutkan data apa yang perlu dibuka di aplikasi (mis. Panel HRD -> Payroll).',
    'Jangan pernah membocorkan NIK, nomor rekening, NPWP, atau dokumen pribadi karyawan.'
  );
  return lines.join('\n');
}

export function createId(prefix = 'id'): string {
  const cryptoRef = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  if (cryptoRef?.randomUUID) return `${prefix}_${cryptoRef.randomUUID()}`;
  return `${prefix}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
}

/** Judul sesi dari pesan pertama, dipotong agar rapi di daftar histori. */
export function buildSessionTitle(content: string, maxChars = 48): string {
  const clean = (content ?? '').replace(/\s+/g, ' ').trim();
  if (!clean) return 'Percakapan baru';
  return clean.length > maxChars ? `${clean.slice(0, maxChars - 1)}…` : clean;
}

export function createChatSession(firstMessage?: string): ChatSession {
  const now = new Date().toISOString();
  return {
    id: createId('sesi'),
    title: firstMessage ? buildSessionTitle(firstMessage) : 'Percakapan baru',
    createdAt: now,
    updatedAt: now,
    messages: [],
  };
}

/** Simpan sesi terbaru di depan, buang yang paling lama, batasi pesan per sesi. */
export function trimSessions(sessions: ChatSession[], maxSessions = MAX_SESSIONS): ChatSession[] {
  const cleaned = sessions
    .filter((session) => session && session.id)
    .map((session) => ({
      ...session,
      messages: session.messages.slice(-MAX_MESSAGES_PER_SESSION),
    }))
    .sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : a.updatedAt > b.updatedAt ? -1 : 0));
  return cleaned.slice(0, maxSessions);
}

function defaultStore(): KeyValueStore | null {
  try {
    const store = (globalThis as { localStorage?: KeyValueStore }).localStorage;
    return store ?? null;
  } catch {
    return null;
  }
}

/** Baca lampiran dokumen tersimpan; entri rusak dibuang tanpa membuang pesannya. */
function parseStoredDocuments(raw: unknown): { documents?: ChatDocument[] } | null {
  if (!Array.isArray(raw)) return null;
  const docs: ChatDocument[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const candidate = item as Partial<ChatDocument>;
    if (typeof candidate.name !== 'string' || typeof candidate.markdown !== 'string') continue;
    docs.push({
      id: typeof candidate.id === 'string' ? candidate.id : createId('doc'),
      name: candidate.name,
      markdownName:
        typeof candidate.markdownName === 'string' && candidate.markdownName.trim()
          ? candidate.markdownName
          : `${candidate.name.replace(/\.[^.]+$/, '')}.md`,
      mime: typeof candidate.mime === 'string' ? candidate.mime : 'application/octet-stream',
      size: Number.isFinite(candidate.size) ? Number(candidate.size) : 0,
      markdown: candidate.markdown.slice(0, 60000),
      createdAt: typeof candidate.createdAt === 'string' ? candidate.createdAt : new Date().toISOString(),
    });
    if (docs.length >= 3) break;
  }
  return docs.length > 0 ? { documents: docs } : null;
}

/** Baca aksi tersimpan dengan aman (histori lama tidak memuat `action`). */
function parseStoredAction(raw: unknown): { action?: ChatMessageAction } | null {
  if (!raw || typeof raw !== 'object') return null;
  const candidate = raw as Record<string, unknown>;

  if (candidate.kind === 'export_employees') {
    const division = typeof candidate.division === 'string' ? candidate.division.trim() : '';
    const format =
      candidate.format === 'csv' || candidate.format === 'md' || candidate.format === 'xlsx'
        ? candidate.format
        : undefined;
    return {
      action: {
        kind: 'export_employees',
        state: candidate.state === 'done' ? 'done' : 'ready',
        onlyActive: candidate.onlyActive !== false,
        ...(division ? { division } : {}),
        ...(format ? { format } : {}),
      },
    };
  }

  if (candidate.kind === 'create_division') {
    const name = typeof candidate.name === 'string' ? candidate.name.trim() : '';
    if (!name) return null;
    return {
      action: {
        kind: 'create_division',
        state:
          candidate.state === 'done' || candidate.state === 'cancelled' ? candidate.state : 'pending',
        name,
        ...(typeof candidate.error === 'string' ? { error: candidate.error } : {}),
      },
    };
  }

  if (candidate.kind === 'division_shift') {
    const division = typeof candidate.division === 'string' ? candidate.division.trim() : '';
    const name = typeof candidate.name === 'string' ? candidate.name.trim() : '';
    const startTime = typeof candidate.startTime === 'string' ? candidate.startTime.trim() : '';
    const endTime = typeof candidate.endTime === 'string' ? candidate.endTime.trim() : '';
    if (!division || !name || !startTime || !endTime) return null;
    return {
      action: {
        kind: 'division_shift',
        state:
          candidate.state === 'done' || candidate.state === 'cancelled' ? candidate.state : 'pending',
        division,
        name,
        startTime,
        endTime,
        toleranceMinutes:
          typeof candidate.toleranceMinutes === 'number' ? candidate.toleranceMinutes : 10,
        ...(typeof candidate.error === 'string' ? { error: candidate.error } : {}),
      },
    };
  }

  if (candidate.kind === 'schedule_plan') {
    const division = typeof candidate.division === 'string' ? candidate.division.trim() : '';
    const startDate = typeof candidate.startDate === 'string' ? candidate.startDate.trim() : '';
    const endDate = typeof candidate.endDate === 'string' ? candidate.endDate.trim() : '';
    if (!division || !/^\d{4}-\d{2}-\d{2}$/.test(startDate) || !/^\d{4}-\d{2}-\d{2}$/.test(endDate)) {
      return null;
    }
    const created = typeof candidate.created === 'number' ? candidate.created : undefined;
    const skippedConflicts =
      typeof candidate.skippedConflicts === 'number' ? candidate.skippedConflicts : undefined;
    const entries = Array.isArray(candidate.entries)
      ? candidate.entries
          .filter(
            (e): e is { date: string; shiftCode: string; primaryUids: string[] } =>
              Boolean(e) &&
              typeof e === 'object' &&
              typeof (e as { date?: unknown }).date === 'string' &&
              typeof (e as { shiftCode?: unknown }).shiftCode === 'string' &&
              Array.isArray((e as { primaryUids?: unknown }).primaryUids)
          )
          .map((e) => ({
            date: e.date,
            shiftCode: e.shiftCode,
            primaryUids: e.primaryUids.map((u) => String(u)).filter(Boolean),
          }))
      : undefined;
    const source =
      candidate.source === 'ai' ||
      candidate.source === 'ai_repaired' ||
      candidate.source === 'local_fallback'
        ? candidate.source
        : undefined;
    return {
      action: {
        kind: 'schedule_plan',
        state:
          candidate.state === 'done' || candidate.state === 'cancelled' ? candidate.state : 'pending',
        division,
        startDate,
        endDate,
        ...(entries && entries.length > 0 ? { entries } : {}),
        ...(source ? { source } : {}),
        ...(typeof candidate.model === 'string' ? { model: candidate.model } : {}),
        ...(typeof candidate.reasoning === 'string' ? { reasoning: candidate.reasoning } : {}),
        ...(typeof candidate.instruction === 'string' ? { instruction: candidate.instruction } : {}),
        ...(created !== undefined ? { created } : {}),
        ...(skippedConflicts !== undefined ? { skippedConflicts } : {}),
      },
    };
  }

  if (candidate.kind === 'export_table') {
    const table = normalizeCustomTable({
      title: candidate.title,
      columns: candidate.columns,
      headers: candidate.headers,
      rows: candidate.rows,
    });
    if (!table) return null;
    const format =
      candidate.format === 'csv' || candidate.format === 'md' || candidate.format === 'xlsx'
        ? candidate.format
        : undefined;
    return {
      action: {
        kind: 'export_table',
        state: candidate.state === 'done' ? 'done' : 'ready',
        title: table.title,
        headers: table.headers,
        rows: table.rows,
        ...(format ? { format } : {}),
      },
    };
  }

  if (candidate.kind !== 'create_employees' || !Array.isArray(candidate.drafts)) return null;
  const drafts = candidate.drafts.filter(
    (draft): draft is Record<string, unknown> => !!draft && typeof draft === 'object'
  );
  const state =
    candidate.state === 'done' || candidate.state === 'cancelled' || candidate.state === 'collecting'
      ? candidate.state
      : 'pending';
  // Formulir pengumpulan data boleh tanpa draft; kartu konfirmasi wajib punya draft.
  if (drafts.length === 0 && state !== 'collecting') return null;
  const results = Array.isArray(candidate.results)
    ? candidate.results
        .filter(
          (result): result is ChatMessageActionResult =>
            !!result && typeof result === 'object' && typeof (result as ChatMessageActionResult).message === 'string'
        )
        .map((result) => ({
          name: String(result.name ?? ''),
          ok: Boolean(result.ok),
          message: result.message,
        }))
    : undefined;
  return {
    action: {
      kind: 'create_employees',
      drafts,
      state,
      ...(results && results.length > 0 ? { results } : {}),
    },
  };
}

export function loadChatSessions(store: KeyValueStore | null = defaultStore()): ChatSession[] {
  if (!store) return [];
  try {
    const raw = store.getItem(CHAT_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    const sessions: ChatSession[] = [];
    for (const item of parsed) {
      if (!item || typeof item !== 'object') continue;
      const record = item as Partial<ChatSession>;
      if (typeof record.id !== 'string' || !Array.isArray(record.messages)) continue;
      const messages: ChatMessage[] = [];
      for (const message of record.messages) {
        if (!message || typeof message !== 'object') continue;
        const candidate = message as Partial<ChatMessage>;
        if (typeof candidate.content !== 'string') continue;
        if (candidate.role !== 'user' && candidate.role !== 'assistant') continue;
        messages.push({
          id: typeof candidate.id === 'string' ? candidate.id : createId('msg'),
          role: candidate.role,
          content: candidate.content,
          createdAt: typeof candidate.createdAt === 'string' ? candidate.createdAt : new Date().toISOString(),
          ...(parseStoredAction((candidate as { action?: unknown }).action) ?? {}),
          ...(parseStoredDocuments((candidate as { documents?: unknown }).documents) ?? {}),
        });
      }
      sessions.push({
        id: record.id,
        title: typeof record.title === 'string' && record.title.trim() ? record.title : 'Percakapan baru',
        createdAt: typeof record.createdAt === 'string' ? record.createdAt : new Date().toISOString(),
        updatedAt: typeof record.updatedAt === 'string' ? record.updatedAt : new Date().toISOString(),
        messages,
      });
    }
    return trimSessions(sessions);
  } catch {
    return [];
  }
}

export function saveChatSessions(
  sessions: ChatSession[],
  store: KeyValueStore | null = defaultStore()
): ChatSession[] {
  const trimmed = trimSessions(sessions);
  try {
    store?.setItem(CHAT_STORAGE_KEY, JSON.stringify(trimmed));
  } catch {
    /* kuota penuh: histori tetap hidup di memori sesi ini */
  }
  return trimmed;
}
