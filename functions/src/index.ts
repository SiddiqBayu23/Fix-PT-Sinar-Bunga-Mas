/**
 * Backend Firebase PT Sinar Bunga Mas (One Stop Business Services).
 *
 * Fungsi di sini menggantikan operasi istimewa yang sebelumnya dijalankan di klien
 * (`provisionEmployeeAccount` di src/firebase.ts memakai createUserWithEmailAndPassword,
 * sehingga siapa pun yang memegang apiKey publik bisa mendaftar sendiri). Fungsi ini butuh
 * project ber-Blaze; selama belum di-deploy, klien memakai jalur cadangan itu lagi.
 *
 * Sumber otoritas hak akses tetap dokumen Firestore `admins/{uid}` dan `employees/{uid}`
 * supaya `firestore.rules` (dan firestore.rules.test.ts) tidak perlu diubah. Fungsi
 * trigger menerjemahkannya menjadi klaim kustom `role` agar `storage.rules` — yang tidak
 * bisa membaca Firestore — punya sumber kebenaran yang sama.
 */
import { initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { FieldValue, getFirestore, type DocumentReference } from 'firebase-admin/firestore';
import { setGlobalOptions } from 'firebase-functions/v2';
import { onDocumentWritten } from 'firebase-functions/v2/firestore';
import { HttpsError, onCall, type CallableRequest } from 'firebase-functions/v2/https';

/** Database bernama project — wajib sama dengan firestoreDatabaseId di firebase-applet-config.json & firebase.json. */
const DATABASE_ID = 'ai-studio-ptsinarbungamasa-df6f62f5-f72a-4811-b3c7-0e5c822f6913';

const app = initializeApp();
const db = getFirestore(app, DATABASE_ID);
const auth = getAuth(app);

setGlobalOptions({ region: 'asia-southeast2', maxInstances: 10 });

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const UID_PATTERN = /^[a-zA-Z0-9_-]{1,128}$/;
/** Sama dengan BOOTSTRAP_ADMIN_EMAIL di src/firebase.ts dan isBootstrapAdmin() di firestore.rules. */
const BOOTSTRAP_ADMIN_EMAIL = 'fikriramadhan998@gmail.com';

function firebaseCode(error: unknown): string {
  if (error !== null && typeof error === 'object' && 'code' in error && typeof error.code === 'string') {
    return error.code;
  }
  return '';
}

/** Baca satu field string dari `request.data` tanpa mengasumsikan bentuknya. */
function readString(source: unknown, key: string): string {
  if (source === null || typeof source !== 'object') return '';
  const value: unknown = Reflect.get(source, key);
  return typeof value === 'string' ? value : '';
}

/** Baca satu field boolean dari `request.data`; selain `true` dianggap `false`. */
function readBoolean(source: unknown, key: string): boolean {
  if (source === null || typeof source !== 'object') return false;
  return Reflect.get(source, key) === true;
}

/**
 * Administrator HRD terverifikasi: pemegang dokumen `admins/{uid}` — sama dengan `isAdmin()`
 * di firestore.rules — atau akun bootstrap aplikasi (email pemilik sistem), supaya admin
 * utama tetap bisa memakai fungsi ini tanpa dokumen grant.
 */
async function assertAdmin(request: CallableRequest): Promise<string> {
  const caller = request.auth;
  if (!caller) {
    throw new HttpsError('unauthenticated', 'Anda harus login terlebih dahulu.');
  }
  if (caller.token.email_verified !== true) {
    throw new HttpsError('permission-denied', 'Verifikasi email akun Anda terlebih dahulu.');
  }
  if (caller.token.email === BOOTSTRAP_ADMIN_EMAIL) {
    return caller.uid;
  }
  const [grant, empDoc] = await Promise.all([
    db.doc(`admins/${caller.uid}`).get(),
    db.doc(`employees/${caller.uid}`).get(),
  ]);
  const isActive = empDoc.exists && empDoc.get('active') === true;
  const isHrdEmployee =
    isActive && empDoc.get('role') === 'hrd' && empDoc.get('division') === 'HRD';
  if (isHrdEmployee || (grant.exists && (!empDoc.exists || isActive))) {
    return caller.uid;
  }
  throw new HttpsError('permission-denied', 'Akun ini bukan administrator HRD.');
}

/**
 * Membuat akun login karyawan dan mengembalikan uid-nya (uid = id dokumen `employees/{uid}`,
 * yang ditulis klien HRD setelah fungsi ini sukses).
 * Karyawan memverifikasi emailnya lewat layar "Verifikasi email" di aplikasi
 * (`resendVerificationEmail`), jadi tidak perlu layanan email tambahan.
 */
export const provisionEmployee = onCall(async (request) => {
  await assertAdmin(request);

  const email = readString(request.data, 'email').trim().toLowerCase();
  const password = readString(request.data, 'password');
  const displayName = readString(request.data, 'displayName').trim();

  if (!EMAIL_PATTERN.test(email) || email.length > 120) {
    throw new HttpsError('invalid-argument', 'Format email tidak valid.');
  }
  if (password.length < 8 || password.length > 128) {
    throw new HttpsError('invalid-argument', 'Kata sandi awal harus 8–128 karakter.');
  }
  if (displayName.length < 2 || displayName.length > 100) {
    throw new HttpsError('invalid-argument', 'Nama karyawan harus 2–100 karakter.');
  }

  try {
    const created = await auth.createUser({
      email,
      password,
      displayName,
      emailVerified: false,
      disabled: false,
    });
    return { uid: created.uid };
  } catch (error) {
    if (firebaseCode(error) === 'auth/email-already-exists') {
      throw new HttpsError('already-exists', 'Email ini sudah terdaftar.');
    }
    throw new HttpsError('internal', 'Gagal membuat akun karyawan.');
  }
});

/**
 * Menonaktifkan/mengaktifkan akun login karyawan dengan mematikan akunnya di Firebase Auth
 * (`disabled: true`), jadi login ditolak oleh server — bukan hanya oleh gerbang di klien.
 * Saat akun dinonaktifkan, ID token lama langsung tidak diterima lagi oleh Firebase Auth.
 */
export const setEmployeeActive = onCall(async (request) => {
  const callerUid = await assertAdmin(request);

  const uid = readString(request.data, 'uid').trim();
  const active = readBoolean(request.data, 'active');

  if (!UID_PATTERN.test(uid)) {
    throw new HttpsError('invalid-argument', 'uid karyawan tidak valid.');
  }
  if (uid === callerUid) {
    throw new HttpsError('failed-precondition', 'Akun Anda sendiri tidak bisa dinonaktifkan.');
  }

  try {
    await auth.updateUser(uid, { disabled: !active });
    if (!active) {
      await auth.revokeRefreshTokens(uid);
    }
  } catch (error) {
    if (firebaseCode(error) === 'auth/user-not-found') {
      throw new HttpsError('not-found', 'Akun login karyawan ini tidak ditemukan.');
    }
    throw new HttpsError('internal', 'Gagal memperbarui status akun login karyawan.');
  }

  return { uid, active };
});

/** Hapus daftar referensi dokumen dalam batch aman (<= 450 operasi per batch). */
async function deleteDocRefs(refs: DocumentReference[]): Promise<void> {
  const unique = new Map<string, DocumentReference>();
  for (const ref of refs) unique.set(ref.path, ref);
  const list = Array.from(unique.values());
  for (let i = 0; i < list.length; i += 450) {
    const batch = db.batch();
    for (const ref of list.slice(i, i + 450)) {
      batch.delete(ref);
    }
    await batch.commit();
  }
}

/** Kosongkan supervisorUid pada daftar dokumen agar integritas relasi tetap valid. */
async function clearSupervisorRefs(refs: DocumentReference[]): Promise<void> {
  for (let i = 0; i < refs.length; i += 450) {
    const batch = db.batch();
    for (const ref of refs.slice(i, i + 450)) {
      batch.update(ref, { supervisorUid: '', updatedAt: FieldValue.serverTimestamp() });
    }
    await batch.commit();
  }
}

/**
 * Menghapus akun user secara permanen: mencabut akun Firebase Auth serta membersihkan
 * seluruh dokumen kepegawaian, PII, kontrak, jadwal, absensi, dan pengajuan terkait.
 */
export const deleteEmployee = onCall(async (request) => {
  const callerUid = await assertAdmin(request);

  const uid = readString(request.data, 'uid').trim();
  if (!UID_PATTERN.test(uid)) {
    throw new HttpsError('invalid-argument', 'uid karyawan tidak valid.');
  }
  if (uid === callerUid) {
    throw new HttpsError('failed-precondition', 'Akun Anda sendiri tidak bisa dihapus.');
  }

  const empRef = db.doc(`employees/${uid}`);
  const empSnap = await empRef.get();
  let authEmail = '';
  try {
    const authUser = await auth.getUser(uid);
    authEmail = authUser.email ?? '';
  } catch (error) {
    if (firebaseCode(error) !== 'auth/user-not-found') {
      throw new HttpsError('internal', 'Gagal memeriksa akun login karyawan.');
    }
  }

  const targetEmail = (String(empSnap.get('email') ?? '') || authEmail).trim().toLowerCase();
  if (targetEmail === BOOTSTRAP_ADMIN_EMAIL.toLowerCase()) {
    throw new HttpsError('failed-precondition', 'Akun administrator utama tidak bisa dihapus.');
  }

  try {
    await auth.deleteUser(uid);
  } catch (error) {
    if (firebaseCode(error) !== 'auth/user-not-found') {
      throw new HttpsError('internal', 'Gagal menghapus akun login karyawan.');
    }
  }

  const [
    empDocsSnap,
    schedulesSnap,
    attendanceSnap,
    leavesSnap,
    overtimesSnap,
    swapsOwnSnap,
    swapsTargetSnap,
    exitsSnap,
    subordinatesSnap,
    supSchedulesSnap,
    supLeavesSnap,
    supOvertimesSnap,
    supSwapsSnap,
    supExitsSnap,
    payrollSnap,
    todosLegacySnap,
    todosSnap,
    userPayrollCfgSnap,
  ] = await Promise.all([
    db.collection('employeeDocuments').where('uid', '==', uid).get(),
    db.collection('schedules').where('uid', '==', uid).get(),
    db.collection('attendance').where('uid', '==', uid).get(),
    db.collection('leaves').where('uid', '==', uid).get(),
    db.collection('overtimes').where('uid', '==', uid).get(),
    db.collection('shiftSwaps').where('uid', '==', uid).get(),
    db.collection('shiftSwaps').where('targetUid', '==', uid).get(),
    db.collection('exitClearances').where('uid', '==', uid).get(),
    db.collection('employees').where('supervisorUid', '==', uid).get(),
    db.collection('schedules').where('supervisorUid', '==', uid).get(),
    db.collection('leaves').where('supervisorUid', '==', uid).where('status', '==', 'Menunggu').get(),
    db.collection('overtimes').where('supervisorUid', '==', uid).where('status', '==', 'Menunggu').get(),
    db.collection('shiftSwaps').where('supervisorUid', '==', uid).where('status', '==', 'Menunggu').get(),
    db.collection('exitClearances').where('supervisorUid', '==', uid).where('status', '==', 'Menunggu').get(),
    db.doc('appSettings/payroll_config').get(),
    db.doc('appSettings/todos_data').get(),
    db.collection('todos').where('assignedToUid', '==', uid).get(),
    db.doc(`userPayrollConfigs/${uid}`).get(),
  ]);

  await clearSupervisorRefs([
    ...subordinatesSnap.docs.map((d) => d.ref),
    ...supSchedulesSnap.docs.map((d) => d.ref),
    ...supLeavesSnap.docs.map((d) => d.ref),
    ...supOvertimesSnap.docs.map((d) => d.ref),
    ...supSwapsSnap.docs.map((d) => d.ref),
    ...supExitsSnap.docs.map((d) => d.ref),
  ]);

  await deleteDocRefs([
    empRef,
    db.doc(`employeeProfiles/${uid}`),
    db.doc(`employeeContracts/${uid}`),
    db.doc(`admins/${uid}`),
    ...(userPayrollCfgSnap.exists ? [userPayrollCfgSnap.ref] : []),
    ...todosSnap.docs.map((d) => d.ref),
    db.doc(`employeeDocuments/${uid}_ktp`),
    db.doc(`employeeDocuments/${uid}_kk`),
    ...empDocsSnap.docs.map((d) => d.ref),
    ...schedulesSnap.docs.map((d) => d.ref),
    ...attendanceSnap.docs.map((d) => d.ref),
    ...leavesSnap.docs.map((d) => d.ref),
    ...overtimesSnap.docs.map((d) => d.ref),
    ...swapsOwnSnap.docs.map((d) => d.ref),
    ...swapsTargetSnap.docs.map((d) => d.ref),
    ...exitsSnap.docs.map((d) => d.ref),
  ]);

  if (payrollSnap.exists) {
    const data = payrollSnap.data() ?? {};
    const userConfigs = (data.userPayrollConfigs ?? {}) as Record<string, unknown>;
    const components = Array.isArray(data.payslipComponents) ? data.payslipComponents : null;
    const hasConfig = Object.prototype.hasOwnProperty.call(userConfigs, uid);
    const hasEmpComponent = Boolean(
      components?.some(
        (c: unknown) =>
          c !== null &&
          typeof c === 'object' &&
          Reflect.get(c, 'scope') === 'employee' &&
          Reflect.get(c, 'employeeUid') === uid
      )
    );
    if (hasConfig || hasEmpComponent) {
      const patch: Record<string, unknown> = { updatedAt: FieldValue.serverTimestamp() };
      if (hasConfig) {
        const nextConfigs = { ...userConfigs };
        delete nextConfigs[uid];
        patch.userPayrollConfigs = nextConfigs;
      }
      if (hasEmpComponent && components) {
        patch.payslipComponents = components.filter(
          (c: unknown) =>
            !(
              c !== null &&
              typeof c === 'object' &&
              Reflect.get(c, 'scope') === 'employee' &&
              Reflect.get(c, 'employeeUid') === uid
            )
        );
      }
      await payrollSnap.ref.update(patch);
    }
  }

  if (todosLegacySnap.exists) {
    const todos = todosLegacySnap.get('todos');
    if (Array.isArray(todos)) {
      const filtered = todos.filter(
        (t: unknown) => !(t !== null && typeof t === 'object' && Reflect.get(t, 'assignedToUid') === uid)
      );
      if (filtered.length !== todos.length) {
        await todosLegacySnap.ref.update({
          todos: filtered,
          updatedAt: FieldValue.serverTimestamp(),
        });
      }
    }
  }

  return { uid, deleted: true };
});

/** Klaim `role` diturunkan dari dokumen sumber; dipakai `storage.rules`. */
async function syncRoleClaims(uid: string): Promise<void> {
  const [adminDoc, employeeDoc] = await Promise.all([
    db.doc(`admins/${uid}`).get(),
    db.doc(`employees/${uid}`).get(),
  ]);

  const isActive = employeeDoc.exists && employeeDoc.get('active') === true;
  const employeeRole = isActive ? String(employeeDoc.get('role') ?? '') : '';
  const isHrdGrant = adminDoc.exists && (!employeeDoc.exists || (isActive && employeeRole === 'hrd'));
  const role = isHrdGrant ? 'hrd' : employeeRole;

  try {
    await auth.setCustomUserClaims(uid, role ? { role } : null);
    if (!role) {
      await auth.revokeRefreshTokens(uid);
    }
  } catch (error) {
    // Dokumen yatim (tidak ada akun Auth-nya) bukan kegagalan yang perlu diulang.
    if (firebaseCode(error) !== 'auth/user-not-found') throw error;
  }
}

export const onAdminGrantWritten = onDocumentWritten(
  { document: 'admins/{uid}', database: DATABASE_ID },
  async (event) => {
    await syncRoleClaims(event.params.uid);
  }
);

export const onEmployeeWritten = onDocumentWritten(
  { document: 'employees/{uid}', database: DATABASE_ID },
  async (event) => {
    await syncRoleClaims(event.params.uid);
  }
);
