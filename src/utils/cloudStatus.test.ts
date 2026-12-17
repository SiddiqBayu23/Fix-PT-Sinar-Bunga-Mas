import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CLOUD_SLOW_WARN_MS,
  describeCloudTarget,
  formatWaitSeconds,
  shouldWarnSlowCloud,
} from './cloudStatus';

test('shouldWarnSlowCloud baru menyala setelah ambang batas tercapai', () => {
  assert.equal(shouldWarnSlowCloud(0), false);
  assert.equal(shouldWarnSlowCloud(CLOUD_SLOW_WARN_MS - 1), false);
  assert.equal(shouldWarnSlowCloud(CLOUD_SLOW_WARN_MS), true);
  assert.equal(shouldWarnSlowCloud(CLOUD_SLOW_WARN_MS + 5000), true);
  // Nilai aneh tidak boleh memunculkan peringatan palsu.
  assert.equal(shouldWarnSlowCloud(Number.NaN), false);
  assert.equal(shouldWarnSlowCloud(-1000), false);
});

test('describeCloudTarget menampilkan host project untuk diagnosis', () => {
  assert.equal(
    describeCloudTarget('https://wakrttffavjmdzbewhxg.supabase.co'),
    'wakrttffavjmdzbewhxg.supabase.co'
  );
  assert.equal(describeCloudTarget('  https://abc.supabase.co/  '), 'abc.supabase.co');
  assert.equal(describeCloudTarget(undefined), 'Cloud HRIS');
  assert.equal(describeCloudTarget(''), 'Cloud HRIS');
  assert.equal(describeCloudTarget(42), 'Cloud HRIS');
  // Bukan URL valid: tetap ditampilkan apa adanya, tidak melempar.
  assert.equal(describeCloudTarget('bukan-url'), 'bukan-url');
});

test('formatWaitSeconds membaca detik dan menit', () => {
  assert.equal(formatWaitSeconds(0), '0 detik');
  assert.equal(formatWaitSeconds(11_400), '11 detik');
  assert.equal(formatWaitSeconds(60_000), '1 menit');
  assert.equal(formatWaitSeconds(125_000), '2 menit 5 detik');
  assert.equal(formatWaitSeconds(Number.NaN), '0 detik');
});
