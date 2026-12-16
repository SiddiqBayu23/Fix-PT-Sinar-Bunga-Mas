#!/usr/bin/env node
/**
 * Membuat pasangan kunci VAPID untuk Web Push.
 *
 * - Public key  -> VITE_VAPID_PUBLIC_KEY (frontend, aman dibuka)
 * - Private key -> secret Supabase Edge Function `send-push` (JANGAN commit)
 *
 * Jalankan: npm run vapid:generate
 */
import { generateKeyPairSync } from 'node:crypto';

const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
const publicJwk = publicKey.export({ format: 'jwk' });
const privateJwk = privateKey.export({ format: 'jwk' });

if (!publicJwk.x || !publicJwk.y || !privateJwk.d) {
  throw new Error('Gagal mengekspor kunci EC.');
}

const publicKeyBytes = Buffer.concat([
  Buffer.from([0x04]),
  Buffer.from(publicJwk.x, 'base64url'),
  Buffer.from(publicJwk.y, 'base64url'),
]);

console.log('# Simpan public key di env frontend (Vercel/Netlify/.env):');
console.log(`VITE_VAPID_PUBLIC_KEY=${publicKeyBytes.toString('base64url')}`);
console.log('');
console.log('# Simpan private key hanya di Supabase secrets:');
console.log(`VAPID_PRIVATE_KEY=${privateJwk.d}`);
console.log('VAPID_SUBJECT=mailto:hrd@sinarbungamas.co.id');
