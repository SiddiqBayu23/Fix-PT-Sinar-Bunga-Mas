-- =============================================================================
-- sql-produksi-tambahan-18-19.sql
-- Hasil pindaian kontrak bertanda tangan basah & bermaterai (18) dan alur
-- verifikasi HRD (19) untuk aplikasi PRODUKSI. Jalankan berurutan di Supabase
-- SQL Editor SETELAH sql-produksi-tambahan-05-17.sql.
-- Keduanya idempoten: aman dijalankan ulang tanpa menghapus data lama.
-- =============================================================================

-- =============================================================================
-- 18-contract-signed-scan.sql
-- Menyimpan hasil pindaian kontrak PKO/PKWT/PKWTT yang sudah ditandatangani
-- basah dan diberi materai. Berkasnya sendiri ada di Cloudflare R2 folder
-- `contracts/<uid>/`; tabel hanya menyimpan object key + waktu unggah.
--
-- Jalankan di Supabase SQL Editor SETELAH 16-contract-templates-and-signatures.sql.
-- Idempoten: aman dijalankan berulang dan tidak menghapus data kontrak lama.
-- =============================================================================

begin;

alter table public.employee_contracts
  add column if not exists signed_scan_url         text not null default '',
  add column if not exists signed_scan_uploaded_at timestamptz;

comment on column public.employee_contracts.signed_scan_url is
  'Object key Cloudflare R2 hasil pindaian kontrak bertanda tangan basah & bermaterai (kosong bila belum diunggah).';
comment on column public.employee_contracts.signed_scan_uploaded_at is
  'Waktu Admin HRD mengunggah hasil pindaian kontrak.';

notify pgrst, 'reload schema';

commit;

-- =============================================================================
-- 19-contract-scan-review.sql
-- Karyawan mengunggah hasil pindaian kontrak PKO/PKWT/PKWTT yang sudah
-- ditandatangani basah & bermaterai; Admin HRD memverifikasi berkas tersebut.
--
-- Berkas disimpan di Cloudflare R2 folder `contracts/<uid>/`. Tabel hanya
-- menyimpan object key, aktor, dan status verifikasi.
--
-- Jalankan di Supabase SQL Editor SETELAH 18-contract-signed-scan.sql.
-- Idempoten: aman dijalankan berulang dan tidak menghapus data kontrak lama.
-- =============================================================================

begin;

alter table public.employee_contracts
  add column if not exists signed_scan_review_status text not null default 'Belum',
  add column if not exists signed_scan_review_notes  text not null default '',
  add column if not exists signed_scan_reviewed_by   text not null default '',
  add column if not exists signed_scan_reviewed_at   timestamptz,
  add column if not exists signed_scan_uploaded_by   text not null default '';

do $$
begin
  if not exists (
    select 1
      from pg_constraint
     where conname = 'chk_contract_scan_review_status'
       and conrelid = 'public.employee_contracts'::regclass
  ) then
    alter table public.employee_contracts
      add constraint chk_contract_scan_review_status
      check (signed_scan_review_status in ('Belum', 'Menunggu', 'Valid', 'Ditolak'));
  end if;
end $$;

comment on column public.employee_contracts.signed_scan_review_status is
  'Status verifikasi HRD atas hasil pindaian: Belum/Menunggu/Valid/Ditolak.';
comment on column public.employee_contracts.signed_scan_review_notes is
  'Alasan HRD bila hasil pindaian ditolak (maks. 300 karakter).';
comment on column public.employee_contracts.signed_scan_reviewed_by is
  'Nama Admin HRD yang memverifikasi hasil pindaian.';
comment on column public.employee_contracts.signed_scan_reviewed_at is
  'Waktu Admin HRD memverifikasi hasil pindaian.';
comment on column public.employee_contracts.signed_scan_uploaded_by is
  'Aktor pengunggah hasil pindaian: Karyawan atau Admin HRD.';

-- Data lama: berkas sudah ada tetapi belum pernah diverifikasi. Masukkan ke
-- antrean HRD sekali agar statusnya jelas.
update public.employee_contracts
   set signed_scan_review_status = 'Menunggu',
       signed_scan_uploaded_by = case
         when btrim(signed_scan_uploaded_by) = '' then 'Admin HRD'
         else signed_scan_uploaded_by
       end
 where signed_scan_url <> ''
   and signed_scan_review_status = 'Belum';

