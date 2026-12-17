import test from 'node:test';
import assert from 'node:assert/strict';
import type { SupabaseClient } from '@supabase/supabase-js';
import { verifyPasswordForUser } from './reauth';

/** Klien tiruan: hanya `auth.signInWithPassword` yang dipakai fungsi ini. */
function fakeClient(result: unknown): SupabaseClient {
  return {
    auth: {
      signInWithPassword: async () => result,
    },
  } as unknown as SupabaseClient;
}

test('verifyPasswordForUser: menolak tanpa klien, sesi, atau kata sandi', async () => {
  assert.equal((await verifyPasswordForUser(null, 'admin@sbm.local', 'uid-1', 'x')).ok, false);
  const client = fakeClient({ data: { user: null }, error: null });
  assert.equal((await verifyPasswordForUser(client, '', 'uid-1', 'x')).ok, false);
  assert.equal((await verifyPasswordForUser(client, 'admin@sbm.local', '', 'x')).ok, false);
  assert.equal((await verifyPasswordForUser(client, 'admin@sbm.local', 'uid-1', '')).ok, false);
});

test('verifyPasswordForUser: berhasil hanya bila uid cocok', async () => {
  const okClient = fakeClient({ data: { user: { id: 'uid-1' } }, error: null });
  const result = await verifyPasswordForUser(okClient, ' Admin@SBM.local ', 'uid-1', 'rahasia');
  assert.deepEqual(result, { ok: true });

  const wrongAccount = fakeClient({ data: { user: { id: 'uid-2' } }, error: null });
  const mismatch = await verifyPasswordForUser(wrongAccount, 'admin@sbm.local', 'uid-1', 'rahasia');
  assert.equal(mismatch.ok, false);
  assert.match(mismatch.error ?? '', /tidak cocok dengan sesi/);
});

test('verifyPasswordForUser: pesan salah sandi umum dan rate limit dipisah', async () => {
  const wrong = await verifyPasswordForUser(
    fakeClient({ data: { user: null }, error: { status: 400 } }),
    'admin@sbm.local',
    'uid-1',
    'salah'
  );
  assert.equal(wrong.ok, false);
  assert.match(wrong.error ?? '', /Kata sandi tidak cocok/);

  const limited = await verifyPasswordForUser(
    fakeClient({ data: { user: null }, error: { status: 429 } }),
    'admin@sbm.local',
    'uid-1',
    'salah'
  );
  assert.match(limited.error ?? '', /Terlalu banyak percobaan/);

  const thrown = await verifyPasswordForUser(
    {
      auth: {
        signInWithPassword: async () => {
          throw new Error('offline');
        },
      },
    } as unknown as SupabaseClient,
    'admin@sbm.local',
    'uid-1',
    'rahasia'
  );
  assert.match(thrown.error ?? '', /koneksi ke server autentikasi/);
});
