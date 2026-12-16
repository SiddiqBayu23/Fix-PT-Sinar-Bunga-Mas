import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { buildShiftCode } from './src/utils/hrisLogic';

const rulesPath = fs.existsSync('firestore.rules') ? 'firestore.rules' : 'DRAFT_firestore.rules';
const rulesText = fs.readFileSync(rulesPath, 'utf8');
const blueprint = JSON.parse(fs.readFileSync('firebase-blueprint.json', 'utf8')) as {
  entities: Record<string, { required?: string[]; properties: Record<string, { maxLength?: number }> }>;
  firestore: Record<string, { schema: { $ref: string } }>;
};

test('Rules include global default-deny safety net and rules_version 2', () => {
  assert.match(rulesText, /rules_version\s*=\s*'2';/);
  assert.match(rulesText, /match \/\{document=\*\*\}\s*\{\s*allow read, write: if false;\s*\}/);
});

test('Every collection in firebase-blueprint.json has an explicit match block in Firestore rules', () => {
  const expectedCollections = [
    'admins',
    'employees',
    'employeeProfiles',
    'employeeDocuments',
    'employeeContracts',
    'attendance',
    'leaves',
    'overtimes',
    'shiftSwaps',
    'exitClearances',
    'schedules',
    'todos',
    'payrollSettings',
    'payrollPublicConfig',
    'userPayrollConfigs',
  ];
  for (const col of expectedCollections) {
    assert.ok(
      Object.keys(blueprint.firestore).some((p) => p.startsWith(`/${col}/`)),
      `Blueprint missing collection /${col}`
    );
    assert.match(
      rulesText,
      new RegExp(`match\\s+/${col}/\\{[a-zA-Z0-9_]+\\}`),
      `Firestore rules missing match block for /${col}`
    );
  }
});

test('Dirty Dozen #1 & #4: Email Spoofing & PII Isolation enforced', () => {
  // Bootstrap admin MUST require email_verified == true
  assert.match(rulesText, /request\.auth\.token\.email_verified == true/);
  assert.match(rulesText, /isVerified\(\)\s*&&\s*request\.auth\.token\.email == 'fikriramadhan998@gmail\.com'/);
  // No blanket signed-in reads
  assert.doesNotMatch(rulesText, /allow\s+(read|get|list):\s*if\s+isSignedIn\(\)\s*;/);
});

