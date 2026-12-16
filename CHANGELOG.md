# Changelog

## [1.0.7] - 2026-12-16

- fix(kontak): arahkan error update_my_contact ke migrasi 20

## [1.0.6] - 2026-12-16

- fix(absensi): validasi DB-first, purge R2 aman, backup JSON kembali. Wajib jalankan SQL produksi berurutan: sql-produksi-tambahan-05-17.sql, 18-19.sql, lalu 20-update-my-contact.sql.

## [1.0.5] - 2026-12-16

- feat(produksi): rilis 1.0.5 ke produksi — AI, inventaris, kontrak PDF + pindaian TTD, bukti transfer gaji, PWA/Web Push. Wajib jalankan sql-produksi-tambahan-05-17.sql dan 18-19.sql di Supabase produksi.

