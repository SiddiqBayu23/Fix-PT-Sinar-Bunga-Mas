import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildPkoSampleClauses,
  contractPositionLine,
  parseContractClauses,
  resolveContractIdentity,
  safeContractFileName,
} from './contractText';

test('parseContractClauses mempertahankan nomor pasal khusus dan poin bernomor', () => {
  const articles = parseContractClauses(buildPkoSampleClauses());
  assert.equal(articles.length, 18);
  assert.equal(articles[0].number, '1');
  assert.equal(articles[0].title, 'BENTUK KEMITRAAN');
  assert.equal(articles[0].items.length, 5);
  assert.equal(articles[4].number, '4A');
  assert.equal(articles[4].title, 'TARGET DAN PRODUKTIVITAS');
  assert.equal(articles[15].number, '14A');
  assert.equal(articles[16].number, '14B');
  assert.match(articles[1].paragraphs[0], /DSE, Telemarketing/);
});

test('parseContractClauses mengelompokkan klausul lama satu baris menjadi satu pasal', () => {
  const articles = parseContractClauses([
    'Klausul lama pertama yang belum memakai format pasal.',
    'Klausul lama kedua.',
  ]);
  assert.equal(articles.length, 1);
  assert.equal(articles[0].number, '1');
  assert.equal(articles[0].title, 'KETENTUAN UMUM');
  assert.equal(articles[0].items.length, 2);
});

test('resolveContractIdentity memprioritaskan data KTP dan menyusun penempatan', () => {
  const identity = resolveContractIdentity({
    name: 'Nama Kepegawaian',
    nik: 'KRY-01',
    address: 'Alamat Kepegawaian',
    phone: '0812',
    position: 'DSE',
    division: 'Operasional',
    email: 'a@example.com',
    fullNameKtp: 'Nama KTP',
    ktpNumber: '5304222112980001',
    ktpAddress: 'Alamat KTP',
    workRegion: 'Salatiga',
    projectName: 'Project Nexa',
  });
  assert.equal(identity.name, 'Nama KTP');
  assert.equal(identity.nik, '5304222112980001');
  assert.equal(identity.address, 'Alamat KTP');
  assert.equal(identity.placement, 'Operasional • Salatiga • Project Nexa');
  assert.equal(contractPositionLine(identity, 'PKO'), 'DSE Salatiga');
  assert.equal(
    contractPositionLine(identity, 'PKWT'),
    'DSE — Operasional • Salatiga • Project Nexa'
  );
});

test('safeContractFileName menghasilkan nama aman untuk diunduh', () => {
  const filename = safeContractFileName(
    { name: 'Imanuel / Esbert', nik: 'KRY-01', ktpNumber: '5304222112980001' },
    { contractType: 'PKO' }
  );
  assert.equal(filename, 'PKO-5304222112980001-Imanuel-Esbert.pdf');
});