test('Dirty Dozen #2, #3, #6: Admin-only employee creation (no self-onboarding), strict hasOnly & action-based affectedKeys', () => {
  const empBlock = rulesText.match(/match \/employees\/\{employeeId\} \{([\s\S]*?)\n    \}/);
  assert.ok(empBlock, 'match block /employees tidak ditemukan');
  const createBlock = empBlock![1].match(/allow create:[\s\S]*?;/);
  assert.ok(createBlock, 'allow create pada /employees tidak ditemukan');
  assert.match(createBlock![0], /\bisAdmin\(\)/);
  assert.doesNotMatch(createBlock![0], /employeeId == request\.auth\.uid/);
  assert.match(rulesText, /affectedKeys\(\)\.hasOnly\(/);
  assert.match(rulesText, /data\.keys\(\)\.hasAll\(/);
  assert.match(rulesText, /data\.keys\(\)\.hasOnly\(/);
});

test('Dirty Dozen #5: allow list evaluates resource.data and has ZERO get()/exists() calls', () => {
  const listBlocks = rulesText.match(/allow list:[^;]+;/g) ?? [];
  assert.ok(listBlocks.length >= 7, 'Expected list rules across collections');
  for (const block of listBlocks) {
    assert.doesNotMatch(block, /\bget\s*\(/, `allow list must not call get(): ${block}`);
    assert.doesNotMatch(block, /\bexists\s*\(/, `allow list must not call exists(): ${block}`);
  }
});

test('Dirty Dozen #7, #8, #9, #10, #11, #12: Consistency, terminal locks, ID regex, and request.time', () => {
  // Global consistency invariant via employeeExists()
  assert.match(rulesText, /employeeExists\(/);
  // Terminal state locking
  assert.match(rulesText, /existing\(\)\.clockOutTime == ''/);
  assert.match(rulesText, /existing\(\)\.status == 'Menunggu'/);
  assert.match(rulesText, /existing\(\)\.contractSigned == false/);
  // Path variable hardening
  assert.match(rulesText, /function isValidId\(id\)/);
  assert.match(rulesText, /id\.matches\('\^\[a-zA-Z0-9_\\\\-\]\+\$'\)/);
  // Temporal integrity
  assert.match(rulesText, /incoming\(\)\.createdAt == request\.time/);
  assert.match(rulesText, /incoming\(\)\.updatedAt == request\.time/);
  // Array guarding on checklist
  assert.match(rulesText, /data\.checklist is list && data\.checklist\.size\(\) >= 1 && data\.checklist\.size\(\) <= 10/);
});

test('3-role supervisor routing: validasi atasan, tier review, dan batas payroll', () => {
  // Whitelist 3 peran; HRD wajib berada di divisi HRD.
  assert.match(rulesText, /data\.role in \['hrd', 'supervisor', 'employee'\]/);
  assert.match(rulesText, /data\.role != 'hrd' \|\| data\.division == 'HRD'/);

  // supervisorUid harus supervisor aktif di divisi yang sama (get()/exists() hanya di create/update).
  assert.match(rulesText, /function isValidSupervisorAssignment\(data\)/);
  assert.match(rulesText, /\.data\.role == 'supervisor' &&/);
  const assignmentChecks = rulesText.match(/isValidSupervisorAssignment\(incoming\(\)\)/g) ?? [];
  assert.ok(
    assignmentChecks.length >= 4,
    `Empat koleksi pengajuan wajib memvalidasi supervisorUid saat create/update (ditemukan ${assignmentChecks.length})`
  );

  // Tier update supervisor (4 koleksi pengajuan + attendance) + jalur get (5 koleksi) yang dirutekan ke dirinya.
  const updateTiers = rulesText.match(/routedToSupervisor\(existing\(\)\)\s*&&/g) ?? [];
  assert.equal(updateTiers.length, 5);
  // Jalur baca: 5 allow get via routedToSupervisor() + 8 allow list via field supervisorUid
  // (employees, attendance, 4 koleksi pengajuan, schedules, dan todos).
  const getPaths = rulesText.match(/routedToSupervisor\(existing\(\)\)\s*\);/g) ?? [];
  assert.equal(getPaths.length, 5);
  const listPaths = rulesText.match(/resource\.data\.supervisorUid == request\.auth\.uid/g) ?? [];
  assert.equal(listPaths.length, 8);
  // Absen masuk memaku supervisorUid ke atasan pada profil karyawan sendiri.
  assert.match(
    rulesText,
    /incoming\(\)\.get\('supervisorUid', ''\) == get\(\/databases\/\$\(database\)\/documents\/employees\/\$\(request\.auth\.uid\)\)\.data\.get\('supervisorUid', ''\)/
  );




  // Supervisor tidak boleh menyetujui pengajuannya sendiri.
  assert.match(rulesText, /existing\(\)\.uid != request\.auth\.uid/);

  // Supervisor hanya boleh menurunkan kuota cuti & mengubah shift bawahan — bukan payroll/role.
  assert.match(rulesText, /function isSupervisor\(\)/);
  assert.match(rulesText, /incoming\(\)\.leaveQuota <= existing\(\)\.leaveQuota/);
  assert.match(
    rulesText,
    /isSupervisor\(\)\s*&&\s*existing\(\)\.get\('supervisorUid', ''\) == request\.auth\.uid/
  );
  assert.match(rulesText, /function isScheduleSupervisor\(uid\)/);
  assert.match(rulesText, /isScheduleSupervisor\(incoming\(\)\.uid\)/);
  assert.match(rulesText, /isScheduleSupervisor\(existing\(\)\.uid\)/);
  assert.match(rulesText, /\(resource == null && isVerified\(\) &&/);
});

test('Gerbang nonaktif: setiap jalur tulis mandiri karyawan dijaga isActiveEmployee()', () => {
  // Helper wajib menolak secara default: `active` tidak ada -> false (jangan pakai != false),
  // dan tetap memverifikasi identitas pemanggil + keberadaan dokumen kepegawaiannya.
  assert.match(
    rulesText,
    /function isActiveEmployee\(\)\s*\{\s*return isVerified\(\)\s*&&\s*employeeExists\(request\.auth\.uid\)\s*&&\s*get\(\/databases\/\$\(database\)\/documents\/employees\/\$\(request\.auth\.uid\)\)\.data\.active == true;\s*\}/
  );

  const lines = rulesText.split(/\r?\n/);
  const selfService = ['employees', 'employeeProfiles', 'employeeDocuments', 'attendance', 'leaves', 'overtimes', 'shiftSwaps', 'exitClearances', 'schedules', 'todos'];
  for (const collection of selfService) {
    const start = lines.findIndex((line) => new RegExp(`^    match /${collection}/\\{`).test(line));
    assert.ok(start >= 0, `match block /${collection} tidak ditemukan`);
    const end = lines.findIndex((line, index) => index > start && line === '    }');
    assert.ok(end > start, `match block /${collection} tidak tertutup`);
    const block = lines.slice(start, end + 1).join('\n');
    assert.match(
      block,
      /isActiveEmployee\(\)/,
      `Jalur tulis mandiri /${collection} tidak dijaga isActiveEmployee() — karyawan nonaktif (active: false) bisa menulis`
    );
  }
});

test('Gerbang shift menerima kode katalog buatan HRD, bukan hanya 5 shift bawaan', () => {
  const body = rulesText.match(/function isValidShift\(shift\)\s*\{([\s\S]*?)\n    \}/);
  assert.ok(body, 'function isValidShift tidak ditemukan di firestore.rules');
  const source = body![1];

  // Kode shift kustom dibuat buildShiftCode() (huruf besar/angka/underscore) — pola wajib,
  // bukan daftar tertutup, supaya shift baru tidak ditolak produksi sebelum sempat dipakai.
  assert.doesNotMatch(source, /shift in \[/, 'isValidShift masih memakai daftar tertutup');
  assert.match(source, /shift\.size\(\) >= 2 && shift\.size\(\) <= 16/, 'batas panjang shift hilang');
  const pattern = source.match(/shift\.matches\('([^']+)'\)/);
  assert.ok(pattern, 'pola kode shift tidak ditemukan di isValidShift');
  const regex = new RegExp(pattern![1].replace(/\\\\/g, '\\'));
  // isValidShift = batas panjang (`size()`) DAN pola; keduanya wajib dievaluasi bersama.
  const accepts = (code: string) => code.length >= 2 && code.length <= 16 && regex.test(code);

  const accepted = [
    'REGULER',
    'PAGI',
    'SIANG',
    'MALAM',
    'SECURITY24',
    'SHIFT_SORE',
    'SHIFT_2',
    'A1',
    'JAGA_MALAM_2026',
  ];
  for (const code of accepted) {
    assert.ok(accepts(code), `kode shift "${code}" ditolak oleh isValidShift`);
  }

  const rejected = [
    'A', // terlalu pendek
    'SHIFT_', // underscore di akhir
    'SHIFT SORE', // spasi
    'shift_sore', // huruf kecil
    'SHIFT-SORE', // tanda hubung
    'SHIFT_SORE_1234567', // > 16 karakter
    "REGULER' OR 1==1",
  ];
  for (const code of rejected) {
    assert.ok(!accepts(code), `kode shift tidak sah "${code}" diterima isValidShift`);
  }

  // Kode hasil buildShiftCode untuk nama bebas HRD wajib lolos pola yang sama.
  for (const name of ['Shift Sore', 'Jaga Malam 2', 'IT Support', 'Shift Jumat Pendek']) {
    const code = buildShiftCode(name, []);
    assert.ok(accepts(code), `hasil buildShiftCode("${name}") = "${code}" ditolak isValidShift`);
  }
});

test('Data pribadi karyawan tinggal di /employeeProfiles dan dapat ditulis pemilik atau HRD', () => {
  const personalKeys = [
    'ktpNumber',
    'kkNumber',
    'fullNameKtp',
    'birthPlace',
    'birthDate',
    'ktpAddress',
    'gender',
    'motherName',
    'workRegion',
    'projectName',
    'maritalStatus',
    'childrenCount',
    'bankName',
    'bankAccountNumber',
    'bankAccountName',
    'emergencyContactName',
    'emergencyContactPhone',
    'lastEducation',
    'ptkpStatus',
    'npwpNumber',
  ];

  // /employees bebas PII: anggaran 1000 ekspresi rule per request sudah penuh tanpa
  // kolom pribadi, dan dokumen ini juga dibaca supervisor untuk roster tim.
  const employeeValidator = rulesText.match(/function isValidEmployee\(data\) \{([\s\S]*?)\n    \}/);
  assert.ok(employeeValidator, 'function isValidEmployee tidak ditemukan');
  for (const key of personalKeys) {
    assert.ok(
      !employeeValidator![1].includes(`'${key}'`),
      `kolom PII '${key}' tidak boleh lagi ada di isValidEmployee`
    );
  }

  const profileValidator = rulesText.match(
    /function isValidEmployeeProfile\(data\) \{([\s\S]*?)\n    \}/
  );
  assert.ok(profileValidator, 'function isValidEmployeeProfile tidak ditemukan');
  for (const key of personalKeys) {
    assert.ok(
      profileValidator![1].includes(`'${key}'`),
      `hasOnly isValidEmployeeProfile tidak memuat '${key}'`
    );
  }

  // NIK/KK wajib tepat 16 digit atau kosong; tanggal lahir wajib ISO; enum tertutup.
  const sixteenDigits = rulesText.match(/function isOptionalSixteenDigits\(value\) \{([\s\S]*?)\n    \}/);
  assert.ok(sixteenDigits, 'function isOptionalSixteenDigits tidak ditemukan');
  assert.match(sixteenDigits![1], /value\.size\(\) == 16/);
  assert.match(sixteenDigits![1], /value\.matches\('\^\[0-9\]\+\$'\)/);
  assert.match(profileValidator![1], /isOptionalSixteenDigits\(data\.get\('ktpNumber', ''\)\)/);
  assert.match(profileValidator![1], /isOptionalSixteenDigits\(data\.get\('kkNumber', ''\)\)/);
  assert.match(
    profileValidator![1],
    /isOptionalEnum\(data\.get\('gender', ''\), \['', 'Laki-laki', 'Perempuan'\]\)/
  );
  assert.match(profileValidator![1], /'Cerai Hidup', 'Cerai Mati'\]\)/);
  assert.match(profileValidator![1], /'SMA\/SMK', 'D3', 'S1', 'S2', 'S3'\]\)/);
  assert.match(profileValidator![1], /data\.get\('childrenCount', 0\) is int/);
  assert.match(profileValidator![1], /isValidIsoDate\(data\.get\('birthDate', ''\)\)/);
  assert.match(profileValidator![1], /'TK\/0', 'TK\/1', 'TK\/2', 'TK\/3', 'K\/0', 'K\/1', 'K\/2', 'K\/3'/);
  assert.match(profileValidator![1], /isOptionalNpwp\(data\.get\('npwpNumber', ''\)\)/);

  const block = rulesText.match(/match \/employeeProfiles\/\{employeeId\} \{([\s\S]*?)\n    \}/);
  assert.ok(block, 'match block /employeeProfiles tidak ditemukan');
  const source = block![1];
  assert.doesNotMatch(source, /allow (read|write)\b/, 'dilarang ada allow read/write menyeluruh');
  assert.match(source, /allow get: if isValidId\(employeeId\) && \(isOwner\(employeeId\) \|\| isAdmin\(\)\);/);
  assert.match(
    source,
    /allow list: if isVerified\(\) &&\s*\(resource\.data\.uid == request\.auth\.uid \|\| isHrdClaim\(\)\);/
  );
  assert.match(source, /\(isAdmin\(\) \|\| isOwner\(employeeId\)\)/);
  assert.match(source, /incoming\(\)\.uid == employeeId/);
  assert.match(source, /incoming\(\)\.uid == existing\(\)\.uid/);
  assert.match(source, /isValidEmployeeProfile\(incoming\(\)\)/);
  assert.match(source, /incoming\(\)\.updatedAt == request\.time/);
  assert.match(source, /allow delete: if false;/);

  // Tier HRD pada /employees tidak lagi memuat kolom PII.
  const hrdTier = rulesText.match(
    /isAdmin\(\)\s*&&\s*isValidSupervisorAssignment\(incoming\(\)\)\s*&&\s*incoming\(\)\.diff\(existing\(\)\)\.affectedKeys\(\)\.hasOnly\(\[([\s\S]*?)\]\)/
  );
  assert.ok(hrdTier, 'tier HRD pada rule update employees tidak ditemukan');
  for (const key of personalKeys) {
    assert.ok(
      !hrdTier![1].includes(`'${key}'`),
      `affectedKeys tier HRD masih memuat kolom PII '${key}'`
    );
  }
  for (const contractKey of ['joinDate', 'contractType', 'contractEnd', 'contractSigned', 'contractSignedAt']) {
    assert.ok(
      hrdTier![1].includes(`'${contractKey}'`),
      `affectedKeys tier HRD harus memuat kolom kontrak '${contractKey}'`
    );
  }
});
test('Scan KTP/KK: pemilik atau HRD dapat mengelola dokumen pada id "{uid}_{kind}"', () => {
  const block = rulesText.match(/match \/employeeDocuments\/\{documentId\} \{([\s\S]*?)\n    \}/);
  assert.ok(block, 'match block /employeeDocuments tidak ditemukan');
  const source = block![1];

  assert.doesNotMatch(source, /allow (read|write)\b/, 'dilarang ada allow read/write menyeluruh');
  assert.match(source, /allow get: if isValidId\(documentId\) &&\s*\(isOwner\(existing\(\)\.uid\) \|\| isAdmin\(\)\);/);
  assert.match(
    source,
    /allow list: if isVerified\(\) &&\s*\(resource\.data\.uid == request\.auth\.uid \|\| isHrdClaim\(\)\);/
  );
  assert.match(source, /documentId == incoming\(\)\.uid \+ '_' \+ incoming\(\)\.kind/);
  assert.match(source, /incoming\(\)\.updatedAt == request\.time/);
  assert.match(source, /isOwner\(incoming\(\)\.uid\)/);
  assert.match(source, /incoming\(\)\.get\('validationStatus', 'Menunggu'\) == 'Menunggu'/);
  assert.match(source, /allow delete: if isValidId\(documentId\) &&\s*\(isAdmin\(\) \|\| isActiveEmployee\(\)\) &&\s*\(isAdmin\(\) \|\| isOwner\(existing\(\)\.uid\)\);/);

  const validator = rulesText.match(/function isValidEmployeeDocument\(data\) \{([\s\S]*?)\n    \}/);
  assert.ok(validator, 'function isValidEmployeeDocument tidak ditemukan');
  assert.match(validator![1], /dataUrl\.size\(\) <= 700000/);
  assert.match(validator![1], /dataUrl\.matches\('\^data:image\/jpeg;base64,\.\*'\)/);
  assert.match(validator![1], /data\.kind in \['ktp', 'kk'\]/);
  assert.match(validator![1], /'validationStatus'/);
  assert.match(validator![1], /'validationNotes'/);
  assert.match(validator![1], /'validatedBy'/);
  assert.match(validator![1], /'validatedAt'/);
});

test('Kontrak perjanjian PKO/PKWT (/employeeContracts): hanya HRD yang menulis, pemilik atau HRD membaca', () => {
  const block = rulesText.match(/match \/employeeContracts\/\{employeeId\} \{([\s\S]*?)\n    \}/);
  assert.ok(block, 'match block /employeeContracts tidak ditemukan');
  const source = block![1];
  assert.doesNotMatch(source, /allow (read|write)\b/);
  assert.match(source, /allow get: if isValidId\(employeeId\) && \(isOwner\(employeeId\) \|\| isAdmin\(\)\);/);
  assert.match(source, /isAdmin\(\)/);
  assert.match(source, /isValidEmployeeContract\(incoming\(\)\)/);
  assert.match(source, /incoming\(\)\.updatedAt == request\.time/);
});

test('Semua Admin HRD (isHrdClaim / role hrd) dapat membaca & mengelola seluruh karyawan', () => {
  assert.match(rulesText, /function isHrdClaim\(\)/);
  assert.match(rulesText, /request\.auth\.token\.role == 'hrd'/);
  assert.match(rulesText, /data\.role == 'hrd'/);
  const empBlock = rulesText.match(/match \/employees\/\{employeeId\} \{([\s\S]*?)\n    \}/);
  assert.ok(empBlock);
  assert.match(empBlock![1], /isHrdClaim\(\)/);
});

test('Izin/Cuti mendukung lampiran gambar & info backup; Lembur mewajibkan ACC supervisor lebih dulu', () => {
  const leaveValidator = rulesText.match(/function isValidLeave\(data\) \{([\s\S]*?)\n    \}/);
  assert.ok(leaveValidator);
  assert.match(leaveValidator![1], /'attachmentUrl'/);
  assert.match(leaveValidator![1], /'backupUid'/);
  assert.match(leaveValidator![1], /'backupName'/);
  assert.match(leaveValidator![1], /'backupActivated'/);

  const otBlock = rulesText.match(/match \/overtimes\/\{overtimeId\} \{([\s\S]*?)\n    \}/);
  assert.ok(otBlock);
  assert.match(
    otBlock![1],
    /existing\(\)\.get\('supervisorStatus', ''\) == 'Disetujui'/,
    'HRD tidak boleh menyetujui lembur sebelum supervisor menyetujui'
  );
});

test('Pengaturan umum (/appSettings): data sensitif dipisah dan hanya konfigurasi umum yang dibaca non-admin', () => {
  const block = rulesText.match(/match \/appSettings\/\{settingId\} \{([\s\S]*?)\n    \}/);
  assert.ok(block, 'match block /appSettings tidak ditemukan');
  const source = block![1];
  assert.doesNotMatch(source, /allow (read|write)\b/);
  assert.match(source, /settingId in \['attendance_location', 'shift_swap_policy', 'shift_config'\]/);
  assert.match(source, /isAdmin\(\) &&\s*settingId == 'attendance_location'/);
  assert.match(source, /isValidAttendanceLocationSetting\(incoming\(\)\)/);
  assert.match(rulesText, /data\.radiusMeters <= 1000/);
  assert.doesNotMatch(source, /\(isAdmin\(\) \|\| isActiveEmployee\(\)\)\s*&&\s*settingId == 'todos_data'/);
});

test('Kebijakan tukar shift per divisi (/appSettings/shift_swap_policy): semua user baca, hanya HRD menulis', () => {
  const block = rulesText.match(/match \/appSettings\/\{settingId\} \{([\s\S]*?)\n    \}/);
  assert.ok(block, 'match block /appSettings tidak ditemukan');
  const source = block![1];
  assert.match(source, /settingId == 'shift_swap_policy'/);
  assert.match(source, /isValidShiftSwapPolicySetting\(incoming\(\)\)/);

  const validator = rulesText.match(/function isValidShiftSwapPolicySetting\(data\) \{([\s\S]*?)\n    \}/);
  assert.ok(validator, 'function isValidShiftSwapPolicySetting tidak ditemukan');
  assert.match(validator![1], /disabledDivisions is list/);
  assert.match(validator![1], /disabledDivisions\.size\(\) <= 50/);
  assert.match(validator![1], /isValidDivision\(data\.disabledDivisions\[0\]\)/);
});

test('Absensi wajib punya jadwal kerja & hanya Admin/Supervisor dapat membuat jadwal, serta /appSettings/shift_config valid', () => {
  const attBlock = rulesText.match(/match \/attendance\/\{attendanceId\} \{([\s\S]*?)\n    \}/);
  assert.ok(attBlock, 'match block /attendance tidak ditemukan');
  assert.match(attBlock![1], /hasScheduleForDate\(incoming\(\)\.uid, incoming\(\)\.date\)/);

  const schBlock = rulesText.match(/match \/schedules\/\{scheduleId\} \{([\s\S]*?)\n    \}/);
  assert.ok(schBlock, 'match block /schedules tidak ditemukan');
  const schCreate = schBlock![1].match(/allow create:[\s\S]*?;/);
  assert.ok(schCreate, 'allow create pada /schedules tidak ditemukan');
  assert.match(schCreate![0], /isAdmin\(\)/);
  assert.match(schCreate![0], /isScheduleSupervisor\(incoming\(\)\.uid\)/);
  assert.doesNotMatch(schCreate![0], /incoming\(\)\.uid == request\.auth\.uid && isActiveEmployee\(\)/);

  const appBlock = rulesText.match(/match \/appSettings\/\{settingId\} \{([\s\S]*?)\n    \}/);
  assert.ok(appBlock, 'match block /appSettings tidak ditemukan');
  assert.match(appBlock![1], /settingId == 'shift_config'/);
  assert.match(appBlock![1], /isValidShiftConfigSetting\(incoming\(\)\)/);
});

test('Penghapusan user (/employees & /admins): Admin HRD boleh menghapus user lain, tetapi dilarang menghapus diri sendiri atau bootstrap admin', () => {
  const empBlock = rulesText.match(/match \/employees\/\{employeeId\} \{([\s\S]*?)\n    \}/);
  assert.ok(empBlock, 'match block /employees tidak ditemukan');
  const empDelete = empBlock![1].match(/allow delete:[\s\S]*?;/);
  assert.ok(empDelete, 'allow delete pada /employees tidak ditemukan');
  assert.match(empDelete![0], /\bisAdmin\(\)/);
  assert.match(empDelete![0], /employeeId != request\.auth\.uid/);
  assert.match(empDelete![0], /existing\(\)\.email != 'fikriramadhan998@gmail\.com'/);

  const adminBlock = rulesText.match(/match \/admins\/\{adminId\} \{([\s\S]*?)\n    \}/);
  assert.ok(adminBlock, 'match block /admins tidak ditemukan');
  const adminDelete = adminBlock![1].match(/allow delete:[\s\S]*?;/);
  assert.ok(adminDelete, 'allow delete pada /admins tidak ditemukan');
  assert.match(adminDelete![0], /\bisAdmin\(\)/);
  assert.match(adminDelete![0], /adminId != request\.auth\.uid/);
  assert.match(adminDelete![0], /existing\(\)\.email != 'fikriramadhan998@gmail\.com'/);
});

test('Bantu presensi (/attendance): Admin HRD dan Supervisor (untuk bawahan langsung) dapat mencatat absen masuk & pulang', () => {
  const attBlock = rulesText.match(/match \/attendance\/\{attendanceId\} \{([\s\S]*?)\n    \}/);
  assert.ok(attBlock, 'match block /attendance tidak ditemukan');
  assert.match(attBlock![1], /routedToSupervisor\(existing\(\)\)/);
  assert.match(attBlock![1], /incoming\(\)\.get\('supervisorUid', ''\) == request\.auth\.uid/);
});

test('Hardening keamanan: todos, payroll terpisah, anti-tamper approval/identitas, & validasi checklist penuh', () => {
  assert.match(rulesText, /isValidSupervisorAssignment\(data\)[\s\S]*?\.data\.active == true/);
  assert.match(rulesText, /isValidExitChecklistItem\(data\.checklist\[9\]\)/);
  assert.match(rulesText, /incoming\(\)\.get\('adminValidationStatus', 'Menunggu'\) in \['', 'Menunggu'\]/);
  assert.match(rulesText, /incoming\(\)\.employeeName == get\(\/databases\/\$\(database\)\/documents\/employees\/\$\(request\.auth\.uid\)\)\.data\.name/);
  assert.match(rulesText, /incoming\(\)\.get\('targetUid', ''\) != incoming\(\)\.uid/);

  const todoBlock = rulesText.match(/match \/todos\/\{todoId\} \{([\s\S]*?)\n    \}/);
  assert.ok(todoBlock, 'match block /todos tidak ditemukan');
  assert.match(todoBlock![1], /incoming\(\)\.status == 'Menunggu Review'/);
  assert.match(rulesText, /function isValidTodoTask\(data\)[\s\S]*?isSafeTodoMediaUrl\(/);

  const payrollAdminBlock = rulesText.match(/match \/payrollSettings\/\{docId\} \{([\s\S]*?)\n    \}/);
  assert.ok(payrollAdminBlock, 'match block /payrollSettings tidak ditemukan');
  assert.match(payrollAdminBlock![1], /allow get: if isValidId\(docId\) && isAdmin\(\);/);

  const payrollPublicBlock = rulesText.match(/match \/payrollPublicConfig\/\{docId\} \{([\s\S]*?)\n    \}/);
  assert.ok(payrollPublicBlock, 'match block /payrollPublicConfig tidak ditemukan');
  assert.match(rulesText, /!data\.payrollSettings\.keys\(\)\.hasAny\(\['invoiceSettings'\]\)/);

  const userPayrollBlock = rulesText.match(/match \/userPayrollConfigs\/\{uid\} \{([\s\S]*?)\n    \}/);
  assert.ok(userPayrollBlock, 'match block /userPayrollConfigs tidak ditemukan');
  assert.match(userPayrollBlock![1], /allow get: if isValidId\(uid\) && \(isOwner\(uid\) \|\| isAdmin\(\)\);/);
});
