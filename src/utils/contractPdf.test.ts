import assert from 'node:assert/strict';
import test from 'node:test';
import type { Employee } from '../types/hris';
import { buildContractPdfBlob, renderContractPdf } from './contractPdf';
import { buildPkoSampleClauses } from './contractText';

const employee = {
  uid: 'KRY-01',
  name: 'Imanuel Esbert',
  nik: 'KRY-01',
  ktpNumber: '5304222112980001',
  fullNameKtp: 'Imanuel Esbert',
  ktpAddress: 'Jl. Kalibata Utara IV No. 46, Jakarta Selatan',
  address: 'Jl. Kalibata Utara IV No. 46, Jakarta Selatan',
  phone: '081234567890',
  position: 'DSE',
  division: 'Operasional',
  email: 'immanuel@example.com',
  contractType: 'PKO',
} as unknown as Employee;

const contract = {
  contractNumber: 'PKO/001/SBM/XII/2026',
  introText:
    'Pada hari ini dibuat kesepakatan hubungan kemitraan operasional antara PT Sinar Bunga Mas (Pihak Pertama) dengan mitra di bawah ini (Pihak Kedua):',
  clauses: buildPkoSampleClauses(),
  notes: '',
  contractType: 'PKO' as const,
};

test('renderContractPdf memecah kontrak panjang menjadi banyak halaman A4', async () => {
  const doc = renderContractPdf(employee, contract);
  assert.ok(doc.getNumberOfPages() >= 3, 'kontrak 18 pasal harus lebih dari 2 halaman');

  const text = Buffer.from(await (await buildContractPdfBlob(employee, contract)).arrayBuffer()).toString(
    'latin1'
  );
  assert.match(text, /^%PDF-1\./);
  assert.match(text, /%%EOF\s*$/);
  assert.match(text, /\/Type \/Page\b/);
  assert.ok(text.includes('/MediaBox [0 0 595.27'), 'halaman harus berukuran A4 (595 x 842 pt)');

  // Nomor dokumen dicetak di footer setiap halaman (teks tidak dikompresi? footer
  // berada di stream halaman, jadi cukup pastikan ada halaman count yang valid).
  const count = Number(/\/Count (\d+)/.exec(text)?.[1]);
  assert.equal(count, doc.getNumberOfPages());
});

test('kontrak pendek bertanda tangan tidak dipecah ke halaman kedua', () => {
  // Bentuk PKWT hasil distribusi template: satu pasal dengan tiga butir.
  const doc = renderContractPdf(employee, {
    ...contract,
    clauses: [
      'Pihak Kedua wajib mematuhi SOP kehadiran digital PT Sinar Bunga Mas menggunakan Kamera Live ber-watermark GPS Timestamp sesuai jadwal shift yang ditetapkan.',
      'Kompensasi bulanan terdiri dari Gaji Pokok sebesar Rp 4.350.000 serta tunjangan jabatan dan operasional sesuai peraturan perusahaan.',
      'Hak cuti tahunan diberikan sebesar 12 hari kerja per tahun setelah memenuhi masa kerja ketentuan peraturan ketenagakerjaan.',
    ],
    signedAt: '2026-01-01 08:00 WIB',
  });
  assert.equal(doc.getNumberOfPages(), 1);
});

test('renderContractPdf mencetak gambar tanda tangan elektronik', async () => {
  // PNG 1x1 transparan: memastikan jalur addImage tidak melempar untuk TTD asli.
  const signatureDataUrl =
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
  const text = Buffer.from(
    await (await buildContractPdfBlob(employee, { ...contract, signatureDataUrl })).arrayBuffer()
  ).toString('latin1');
  assert.match(text, /\/Subtype \/Image\b/);
});
