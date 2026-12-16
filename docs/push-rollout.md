# Rollout Web Push — Presensi PT Sinar Bunga Mas

Panduan singkat untuk HRD/IT yang mengaktifkan notifikasi jadwal lewat Web Push.

## Prasyarat

1. Migrasi berurutan: `07-push-subscriptions.sql`, `08-push-outbox.sql`,
   `10-schedule-events.sql`, `11-push-hardening.sql`.
2. Edge Function `send-push` sudah di-deploy.
3. Secret Supabase: `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`,
   `PUSH_CRON_SECRET`.
4. Frontend memakai `VITE_VAPID_PUBLIC_KEY` yang sama dengan `VAPID_PUBLIC_KEY`,
   lalu di-build ulang.
5. `pg_cron` + `pg_net` aktif, Vault berisi `push_function_url` dan
   `push_cron_secret`, lalu jalankan `09-push-cron.sql` **setelah** migrasi 10.

## Panel operasional

Buka **Pengaturan → Operasional Notifikasi** sebagai HRD.

| Bagian | Arti |
|---|---|
| Pengiriman aktif / dijeda | Saklar global. Saat dijeda, cron tidak mengklaim outbox. |
| Perangkat aktif | Subscription yang belum dicabut. |
| Karyawan opt-in | Jumlah karyawan unik yang punya subscription. |
| Tingkat opt-in | Persentase karyawan aktif yang opt-in. |
| Terkirim 24 jam | Outbox `sent` dalam 24 jam. |
| Gagal 24 jam | Outbox `failed` dalam 24 jam. |
| Menunggu | Outbox `pending`, termasuk retry. |
| Langganan kedaluwarsa | `404/410` dalam 24 jam. |
| Klik 24 jam | Klik notifikasi yang tercatat. |

Tombol **Jeda pengiriman** adalah kill switch. Outbox tidak hilang; notifikasi
yang lebih tua dari 24 jam ditandai kedaluwarsa saat pengiriman diaktifkan lagi.

## Pilot 5–10 karyawan

Pilih orang yang benar-benar memakai jadwal shift:

- 1 HRD yang mengubah jadwal.
- 1 supervisor.
- 5–8 karyawan lintas divisi dan shift.
- Minimal satu Android Chrome, satu iPhone dengan PWA terpasang, satu desktop.

### Hari 0 — opt-in

1. Minta pilot membuka **Pengaturan → Notifikasi Jadwal → Aktifkan**.
2. Di iPhone: Safari → Share → **Add to Home Screen**, lalu buka dari ikon.
3. Pastikan panel HRD menampilkan perangkat dan karyawan opt-in bertambah.
4. Catat baseline: perangkat aktif, opt-in, outbox pending.

### Hari 1–3 — uji nyata

| Hari | Skenario | Harapan |
|---|---|---|
| 1 | Ubah shift karyawan pilot untuk besok | Notifikasi “Jadwal kerja berubah” < 1 menit |
| 1 | Ubah dua kali dalam 5 menit | Hanya satu notifikasi, isi versi terakhir |
| 2 | Hapus jadwal | Notifikasi “Jadwal kerja dibatalkan” |
| 2 | Klik notifikasi | Tab Jadwal terbuka, tanggal ter-highlight |
| 2 | Ubah jadwal > 7 hari | Tidak ada notifikasi langsung |
| 3 | Biarkan cron 19:00 WIB | Pengingat H-1 untuk jadwal besok |
| 3 | Matikan izin browser | Status berubah “Diblokir”; tidak ada prompt berulang |

Jangan menguji dengan data gaji, NIK, atau dokumen. Payload hanya jadwal.

## Kriteria lulus

| Metrik | Target |
|---|---|
| Opt-in pilot | ≥ 80% |
| Terkirim / diklaim | ≥ 95% |
| Langganan kedaluwarsa | < 5% |
| Notifikasi ganda | 0 |
| Klik membuka tanggal yang benar | 100% |
| Keluhan “tidak menerima” | 0 |

Jika salah satu gagal, jangan perluas rollout.

## Rollback

1. HRD menekan **Jeda pengiriman** di panel.
2. Periksa `notification_outbox`: `pending`, `failed`, `last_error`.
3. Perbaiki penyebab (VAPID, subscription, cron, secret).
4. Aktifkan kembali. Baris > 24 jam otomatis kedaluwarsa, tidak dikirim basi.

Kill switch tidak menghapus subscription pengguna. Setelah aktif kembali,
pengguna yang masih opt-in langsung menerima notifikasi baru.

## Troubleshooting

| Gejala | Periksa |
|---|---|
| Panel error “fungsi belum tersedia” | Migrasi `11-push-hardening.sql` belum dijalankan. |
| Tidak ada perangkat aktif | Pengguna belum opt-in, izin diblokir, atau iOS belum Add to Home Screen. |
| Outbox `pending` terus | Cron `send-push-every-minute` mati, secret salah, atau fungsi belum deploy. |
| `401` dari Edge Function | `x-push-secret` tidak sama dengan `PUSH_CRON_SECRET`. |
| `410` berulang | Subscription lama; dibersihkan otomatis. Minta pengguna opt-in ulang. |
| Notifikasi tidak muncul di iOS | Harus dibuka dari ikon Home Screen, bukan tab Safari. |
| Panel menunjukkan 0 klik | Pengguna membuka aplikasi langsung, bukan dari notifikasi. |

## Privasi

- Payload hanya tanggal, shift, lokasi, dan catatan jadwal.
- Tidak ada NIK, gaji, rekening, atau dokumen.
- `push_clicks` hanya menyimpan URL dan waktu, bukan isi notifikasi.
- Subscription berisi endpoint perangkat dan kunci enkripsi; bukan biometrik.
