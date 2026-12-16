import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ATTACHMENT_ACCEPT,
  ATTACHMENT_DOC_KINDS,
  EMPLOYEE_DOCUMENT_KINDS,
  EMPLOYEE_DOCUMENT_LABELS,
  MAX_ATTACHMENT_BYTES,
  attachmentContentType,
  attachmentDisplayName,
  fileExtension,
  formatFileSize,
  isAttachmentDocumentKind,
  isEmployeeDocumentKind,
  isImageAttachment,
  isImageAttachmentKey,
  sanitizeAttachmentFileName,
  validateAttachmentFile,
  validateContractScanFile,
} from './documentUpload';

function fakeFile(name: string, size = 1024, type = ''): { name: string; type: string; size: number } {
  return { name, type, size };
}

test('jenis dokumen: KTP/KK tetap ada, dokumen pendukung bertambah', () => {
  assert.deepEqual(ATTACHMENT_DOC_KINDS, ['ijazah', 'sertifikat', 'lainnya']);
  assert.equal(EMPLOYEE_DOCUMENT_KINDS.length, 5);
  assert.equal(isEmployeeDocumentKind('ktp'), true);
  assert.equal(isEmployeeDocumentKind('ijazah'), true);
  assert.equal(isEmployeeDocumentKind('paspor'), false);
  assert.equal(isAttachmentDocumentKind('lainnya'), true);
  assert.equal(isAttachmentDocumentKind('ktp'), false);
  assert.match(EMPLOYEE_DOCUMENT_LABELS.ijazah, /Ijazah/);
});

test('validateAttachmentFile menerima PDF, Word, Excel, CSV, dan gambar wajar', () => {
  for (const name of ['surat.pdf', 'kontrak.docx', 'data.xlsx', 'laporan.xls', 'absen.csv', 'foto.jpg', 'foto.png', 'foto.webp']) {
    const check = validateAttachmentFile(fakeFile(name));
    assert.equal(check.ok, true, `${name} seharusnya diterima: ${check.error ?? ''}`);
  }
});

test('validateAttachmentFile menolak ekstensi berbahaya, berkas kosong, dan terlalu besar', () => {
  assert.match(String(validateAttachmentFile(fakeFile('virus.exe')).error), /tidak didukung/);
  assert.match(String(validateAttachmentFile(fakeFile('skrip.html')).error), /tidak didukung/);
  assert.match(String(validateAttachmentFile(fakeFile('tanpaekstensi')).error), /ekstensi/);
  assert.match(String(validateAttachmentFile(fakeFile('kosong.pdf', 0)).error), /kosong/);
  assert.match(
    String(validateAttachmentFile(fakeFile('besar.pdf', MAX_ATTACHMENT_BYTES + 1)).error),
    /melebihi batas/
  );
  assert.match(
    String(validateAttachmentFile(fakeFile('gambar.png', 1024, 'image/gif')).error),
    /JPEG, PNG, atau WebP/
  );
  assert.match(
    String(validateAttachmentFile(fakeFile('arsip.svg', 900, 'image/svg+xml')).error),
    /tidak didukung/
  );
  assert.equal(validateAttachmentFile(null).ok, false);
});

test('mime, ekstensi, dan nama tampilan dokumen', () => {
  assert.equal(fileExtension('Kontrak Kerja.PDF'), 'pdf');
  assert.equal(fileExtension('tanpaekstensi'), '');
  assert.equal(attachmentContentType(fakeFile('a.pdf')), 'application/pdf');
  assert.equal(
    attachmentContentType(fakeFile('a.docx')),
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  );
  assert.equal(attachmentContentType(fakeFile('a.bin')), 'application/octet-stream');
  assert.equal(attachmentContentType(fakeFile('a.xlsx', 10, 'application/vnd.ms-excel')), 'application/vnd.ms-excel');

  assert.equal(isImageAttachment(fakeFile('foto.JPG')), true);
  assert.equal(isImageAttachment(fakeFile('surat.pdf')), false);
  assert.equal(isImageAttachmentKey('contracts/uid/kontrak_ttd_1.jpg'), true);
  assert.equal(isImageAttachmentKey('contracts/uid/kontrak_ttd_1.pdf'), false);
  assert.equal(isImageAttachmentKey('contracts/uid/tanpaekstensi'), false);

  assert.equal(
    attachmentDisplayName('documents/uid123/ijazah_1734567890123_Ijazah_S1.pdf'),
    'Ijazah_S1.pdf'
  );
  assert.equal(attachmentDisplayName('ijazah_1734567890123.pdf'), 'ijazah_1734567890123.pdf');
  assert.equal(sanitizeAttachmentFileName('Kontrak Kerja (Final).PDF'), 'Kontrak_Kerja_Final_.PDF');
  assert.equal(sanitizeAttachmentFileName(''), 'dokumen');
});

test('validateContractScanFile hanya menerima PDF atau foto hasil pindai', () => {
  for (const name of ['kontrak-ttd.pdf', 'kontrak-ttd.jpg', 'kontrak-ttd.jpeg', 'kontrak-ttd.png', 'kontrak-ttd.webp']) {
    const check = validateContractScanFile(fakeFile(name));
    assert.equal(check.ok, true, `${name} seharusnya diterima: ${check.error ?? ''}`);
  }
  // PDF batas 8 MB; foto mentah boleh lebih besar karena dikompres sebelum unggah.
  assert.equal(validateContractScanFile(fakeFile('scan.pdf', 8 * 1024 * 1024)).ok, true);
  assert.equal(validateContractScanFile(fakeFile('scan.jpg', 9 * 1024 * 1024)).ok, true);
  assert.match(
    String(validateContractScanFile(fakeFile('scan.pdf', 8 * 1024 * 1024 + 1)).error),
    /melebihi batas/
  );
  assert.match(String(validateContractScanFile(fakeFile('scan.docx')).error), /PDF atau foto/);
  assert.match(String(validateContractScanFile(fakeFile('scan.pdf', 0)).error), /kosong/);
  assert.match(
    String(validateContractScanFile(fakeFile('scan.png', 1000, 'image/gif')).error),
    /JPEG, PNG, atau WebP/
  );
  assert.equal(validateContractScanFile(null).ok, false);
});

test('format ukuran berkas ramah dibaca', () => {
  assert.equal(formatFileSize(0), '0 KB');
  assert.equal(formatFileSize(900), '1 KB');
  assert.equal(formatFileSize(2.4 * 1024 * 1024), '2,4 MB');
  assert.match(ATTACHMENT_ACCEPT, /\.pdf/);
  assert.match(ATTACHMENT_ACCEPT, /\.xlsx/);
});
