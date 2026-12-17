/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, Loader2, RefreshCw, X } from 'lucide-react';
import { AdminDashboardView } from './roles/admin/AdminDashboardView';
import { AiAssistantView } from './roles/admin/AiAssistantView';
import { AppVersionBadge } from './shared/AppVersionBadge';
import { AttendanceModal } from './shared/AttendanceModal';
import { BottomNav } from './shared/BottomNav';
import { DashboardHome } from './roles/karyawan/DashboardHome';
import { DocumentsView } from './roles/karyawan/DocumentsView';
import { ErrorBoundary } from './shared/ErrorBoundary';
import { HeaderBar } from './shared/HeaderBar';
import { HrdView, type HrdSubTab } from './roles/admin/HrdView';
import { LoginView } from './shared/LoginView';
import { ResetPasswordView } from './shared/ResetPasswordView';
import { ScheduleView } from './roles/karyawan/ScheduleView';
import { SbumBadgeIcon } from './shared/SbumLogo';
import { SettingsView } from './shared/SettingsView';
import { StarryBackdrop } from './shared/StarryBackdrop';
import { SubmissionsView } from './roles/karyawan/SubmissionsView';
import { SupervisorDashboardView } from './roles/supervisor/SupervisorDashboardView';
import { SupervisorPanelView, type SupervisorSubTab } from './roles/supervisor/SupervisorPanelView';
import { PresensiView } from './shared/PresensiView';
import { HrisProvider, useHris } from './context/HrisContext';
import type {
  DocumentSubTab,
  MainTab,
  SubmissionSubTab,
} from './types/hris';
import { NO_SCHEDULE_ATTENDANCE_NOTICE } from './utils/hrisLogic';
import { supabase } from './supabase';
import { describeCloudTarget, formatWaitSeconds, shouldWarnSlowCloud } from './utils/cloudStatus';

function recordPushClick(url: string): void {
  if (!supabase) return;
  void supabase.rpc('record_push_click', { p_url: url }).then(
    () => undefined,
    () => undefined
  );
}

const MAIN_TABS: readonly MainTab[] = [
  'beranda',
  'presensi',
  'schedule',
  'pengajuan',
  'dokumen',
  'hrd',
  'ai',
  'pengaturan',
];

function isMainTab(value: string | null): value is MainTab {
  return value !== null && (MAIN_TABS as readonly string[]).includes(value);
}

