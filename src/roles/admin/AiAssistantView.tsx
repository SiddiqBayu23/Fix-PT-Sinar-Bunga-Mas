import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Bot,
  CheckCircle2,
  CircleAlert,
  Database,
  Eraser,
  History,
  Loader2,
  FileText,
  MessageSquare,
  Paperclip,
  Search,
  Send,
  Settings2,
  Sparkles,
  Trash2,
  User,
} from 'lucide-react';
import { useHris } from '../../context/HrisContext';
import { MarkdownView } from '../../shared/MarkdownView';
import { AiAdminActionCard } from './AiAdminActionCard';
import { AiEmployeeActionCard } from './AiEmployeeActionCard';
import { AiExportCard } from './AiExportCard';
import { AiReauthDialog } from './AiReauthDialog';
import { AiScheduleCard } from './AiScheduleCard';
import {
  buildAiSchedulePrompt,
  buildFairSchedulePlan,
  collectApprovedLeaveDates,
  detectScheduleIntent,
  evaluateScheduleFairness,
  finalizeAiSchedulePlan,
  listDates,
  parseAiScheduleReply,
  selectPlanningShifts,
  type ParsedAiScheduleReply,
  type SchedulePlan,
  type ScheduleShiftInfo,
} from '../../utils/schedulePlanner';
import {
  buildEmployeeAiContext,
  buildEmployeeDataAudit,
} from '../../utils/employeeDataAudit';
import {
  detectAddDivisionIntent,
  detectDivisionShiftIntent,
  detectEmployeeDataCheckIntent,
  detectPayslipAuditIntent,
  detectWorkDaysAuditIntent,
  resolvePeriodFromText,
} from '../../utils/aiHrdIntents';
import {
  auditWorkDays,
  buildWorkDaysAuditNarrative,
  buildWorkDaysAuditTable,
} from '../../utils/workDaysAudit';
import {
  auditPayslipPeriod,
  buildPayslipAuditNarrative,
  buildPayslipAuditTable,
} from '../../utils/payrollAudit';
import {
  buildEmployeeTable,
  buildTableFromPastedRows,
  detectEmployeeExportIntent,
  detectExportFormat,
  exportFileName,
  looksLikePastedRows,
  tableToCsv,
  tableToMarkdown,
  wantsFileExport,
  type ExportEmployee,
  type ExportFormat,
} from '../../utils/aiExport';
import { downloadSpreadsheet } from '../../utils/xlsxIo';
import { downloadTextFile } from '../../utils/exportUtils';
import {
  buildIdentityAuditNarrative,
  buildIdentityAuditTable,
  detectIdentityAuditIntent,
  summarizeIdentityAudit,
  type IdentityDocumentStatus,
  type IdentitySubject,
} from '../../utils/identityAudit';
import {
  evaluateEmployeeDocumentVerification,
  resolveDivisionShiftRule,
  resolveShiftTemplate,
  shiftTemplateName,
} from '../../utils/hrisLogic';
import {
  DOCUMENT_ACCEPT,
  MAX_DOCUMENT_LABEL,
  buildDocumentContext,
  convertFileToMarkdown,
  formatBytes,
  type ConvertedDocument,
} from '../../utils/documentToMarkdown';
import type { AttendanceRecord, Division, Employee, LeaveRequest, OvertimeRequest } from '../../types/hris';
import { loadAiConfig, loadProbeCache, isProbeCacheFresh, probeAiBase, saveProbeCache, type AiConfig, type AiProbeResult } from '../../utils/aiConfig';
import { requestAiChat, type AiChatMessage } from '../../utils/aiClient';
import { BULK_EMPLOYEE_REAUTH_THRESHOLD, verifyPasswordForUser } from '../../utils/reauth';
import { supabase } from '../../supabase';
import {
  buildChatSystemPrompt,
  buildRagChunks,
  buildSessionTitle,
  createChatSession,
  createId,
  loadChatSessions,
  retrieveContext,
  saveChatSessions,
  scoreChunks,
  trimSessions,
  type ChatExportEmployeesAction,
  type ChatExportTableAction,
  type ChatSchedulePlanAction,
  type ChatMessageAction,
  type ChatSession,
  type ScoredChunk,
} from '../../utils/aiRag';
import {
  buildActionRows,
  buildEmployeeValidationTable,
  extractActionBlocks,
  extractAdminActionBlocks,
  extractExportBlocks,
  extractScheduleBlocks,
  hasCreateEmployeeIntent,
  isBareCreateEmployeeRequest,
  parseEmployeeDraftsFromDocuments,
  parseQuickEmployeeLines,
  summarizeActionRows,
} from '../../utils/aiActions';
import type { EmployeeImportRow } from '../../utils/employeeImport';

/** Ambil hanya kolom yang aman diekspor (tanpa NIK, rekening, atau gaji). */
function toExportEmployee(employee: Employee): ExportEmployee {
  return {
    uid: employee.uid,
    nik: employee.nik,
    name: employee.name,
    email: employee.email,
    division: employee.division,
    position: employee.position,
    role: employee.role,
    active: employee.active,
    attendanceExempt: employee.attendanceExempt === true,
    joinDate: employee.joinDate,
    shiftCode: employee.shiftCode,
  };
}

interface AiAssistantViewProps {
  /** Membuka Pengaturan (bagian Asisten AI) dari panel AI. */
  onOpenSettings: () => void;
}

type SubTab = 'chat' | 'histori';

function wibDateString(date = new Date()): string {
  const wib = new Date(date.getTime() + 7 * 60 * 60 * 1000);
  return wib.toISOString().slice(0, 10);
}

function formatDateTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '-';
  return date.toLocaleString('id-ID', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

/**
 * Ringkasan agregat untuk konteks model. Sengaja TANPA data pribadi: hanya
 * hitungan, divisi, dan status — bukan nama, NIK, gaji, atau dokumen.
 */
function buildDataContext(params: {
  employees: Employee[];
  attendance: AttendanceRecord[];
  leaves: LeaveRequest[];
  overtimes: OvertimeRequest[];
}): string {
  const { employees, attendance, leaves, overtimes } = params;
  if (!employees.length) return '';
  const today = wibDateString();
  const active = employees.filter((employee) => employee.active).length;
  const exempt = employees.filter((employee) => employee.attendanceExempt === true).length;
  const divisions = new Map<string, number>();
  for (const employee of employees) {
    if (!employee.active) continue;
    divisions.set(employee.division, (divisions.get(employee.division) ?? 0) + 1);
  }
  const todayAttendance = attendance.filter((record) => record.date === today);
  const late = todayAttendance.filter((record) => (record.lateMinutes ?? 0) > 0).length;
  const pendingLeaves = leaves.filter((request) => request.status === 'Menunggu').length;
  const pendingOvertimes = overtimes.filter((request) => request.status === 'Menunggu').length;

  return [
    `Total karyawan terdaftar: ${employees.length} (aktif ${active}, bebas absen ${exempt}).`,
    `Divisi aktif: ${Array.from(divisions, ([name, count]) => `${name} ${count}`).join(', ')}.`,
    `Presensi ${today}: ${todayAttendance.length} catatan masuk, ${late} di antaranya terlambat.`,
    `Pengajuan cuti/izin menunggu persetujuan: ${pendingLeaves}. Pengajuan lembur menunggu: ${pendingOvertimes}.`,
  ].join('\n');
}

function upsertSession(sessions: ChatSession[], next: ChatSession): ChatSession[] {
  const others = sessions.filter((session) => session.id !== next.id);
  return trimSessions([next, ...others]);
}

export function AiAssistantView({ onOpenSettings }: AiAssistantViewProps) {
  const {
    currentUser,
    employees,
    attendance,
    leaves,
    overtimes,
    divisions,
    addDivision,
    addEmployeeByHrd,
    employeeDocuments,
    employeeDocumentMeta,
    employeeContracts,
    divisionShiftRules,
    saveCustomDivisionSession,
    saveShiftRoster,
    schedules,
    payrollSettings,
    userPayrollConfigs,
    payslipComponents,
    wibNow,
  } = useHris();

  const [config, setConfig] = useState<AiConfig>(() => loadAiConfig());
  const [probe, setProbe] = useState<AiProbeResult | null>(() => {
    const cache = loadProbeCache();
    return cache && isProbeCacheFresh(cache) ? cache : null;
  });
  const [probing, setProbing] = useState(false);
  const [sessions, setSessions] = useState<ChatSession[]>(() => loadChatSessions());
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);
  const [subTab, setSubTab] = useState<SubTab>('chat');
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [busyLabel, setBusyLabel] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** Permintaan verifikasi kata sandi untuk pembuatan akun massal. */
  const [reauthRequest, setReauthRequest] = useState<{
    sessionId: string;
    messageId: string;
    count: number;
    error?: string;
  } | null>(null);
  const [reauthBusy, setReauthBusy] = useState(false);
  const [retrievalBadge, setRetrievalBadge] = useState<{ query: string; chunks: ScoredChunk[] } | null>(null);
  const [showRetrieval, setShowRetrieval] = useState(false);
  const [historyQuery, setHistoryQuery] = useState('');
  /** Dokumen yang sudah dikonversi ke Markdown dan menunggu dikirim bersama pesan. */
  const [pendingDocs, setPendingDocs] = useState<ConvertedDocument[]>([]);
  const [docBusy, setDocBusy] = useState(false);
  const [docError, setDocError] = useState<string | null>(null);
  const [docPreview, setDocPreview] = useState<{ name: string; markdown: string } | null>(null);
  const docInputRef = useRef<HTMLInputElement | null>(null);
  /** Tinggi kartu chat dihitung agar kolom input selalu menempel di dasar layar. */
  const chatSectionRef = useRef<HTMLElement | null>(null);
  const [chatHeight, setChatHeight] = useState<number | null>(null);
  const [ragQuery, setRagQuery] = useState('');
  const [ragPreview, setRagPreview] = useState<ScoredChunk[] | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);

  const dataContext = useMemo(
    () => buildDataContext({ employees, attendance, leaves, overtimes }),
    [attendance, employees, leaves, overtimes]
  );

  const employeeAudit = useMemo(
    () =>
      buildEmployeeDataAudit({
        employees,
        attendance,
        schedules,
        leaves,
        employeeDocuments,
        employeeDocumentMeta,
        employeeContracts,
        today: wibNow.isoDate,
      }),
    [
      attendance,
      employeeContracts,
      employeeDocumentMeta,
      employeeDocuments,
      employees,
      leaves,
      schedules,
      wibNow.isoDate,
    ]
  );

  const employeeNames = useMemo(
    () => Object.fromEntries(employees.map((employee) => [employee.uid, employee.name])),
    [employees]
  );

  const divisionShiftsSummary = useMemo(
    () =>
      divisions
        .map((division) => {
          const rule = resolveDivisionShiftRule(division as Division, divisionShiftRules);
          const labels = rule.allowedShiftCodes
            .filter((code) => code.trim().length > 0)
            .map((code) => {
              const tpl = resolveShiftTemplate(code, rule);
              return `${code} (${tpl.startTime}-${tpl.endTime})`;
            });
          return `- ${division}: ${labels.join(', ') || 'REGULER'}`;
        })
        .join('\n'),
    [divisionShiftRules, divisions]
  );

  const activeSession = useMemo(
    () => sessions.find((session) => session.id === activeSessionId) ?? null,
    [activeSessionId, sessions]
  );

  const ragChunkCount = useMemo(() => buildRagChunks(sessions).length, [sessions]);
  const messageCount = useMemo(
    () => sessions.reduce((total, session) => total + session.messages.length, 0),
    [sessions]
  );

  const refreshConfig = useCallback(async () => {
    const latest = loadAiConfig();
    setConfig(latest);
    const cached = loadProbeCache();
    if (cached && isProbeCacheFresh(cached) && cached.baseUrl === latest.baseUrl) {
      setProbe(cached);
      return cached;
    }
    setProbing(true);
    const result = await probeAiBase(latest);
    saveProbeCache(result);
    setProbe(result);
    setProbing(false);
    return result;
  }, []);

  useEffect(() => {
    void refreshConfig();
  }, [refreshConfig]);

  useEffect(() => {
    if (subTab !== 'chat') return;
    const node = scrollRef.current;
    if (node) node.scrollTop = node.scrollHeight;
  }, [activeSession?.messages.length, busy, subTab]);

  // Ukur sisa ruang di bawah header → kartu chat mengisi tepat sampai dasar
  // layar (dikurangi navbar bawah di mobile), sehingga kolom input selalu
  // terlihat seperti di ChatGPT/Gemini.
  useEffect(() => {
    if (subTab !== 'chat') {
      setChatHeight(null);
      return;
    }
    const measure = () => {
      const node = chatSectionRef.current;
      if (!node) return;
      const top = node.getBoundingClientRect().top;
      const bottomNav = document.querySelector('nav[aria-label="Navigasi bawah"]');
      const navHeight = bottomNav ? bottomNav.getBoundingClientRect().height : 0;
      const available = window.innerHeight - top - navHeight - 12;
      // Lantai 240px: pada layar pendek pun kolom input tetap terlihat penuh.
      setChatHeight(Math.max(240, Math.round(available)));
    };
    measure();
    window.addEventListener('resize', measure);
    window.addEventListener('scroll', measure, { passive: true });
    window.visualViewport?.addEventListener('resize', measure);
    // ResizeObserver menangkap perubahan tinggi viewport yang tidak memicu event
    // resize (devtools, rotasi, emulasi perangkat), sedangkan beberapa frame
    // pertama + satu interval singkat menangani tata letak responsif yang baru
    // selesai setelah render (mis. header mobile yang lebih tinggi).
    const observer =
      typeof ResizeObserver === 'function' ? new ResizeObserver(() => measure()) : null;
    if (observer) observer.observe(document.documentElement);
    let frames = 0;
    let raf = 0;
    const tick = () => {
      measure();
      frames += 1;
      if (frames < 6) raf = window.requestAnimationFrame(tick);
    };
    raf = window.requestAnimationFrame(tick);
    const interval = window.setInterval(measure, 400);
    const stopInterval = window.setTimeout(() => window.clearInterval(interval), 3000);
    return () => {
      window.removeEventListener('resize', measure);
      window.removeEventListener('scroll', measure);
      window.visualViewport?.removeEventListener('resize', measure);
      observer?.disconnect();
      window.cancelAnimationFrame(raf);
      window.clearInterval(interval);
      window.clearTimeout(stopInterval);
    };
  }, [subTab]);

  const persist = (next: ChatSession[]) => {
    const saved = saveChatSessions(next);
    setSessions(saved);
    return saved;
  };

  /** Baca berkas yang dipilih → konversi ke Markdown → tampilkan sebagai lampiran. */
  const handleDocumentSelected = async (file: File | undefined) => {
    if (!file) return;
    setDocError(null);
    setDocBusy(true);
    try {
      const converted = await convertFileToMarkdown(file);
      setPendingDocs((previous) => [...previous, converted].slice(0, 3));
      if (converted.warnings.length > 0) {
        setDocError(`${converted.name}: ${converted.warnings.join(' ')}`);
      }
    } catch (error) {
      setDocError(error instanceof Error ? error.message : 'Dokumen tidak bisa dibaca.');
    } finally {
      setDocBusy(false);
    }
  };

  /** Unduh isi Markdown sebagai berkas `.md`. */
  const downloadMarkdown = (name: string, markdown: string) => {
    const blob = new Blob([markdown], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = name;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    window.setTimeout(() => URL.revokeObjectURL(url), 4000);
  };

  const sendMessage = async (rawText: string) => {
    const typed = rawText.trim();
    const text = typed || (pendingDocs.length > 0 ? 'Tolong baca dan ringkas dokumen yang saya lampirkan.' : '');
    if (!text || busy) return;
    setError(null);
    setInput('');

    const now = new Date().toISOString();
    const base = activeSession ?? createChatSession(text);
    const nextSession: ChatSession = {
      ...base,
      title: base.messages.length === 0 ? buildSessionTitle(text) : base.title,
      updatedAt: now,
      messages: [
        ...base.messages,
        {
          id: createId('msg'),
          role: 'user',
          content: text,
          createdAt: now,
          ...(pendingDocs.length > 0
            ? {
                documents: pendingDocs.map((document) => ({
                  id: createId('doc'),
                  name: document.name,
                  markdownName: document.markdownName,
                  mime: document.mime,
                  size: document.size,
                  markdown: document.markdown,
                  createdAt: now,
                })),
              }
            : {}),
        },
      ],
    };
    setActiveSessionId(nextSession.id);
    setPendingDocs([]);
    const withUser = persist(upsertSession(sessions, nextSession));

    /** Simpan satu balasan asisten (opsional dengan kartu aksi) lalu akhiri proses. */
    const respond = (content: string, action?: ChatMessageAction) => {
      const stamp = new Date().toISOString();
      persist(
        upsertSession(withUser, {
          ...nextSession,
          updatedAt: stamp,
          messages: [
            ...nextSession.messages,
            {
              id: createId('msg'),
              role: 'assistant',
              content,
              createdAt: stamp,
              ...(action ? { action } : {}),
            },
          ],
        })
      );
      setBusy(false);
    };

    const retrieval = retrieveContext(
      text,
      withUser.filter((session) => session.id !== nextSession.id),
      { topK: 4, minScore: 0.05 }
    );
    setRetrievalBadge({ query: text, chunks: retrieval.chunks });

    // Pengguna menempel barisnya sendiri (mis. hasil salin dari Excel) lalu minta
    // berkas → tabel diekspor apa adanya, bukan diambil dari database.
    if (looksLikePastedRows(text) && wantsFileExport(text)) {
      const pastedTable = buildTableFromPastedRows(text);
      if (pastedTable) {
        const pastedNow = new Date().toISOString();
        const pastedSession: ChatSession = {
          ...nextSession,
          updatedAt: pastedNow,
          messages: [
            ...nextSession.messages,
            {
              id: createId('msg'),
              role: 'assistant',
              content: `Siap. Saya rapikan **${pastedTable.rows.length} baris** data yang Anda kirim menjadi tabel ${pastedTable.headers.length} kolom — pilih format unduhan di kartu bawah.`,
              createdAt: pastedNow,
              action: {
                kind: 'export_table',
                state: 'ready',
                title: pastedTable.title,
                headers: pastedTable.headers,
                rows: pastedTable.rows,
                format: detectExportFormat(text),
              },
            },
          ],
        };
        persist(upsertSession(withUser, pastedSession));
        setBusy(false);
        return;
      }
    }

    // Tambah/ubah jam kerja divisi dideteksi lebih dulu daripada "tambahkan divisi",
    // karena kalimatnya juga memuat kata "tambahkan ... divisi".
    const divisionShiftIntent = detectDivisionShiftIntent(
      text,
      divisions,
      nextSession.messages
        .slice(0, -1)
        .slice(-6)
        .map((message) => message.content)
        .join('\n')
    );
    if (divisionShiftIntent) {
      respond(
        [
          `Siap. Saya siapkan **${divisionShiftIntent.name}** untuk divisi **${divisionShiftIntent.division}**`,
          `(${divisionShiftIntent.startTime}–${divisionShiftIntent.endTime} WIB, toleransi ${divisionShiftIntent.toleranceMinutes} menit).`,
          '',
          'Periksa kartu di bawah, lalu tekan **Simpan Shift**. Shift otomatis masuk katalog dan diizinkan untuk divisi ini.',
        ].join('\n'),
        {
          kind: 'division_shift',
          state: 'pending',
          ...divisionShiftIntent,
        }
      );
      return;
    }

    const newDivision = detectAddDivisionIntent(text);
    if (newDivision) {
      const duplicate = divisions.some(
        (division) => division.trim().toLowerCase() === newDivision.toLowerCase()
      );
      if (duplicate) {
        respond(
          `Divisi **${newDivision}** sudah ada. Sebutkan nama lain, atau atur jam kerjanya lewat menu Jadwal & Shift.`
        );
        return;
      }
      respond(
        [
          `Siap. Saya siapkan divisi baru **${newDivision}**.`,
          '',
          'Divisi langsung mendapat aturan shift bawaan sehingga bisa dipakai saat menambah karyawan. Tekan **Tambah Divisi** di kartu bawah untuk menyimpan.',
        ].join('\n'),
        { kind: 'create_division', state: 'pending', name: newDivision }
      );
      return;
    }

    // Cek data karyawan dari lampiran Excel/CSV: hanya validasi, tidak membuat akun.
    // Permintaan cek database karyawan ("cek data karyawan", "cek kontrak", dll.)
    // diteruskan ke AI yang membaca snapshot aman dari `buildEmployeeAiContext`.
    const attachedForCheck = nextSession.messages[nextSession.messages.length - 1]?.documents ?? [];
    if (detectEmployeeDataCheckIntent(text, attachedForCheck.length > 0)) {
      const attachedDocuments = attachedForCheck;
      if (attachedDocuments.length === 0) {
        respond(
          'Untuk memeriksa data karyawan, lampirkan berkas **Excel/CSV** lewat ikon klip di kolom pesan, lalu kirim lagi. Saya akan mencocokkan kolom wajib (Nama Lengkap, Email, Divisi, Jabatan) dan menandai baris yang bermasalah.'
        );
        return;
      }
      const fromDocuments = parseEmployeeDraftsFromDocuments(attachedDocuments);
      if (!fromDocuments) {
        respond(
          `Tidak ada tabel karyawan yang terbaca di **${attachedDocuments[0]?.name ?? 'lampiran'}**. Pastikan berkas berisi header kolom dan minimal satu baris data.`
        );
        return;
      }
      if (fromDocuments.missingHeaders.length > 0) {
        respond(
          [
            `Tabel di **${fromDocuments.documentName}** terbaca, tetapi kolom wajib ini belum ada: **${fromDocuments.missingHeaders.join(', ')}**.`,
            '',
            'Lengkapi header berkasnya lalu kirim ulang — belum ada akun yang dibuat.',
          ].join('\n')
        );
        return;
      }
      const validated = buildActionRows(fromDocuments.drafts, {
        existingEmails: employees.map((employee) => employee.email),
        divisions,
        today: wibNow.isoDate,
      });
      const summary = summarizeActionRows(validated);
      if (validated.length === 0) {
        respond(
          `Baris karyawan di **${fromDocuments.documentName}** tidak bisa dibaca. Pastikan kolom Nama/Email/Divisi/Jabatan terisi.`
        );
        return;
      }
      const table = buildEmployeeValidationTable(validated);
      respond(
        [
          `Saya periksa **${fromDocuments.documentName}**: **${summary.total} baris** ditemukan.`,
          '',
          `- Siap diimpor: **${summary.ready}**`,
          `- Perlu diperbaiki: **${summary.invalid}**`,
          '',
          'Tabel lengkap (termasuk catatan per baris) bisa diunduh lewat kartu di bawah. Belum ada akun yang dibuat — gunakan **Impor Excel** di Panel HRD bila ingin membuatnya.',
        ].join('\n'),
        {
          kind: 'export_table',
          state: 'ready',
          title: `${table.title} — ${fromDocuments.documentName}`,
          headers: table.headers,
          rows: table.rows,
          format: 'xlsx',
        }
      );
      return;
    }

    // Audit 26 hari kerja per periode (dihitung dari jadwal, absensi, cuti, target payroll).
    if (detectWorkDaysAuditIntent(text)) {
      const period = resolvePeriodFromText(text, wibNow.isoDate);
      const audit = auditWorkDays({
        employees,
        schedules,
        attendance,
        leaves,
        payrollSettings,
        userPayrollConfigs,
        periodKey: period.periodKey,
        periodLabel: period.periodLabel,
      });
      if (audit.rows.length === 0) {
        respond('Belum ada karyawan aktif yang bisa dicek hari kerjanya.');
        return;
      }
      const table = buildWorkDaysAuditTable(audit);
      respond(buildWorkDaysAuditNarrative(audit), {
        kind: 'export_table',
        state: 'ready',
        title: table.title,
        headers: table.headers,
        rows: table.rows,
        format: 'xlsx',
      });
      return;
    }

    // Audit kesiapan slip gaji: perhitungan lokal, tanpa mengirim data gaji ke model.
    if (detectPayslipAuditIntent(text)) {
      const period = resolvePeriodFromText(text, wibNow.isoDate);
      const audit = auditPayslipPeriod({
        employees,
        attendance,
        overtimes,
        leaves,
        payslipComponents,
        payrollSettings,
        userPayrollConfigs,
        periodKey: period.periodKey,
        periodLabel: period.periodLabel,
      });
      if (audit.rows.length === 0) {
        respond('Belum ada karyawan aktif yang slipnya bisa dicek.');
        return;
      }
      const table = buildPayslipAuditTable(audit);
      respond(buildPayslipAuditNarrative(audit), {
        kind: 'export_table',
        state: 'ready',
        title: table.title,
        headers: table.headers,
        rows: table.rows,
        format: 'xlsx',
      });
      return;
    }

    // Niat menyusun jadwal shift: panggil AI dengan riwayat shift 14 hari + aturan
    // kesehatan rotasi, lalu validasi & lengkapi lewat schedulePlanner.
    const scheduleIntent = detectScheduleIntent(text, divisions, wibNow.isoDate);
    if (scheduleIntent) {
      setBusy(true);
      setBusyLabel(`AI sedang menyusun jadwal adil untuk ${scheduleIntent.division}…`);
      try {
        const { plan, fallbackNote } = await generateAiSchedulePlan({
          division: scheduleIntent.division,
          startDate: scheduleIntent.startDate,
          endDate: scheduleIntent.endDate,
          instruction: text,
        });
        const scheduleNow = new Date().toISOString();
        const content =
          plan.entries.length > 0
            ? [
                `Usulan jadwal **${scheduleIntent.division}** untuk **${plan.startDate} s/d ${plan.endDate}**`,
                `(${plan.dates.length} hari, ${plan.shifts.length} shift, ${plan.assignments} penugasan).`,
                ...(plan.reasoning ? ['', `**Strategi AI:** ${plan.reasoning}`] : []),
                ...(fallbackNote ? ['', `> ${fallbackNote}`] : []),
                '',
                (plan.fairness?.balanced
                  ? 'Pembagian shift merata tanpa transisi Malam→Pagi.'
                  : plan.fairness?.warnings[0] ?? 'Periksa keseimbangan shift di kartu bawah.') +
                  (plan.skipped.length > 0 ? ` ${plan.skipped.length} penugasan dilewati karena cuti.` : '') +
                  (plan.conflicts.length > 0
                    ? ` ${plan.conflicts.length} penugasan dilewati karena bentrok jadwal lama.`
                    : ''),
                ...(plan.shifts.length === 1
                  ? [
                      `Catatan: divisi ini hanya punya 1 shift aktif (**${shiftTemplateName(
                        plan.shifts[0]
                      )}**). Tambahkan shift lain di menu Jadwal & Shift untuk rotasi.`,
                    ]
                  : []),
                'Periksa pratinjau & analisis keadilan shift di kartu bawah, lalu tekan **Simpan Jadwal**.',
              ].join('\n')
            : `Belum bisa menyusun jadwal ${scheduleIntent.division}: tidak ada karyawan aktif atau shift yang cocok. Cek pembagian divisi & shift di menu Jadwal & Shift.`;
        const scheduleSession: ChatSession = {
          ...nextSession,
          updatedAt: scheduleNow,
          messages: [
            ...nextSession.messages,
            {
              id: createId('msg'),
              role: 'assistant',
              content,
              createdAt: scheduleNow,
              action: {
                kind: 'schedule_plan',
                state: 'pending',
                division: scheduleIntent.division,
                startDate: scheduleIntent.startDate,
                endDate: scheduleIntent.endDate,
                entries: plan.entries,
                source: plan.source,
                ...(plan.model ? { model: plan.model } : {}),
                ...(plan.reasoning ? { reasoning: plan.reasoning } : {}),
                instruction: text,
              },
            },
          ],
        };
        persist(upsertSession(withUser, scheduleSession));
      } finally {
        setBusy(false);
        setBusyLabel(null);
      }
      return;
    }

    // Audit identitas (NIK/KTP, nomor KK, kecocokan nama/tanggal lahir/alamat, dan
    // status dokumen) dihitung lokal — nomor identitas tidak pernah dikirim ke model.
    const identityIntent = detectIdentityAuditIntent(
      text,
      employees.map((employee) => ({ uid: employee.uid, name: employee.name }))
    );
    if (identityIntent) {
      const identityNow = new Date().toISOString();
      const { subjects, documentsByUid } = identityTargets();
      const scoped = identityIntent.employeeUid
        ? subjects.filter((subject) => subject.uid === identityIntent.employeeUid)
        : subjects;
      const summary = summarizeIdentityAudit(scoped, documentsByUid, {
        includeInactive: Boolean(identityIntent.employeeUid),
      });
      const table = buildIdentityAuditTable(summary);
      const narrative = buildIdentityAuditNarrative(summary, {
        ...(identityIntent.employeeName ? { employeeName: identityIntent.employeeName } : {}),
      });
      const identitySession: ChatSession = {
        ...nextSession,
        updatedAt: identityNow,
        messages: [
          ...nextSession.messages,
          {
            id: createId('msg'),
            role: 'assistant',
            content: narrative,
            createdAt: identityNow,
            ...(table.rows.length > 0
              ? {
                  action: {
                    kind: 'export_table' as const,
                    state: 'ready' as const,
                    title: 'Audit Identitas Karyawan',
                    headers: table.headers,
                    rows: table.rows,
                    format: 'xlsx' as const,
                  },
                }
              : {}),
          },
        ],
      };
      persist(upsertSession(withUser, identitySession));
      setBusy(false);
      return;
    }

    // Niat ekspor berkas ditangani deterministik: baris dibangun aplikasi dari data
    // HRIS asli, jadi model tidak pernah mengarang nama/divisi karyawan.
    const exportIntent = detectEmployeeExportIntent(text, divisions);
    if (exportIntent) {
      const exportNow = new Date().toISOString();
      const table = buildEmployeeTable(employees.map(toExportEmployee), {
        ...(exportIntent.division ? { division: exportIntent.division } : {}),
        onlyActive: exportIntent.onlyActive,
      });
      const scope = `${exportIntent.division ? `divisi ${exportIntent.division}` : 'semua divisi'} · ${
        exportIntent.onlyActive ? 'hanya karyawan aktif' : 'termasuk nonaktif'
      }`;
      const content =
        table.rows.length > 0
          ? `Siap. Saya siapkan **${table.rows.length} baris** data karyawan (${scope}) langsung dari database HRIS. Pilih format unduhan di kartu bawah — tidak ada data yang dikirim keluar perangkat ini.`
          : `Tidak ada karyawan yang cocok untuk ${scope}. Coba sebut divisi lain, atau minta sertakan karyawan nonaktif.`;
      const exportSession: ChatSession = {
        ...nextSession,
        updatedAt: exportNow,
        messages: [
          ...nextSession.messages,
          {
            id: createId('msg'),
            role: 'assistant',
            content,
            createdAt: exportNow,
            action: {
              kind: 'export_employees',
              state: 'ready',
              onlyActive: exportIntent.onlyActive,
              format: exportIntent.format,
              ...(exportIntent.division ? { division: exportIntent.division } : {}),
            },
          },
        ],
      };
      persist(upsertSession(withUser, exportSession));
      setBusy(false);
      return;
    }

    // Niat membuat akun:
    // - format cepat (`Nama | email | Divisi | Jabatan`) atau Excel lengkap -> langsung kartu konfirmasi
    // - kalimat singkat tanpa detail ("buatkan user") tanpa lampiran -> formulir singkat
    // - bahasa alami berdetail / dokumen tak terstruktur -> diteruskan ke model AI untuk diekstrak!
    if (hasCreateEmployeeIntent(text)) {
      const attachedDocuments = nextSession.messages[nextSession.messages.length - 1]?.documents ?? [];
      const fromDocuments = parseEmployeeDraftsFromDocuments(attachedDocuments);
      const documentDrafts =
        fromDocuments && fromDocuments.missingHeaders.length === 0 ? fromDocuments.drafts : [];
      const quickDrafts = parseQuickEmployeeLines(text);
      const useDocument = quickDrafts.length === 0 && documentDrafts.length > 0;
      const sourceDrafts = useDocument ? documentDrafts : quickDrafts;

      if (sourceDrafts.length > 0 || (isBareCreateEmployeeRequest(text) && attachedDocuments.length === 0)) {
        const intentNow = new Date().toISOString();
        const validated = buildActionRows(sourceDrafts, {
          existingEmails: employees.map((employee) => employee.email),
          divisions,
          today: wibNow.isoDate,
        });
        const readyCount = validated.filter((row) => row.errors.length === 0).length;
        const allReady = validated.length > 0 && readyCount === validated.length;
        const hasRows = validated.length > 0;

        const contentLines: string[] = [];
        if (hasRows) {
          contentLines.push(
            useDocument
              ? `Saya baca lampiran **${fromDocuments?.documentName ?? 'dokumen'}** dan menemukan **${validated.length} baris** data karyawan. Periksa kartu di bawah, lalu tekan tombol untuk membuat akunnya.`
              : `Saya menangkap **${sourceDrafts.length} calon karyawan** dari pesan Anda. Periksa kartu di bawah, lalu tekan tombol untuk membuat akunnya.`
          );
          if (!allReady) {
            contentLines.push(
              '',
              `**${readyCount} baris siap**, ${validated.length - readyCount} baris masih perlu dilengkapi (klik ikon pensil di kartu). Email yang sudah terdaftar otomatis dilewati.`
            );
          }
        } else {
          contentLines.push(
            'Baik, saya bantu buatkan akunnya. Isi formulir singkat di bawah — data wajibnya **nama lengkap, email, divisi, dan jabatan** — atau tulis langsung di chat seperti: *"Buatkan akun Budi Santoso, email budi@sbm.local, divisi Operasional, jabatan Staf"*.'
          );
        }

        const intentSession: ChatSession = {
          ...nextSession,
          updatedAt: intentNow,
          messages: [
            ...nextSession.messages,
            {
              id: createId('msg'),
              role: 'assistant',
              content: contentLines.join('\n'),
              createdAt: intentNow,
              action: {
                kind: 'create_employees',
                drafts: hasRows ? sourceDrafts : [],
                state: hasRows ? 'pending' : 'collecting',
              },
            },
          ],
        };
        persist(upsertSession(withUser, intentSession));
        setBusy(false);
        return;
      }
    }

    const needsEmployeeSnapshot =
      /\b(karyawan|pegawai|kontrak|pkwt|pko|pkwtt|cek|periksa|audit|telat|terlambat|hadir|absen|cuti|shift|jadwal|divisi|lengkap|ktp|kk|siapa|daftar)\b/i.test(
        text
      );
    const employeeContext = needsEmployeeSnapshot
      ? buildEmployeeAiContext(employeeAudit, {
          query: text,
          divisions,
        })
      : undefined;

    const messages: AiChatMessage[] = [
      {
        role: 'system',
        content: buildChatSystemPrompt({
          contextText: retrieval.contextText,
          dataContext,
          employeeContext,
          divisionShiftsSummary,
          userName: currentUser?.name,
          today: wibNow.isoDate,
          divisions,
        }),
      },
      // Lampiran dikirim sebagai bagian isi pesan (tidak ditampilkan di balon chat).
      ...nextSession.messages.slice(-8).map((message) => ({
        role: message.role,
        content:
          message.documents && message.documents.length > 0
            ? `${message.content}\n\nDokumen terlampir (sudah dikonversi menjadi Markdown):\n\n${buildDocumentContext(message.documents)}`
            : message.content,
      })),
    ];

    setBusy(true);
    setBusyLabel('Asisten AI sedang memproses…');
    try {
      const result = await requestAiChat(config, messages, { maxTokens: 1500 });
      // Model boleh MENGAJUKAN pembuatan karyawan lewat blok JSON; kartu konfirmasi
      // yang menjalankan, sehingga model tidak pernah menulis ke database sendiri.
      const parsed = extractActionBlocks(result.content);
      // Blok `export_employees` / `export_table` → kartu unduhan (baris karyawan tetap
      // diambil dari database, bukan dari tulisan model).
      const directAiSchedule = parseAiScheduleReply(parsed.text);
      const scheduleParsed = extractScheduleBlocks(parsed.text);
      const scheduleRequest = scheduleParsed.schedules[0];

      // Jika AI memutuskan membuat jadwal (lewat schedule_plan / ai_schedule_plan),
      // jalankan pipeline penjadwalan AI khusus agar riwayat 14 hari & cuti terpakai.
      if (scheduleRequest) {
        const matchedDivision =
          divisions.find(
            (div) => div.trim().toLowerCase() === scheduleRequest.division.trim().toLowerCase()
          ) ?? scheduleRequest.division;
        const normalizedReq = { ...scheduleRequest, division: matchedDivision };
        setBusyLabel(`AI sedang menyusun jadwal adil untuk ${matchedDivision}…`);
        const aiGenerated =
          directAiSchedule && directAiSchedule.assignments.length > 0
            ? await finalizeDirectChatSchedule(directAiSchedule, normalizedReq, result.model, text)
            : await generateAiSchedulePlan({
                division: matchedDivision,
                startDate: scheduleRequest.startDate,
                endDate: scheduleRequest.endDate,
                instruction: text,
              });
        const schedNow = new Date().toISOString();
        const doneSchedule: ChatSession = {
          ...nextSession,
          updatedAt: schedNow,
          messages: [
            ...nextSession.messages,
            {
              id: createId('msg'),
              role: 'assistant',
              content:
                scheduleParsed.text ||
                `Siap, saya susun usulan jadwal **${matchedDivision}** (${scheduleRequest.startDate} s/d ${scheduleRequest.endDate}).`,
              createdAt: schedNow,
              action: {
                kind: 'schedule_plan',
                state: 'pending',
                division: matchedDivision,
                startDate: scheduleRequest.startDate,
                endDate: scheduleRequest.endDate,
                entries: aiGenerated.plan.entries,
                source: aiGenerated.plan.source,
                ...(aiGenerated.plan.model ? { model: aiGenerated.plan.model } : {}),
                ...(aiGenerated.plan.reasoning ? { reasoning: aiGenerated.plan.reasoning } : {}),
                instruction: text,
              },
            },
          ],
        };
        persist(upsertSession(withUser, doneSchedule));
        return;
      }
      const exportParsed = extractExportBlocks(scheduleParsed.text);
      const exportRequest = exportParsed.exports[0];
      const adminParsed = extractAdminActionBlocks(exportParsed.text);
      const adminRequest = adminParsed.actions[0];
      if (
        adminRequest?.kind === 'division_shift' &&
        !divisions.some(
          (division) =>
            division.trim().toLowerCase() === (adminRequest.division ?? '').trim().toLowerCase()
        )
      ) {
        respond(
          `Divisi **${adminRequest.division}** tidak ditemukan. Sebutkan divisi yang sudah terdaftar, atau tambahkan divisinya lebih dulu.`
        );
        return;
      }
      const action: ChatMessageAction | null = adminRequest
        ? adminRequest.kind === 'create_division'
          ? { kind: 'create_division', state: 'pending', name: adminRequest.name }
          : {
              kind: 'division_shift',
              state: 'pending',
              division: adminRequest.division ?? '',
              name: adminRequest.name,
              startTime: adminRequest.startTime ?? '',
              endTime: adminRequest.endTime ?? '',
              toleranceMinutes: adminRequest.toleranceMinutes ?? 10,
            }
        : exportRequest
            ? exportRequest.kind === 'employees'
              ? {
                  kind: 'export_employees',
                  state: 'ready',
                  onlyActive: exportRequest.onlyActive,
                  ...(exportRequest.division ? { division: exportRequest.division } : {}),
                  ...(exportRequest.format ? { format: exportRequest.format } : {}),
                }
              : {
                  kind: 'export_table',
                  state: 'ready',
                  title: exportRequest.title,
                  headers: exportRequest.headers,
                  rows: exportRequest.rows,
                  ...(exportRequest.format ? { format: exportRequest.format } : {}),
                }
            : parsed.drafts.length > 0
              ? { kind: 'create_employees', drafts: parsed.drafts, state: 'pending' }
              : null;
      const doneNow = new Date().toISOString();
      const done: ChatSession = {
        ...nextSession,
        updatedAt: doneNow,
        messages: [
          ...nextSession.messages,
          {
            id: createId('msg'),
            role: 'assistant',
            content:
              adminParsed.text ||
              (adminRequest
                ? 'Siap, perubahan konfigurasi menunggu konfirmasi Anda di kartu bawah.'
                : '') ||
              (exportRequest ? 'Siap, berkasnya sudah saya susun. Pilih format unduhan di kartu bawah.' : '') ||
              result.content,
            createdAt: doneNow,
            ...(action ? { action } : {}),
          },
        ],
      };
      persist(upsertSession(withUser, done));
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : 'Gagal menghubungi server AI.');
      // pesan user tetap tersimpan supaya tidak hilang saat mencoba lagi
    } finally {
      setBusy(false);
      setBusyLabel(null);
    }
  };

  /**
   * Baris untuk kartu unduhan: karyawan diambil dari database (bukan tulisan model),
   * sedangkan `export_table` memakai tabel yang disusun dari data pengguna.
   */
  const exportTableFor = (
    action: ChatMessageAction
  ): { headers: string[]; rows: string[][]; note: string } => {
    if (action.kind !== 'export_employees' && action.kind !== 'export_table') {
      return { headers: [], rows: [], note: '' };
    }
    if (action.kind === 'export_table') {
      return {
        headers: action.headers,
        rows: action.rows,
        note: 'dari data yang Anda berikan di chat',
      };
    }
    const table = buildEmployeeTable(employees.map(toExportEmployee), {
      ...(action.division ? { division: action.division } : {}),
      onlyActive: action.onlyActive,
    });
    return {
      headers: table.headers,
      rows: table.rows,
      note: `${action.division ? `divisi ${action.division}` : 'semua divisi'} · ${
        action.onlyActive ? 'karyawan aktif' : 'termasuk nonaktif'
      }`,
    };
  };

  /** Buat & unduh berkas (Excel/CSV/Markdown) lalu tandai kartu sudah diunduh. */
  const downloadExport = async (
    sessionId: string,
    messageId: string,
    action: ChatExportEmployeesAction | ChatExportTableAction,
    format: ExportFormat
  ) => {
    const { headers, rows } = exportTableFor(action);
    if (rows.length === 0) return;
    const base = action.kind === 'export_table' ? action.title : 'data-karyawan';
    const filename = exportFileName(base, format, wibNow.isoDate);
    try {
      if (format === 'xlsx') {
        await downloadSpreadsheet(filename, [{ name: 'Data', rows: [headers, ...rows] }]);
      } else if (format === 'csv') {
        downloadTextFile(filename, tableToCsv(headers, rows), 'text/csv;charset=utf-8');
      } else {
        downloadTextFile(filename, tableToMarkdown(headers, rows), 'text/markdown;charset=utf-8');
      }
    } catch (downloadError) {
      setError(
        downloadError instanceof Error
          ? `Gagal membuat berkas: ${downloadError.message}`
          : 'Gagal membuat berkas unduhan.'
      );
      return;
    }
    persist(
      sessions.map((session) =>
        session.id !== sessionId
          ? session
          : {
              ...session,
              messages: session.messages.map((message) => {
                if (message.id !== messageId || !message.action) return message;
                if (message.action.kind === 'create_employees') return message;
                return {
                  ...message,
                  action: { ...message.action, state: 'done' as const },
                };
              }),
            }
      )
    );
  };

  /** Kumpulkan info shift efektif untuk penjadwalan AI satu divisi. */
  const divisionPlanningPayload = (division: string, instruction = '') => {
    const rule = resolveDivisionShiftRule(division as Division, divisionShiftRules);
    const allowed = rule.allowedShiftCodes.filter((code) => code.trim().length > 0);
    const pool = allowed.length > 0 ? allowed : ['REGULER'];
    const effectiveShifts = selectPlanningShifts(pool, instruction);
    const shiftInfos: ScheduleShiftInfo[] = effectiveShifts.map((code) => {
      const tpl = resolveShiftTemplate(code, rule);
      return {
        code,
        name: tpl.name,
        startTime: tpl.startTime,
        endTime: tpl.endTime,
      };
    });
    const planEmployees = employees.map((employee) => ({
      uid: employee.uid,
      name: employee.name,
      division: employee.division,
      active: employee.active,
    }));
    return { effectiveShifts, shiftInfos, planEmployees };
  };

  /** Panggil AI untuk menyusun jadwal shift adil, dengan validasi & fallback sadar-riwayat. */
  const generateAiSchedulePlan = async (params: {
    division: string;
    startDate: string;
    endDate: string;
    instruction: string;
  }): Promise<{ plan: SchedulePlan; fallbackNote?: string }> => {
    const { effectiveShifts, shiftInfos, planEmployees } = divisionPlanningPayload(
      params.division,
      params.instruction
    );
    const leaveDatesByUid = collectApprovedLeaveDates(leaves, params.startDate, params.endDate);
    const promptPayload = buildAiSchedulePrompt({
      employees: planEmployees,
      division: params.division,
      shifts: shiftInfos,
      startDate: params.startDate,
      endDate: params.endDate,
      leaveDatesByUid,
      existingSchedules: schedules,
      userInstruction: params.instruction,
    });

    if (promptPayload.roster.length === 0 || promptPayload.effectiveShifts.length === 0) {
      return {
        plan: buildFairSchedulePlan({
          employees: planEmployees,
          division: params.division,
          shifts: effectiveShifts,
          startDate: params.startDate,
          endDate: params.endDate,
          leaveDatesByUid,
          existingSchedules: schedules,
        }),
      };
    }

    try {
      const aiResult = await requestAiChat(
        { ...config, temperature: Math.min(config.temperature, 0.25) },
        [
          { role: 'system', content: promptPayload.system },
          { role: 'user', content: promptPayload.user },
        ],
        { maxTokens: 3200, timeoutMs: 65000 }
      );
      const parsed = parseAiScheduleReply(aiResult.content);
      const plan = finalizeAiSchedulePlan({
        parsed,
        aliasToUid: promptPayload.aliasToUid,
        model: aiResult.model,
        employees: planEmployees,
        division: params.division,
        shifts: promptPayload.effectiveShifts,
        startDate: params.startDate,
        endDate: params.endDate,
        leaveDatesByUid,
        existingSchedules: schedules,
      });
      return {
        plan,
        ...(plan.source === 'local_fallback'
          ? { fallbackNote: 'Format jawaban AI belum lengkap, jadwal disusun dengan rotasi sadar-riwayat lokal.' }
          : {}),
      };
    } catch (aiErr) {
      const reason = aiErr instanceof Error ? aiErr.message : 'Server AI tidak merespons.';
      return {
        plan: buildFairSchedulePlan({
          employees: planEmployees,
          division: params.division,
          shifts: effectiveShifts,
          startDate: params.startDate,
          endDate: params.endDate,
          leaveDatesByUid,
          existingSchedules: schedules,
        }),
        fallbackNote: `Server AI sedang tidak terjangkau (${reason}), jadwal disusun memakai rotasi sadar-riwayat & anti-Malam→Pagi lokal.`,
      };
    }
  };

  /** Validasi jawaban jadwal yang langsung muncul dari percakapan chat. */
  const finalizeDirectChatSchedule = async (
    parsed: ParsedAiScheduleReply | null,
    req: { division: string; startDate: string; endDate: string },
    model: string,
    instruction = ''
  ): Promise<{ plan: SchedulePlan }> => {
    const { effectiveShifts, planEmployees } = divisionPlanningPayload(req.division, instruction);
    const leaveDatesByUid = collectApprovedLeaveDates(leaves, req.startDate, req.endDate);
    const roster = planEmployees
      .filter((e) => e.active && e.division === req.division)
      .sort((a, b) => a.name.localeCompare(b.name, 'id'));
    const aliasToUid: Record<string, string> = {};
    roster.forEach((emp, i) => {
      aliasToUid[`E${i + 1}`] = emp.uid;
    });
    return {
      plan: finalizeAiSchedulePlan({
        parsed,
        aliasToUid,
        model,
        employees: planEmployees,
        division: req.division,
        shifts: effectiveShifts,
        startDate: req.startDate,
        endDate: req.endDate,
        leaveDatesByUid,
        existingSchedules: schedules,
      }),
    };
  };

  /** Susun ulang satu kartu jadwal memakai AI. */
  const regenerateSchedulePlan = async (sessionId: string, messageId: string) => {
    const session = sessions.find((item) => item.id === sessionId);
    const message = session?.messages.find((item) => item.id === messageId);
    const action = message?.action;
    if (!session || !action || action.kind !== 'schedule_plan' || action.state !== 'pending' || busy) {
      return;
    }
    setBusy(true);
    setBusyLabel(`AI sedang menyusun ulang jadwal ${action.division}…`);
    setError(null);
    try {
      const { plan, fallbackNote } = await generateAiSchedulePlan({
        division: action.division,
        startDate: action.startDate,
        endDate: action.endDate,
        instruction:
          action.instruction ||
          'Susun ulang dengan variasi rotasi yang tetap adil dan hindari Malam→Pagi.',
      });
      if (fallbackNote) setError(fallbackNote);
      persist(
        sessions.map((item) =>
          item.id !== sessionId
            ? item
            : {
                ...item,
                updatedAt: new Date().toISOString(),
                messages: item.messages.map((entry) => {
                  if (entry.id !== messageId || entry.action?.kind !== 'schedule_plan') return entry;
                  return {
                    ...entry,
                    action: {
                      ...entry.action,
                      entries: plan.entries,
                      source: plan.source,
                      ...(plan.model ? { model: plan.model } : {}),
                      ...(plan.reasoning ? { reasoning: plan.reasoning } : {}),
                    },
                  };
                }),
              }
        )
      );
    } finally {
      setBusy(false);
      setBusyLabel(null);
    }
  };

  /** Hitung / muat usulan jadwal dari data terkini (mendukung hasil AI tersimpan). */
  const schedulePlanFor = (action: ChatSchedulePlanAction): SchedulePlan => {
    const leaveDates = collectApprovedLeaveDates(leaves, action.startDate, action.endDate);
    const { effectiveShifts, planEmployees } = divisionPlanningPayload(
      action.division,
      action.instruction ?? ''
    );

    if (action.entries && action.entries.length > 0) {
      const roster = planEmployees
        .filter((e) => e.active && e.division === action.division)
        .sort((a, b) => a.name.localeCompare(b.name, 'id'));
      const empByUid = new Map(roster.map((e) => [e.uid, e]));
      const existingMap = new Map<string, string>();
      for (const s of schedules) existingMap.set(`${s.uid}|${s.date}`, s.shiftCode);

      const skipped: SchedulePlan['skipped'] = [];
      const conflicts: SchedulePlan['conflicts'] = [];
      let alreadyScheduled = 0;
      let assignments = 0;
      const cleanEntries: SchedulePlan['entries'] = [];
      const dateSet = new Set<string>();

      for (const entry of action.entries) {
        dateSet.add(entry.date);
        const keptUids: string[] = [];
        for (const uid of entry.primaryUids) {
          const emp = empByUid.get(uid);
          if (!emp) continue;
          if ((leaveDates[uid] ?? []).includes(entry.date)) {
            skipped.push({ uid, name: emp.name, date: entry.date });
            continue;
          }
          const existing = existingMap.get(`${uid}|${entry.date}`);
          if (existing && existing !== entry.shiftCode) {
            conflicts.push({
              uid,
              name: emp.name,
              date: entry.date,
              existingShift: existing,
              plannedShift: entry.shiftCode,
            });
            continue;
          }
          if (existing === entry.shiftCode) alreadyScheduled += 1;
          keptUids.push(uid);
          assignments += 1;
        }
        if (keptUids.length > 0) {
          cleanEntries.push({ date: entry.date, shiftCode: entry.shiftCode, primaryUids: keptUids });
        }
      }

      const usedShifts = Array.from(
        new Set([...effectiveShifts, ...cleanEntries.map((e) => e.shiftCode)])
      );
      const fullDates = listDates(action.startDate, action.endDate);
      const dates = fullDates.length > 0 ? fullDates : Array.from(dateSet).sort();
      const basePlan: SchedulePlan = {
        division: action.division,
        startDate: action.startDate,
        endDate: action.endDate,
        dates,
        shifts: usedShifts,
        entries: cleanEntries,
        assignments,
        skipped,
        conflicts,
        alreadyScheduled,
        source: action.source ?? 'ai',
        model: action.model,
        reasoning: action.reasoning,
      };
      basePlan.fairness = evaluateScheduleFairness(basePlan, roster, schedules, action.startDate);
      return basePlan;
    }

    return buildFairSchedulePlan({
      employees: planEmployees,
      division: action.division,
      shifts: effectiveShifts,
      startDate: action.startDate,
      endDate: action.endDate,
      leaveDatesByUid: leaveDates,
      existingSchedules: schedules,
    });
  };

  /** Data identitas karyawan + status KTP/KK untuk audit lokal (tanpa model). */
  const identityTargets = (): {
    subjects: IdentitySubject[];
    documentsByUid: Record<string, IdentityDocumentStatus>;
  } => {
    const subjects: IdentitySubject[] = employees.map((employee) => ({
      uid: employee.uid,
      name: employee.name,
      division: employee.division,
      active: employee.active,
      ktpNumber: employee.ktpNumber,
      kkNumber: employee.kkNumber,
      fullNameKtp: employee.fullNameKtp,
      birthDate: employee.birthDate,
      birthPlace: employee.birthPlace,
      gender: employee.gender,
      ktpAddress: employee.ktpAddress,
      address: employee.address,
      motherName: employee.motherName,
    }));
    const documentsByUid: Record<string, IdentityDocumentStatus> = {};
    for (const employee of employees) {
      const summary = evaluateEmployeeDocumentVerification({
        documents: employeeDocuments[employee.uid] ?? {},
        meta: employeeDocumentMeta[employee.uid] ?? {},
      });
      documentsByUid[employee.uid] = { ktp: summary.ktpStatus, kk: summary.kkStatus };
    }
    return { subjects, documentsByUid };
  };

  /** Simpan usulan jadwal lewat `saveShiftRoster` (satu entri = satu tanggal+shift). */
  const runSchedulePlan = async (sessionId: string, messageId: string) => {
    const session = sessions.find((item) => item.id === sessionId);
    const message = session?.messages.find((item) => item.id === messageId);
    const action = message?.action;
    if (!session || !action || action.kind !== 'schedule_plan' || action.state !== 'pending' || busy) {
      return;
    }
    const plan = schedulePlanFor(action);
    if (plan.entries.length === 0) return;
    const skippedConflicts = plan.conflicts.length;

    setBusy(true);
    setError(null);
    let created = 0;
    let failure: string | null = null;
    try {
      for (const entry of plan.entries) {
        const result = await saveShiftRoster({
          date: entry.date,
          division: action.division as Division,
          shiftCode: entry.shiftCode,
          primaryUids: entry.primaryUids,
          notes: 'Disusun Asisten AI',
        });
        if (!result.ok) {
          failure = result.error ?? 'Sebagian jadwal gagal disimpan.';
          break;
        }
        created += result.created ?? entry.primaryUids.length;
      }
    } catch (scheduleError) {
      failure =
        scheduleError instanceof Error
          ? `Gagal menyimpan jadwal: ${scheduleError.message}`
          : 'Gagal menyimpan jadwal.';
    }
    if (failure) setError(failure);

    setSessions((prev) => {
      const updated = prev.map((item) =>
        item.id !== sessionId
          ? item
          : {
              ...item,
              updatedAt: new Date().toISOString(),
              messages: item.messages.map((entry) => {
                if (entry.id !== messageId || entry.action?.kind !== 'schedule_plan') return entry;
                return {
                  ...entry,
                  action: {
                    ...entry.action,
                    state: failure ? ('pending' as const) : ('done' as const),
                    created,
                    skippedConflicts,
                  },
                };
              }),
            }
      );
      return saveChatSessions(updated);
    });
    setBusy(false);
  };

  const cancelSchedulePlan = (sessionId: string, messageId: string) => {
    persist(
      sessions.map((item) =>
        item.id !== sessionId
          ? item
          : {
              ...item,
              messages: item.messages.map((entry) => {
                if (entry.id !== messageId || entry.action?.kind !== 'schedule_plan') return entry;
                return { ...entry, action: { ...entry.action, state: 'cancelled' as const } };
              }),
            }
      )
    );
  };

  /** Jalankan usulan divisi/shift setelah HRD menekan tombol konfirmasi. */
  const runAdminAction = async (sessionId: string, messageId: string) => {
    const session = sessions.find((item) => item.id === sessionId);
    const message = session?.messages.find((item) => item.id === messageId);
    const action = message?.action;
    if (
      !session ||
      !action ||
      (action.kind !== 'create_division' && action.kind !== 'division_shift') ||
      action.state !== 'pending' ||
      busy
    ) {
      return;
    }

    setBusy(true);
    setError(null);
    const result =
      action.kind === 'create_division'
        ? await addDivision(action.name)
        : await saveCustomDivisionSession({
            division: action.division as Division,
            name: action.name,
            startTime: action.startTime,
            endTime: action.endTime,
            toleranceMinutes: action.toleranceMinutes,
          });
    if (!result.ok) setError(result.error ?? 'Gagal menyimpan perubahan divisi.');

    persist(
      sessions.map((item) =>
        item.id !== sessionId
          ? item
          : {
              ...item,
              updatedAt: new Date().toISOString(),
              messages: item.messages.map((entry) => {
                if (entry.id !== messageId || !entry.action) return entry;
                if (entry.action.kind !== 'create_division' && entry.action.kind !== 'division_shift') {
                  return entry;
                }
                return {
                  ...entry,
                  action: {
                    ...entry.action,
                    state: result.ok ? ('done' as const) : ('pending' as const),
                    error: result.ok ? undefined : result.error,
                  },
                };
              }),
            }
      )
    );
    setBusy(false);
  };

  const cancelAdminAction = (sessionId: string, messageId: string) => {
    persist(
      sessions.map((item) =>
        item.id !== sessionId
          ? item
          : {
              ...item,
              messages: item.messages.map((entry) => {
                if (entry.id !== messageId || !entry.action) return entry;
                if (entry.action.kind !== 'create_division' && entry.action.kind !== 'division_shift') {
                  return entry;
                }
                return { ...entry, action: { ...entry.action, state: 'cancelled' as const } };
              }),
            }
      )
    );
  };

  /** Jalankan usulan aksi: buat akun lewat alur yang sama dengan Input Karyawan Baru. */
  const runEmployeeAction = async (
    sessionId: string,
    messageId: string,
    options?: { passwordVerified?: boolean }
  ) => {
    const session = sessions.find((item) => item.id === sessionId);
    const message = session?.messages.find((item) => item.id === messageId);
    const action = message?.action;
    if (!session || !action || action.kind !== 'create_employees' || action.state !== 'pending' || busy) {
      return;
    }
    if (currentUser?.role !== 'hrd') {
      setError('Hanya Admin HRD yang dapat membuat akun karyawan lewat Asisten AI.');
      return;
    }

    const rows = buildActionRows(action.drafts, {
      existingEmails: employees.map((employee) => employee.email),
      divisions,
      today: wibNow.isoDate,
    });
    const valid = rows.filter((row) => row.errors.length === 0);
    if (valid.length === 0) return;

    // Aksi massal wajib membuktikan pemilik sesi lewat kata sandi. Verifikasi
    // dilakukan Supabase Auth, bukan model, dan kata sandi tidak disimpan.
    if (valid.length >= BULK_EMPLOYEE_REAUTH_THRESHOLD && !options?.passwordVerified) {
      setReauthRequest({ sessionId, messageId, count: valid.length });
      return;
    }

    setBusy(true);
    setError(null);
    const results: Array<{ name: string; ok: boolean; message: string }> = [];
    let fatalError: string | null = null;
    try {
      for (const row of valid) {
        const supervisorUid = row.input.supervisorEmail
          ? employees.find((employee) => employee.email.toLowerCase() === row.input.supervisorEmail)?.uid
          : '';
        const result = await addEmployeeByHrd({
          name: row.input.name,
          email: row.input.email,
          position: row.input.position,
          division: row.input.division,
          role: row.input.role,
          joinDate: row.input.joinDate,
          contractType: row.input.contractType,
          contractEnd: row.input.contractEnd,
          baseSalary: row.input.baseSalary,
          leaveQuota: row.input.leaveQuota,
          phone: row.input.phone,
          address: row.input.address,
          shiftCode: row.input.shiftCode,
          supervisorUid: supervisorUid || undefined,
          initialPassword: row.input.initialPassword,
        });
        results.push({
          name: row.input.name,
          ok: result.ok,
          message: result.ok
            ? `Akun dibuat. Kata sandi awal: ${row.input.initialPassword}`
            : result.error,
        });
      }
    } catch (err) {
      fatalError = err instanceof Error ? err.message : 'Gagal membuat akun karyawan.';
      setError(fatalError);
    } finally {
      const stamp = new Date().toISOString();
      const anySucceeded = results.some((r) => r.ok);
      const nextState = !fatalError && anySucceeded ? ('done' as const) : ('pending' as const);
      if (!fatalError && !anySucceeded && results.length > 0) {
        setError(results[0].message);
      }
      setSessions((prev) => {
        const updated = prev.map((sess) =>
          sess.id !== sessionId
            ? sess
            : {
                ...sess,
                updatedAt: stamp,
                messages: sess.messages.map((item) =>
                  item.id === messageId && item.action?.kind === 'create_employees'
                    ? { ...item, action: { ...item.action, state: nextState, results } }
                    : item
                ),
              }
        );
        return saveChatSessions(updated);
      });
      setBusy(false);
    }
  };

  /** Verifikasi kata sandi pemilik sesi, lalu jalankan pembuatan akun massal. */
  const handleReauthSubmit = async (password: string) => {
    const request = reauthRequest;
    if (!request || reauthBusy) return;
    setReauthBusy(true);
    const result = await verifyPasswordForUser(
      supabase,
      currentUser?.email ?? '',
      currentUser?.uid ?? '',
      password
    );
    setReauthBusy(false);
    if (!result.ok) {
      setReauthRequest({ ...request, error: result.error });
      return;
    }
    setReauthRequest(null);
    await runEmployeeAction(request.sessionId, request.messageId, { passwordVerified: true });
  };

  /** Formulir "buatkan user" → jadikan kartu konfirmasi berisi satu calon karyawan. */
  const startEmployeeConfirmation = (
    sessionId: string,
    messageId: string,
    draft: Record<string, unknown>
  ) => {
    const session = sessions.find((item) => item.id === sessionId);
    if (!session) return;
    persist(
      upsertSession(sessions, {
        ...session,
        updatedAt: new Date().toISOString(),
        messages: session.messages.map((item) => {
          if (item.id !== messageId || item.action?.kind !== 'create_employees') return item;
          return { ...item, action: { ...item.action, drafts: [draft], state: 'pending' as const } };
        }),
      })
    );
  };

  const updateEmployeeDrafts = (
    sessionId: string,
    messageId: string,
    drafts: Array<Record<string, unknown>>
  ) => {
    const session = sessions.find((item) => item.id === sessionId);
    if (!session) return;
    persist(
      upsertSession(sessions, {
        ...session,
        updatedAt: new Date().toISOString(),
        messages: session.messages.map((item) => {
          if (item.id !== messageId || item.action?.kind !== 'create_employees') return item;
          return { ...item, action: { ...item.action, drafts } };
        }),
      })
    );
  };

  const cancelEmployeeAction = (sessionId: string, messageId: string) => {
    const session = sessions.find((item) => item.id === sessionId);
    if (!session) return;
    persist(
      upsertSession(sessions, {
        ...session,
        updatedAt: new Date().toISOString(),
        messages: session.messages.map((item) => {
          if (item.id !== messageId || item.action?.kind !== 'create_employees') return item;
          return { ...item, action: { ...item.action, state: 'cancelled' as const } };
        }),
      })
    );
  };

  const startNewChat = () => {
    setActiveSessionId(null);
    setInput('');
    setError(null);
    setRetrievalBadge(null);
    setSubTab('chat');
  };

  const deleteSession = (sessionId: string) => {
    const next = sessions.filter((session) => session.id !== sessionId);
    persist(next);
    if (activeSessionId === sessionId) setActiveSessionId(null);
  };

  const clearAllHistory = () => {
    persist([]);
    setActiveSessionId(null);
    setRetrievalBadge(null);
    setRagPreview(null);
  };

  const runRagPreview = () => {
    const query = ragQuery.trim();
    if (!query) {
      setRagPreview([]);
      return;
    }
    setRagPreview(scoreChunks(query, buildRagChunks(sessions)).slice(0, 8));
  };

  const filteredSessions = useMemo(() => {
    const query = historyQuery.trim().toLowerCase();
    if (!query) return sessions;
    return sessions.filter(
      (session) =>
        session.title.toLowerCase().includes(query) ||
        session.messages.some((message) => message.content.toLowerCase().includes(query))
    );
  }, [historyQuery, sessions]);

  const baseOk = probe?.ok ?? false;
  const messages = activeSession?.messages ?? [];

  return (
    <div className="grid grid-cols-1 items-start gap-5 sm:gap-6">
      {/* Kepala panel */}
      <section
        aria-label="Status asisten AI"
        className="rounded-3xl border border-slate-200/80 bg-white p-5 shadow-xs sm:p-6"
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <span className="w-11 h-11 rounded-2xl grid place-items-center bg-[#0B2453] text-[#F3CA62] shrink-0">
              <Sparkles className="w-5 h-5" />
            </span>
            <div>
              <h1 className="text-base sm:text-lg font-extrabold text-[#0B2453]">Asisten AI HRD</h1>
              <p className="text-xs text-slate-600 mt-0.5 max-w-2xl">
                Chatbot untuk membantu pekerjaan HRD/Admin, lengkap dengan <strong>histori percakapan</strong>{' '}
                yang dipakai ulang lewat pencarian <strong>RAG</strong> (TF-IDF lokal, tanpa mengirim seluruh histori).
              </p>
              <div className="mt-2 flex flex-wrap items-center gap-2 text-[11px] font-bold">
                <span
                  className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 ${
                    probing
                      ? 'border-slate-200 bg-slate-50 text-slate-600'
                      : baseOk
                        ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                        : 'border-rose-200 bg-rose-50 text-rose-700'
                  }`}
                >
                  {probing ? (
                    <Loader2 className="w-3 h-3 animate-spin" />
                  ) : baseOk ? (
                    <CheckCircle2 className="w-3 h-3" />
                  ) : (
                    <CircleAlert className="w-3 h-3" />
                  )}
                  {probing
                    ? 'Mengecek base…'
                    : baseOk
                      ? `Base aktif · ${probe?.models.length ?? 0} model`
                      : 'Base belum aktif'}
                </span>
                <span className="rounded-full border border-slate-200 bg-slate-50 px-2.5 py-0.5 text-slate-600">
                  Model: {config.model || '(belum dipilih)'}
                </span>
                <button
                  type="button"
                  onClick={onOpenSettings}
                  className="inline-flex items-center gap-1 rounded-full border border-[#C69214]/40 bg-[#FFFBEB] px-2.5 py-0.5 text-[#0B2453] hover:bg-[#FFF4D6] cursor-pointer"
                >
                  <Settings2 className="w-3 h-3" />
                  Atur base / API / model
                </button>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1 rounded-2xl border border-slate-200 bg-[#F9FBFE] p-1">
            <button
              type="button"
              onClick={() => setSubTab('chat')}
              aria-pressed={subTab === 'chat'}
              className={`h-9 px-3 rounded-xl text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer ${
                subTab === 'chat' ? 'bg-[#0B2453] text-white' : 'text-slate-600 hover:bg-white'
              }`}
            >
              <MessageSquare className="w-3.5 h-3.5" />
              Chatbot
            </button>
            <button
              type="button"
              onClick={() => setSubTab('histori')}
              aria-pressed={subTab === 'histori'}
              className={`h-9 px-3 rounded-xl text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer ${
                subTab === 'histori' ? 'bg-[#0B2453] text-white' : 'text-slate-600 hover:bg-white'
              }`}
            >
              <History className="w-3.5 h-3.5" />
              Histori (RAG)
            </button>
          </div>
        </div>
      </section>

      {subTab === 'chat' && (
        <section
          aria-label="Percakapan dengan asisten AI"
          ref={chatSectionRef}
          style={chatHeight ? { height: `${chatHeight}px` } : undefined}
          className="rounded-3xl border border-slate-200/80 bg-white shadow-xs overflow-hidden flex flex-col min-h-[240px]"
        >
          <div className="shrink-0 flex flex-wrap items-center justify-between gap-2 border-b border-slate-200/80 px-4 py-3">
            <div className="min-w-0">
              <p className="text-xs font-extrabold text-[#0B2453] truncate">
                {activeSession ? activeSession.title : 'Percakapan baru'}
              </p>
              <p className="text-[11px] text-slate-500">
                {messages.length > 0
                  ? `${messages.length} pesan · terakhir ${formatDateTime(activeSession?.updatedAt ?? '')}`
                  : 'Mulai dengan pertanyaan atau pilih contoh di bawah.'}
              </p>
            </div>
            <div className="flex items-center gap-2">
              {retrievalBadge && (
                <button
                  type="button"
                  onClick={() => setShowRetrieval((value) => !value)}
                  className="inline-flex items-center gap-1 rounded-full border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-bold text-slate-600 hover:bg-slate-100 cursor-pointer"
                >
                  <Database className="w-3 h-3 text-[#C69214]" />
                  RAG: {retrievalBadge.chunks.length} potongan
                </button>
              )}
              <button
                type="button"
                onClick={startNewChat}
                className="h-8 px-3 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-[11px] font-extrabold text-[#0B2453] inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Eraser className="w-3.5 h-3.5" />
                Sesi Baru
              </button>
            </div>
          </div>

          {showRetrieval && retrievalBadge && (
            <div className="shrink-0 border-b border-slate-200/80 bg-[#FFFBEB] px-4 py-3 space-y-1">
              <p className="text-[11px] font-extrabold text-[#0B2453]">
                Konteks histori yang dikirim ke model untuk pertanyaan terakhir
              </p>
              {retrievalBadge.chunks.length === 0 && (
                <p className="text-[11px] text-slate-600">
                  Tidak ada histori relevan — jawaban murni dari data HRIS agregat &amp; pengetahuan model.
                </p>
              )}
              {retrievalBadge.chunks.map((chunk, index) => (
                <p key={chunk.id} className="text-[11px] text-slate-600">
                  <span className="font-extrabold text-[#0B2453]">
                    [{index + 1}] {(chunk.score * 100).toFixed(0)}%
                  </span>{' '}
                  {chunk.sessionTitle} &mdash; {chunk.text.slice(0, 160)}
                  {chunk.text.length > 160 ? '…' : ''}
                </p>
              ))}
            </div>
          )}

          <div ref={scrollRef} className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-4 py-4 space-y-3">
            {messages.length === 0 && (
              <div className="rounded-2xl border border-slate-200 bg-[#F9FBFE] p-4 space-y-3">
                <p className="text-xs font-extrabold text-[#0B2453]">
                  Asisten AI siap membantu 3 pekerjaan utama HRD:
                </p>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                  {[
                    {
                      label: '1. Input User',
                      desc: 'Ekstrak data dari kalimat bebas, Excel, atau PDF.',
                      prompt:
                        'Tolong buatkan akun karyawan: Andi Wijaya, email andi@sbm.local, divisi Operasional, jabatan Staf Operasional, gaji 4500000',
                    },
                    {
                      label: '2. Jadwal Shift AI',
                      desc: 'Rotasi adil & anti-Malam terus dengan analisis AI.',
                      prompt:
                        'Buatkan jadwal divisi Security 7 hari ke depan dengan AI agar pembagian shift pagi, siang, malam adil dan tidak malam terus',
                    },
                    {
                      label: '3. Cek Data Karyawan',
                      desc: 'Audit kelengkapan data, kontrak habis, & keterlambatan.',
                      prompt:
                        'Cek data seluruh karyawan aktif: siapa yang datanya belum lengkap, kontraknya hampir habis, atau sering terlambat bulan ini?',
                    },
                  ].map((item) => (
                    <button
                      key={item.label}
                      type="button"
                      onClick={() => void sendMessage(item.prompt)}
                      className="text-left rounded-xl border border-slate-200 bg-white p-3 hover:border-[#C69214] hover:bg-[#FFFBEB] transition cursor-pointer"
                    >
                      <p className="text-[11px] font-extrabold text-[#0B2453]">{item.label}</p>
                      <p className="text-[10px] text-slate-600 mt-0.5">{item.desc}</p>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {messages.map((message) => {
              const isUser = message.role === 'user';
              return (
                <div key={message.id} className={`flex gap-2 ${isUser ? 'justify-end' : 'justify-start'}`}>
                  {!isUser && (
                    <span className="w-7 h-7 rounded-xl grid place-items-center bg-[#0B2453] text-[#F3CA62] shrink-0">
                      <Bot className="w-4 h-4" />
                    </span>
                  )}
                  <div
                    className={`max-w-[85%] rounded-2xl px-3.5 py-2.5 text-xs leading-relaxed ${
                      isUser
                        ? 'bg-[#0B2453] text-white whitespace-pre-wrap'
                        : 'bg-[#F4F7FB] text-slate-800 border border-slate-200'
                    }`}
                  >
                    {isUser ? message.content : <MarkdownView content={message.content} />}
                    {isUser && message.documents && message.documents.length > 0 && (
                      <div className="mt-2 space-y-1">
                        {message.documents.map((document) => (
                          <div
                            key={document.id}
                            className="flex flex-wrap items-center gap-2 rounded-lg bg-white/15 px-2 py-1 text-[10px] font-semibold text-white"
                          >
                            <FileText className="w-3 h-3" />
                            <span className="max-w-[170px] truncate">{document.markdownName}</span>
                            <button
                              type="button"
                              onClick={() =>
                                setDocPreview({ name: document.markdownName, markdown: document.markdown })
                              }
                              className="underline cursor-pointer"
                            >
                              Lihat
                            </button>
                            <button
                              type="button"
                              onClick={() => downloadMarkdown(document.markdownName, document.markdown)}
                              className="underline cursor-pointer"
                            >
                              Unduh .md
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                    {message.action?.kind === 'create_employees' && activeSession && (() => {
                      const action = message.action;
                      if (!action || action.kind !== 'create_employees') return null;
                      return (
                      <AiEmployeeActionCard
                        action={action}
                        rows={buildActionRows(action.drafts, {
                          existingEmails: employees.map((employee) => employee.email),
                          divisions,
                          today: wibNow.isoDate,
                        })}
                        divisions={divisions}
                        busy={busy}
                        onConfirm={() => void runEmployeeAction(activeSession.id, message.id)}
                        onCancel={() => cancelEmployeeAction(activeSession.id, message.id)}
                        onStartConfirmation={(draft) =>
                          startEmployeeConfirmation(activeSession.id, message.id, draft)
                        }
                        onUpdateDrafts={(drafts) =>
                          updateEmployeeDrafts(activeSession.id, message.id, drafts)
                        }
                      />
                      );
                    })()}
                    {(() => {
                      const action = message.action;
                      if (action?.kind !== 'create_division' && action?.kind !== 'division_shift') {
                        return null;
                      }
                      return (
                        <AiAdminActionCard
                          action={action}
                          busy={busy}
                          onConfirm={() => void runAdminAction(activeSession?.id ?? message.id, message.id)}
                          onCancel={() => cancelAdminAction(activeSession?.id ?? message.id, message.id)}
                        />
                      );
                    })()}
                    {(() => {
                      const action = message.action;
                      if (action?.kind === 'schedule_plan') {
                        return (
                          <AiScheduleCard
                            action={action}
                            plan={schedulePlanFor(action)}
                            busy={busy}
                            shiftLabel={(code) => shiftTemplateName(code)}
                            employeeNames={employeeNames}
                            onConfirm={() =>
                              void runSchedulePlan(activeSession?.id ?? message.id, message.id)
                            }
                            onCancel={() => cancelSchedulePlan(activeSession?.id ?? message.id, message.id)}
                            onRegenerate={() =>
                              void regenerateSchedulePlan(activeSession?.id ?? message.id, message.id)
                            }
                          />
                        );
                      }
                      return null;
                    })()}
                    {(() => {
                      const action = message.action;
                      if (!action || action.kind === 'create_employees') return null;
                      if (action.kind !== 'export_employees' && action.kind !== 'export_table') return null;
                      return (
                        <AiExportCard
                          action={action}
                          {...exportTableFor(action)}
                          onDownload={(format) =>
                            void downloadExport(
                              activeSession?.id ?? message.id,
                              message.id,
                              action,
                              format
                            )
                          }
                        />
                      );
                    })()}
                    <span
                      className={`mt-1 block text-[10px] font-semibold ${isUser ? 'text-white/60' : 'text-slate-400'}`}
                    >
                      {formatDateTime(message.createdAt)}
                    </span>
                  </div>
                  {isUser && (
                    <span className="w-7 h-7 rounded-xl grid place-items-center bg-[#C69214] text-[#0B2453] shrink-0">
                      <User className="w-4 h-4" />
                    </span>
                  )}
                </div>
              );
            })}

            {busy && (
              <div className="flex gap-2 justify-start">
                <span className="w-7 h-7 rounded-xl grid place-items-center bg-[#0B2453] text-[#F3CA62] shrink-0">
                  <Bot className="w-4 h-4" />
                </span>
                <div className="rounded-2xl border border-slate-200 bg-[#F4F7FB] px-3.5 py-2.5 text-xs text-slate-600 inline-flex items-center gap-2">
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-[#C69214]" />
                  {busyLabel ?? 'Asisten sedang menyusun jawaban…'}
                </div>
              </div>
            )}
          </div>

          {error && (
            <p className="shrink-0 mx-4 mb-3 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-[11px] font-semibold text-rose-700">
              {error}
              {!baseOk && ' Buka Pengaturan -> Asisten AI untuk memeriksa base, kunci API, dan model.'}
            </p>
          )}

          {(pendingDocs.length > 0 || docBusy || docError) && (
            <div className="shrink-0 border-t border-slate-200/80 px-4 pt-3 space-y-1.5">
              <div className="flex flex-wrap items-center gap-2">
                {pendingDocs.map((document) => (
                  <span
                    key={`${document.name}-${document.size}`}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-[#F9FBFE] px-2 py-1 text-[11px] font-semibold text-[#0B2453]"
                  >
                    <FileText className="w-3.5 h-3.5 text-[#C69214]" />
                    <span className="max-w-[160px] truncate">{document.name}</span>
                    <span className="text-slate-400">
                      · {formatBytes(document.size)} → {document.markdownName}
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        setDocPreview({ name: document.markdownName, markdown: document.markdown })
                      }
                      className="text-[#0B5AA5] underline cursor-pointer"
                    >
                      Lihat
                    </button>
                    <button
                      type="button"
                      onClick={() => downloadMarkdown(document.markdownName, document.markdown)}
                      className="text-[#0B5AA5] underline cursor-pointer"
                    >
                      Unduh .md
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setPendingDocs((previous) => previous.filter((item) => item !== document))
                      }
                      aria-label={`Hapus lampiran ${document.name}`}
                      className="text-rose-600 font-extrabold cursor-pointer"
                    >
                      ×
                    </button>
                  </span>
                ))}
                {docBusy && (
                  <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-slate-600">
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-[#C69214]" />
                    Membaca dokumen &amp; mengubah ke Markdown…
                  </span>
                )}
              </div>
              {docError && (
                <p className="rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-[11px] font-semibold text-amber-800">
                  {docError}
                </p>
              )}
            </div>
          )}

          <form
            className="shrink-0 border-t border-slate-200/80 px-4 py-3 flex items-end gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              void sendMessage(input);
            }}
          >
            <input
              ref={docInputRef}
              type="file"
              accept={DOCUMENT_ACCEPT}
              className="hidden"
              onChange={(event) => {
                const file = event.target.files?.[0];
                event.target.value = '';
                void handleDocumentSelected(file);
              }}
            />
            <button
              type="button"
              onClick={() => docInputRef.current?.click()}
              disabled={docBusy || pendingDocs.length >= 3}
              title={`Lampirkan dokumen (PDF/Word/Excel/TXT, maks ${MAX_DOCUMENT_LABEL}) lalu diubah menjadi .md`}
              aria-label="Lampirkan dokumen"
              className="h-10 w-10 shrink-0 rounded-2xl border border-slate-300 bg-white hover:bg-slate-50 disabled:opacity-50 text-[#0B2453] grid place-items-center cursor-pointer"
            >
              {docBusy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Paperclip className="w-4 h-4" />}
            </button>
            <textarea
              value={input}
              onChange={(event) => setInput(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && !event.shiftKey) {
                  event.preventDefault();
                  void sendMessage(input);
                }
              }}
              rows={2}
              placeholder="Tulis pertanyaan, atau lampirkan dokumen (PDF/Word/Excel) lewat ikon klip… (Enter kirim)"
              className="flex-1 resize-none rounded-2xl border border-slate-300 bg-[#F9FBFE] px-3 py-2 text-xs font-semibold text-[#0B2453] focus:outline-none focus:ring-2 focus:ring-[#C69214]/40"
            />
            <button
              type="submit"
              disabled={busy || docBusy || (!input.trim() && pendingDocs.length === 0)}
              className="h-10 px-4 rounded-2xl bg-[#0B2453] hover:bg-[#163A7A] disabled:opacity-50 text-white text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer"
            >
              {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4 text-[#F3CA62]" />}
              <span>Kirim</span>
            </button>
          </form>
        </section>
      )}

      <AiReauthDialog
        open={reauthRequest !== null}
        count={reauthRequest?.count ?? 0}
        userName={currentUser?.name ?? ''}
        email={currentUser?.email ?? ''}
        busy={reauthBusy}
        error={reauthRequest?.error ?? null}
        onCancel={() => {
          if (!reauthBusy) setReauthRequest(null);
        }}
        onSubmit={(password) => void handleReauthSubmit(password)}
      />

      {docPreview &&
        createPortal(
          <div
            role="dialog"
            aria-modal="true"
            aria-label={`Pratinjau ${docPreview.name}`}
            className="fixed inset-0 z-[60] flex items-start justify-center overflow-y-auto bg-slate-950/50 p-3 sm:p-6"
            onClick={(event) => {
              if (event.target === event.currentTarget) setDocPreview(null);
            }}
          >
            <div className="w-full max-w-3xl max-h-[calc(100dvh-2rem)] overflow-y-auto overscroll-contain rounded-3xl bg-white p-5 shadow-2xl sm:p-6">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="flex items-start gap-2.5">
                  <span className="w-9 h-9 rounded-2xl grid place-items-center bg-[#0B2453] text-[#F3CA62] shrink-0">
                    <FileText className="w-4 h-4" />
                  </span>
                  <div>
                    <h2 className="text-sm font-extrabold text-[#0B2453]">{docPreview.name}</h2>
                    <p className="text-[11px] text-slate-500">
                      Ditampilkan sebagai Markdown — inilah yang dibaca asisten.
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => downloadMarkdown(docPreview.name, docPreview.markdown)}
                    className="h-9 px-3 rounded-xl bg-[#0B2453] hover:bg-[#163A7A] text-white text-[11px] font-extrabold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <FileText className="w-3.5 h-3.5 text-[#F3CA62]" />
                    Unduh .md
                  </button>
                  <button
                    type="button"
                    onClick={() => setDocPreview(null)}
                    aria-label="Tutup pratinjau"
                    className="h-9 w-9 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 grid place-items-center text-slate-500 cursor-pointer"
                  >
                    ×
                  </button>
                </div>
              </div>
              <div className="mt-3 rounded-2xl border border-slate-200 bg-[#F9FBFE] p-3 text-xs text-slate-800">
                <MarkdownView content={docPreview.markdown} />
              </div>
            </div>
          </div>,
          document.body
        )}

      {subTab === 'histori' && (
        <div className="grid grid-cols-1 gap-5 xl:grid-cols-12">
          {/* Daftar sesi */}
          <section
            aria-labelledby="ai-history-heading"
            className="rounded-3xl border border-slate-200/80 bg-white p-5 shadow-xs sm:p-6 space-y-3 xl:col-span-7"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 id="ai-history-heading" className="text-base font-extrabold text-[#0B2453] inline-flex items-center gap-2">
                <History className="w-4 h-4 text-[#C69214]" />
                Histori Percakapan
              </h2>
              <button
                type="button"
                onClick={clearAllHistory}
                disabled={sessions.length === 0}
                className="h-8 px-3 rounded-xl border border-rose-200 bg-rose-50 hover:bg-rose-100 disabled:opacity-40 text-[11px] font-extrabold text-rose-700 inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Hapus semua
              </button>
            </div>

            <div className="grid grid-cols-3 gap-2">
              {[
                { label: 'Sesi', value: sessions.length },
                { label: 'Pesan', value: messageCount },
                { label: 'Chunk RAG', value: ragChunkCount },
              ].map((item) => (
                <div key={item.label} className="rounded-2xl border border-slate-200 bg-[#F9FBFE] px-3 py-2">
                  <p className="text-[10px] font-extrabold uppercase tracking-wide text-slate-500">{item.label}</p>
                  <p className="text-sm font-extrabold text-[#0B2453]">{item.value}</p>
                </div>
              ))}
            </div>

            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="search"
                value={historyQuery}
                onChange={(event) => setHistoryQuery(event.target.value)}
                placeholder="Cari di judul atau isi percakapan…"
                className="w-full h-10 rounded-xl border border-slate-300 bg-white pl-9 pr-3 text-xs font-semibold text-[#0B2453] focus:outline-none focus:ring-2 focus:ring-[#C69214]/40"
              />
            </div>

            <div className="space-y-2">
              {filteredSessions.length === 0 && (
                <p className="rounded-2xl border border-dashed border-slate-300 bg-slate-50 px-3 py-6 text-center text-xs text-slate-500">
                  {sessions.length === 0
                    ? 'Belum ada histori. Mulai chat di tab Chatbot — percakapan tersimpan otomatis di perangkat ini.'
                    : 'Tidak ada percakapan yang cocok dengan pencarian.'}
                </p>
              )}
              {filteredSessions.map((session) => (
                <div
                  key={session.id}
                  className={`rounded-2xl border px-3 py-2.5 ${
                    session.id === activeSessionId
                      ? 'border-[#C69214] bg-[#FFFBEB]'
                      : 'border-slate-200 bg-white hover:border-slate-300'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-xs font-extrabold text-[#0B2453] truncate">{session.title}</p>
                      <p className="text-[10px] font-semibold text-slate-500">
                        {session.messages.length} pesan · {formatDateTime(session.updatedAt)}
                      </p>
                      {session.messages[0] && (
                        <p className="mt-1 text-[11px] text-slate-600 line-clamp-2">
                          {session.messages[0].content.slice(0, 140)}
                        </p>
                      )}
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          setActiveSessionId(session.id);
                          setSubTab('chat');
                        }}
                        className="h-7 px-2.5 rounded-lg bg-[#0B2453] text-white text-[10px] font-extrabold hover:bg-[#163A7A] cursor-pointer"
                      >
                        Buka
                      </button>
                      <button
                        type="button"
                        onClick={() => deleteSession(session.id)}
                        aria-label={`Hapus percakapan ${session.title}`}
                        className="h-7 w-7 rounded-lg border border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100 grid place-items-center cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </section>

          {/* Uji retrieval */}
          <section
            aria-labelledby="ai-rag-heading"
            className="rounded-3xl border border-slate-200/80 bg-white p-5 shadow-xs sm:p-6 space-y-3 xl:col-span-5"
          >
            <h2 id="ai-rag-heading" className="text-base font-extrabold text-[#0B2453] inline-flex items-center gap-2">
              <Database className="w-4 h-4 text-[#C69214]" />
              Uji Retrieval (RAG)
            </h2>
            <p className="text-[11px] text-slate-600">
              Menunjukkan potongan histori yang akan diambil untuk sebuah pertanyaan. Ambang skor 5%; maksimal 8
              potongan teratas ditampilkan, 4 teratas yang dikirim ke model.
            </p>
            <div className="flex gap-2">
              <input
                type="text"
                value={ragQuery}
                onChange={(event) => setRagQuery(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') {
                    event.preventDefault();
                    runRagPreview();
                  }
                }}
                placeholder="mis. keterlambatan payroll"
                className="flex-1 h-10 rounded-xl border border-slate-300 bg-[#F9FBFE] px-3 text-xs font-semibold text-[#0B2453] focus:outline-none focus:ring-2 focus:ring-[#C69214]/40"
              />
              <button
                type="button"
                onClick={runRagPreview}
                className="h-10 px-3 rounded-xl bg-[#0B2453] hover:bg-[#163A7A] text-white text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Search className="w-3.5 h-3.5 text-[#F3CA62]" />
                Cari
              </button>
            </div>

            {ragPreview && ragPreview.length === 0 && (
              <p className="rounded-xl border border-dashed border-slate-300 bg-slate-50 px-3 py-4 text-center text-[11px] text-slate-500">
                Tidak ada potongan histori yang cocok. Tambah percakapan dulu di tab Chatbot.
              </p>
            )}

            <div className="space-y-2">
              {(ragPreview ?? []).map((chunk, index) => (
                <div key={chunk.id} className="rounded-2xl border border-slate-200 bg-[#F9FBFE] px-3 py-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[10px] font-extrabold uppercase tracking-wide text-slate-500">
                      #{index + 1} · {chunk.sessionTitle.slice(0, 28)}
                    </span>
                    <span className="text-[10px] font-extrabold text-[#0B2453]">
                      {(chunk.score * 100).toFixed(0)}%
                    </span>
                  </div>
                  <div className="mt-1 h-1.5 w-full rounded-full bg-slate-200 overflow-hidden">
                    <span
                      className="block h-full rounded-full bg-[#C69214]"
                      style={{ width: `${Math.min(100, Math.round(chunk.score * 100))}%` }}
                    />
                  </div>
                  <p className="mt-1.5 text-[11px] text-slate-700">{chunk.text.slice(0, 180)}{chunk.text.length > 180 ? '…' : ''}</p>
                  <p className="mt-1 text-[10px] font-semibold text-slate-500">
                    kata kunci: {chunk.matchedTerms.join(', ')}
                  </p>
                </div>
              ))}
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
