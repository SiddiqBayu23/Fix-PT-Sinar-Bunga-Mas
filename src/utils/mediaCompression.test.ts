import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MEDIA_MAX_BYTES,
  MEDIA_MAX_DATA_URL_CHARS,
  MEDIA_MAX_LABEL,
  MEDIA_RAW_MAX_BYTES,
  estimateDataUrlBytes,
} from './mediaCompression';

test('semua gambar aplikasi dibatasi 250 KB', () => {
  assert.equal(MEDIA_MAX_BYTES, 250 * 1024);
  assert.equal(MEDIA_MAX_LABEL, '250 KB');
  assert.equal(MEDIA_RAW_MAX_BYTES, 10 * 1024 * 1024);

  // 250 KiB biner -> panjang base64 ~341,336 + prefix <= 360,000
  const base64Len = Math.ceil(MEDIA_MAX_BYTES / 3) * 4;
  assert.ok('data:image/jpeg;base64,'.length + base64Len <= MEDIA_MAX_DATA_URL_CHARS);
});

test('estimateDataUrlBytes calculates exact decoded binary size with and without padding', () => {
  // "abc" -> "YWJj" (3 bytes, no padding)
  assert.equal(estimateDataUrlBytes('data:image/jpeg;base64,YWJj'), 3);
  // "ab" -> "YWI=" (2 bytes, 1 padding)
  assert.equal(estimateDataUrlBytes('data:image/jpeg;base64,YWI='), 2);
  // "a" -> "YQ==" (1 byte, 2 padding)
  assert.equal(estimateDataUrlBytes('data:image/jpeg;base64,YQ=='), 1);

  const exactB64 = 'A'.repeat((MEDIA_MAX_BYTES * 4) / 3);
  assert.ok(estimateDataUrlBytes(`data:image/jpeg;base64,${exactB64}`) <= MEDIA_MAX_BYTES);

  const overB64 = 'A'.repeat(((MEDIA_MAX_BYTES + 3) * 4) / 3);
  assert.ok(estimateDataUrlBytes(`data:image/jpeg;base64,${overB64}`) > MEDIA_MAX_BYTES);
});
