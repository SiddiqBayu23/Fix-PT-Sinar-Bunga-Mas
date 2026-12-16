-- =============================================================================
-- MIGRASI PRODUKSI 20 — RPC AKSI MANDIRI KARYAWAN (KONTAK & FOTO PROFIL)
-- Proyek Supabase: iabolqijqtqnzcvcwzlt (sbum-presensi)
-- Dibuat: 2026-12-16
--
-- KENAPA BERKAS INI ADA
--   Aplikasi web (HrisContext) memanggil RPC `update_my_contact` saat karyawan
--   mengubah nomor HP, alamat, atau foto profilnya sendiri. Fungsi itu ada di
--   Demo/supabase/03-self-service.sql, tetapi TIDAK ikut di
--   sql-produksi-tambahan-05-17.sql maupun 18-19.sql, sehingga di produksi
--   pemanggilan berakhir 404 (PGRST202) dan perubahan kontak gagal.
--   Ini bug lama (sudah ada di rilis 1.0.0), bukan akibat rilis 1.0.5.
--
-- CARA PAKAI
--   Supabase Dashboard -> SQL Editor -> tempel seluruh isi -> Run.
--   Jalankan SETELAH sql-produksi-tambahan-05-17.sql dan 18-19.sql.
--
-- SIFAT BERKAS
--   - Idempoten (CREATE OR REPLACE), hanya menambah/mengganti satu fungsi.
--   - SECURITY DEFINER: karyawan hanya bisa mengubah tiga kolom miliknya
--     sendiri (phone, address, photo_url); role, gaji, divisi, status aktif
--     tidak tersentuh.
--   - Tidak mengubah data lama.
-- =============================================================================

begin;

create or replace function public.update_my_contact(
  p_phone text default null,
  p_address text default null,
  p_photo_url text default null
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid text := auth.uid()::text;
begin
  if v_uid is null then
    raise exception 'Sesi login tidak aktif.';
  end if;
  if not public.is_verified_user() then
    raise exception 'Verifikasi email akun Anda terlebih dahulu.';
  end if;

  update public.employees
     set phone = case
                   when p_phone is null then phone
                   else left(coalesce(p_phone, ''), 30)
                 end,
         address = case
                     when p_address is null then address
                     else left(coalesce(p_address, ''), 240)
                   end,
         photo_url = case
                       when p_photo_url is null then photo_url
                       else coalesce(p_photo_url, '')
                     end,
         updated_at = now()
   where uid = v_uid
     and is_active = true;

  if not found then
    raise exception 'Akun karyawan tidak ditemukan atau sudah nonaktif.';
  end if;

  return true;
end;
$$;

revoke all on function public.update_my_contact(text, text, text) from public;
grant execute on function public.update_my_contact(text, text, text) to authenticated;

notify pgrst, 'reload schema';

commit;

-- =============================================================================
-- VERIFIKASI (jalankan terpisah)
-- =============================================================================
-- select p.proname,
--        pg_get_function_identity_arguments(p.oid) as args,
--        pg_get_userbyid(p.proowner) as owner
--   from pg_proc p
--   join pg_namespace n on n.oid = p.pronamespace
--  where n.nspname = 'public' and p.proname = 'update_my_contact';
-- Harapan: 1 baris, args "p_phone text, p_address text, p_photo_url text".