function isIsoDate(value: string | null): value is string {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

/** Layar tunggu boot: berputar biasa, lalu jadi peringatan + tombol bila lambat. */
function CloudConnectingSplash({
  elapsedMs,
  cloudTarget,
  onRetry,
  onKeepWaiting,
}: {
  elapsedMs: number;
  cloudTarget: string;
  onRetry: () => void;
  onKeepWaiting: () => void;
}) {
  const slow = shouldWarnSlowCloud(elapsedMs);
  return (
    <div className="relative min-h-screen bg-[#F4F7FB] flex flex-col items-center justify-center p-6 text-center gap-4">
      <StarryBackdrop />
      <div className="relative z-10 rounded-3xl bg-white/90 border border-slate-200 px-6 py-5 shadow-lg flex flex-col items-center gap-3.5">
        <SbumBadgeIcon className="w-14 h-14" />
        <div className="flex items-center gap-2 text-sm font-bold text-[#0B2453]">
          {slow ? (
            <AlertTriangle className="w-4 h-4 text-amber-600" />
          ) : (
            <Loader2 className="w-4 h-4 animate-spin text-[#C69214]" />
          )}
          <span>
            {slow
              ? 'Cloud HRIS belum merespons'
              : 'Menghubungkan ke Cloud HRIS PT Sinar Bunga Mas...'}
          </span>
        </div>
        {slow && (
          <>
            <p className="max-w-xs text-[11px] leading-relaxed text-slate-600">
              Sudah menunggu {formatWaitSeconds(elapsedMs)} tanpa jawaban dari{' '}
              <strong className="text-[#0B2453]">{cloudTarget}</strong>. Servernya sedang lambat,
              sedang bangun dari mode tidur, atau tidak dapat dihubungi — data Anda tidak hilang.
            </p>
            <div className="flex flex-wrap items-center justify-center gap-2">
              <button
                type="button"
                onClick={onRetry}
                className="h-9 px-3 rounded-xl bg-[#C69214] hover:bg-[#b18212] text-[#0B2453] text-[11px] font-extrabold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" /> Coba lagi
              </button>
              <button
                type="button"
                onClick={onKeepWaiting}
                className="h-9 px-3 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-[11px] font-bold text-slate-600 inline-flex items-center gap-1.5 cursor-pointer"
              >
                Tetap tunggu
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

function HrisShell() {
  const {
    authReady,
    firebaseUser,
    needsEmailVerification,
    isPasswordRecovery,
    currentUser,
    leaves,
    overtimes,
    shiftSwaps,
    exitClearances,
    canReview,
    isDivisionShiftSwapAllowed,
    todayAttendanceAvailability,
  } = useHris();

  // Layar tunggu dulu berputar tanpa batas waktu: bila Cloud HRIS tidak menjawab
  // (project Supabase lambat/mati), pengguna menunggu tanpa tahu ada masalah.
  const cloudTarget = describeCloudTarget(import.meta.env.VITE_SUPABASE_URL);
  const bootWaiting = !authReady || (Boolean(firebaseUser) && !currentUser);
  const [cloudWaitMs, setCloudWaitMs] = useState(0);
  const [slowWarningDismissed, setSlowWarningDismissed] = useState(false);
  useEffect(() => {
    if (!bootWaiting) {
      setCloudWaitMs(0);
      return;
    }
    const startedAt = Date.now();
    setCloudWaitMs(0);
    const timer = window.setInterval(() => setCloudWaitMs(Date.now() - startedAt), 1000);
    return () => window.clearInterval(timer);
  }, [bootWaiting]);
  useEffect(() => {
    if (!bootWaiting) setSlowWarningDismissed(false);
  }, [bootWaiting]);
  const waitMsShown = slowWarningDismissed ? 0 : cloudWaitMs;

  const [activeTab, setActiveTab] = useState<MainTab>('beranda');
  const [submissionSubTab, setSubmissionSubTab] = useState<SubmissionSubTab>('izin');
  const [documentSubTab, setDocumentSubTab] = useState<DocumentSubTab>('slip');
  const [hrdSubTab, setHrdSubTab] = useState<HrdSubTab>('persetujuan');
  const [supervisorSubTab, setSupervisorSubTab] = useState<SupervisorSubTab>('persetujuan');
  const [employeeSearchSeed, setEmployeeSearchSeed] = useState('');
  const [attendanceModalMode, setAttendanceModalMode] = useState<'in' | 'out' | null>(null);
  const [employeeDetailUid, setEmployeeDetailUid] = useState<string | null>(null);
  const [focusScheduleDate, setFocusScheduleDate] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const deepLinkAppliedRef = useRef(false);

  // ------------------------------------------------------------------ riwayat tab
  // Shell Android memanggil webView.goBack() saat tombol back ditekan dan hanya
  // menutup aplikasi kalau riwayat WebView sudah habis. Navigasi tab di SPA ini
  // murni state React, jadi setiap pindah tab (dan setiap modal absensi dibuka)
  // harus menambah entri riwayat supaya back kembali ke tampilan sebelumnya.
  const navDepthRef = useRef(0);
  const activeTabRef = useRef<MainTab>('beranda');
  const openEmployeeDetail = useCallback((uid: string) => {
    navDepthRef.current += 1;
    activeTabRef.current = 'hrd';
    window.history.pushState({ sbmTab: 'hrd', sbmDetail: uid }, '');
    setActiveTab('hrd');
    setEmployeeDetailUid(uid);
  }, []);

  const closeEmployeeDetail = useCallback(() => {
    if (window.history.state?.sbmDetail) window.history.back();
    else setEmployeeDetailUid(null);
  }, []);

  const goToTab = useCallback((tab: MainTab) => {
    if (tab === activeTabRef.current) return;
    activeTabRef.current = tab;
    navDepthRef.current += 1;
    window.history.pushState({ sbmTab: tab }, '');
    setActiveTab(tab);
  }, []);

  /** Buang semua entri riwayat tab dan kembali ke entri dasar (login/logout). */
  const resetNavToBase = useCallback(() => {
    const depth = navDepthRef.current;
    navDepthRef.current = 0;
    activeTabRef.current = 'beranda';
    setAttendanceModalMode(null);
    setEmployeeDetailUid(null);
    setActiveTab('beranda');
    if (depth > 0) {
      // popstate pada entri dasar yang memulihkan tab 'beranda'.
      window.history.go(-depth);
      return;
    }
    window.history.replaceState({ sbmTab: 'beranda' }, '');
  }, []);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast(null), 3500);
  }, []);

  const openAttendanceModal = useCallback(
    (mode: 'in' | 'out') => {
      if (mode === 'in' && !todayAttendanceAvailability?.canClockIn) {
        showToast(todayAttendanceAvailability?.clockInBlockReason ?? NO_SCHEDULE_ATTENDANCE_NOTICE);
        return;
      }
      if (mode === 'out' && !todayAttendanceAvailability?.canClockOut) {
        showToast(todayAttendanceAvailability?.clockOutBlockReason ?? NO_SCHEDULE_ATTENDANCE_NOTICE);
        return;
      }
      navDepthRef.current += 1;
      window.history.pushState({ sbmTab: activeTabRef.current, sbmModal: mode }, '');
      setAttendanceModalMode(mode);
    },
    [showToast, todayAttendanceAvailability]
  );

  const closeAttendanceModal = useCallback(() => {
    setAttendanceModalMode(null);
    // Entri modal dibuang lewat back(); popstate hanya menyetel ulang state yang
    // sama, jadi menutup lewat tombol X tidak meninggalkan entri riwayat hantu.
    if (window.history.state?.sbmModal) window.history.back();
  }, []);

  useEffect(() => {
    // Entri pertama riwayat = tab awal; back dari entri ini berarti keluar aplikasi.
    if (window.history.state?.sbmTab !== activeTabRef.current) {
      window.history.replaceState({ sbmTab: activeTabRef.current }, '');
    }

    const handlePopState = (event: PopStateEvent) => {
      const state = event.state as { sbmTab?: MainTab; sbmDetail?: string } | null;
       const tab = state?.sbmTab ?? 'beranda';
       navDepthRef.current = Math.max(0, navDepthRef.current - 1);
       activeTabRef.current = tab;
       setAttendanceModalMode(null);
      setEmployeeDetailUid(state?.sbmDetail ?? null);
       setActiveTab(tab);
     };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  const sessionActive = Boolean(currentUser && firebaseUser && !needsEmailVerification);

  useEffect(() => {
    // Sesi berakhir: entri riwayat tab lama dibuang supaya back di layar login
    // langsung keluar aplikasi, bukan memutar ulang tab sesi sebelumnya.
    if (!sessionActive && !isPasswordRecovery) resetNavToBase();
  }, [sessionActive, isPasswordRecovery, resetNavToBase]);

  // Deep link dari notifikasi: /?tab=schedule&date=YYYY-MM-DD
  useEffect(() => {
    if (!sessionActive) {
      deepLinkAppliedRef.current = false;
      return;
    }
    if (deepLinkAppliedRef.current) return;
    deepLinkAppliedRef.current = true;

    const params = new URLSearchParams(window.location.search);
    const dateParam = params.get('date');
    const tabParam = params.get('tab');
    const isPushClick = params.get('push') === '1';
    const nextDate = isIsoDate(dateParam) ? dateParam : null;
    let nextTab = isMainTab(tabParam) ? tabParam : null;

    if (nextTab === 'hrd' && currentUser?.role !== 'hrd' && currentUser?.role !== 'supervisor') {
      nextTab = 'beranda';
    }
    if (nextTab === 'presensi' && currentUser?.attendanceExempt === true) {
      nextTab = 'beranda';
    }

    if (isPushClick) {
      recordPushClick(`${window.location.pathname}${window.location.search}`);
    }

    if (nextDate) setFocusScheduleDate(nextDate);
    if (nextTab) {
      activeTabRef.current = nextTab;
      setActiveTab(nextTab);
    } else if (nextDate) {
      activeTabRef.current = 'schedule';
      setActiveTab('schedule');
    }

    if (nextTab || nextDate) {
      const url = new URL(window.location.href);
      url.searchParams.delete('tab');
      url.searchParams.delete('date');
      url.searchParams.delete('push');
      window.history.replaceState(
        { sbmTab: nextTab ?? 'schedule' },
        '',
        `${url.pathname}${url.search}${url.hash}`
      );
    }
  }, [sessionActive, currentUser]);

  // Tab yang sudah terbuka: SW mengirim pesan setelah fokus, bukan navigasi.
  useEffect(() => {
    if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;

    const handleNotificationClick = (event: MessageEvent) => {
      const data = event.data as { type?: unknown; url?: unknown } | null;
      if (!data || data.type !== 'SBM_NOTIFICATION_CLICK' || typeof data.url !== 'string') {
        return;
      }

      let target: URL;
      try {
        target = new URL(data.url, window.location.origin);
      } catch {
        return;
      }

      const tab = target.searchParams.get('tab');
      const date = target.searchParams.get('date');
      if (target.searchParams.get('push') === '1') {
        recordPushClick(`${target.pathname}${target.search}`);
      }
      if (isIsoDate(date)) setFocusScheduleDate(date);

      if (isMainTab(tab)) {
        activeTabRef.current = tab;
        setActiveTab(tab);
      } else if (isIsoDate(date)) {
        activeTabRef.current = 'schedule';
        setActiveTab('schedule');
      }
    };

    navigator.serviceWorker.addEventListener('message', handleNotificationClick);
    return () => navigator.serviceWorker.removeEventListener('message', handleNotificationClick);
  }, []);
  // Badge = pengajuan yang memang bisa diputuskan user ini (HRD: semua, supervisor: bawahan se-divisi).
  const pendingApprovalsCount = useMemo(
    () =>
      leaves.filter((l) => l.status === 'Menunggu' && canReview(l.uid, l.supervisorUid)).length +
      overtimes.filter(
        (o) =>
          o.status === 'Menunggu' &&
          canReview(o.uid, o.supervisorUid) &&
          !(currentUser?.role === 'supervisor' && o.supervisorStatus === 'Disetujui')
      ).length +
      shiftSwaps.filter((s) => s.status === 'Menunggu' && canReview(s.uid, s.supervisorUid)).length +
      exitClearances.filter((e) => e.status === 'Menunggu' && canReview(e.uid, e.supervisorUid)).length,
    [leaves, overtimes, shiftSwaps, exitClearances, canReview, currentUser?.role]
  );

  const handleLoginSuccess = () => {
    resetNavToBase();
  };

  const canCurrentDivisionSwapShift = currentUser
    ? isDivisionShiftSwapAllowed(currentUser.division)
    : true;

  useEffect(() => {
    if (!canCurrentDivisionSwapShift && submissionSubTab === 'shift') {
      setSubmissionSubTab('izin');
    }
  }, [canCurrentDivisionSwapShift, submissionSubTab]);

  const navigateSubmission = (sub: SubmissionSubTab) => {
    setSubmissionSubTab(sub === 'shift' && !canCurrentDivisionSwapShift ? 'izin' : sub);
    goToTab('pengajuan');
  };

  const navigateDocument = (sub: DocumentSubTab) => {
    setDocumentSubTab(sub);
    goToTab('dokumen');
  };

  // Auth Firebase belum selesai dipulihkan atau profil karyawan sedang dimuat.
  if (!authReady) {
    return (
      <CloudConnectingSplash
        elapsedMs={waitMsShown}
        cloudTarget={cloudTarget}
        onRetry={() => window.location.reload()}
        onKeepWaiting={() => setSlowWarningDismissed(true)}
      />
    );
  }

  if (isPasswordRecovery) {
    return <ResetPasswordView />;
  }

  if (firebaseUser && !needsEmailVerification && !currentUser) {
    return (
      <CloudConnectingSplash
        elapsedMs={waitMsShown}
        cloudTarget={cloudTarget}
        onRetry={() => window.location.reload()}
        onKeepWaiting={() => setSlowWarningDismissed(true)}
      />
    );
  }

  if (!currentUser || !firebaseUser || needsEmailVerification) {
    return <LoginView onLoginSuccess={handleLoginSuccess} />;
  }

  const isHrd = currentUser.role === 'hrd';
  const isSupervisor = currentUser.role === 'supervisor';
  const canAccessHrdPanel = isHrd || isSupervisor;
  const safeActiveTab: MainTab =
    (!canAccessHrdPanel && activeTab === 'hrd') ||
    (!isHrd && activeTab === 'ai') ||
    (currentUser.attendanceExempt === true && activeTab === 'presensi')
      ? 'beranda'
      : activeTab;

  const handleSelectTab = (tab: MainTab) => {
    if (tab === 'hrd' && !canAccessHrdPanel) {
      goToTab('beranda');
      return;
    }
    if (tab === 'ai' && !isHrd) {
      goToTab('beranda');
      return;
    }
    if (tab === 'presensi' && currentUser.attendanceExempt === true) {
      goToTab('beranda');
      return;
    }
    goToTab(tab);
  };

  return (
    <div className="relative min-h-screen bg-[#F4F7FB] text-slate-900 flex flex-col">
      <StarryBackdrop />
      <HeaderBar
        activeTab={safeActiveTab}
        onSelectTab={handleSelectTab}
        pendingCount={pendingApprovalsCount}
      />

      <main className="relative z-10 flex-1 w-full mx-auto px-4 sm:px-6 lg:px-8 lg:w-[92%] max-w-[1900px] pt-5 pb-24 lg:pb-10">
        {toast && (
          <div
            role="status"
            className="no-print toast-enter mb-4 rounded-2xl bg-emerald-50 border border-emerald-200 px-4 py-3 text-xs sm:text-sm font-bold text-emerald-800 flex items-center justify-between gap-2 shadow-xs"
          >
            <div className="flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600" />
              <span>{toast}</span>
            </div>
            <button
              type="button"
              onClick={() => setToast(null)}
              aria-label="Tutup notifikasi"
              className="p-1 text-emerald-700 hover:text-emerald-950 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        <div key={safeActiveTab} className="view-enter">
        {safeActiveTab === 'beranda' &&
          (isHrd ? (
            <AdminDashboardView
              onOpenAttendance={openAttendanceModal}
              onNavigateTab={handleSelectTab}
              onOpenHrdSubTab={(sub) => {
                setHrdSubTab(sub);
                handleSelectTab('hrd');
              }}
              onOpenEmployeeDirectory={(searchTerm) => {
                setEmployeeSearchSeed(searchTerm);
                setHrdSubTab('karyawan');
                handleSelectTab('hrd');
              }}
              onShowToast={showToast}
            />
          ) : isSupervisor ? (
            <SupervisorDashboardView
              onOpenPanel={(sub = 'persetujuan') => {
                setSupervisorSubTab(sub);
                handleSelectTab('hrd');
              }}
              onNavigateTab={handleSelectTab}
              onNavigateSubmission={navigateSubmission}
              onOpenAttendance={openAttendanceModal}
            />
          ) : (
            <DashboardHome
              onOpenAttendance={openAttendanceModal}
              onNavigateTab={handleSelectTab}
              onNavigateSubmission={navigateSubmission}
              onNavigateDocument={navigateDocument}
            />
          ))}

        {safeActiveTab === 'presensi' && (
          <PresensiView
            onOpenAttendance={openAttendanceModal}
            onNavigateToSettings={() => handleSelectTab('pengaturan')}
          />
        )}

        {safeActiveTab === 'schedule' && (
          <ScheduleView
            onOpenShiftSwap={navigateSubmission}
            focusDate={focusScheduleDate}
          />
        )}

        {safeActiveTab === 'pengajuan' && (
          <SubmissionsView
            activeSubTab={submissionSubTab}
            onChangeSubTab={setSubmissionSubTab}
          />
        )}

        {safeActiveTab === 'dokumen' && (
          <DocumentsView
            activeSubTab={documentSubTab}
            onChangeSubTab={setDocumentSubTab}
            onOpenAdminContractManager={
              isHrd
                ? () => {
                    setHrdSubTab('kontrak');
                    handleSelectTab('hrd');
                  }
                : undefined
            }
          />
        )}

        {safeActiveTab === 'hrd' && isHrd && (
          <HrdView
            activeSubTab={hrdSubTab}
            onChangeSubTab={setHrdSubTab}
            employeeSearchSeed={employeeSearchSeed}
            detailUid={employeeDetailUid}
            onOpenDetail={openEmployeeDetail}
            onCloseDetail={closeEmployeeDetail}
          />
        )}

        {safeActiveTab === 'hrd' && isSupervisor && (
          <SupervisorPanelView
            onShowToast={showToast}
            activeSubTab={supervisorSubTab}
            onChangeSubTab={setSupervisorSubTab}
            detailUid={employeeDetailUid}
            onOpenDetail={openEmployeeDetail}
            onCloseDetail={closeEmployeeDetail}
          />
        )}

        {safeActiveTab === 'ai' && isHrd && (
          <AiAssistantView onOpenSettings={() => handleSelectTab('pengaturan')} />
        )}

        {safeActiveTab === 'pengaturan' && <SettingsView />}
        </div>

        <footer className="no-print mt-8 border-t border-slate-200/70 pt-5 pb-2">
          <AppVersionBadge className="w-full" />
        </footer>
      </main>

      <BottomNav
        activeTab={safeActiveTab}
        onSelectTab={handleSelectTab}
        pendingCount={pendingApprovalsCount}
        panelAccess={canAccessHrdPanel}
      />

      {attendanceModalMode && (
        <AttendanceModal
          mode={attendanceModalMode}
          onClose={closeAttendanceModal}
          onSuccess={(msg) => {
            closeAttendanceModal();
            showToast(msg);
          }}
        />
      )}
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <HrisProvider>
        <HrisShell />
      </HrisProvider>
    </ErrorBoundary>
  );
}
