import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DISMISS_TTL_MS,
  SNOOZE_TTL_MS,
  decideAttendanceReminder,
  decideLeaveQuotaNotice,
  pruneDismissed,
  shouldRenderNotificationPanel,
  shouldShowNotificationPanel,
} from './notificationPanelRules';

test('panel notifikasi tampil hanya bila ada notifikasi yang perlu diperhatikan', () => {
  assert.equal(shouldShowNotificationPanel([]), false);
  // Contoh nyata: hanya laporan "kontrak sudah ditandatangani".
  assert.equal(shouldShowNotificationPanel([{ severity: 'success' }]), false);
  assert.equal(
    shouldShowNotificationPanel([{ severity: 'success' }, { severity: 'success' }]),
    false
  );
  assert.equal(
    shouldShowNotificationPanel([{ severity: 'success' }, { severity: 'info' }]),
    true
  );
  assert.equal(shouldShowNotificationPanel([{ severity: 'warning' }]), true);
  assert.equal(shouldShowNotificationPanel([{ severity: 'error' }]), true);
});

test('pengingat presensi: jendela masuk yang terbuka tetapi belum dipakai tetap diingatkan', () => {
  // Belum absen, jendela masuk masih buka → ingatkan absen masuk.
  assert.equal(
    decideAttendanceReminder({
      hasClockedIn: false,
      canClockIn: true,
      clockInBlockReason: null,
      hasClockedOut: false,
      canClockOut: false,
    }),
    'clock-in'
  );
  // Belum absen dan jendela terkunci → hanya jadi peringatan bila ada alasan.
  assert.equal(
    decideAttendanceReminder({
      hasClockedIn: false,
      canClockIn: false,
      clockInBlockReason: 'Belum ada jadwal untuk hari ini.',
      hasClockedOut: false,
      canClockOut: false,
    }),
    'blocked'
  );
  assert.equal(
    decideAttendanceReminder({
      hasClockedIn: false,
      canClockIn: false,
      clockInBlockReason: null,
      hasClockedOut: false,
      canClockOut: false,
    }),
    null
  );
  // Sudah masuk, jendela pulang terbuka → ingatkan absen pulang.
  assert.equal(
    decideAttendanceReminder({
      hasClockedIn: true,
      canClockIn: false,
      clockInBlockReason: null,
      hasClockedOut: false,
      canClockOut: true,
    }),
    'clock-out'
  );
  // Sudah lengkap → tidak ada pengingat.
  assert.equal(
    decideAttendanceReminder({
      hasClockedIn: true,
      canClockIn: false,
      clockInBlockReason: null,
      hasClockedOut: true,
      canClockOut: true,
    }),
    null
  );
});

test('kuota cuti: menipis pada sisa ≤ 2 hari dan habis pada sisa ≤ 0', () => {
  assert.equal(decideLeaveQuotaNotice(12), 'none');
  assert.equal(decideLeaveQuotaNotice(3), 'none');
  assert.equal(decideLeaveQuotaNotice(2), 'low');
  assert.equal(decideLeaveQuotaNotice(1), 'low');
  assert.equal(decideLeaveQuotaNotice(0), 'exhausted');
  // Saldo negatif (cuti melebihi kuota) tetap dianggap habis.
  assert.equal(decideLeaveQuotaNotice(-2), 'exhausted');
  assert.equal(decideLeaveQuotaNotice(Number.NaN), 'none');
});

test('panel kosong tetap tampil hanya bila preferensi "tampilkan saat kosong" aktif', () => {
  assert.equal(shouldRenderNotificationPanel([], false), false);
  assert.equal(shouldRenderNotificationPanel([{ severity: 'success' }], false), false);
  assert.equal(shouldRenderNotificationPanel([], true), true);
  assert.equal(shouldRenderNotificationPanel([{ severity: 'success' }], true), true);
  assert.equal(shouldRenderNotificationPanel([{ severity: 'info' }], false), true);
});

test('sembunyikan notifikasi: entri kedaluwarsa dibuang, yang masih berlaku disimpan', () => {
  const now = 1_000_000_000;
  assert.deepEqual(pruneDismissed({}, now), {});
  assert.deepEqual(
    pruneDismissed(
      {
        'masih-7-hari': now + DISMISS_TTL_MS - 1,
        'sudah-lewat': now - 1,
        'tunda-besok': now + SNOOZE_TTL_MS,
        rusak: Number.NaN,
      } as Record<string, number>,
      now
    ),
    {
      'masih-7-hari': now + DISMISS_TTL_MS - 1,
      'tunda-besok': now + SNOOZE_TTL_MS,
    }
  );
});
