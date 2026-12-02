import test from 'node:test';
import assert from 'node:assert/strict';
import {
  EMPLOYEE_DOC_MAX_CHARS,
  PERMANENT_MEDIA_MAX_BYTES,
  PERMANENT_MEDIA_MAX_DATA_URL_CHARS,
  estimateDataUrlBytes,
} from './mediaCompression';

test('permanent R2 media limit is exactly 2 MiB and aligned with DB fallback limit', () => {
  assert.equal(PERMANENT_MEDIA_MAX_BYTES, 2 * 1024 * 1024);
  assert.equal(EMPLOYEE_DOC_MAX_CHARS, PERMANENT_MEDIA_MAX_DATA_URL_CHARS);

  // 2 MiB binary -> base64 length ~2,796,204 + prefix <= 2,800,000
  const twoMibBase64Len = Math.ceil((2 * 1024 * 1024) / 3) * 4;
  assert.ok('data:image/jpeg;base64,'.length + twoMibBase64Len <= PERMANENT_MEDIA_MAX_DATA_URL_CHARS);
});

test('estimateDataUrlBytes calculates exact decoded binary size with and without padding', () => {
  // "abc" -> "YWJj" (3 bytes, no padding)
  assert.equal(estimateDataUrlBytes('data:image/jpeg;base64,YWJj'), 3);
  // "ab" -> "YWI=" (2 bytes, 1 padding)
  assert.equal(estimateDataUrlBytes('data:image/jpeg;base64,YWI='), 2);
  // "a" -> "YQ==" (1 byte, 2 padding)
  assert.equal(estimateDataUrlBytes('data:image/jpeg;base64,YQ=='), 1);

  const exactTwoMibB64 = 'A'.repeat((2 * 1024 * 1024 * 4) / 3);
  assert.ok(estimateDataUrlBytes(`data:image/jpeg;base64,${exactTwoMibB64}`) <= PERMANENT_MEDIA_MAX_BYTES);

  const overTwoMibB64 = 'A'.repeat(((2 * 1024 * 1024 + 3) * 4) / 3);
  assert.ok(estimateDataUrlBytes(`data:image/jpeg;base64,${overTwoMibB64}`) > PERMANENT_MEDIA_MAX_BYTES);
});