-- -----------------------------------------------------------------------------
-- Karyawan: unggah / ganti / hapus hasil pindaian kontrak miliknya sendiri.
-- RLS employee_contracts hanya mengizinkan HRD menulis, jadi aksi ini lewat
-- SECURITY DEFINER dengan validasi ketat: key wajib di folder contracts/<uid>/.
-- Kirim p_scan_url = '' untuk menghapus (hanya bila belum berstatus Valid).
-- -----------------------------------------------------------------------------
create or replace function public.submit_my_contract_scan(
  p_scan_url text
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid text := auth.uid()::text;
  v_key text := btrim(coalesce(p_scan_url, ''));
  v_status text;
begin
  if v_uid is null then
    raise exception 'Sesi login tidak aktif.';
  end if;
  if not public.is_verified_user() then
    raise exception 'Verifikasi email akun Anda terlebih dahulu.';
  end if;
  if not exists (
    select 1 from public.employees
     where uid = v_uid and is_active = true
  ) then
    raise exception 'Akun karyawan tidak ditemukan atau sudah nonaktif.';
  end if;

  if v_key <> '' then
    if char_length(v_key) > 300
       or split_part(v_key, '/', 1) <> 'contracts'
       or split_part(v_key, '/', 2) <> v_uid
       or split_part(v_key, '/', 3) !~ '^[A-Za-z0-9._-]{1,160}$'
    then
      raise exception 'Berkas harus tersimpan di Cloudflare R2 folder contracts/%/.', v_uid;
    end if;
  end if;

  select signed_scan_review_status
    into v_status
    from public.employee_contracts
   where employee_uid = v_uid
     for update;

  if not found then
    raise exception 'Dokumen kontrak belum ditetapkan HRD.';
  end if;
  if v_status = 'Valid' then
    raise exception 'Hasil pindaian sudah diverifikasi HRD. Hubungi Admin HRD untuk menggantinya.';
  end if;

  update public.employee_contracts
     set signed_scan_url = v_key,
         signed_scan_uploaded_at = case when v_key = '' then null else now() end,
         signed_scan_uploaded_by = case when v_key = '' then '' else 'Karyawan' end,
         signed_scan_review_status = case when v_key = '' then 'Belum' else 'Menunggu' end,
         signed_scan_review_notes = '',
         signed_scan_reviewed_by = '',
         signed_scan_reviewed_at = null,
         updated_at = now()
   where employee_uid = v_uid;

  return true;
end;
$$;

revoke all on function public.submit_my_contract_scan(text) from public;
grant execute on function public.submit_my_contract_scan(text) to authenticated;

-- -----------------------------------------------------------------------------
-- Admin HRD: validasi / tolak hasil pindaian milik karyawan mana pun.
-- -----------------------------------------------------------------------------
create or replace function public.review_contract_scan(
  p_employee_uid text,
  p_status text,
  p_notes text default ''
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_reviewer text;
begin
  if not public.is_admin() then
    raise exception 'Hanya Admin HRD yang dapat memverifikasi kontrak.';
  end if;
  if p_status not in ('Valid', 'Ditolak') then
    raise exception 'Status verifikasi tidak valid.';
  end if;
  if p_status = 'Ditolak' and btrim(coalesce(p_notes, '')) = '' then
    raise exception 'Isi catatan alasan penolakan terlebih dahulu.';
  end if;

  select name
    into v_reviewer
    from public.employees
   where uid = auth.uid()::text;
  v_reviewer := coalesce(nullif(btrim(v_reviewer), ''), 'Admin HRD');

  update public.employee_contracts
     set signed_scan_review_status = p_status,
         signed_scan_review_notes = left(btrim(coalesce(p_notes, '')), 300),
         signed_scan_reviewed_by = v_reviewer,
         signed_scan_reviewed_at = now(),
         updated_at = now()
   where employee_uid = p_employee_uid
     and signed_scan_url <> '';

  if not found then
    raise exception 'Belum ada hasil pindaian kontrak untuk diverifikasi.';
  end if;

  return true;
end;
$$;

revoke all on function public.review_contract_scan(text, text, text) from public;
grant execute on function public.review_contract_scan(text, text, text) to authenticated;

notify pgrst, 'reload schema';

commit;
