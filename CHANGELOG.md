# Changelog

## [1.1.0] - 2026-12-17

- feat(ai): asisten dapat menambah divisi serta jam kerja/shift lewat chat (kartu konfirmasi), memeriksa data karyawan dari lampiran Excel/CSV tanpa membuat akun, dan mengaudit target hari kerja serta kesiapan slip gaji per periode.
- feat(keamanan): pembuatan akun massal (10 akun atau lebih) lewat chat meminta kata sandi pemilik sesi dan memverifikasinya langsung ke Supabase Auth; kata sandi tidak dikirim ke model AI, tidak disimpan, dan tidak masuk histori.
- feat(jadwal): penyusunan jadwal otomatis melewati penugasan yang bentrok dengan jadwal lama, sehingga tidak ada jadwal dobel yang ditimpa.
- feat(notifikasi): Panel Notifikasi HRD menampilkan slip gaji yang gagal dibuat pada periode berjalan.
- feat(koneksi): layar boot menampilkan peringatan, tombol coba lagi, dan "tetap tunggu" bila Cloud HRIS tidak merespons dalam 12 detik.
- feat(brand): wordmark SBUM resmi dan ikon PWA baru dipakai di login, reset kata sandi, header, layar boot, favicon, dan ikon aplikasi.

## [1.0.7] - 2026-12-16

- fix(kontak): arahkan error update_my_contact ke migrasi 20

## [1.0.6] - 2026-12-16

- fix(absensi): validasi DB-first, purge R2 aman, backup JSON kembali. Wajib jalankan SQL produksi berurutan: sql-produksi-tambahan-05-17.sql, 18-19.sql, lalu 20-update-my-contact.sql.

## [1.0.5] - 2026-12-16

- feat(produksi): rilis 1.0.5 ke produksi — AI, inventaris, kontrak PDF + pindaian TTD, bukti transfer gaji, PWA/Web Push. Wajib jalankan sql-produksi-tambahan-05-17.sql dan 18-19.sql di Supabase produksi.

