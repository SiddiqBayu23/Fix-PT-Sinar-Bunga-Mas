-- =============================================================================
-- MIGRASI PRODUKSI 21 — SINKRONISASI KONTRAK SCAN & PENGUATAN KEAMANAN (RLS/RPC)
-- Proyek Supabase: iabolqijqtqnzcvcwzlt (sbum-presensi)
-- Dibuat: 2026-12-20 (diselaraskan dengan Demo rilis frontend 1.2.0)
--
-- CARA PAKAI
--   Supabase Dashboard -> SQL Editor -> tempel seluruh isi -> Run.
--   Jalankan SETELAH sql-produksi-tambahan-05-17.sql, 18-19.sql, dan 20.
--
-- SIFAT BERKAS
--   Idempoten: aman dijalankan ulang tanpa menghapus data lama.
-- =============================================================================

begin;

-- ---------------------------------------------------------------------------
-- 1. Pembaruan RPC kontrak scan (validasi segmen key R2 + sinkron contract_signed)
-- ---------------------------------------------------------------------------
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
       or split_part(v_key, '/', 4) <> ''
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

  update public.employees
     set contract_signed = (p_status = 'Valid'),
         contract_signed_at = case
           when p_status = 'Valid' then coalesce(contract_signed_at, now())
           else null
         end,
         updated_at = now()
   where uid = p_employee_uid;

  return true;
end;
$$;

update public.employees e
   set contract_signed = true,
       contract_signed_at = coalesce(e.contract_signed_at, c.signed_scan_reviewed_at, now())
  from public.employee_contracts c
 where c.employee_uid = e.uid
   and c.signed_scan_review_status = 'Valid'
   and e.contract_signed = false;

revoke all on function public.review_contract_scan(text, text, text) from public;
grant execute on function public.review_contract_scan(text, text, text) to authenticated;

-- ---------------------------------------------------------------------------
-- 2. is_verified_user(): hanya klaim root JWT / auth.users.email_confirmed_at
-- ---------------------------------------------------------------------------
create or replace function public.is_verified_user()
returns boolean
language sql
stable
security definer
set search_path = public, auth
as $$
  select auth.uid() is not null
    and (
      coalesce((auth.jwt() ->> 'email_verified')::boolean, false) is true
      or exists (
        select 1
        from auth.users u
        where u.id = auth.uid()
          and u.email_confirmed_at is not null
      )
    );
$$;

-- ---------------------------------------------------------------------------
-- 3. is_admin() + sinkronisasi otomatis admin_grants saat demosi/nonaktif
-- ---------------------------------------------------------------------------
create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.is_bootstrap_admin()
    or (
      public.is_verified_user() and (
        exists (
          select 1
          from public.employees e
          join public.divisions d on d.id = e.division_id
          where e.uid = auth.uid()::text
            and e.is_active = true
            and e.role = 'hrd'
            and d.name = 'HRD'
        )
        or exists (
          select 1
          from public.admin_grants g
          left join public.employees e on e.uid = g.uid
          where g.uid = auth.uid()::text
            and (e.uid is null or (e.is_active = true and e.role = 'hrd'))
        )
      )
    );
$$;

create or replace function public.sync_admin_grants_on_employee_change()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.role <> 'hrd' or new.is_active = false then
    delete from public.admin_grants where uid = new.uid;
  end if;
  return new;
end $$;

drop trigger if exists trg_sync_admin_grants_on_employee_change on public.employees;
create trigger trg_sync_admin_grants_on_employee_change
  after update of role, is_active on public.employees
  for each row execute function public.sync_admin_grants_on_employee_change();

delete from public.admin_grants g
using public.employees e
where e.uid = g.uid
  and (e.role <> 'hrd' or e.is_active = false);

-- ---------------------------------------------------------------------------
-- 4. Guard pajak/rekening & gaji (INSERT + UPDATE)
-- ---------------------------------------------------------------------------
create or replace function public.guard_sensitive_profile_columns()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if public.is_admin() then
    return new;
  end if;

  if tg_op = 'INSERT' then
    if coalesce(new.ptkp_status, '') <> ''
       or coalesce(new.ptkp_scheme, 'otomatis') <> 'otomatis'
       or coalesce(new.tax_employment_status, 'tetap') <> 'tetap'
       or new.family_verified_at is not null
       or coalesce(new.marital_status, '') <> ''
       or new.children_count is not null
       or coalesce(new.dependents_others, 0) <> 0
       or coalesce(new.npwp_number, '') <> ''
       or coalesce(new.bank_name, '') <> ''
       or coalesce(new.bank_account_number, '') <> ''
       or coalesce(new.bank_account_name, '') <> ''
    then
      raise exception 'Kolom pajak (PTKP/status/NPWP), data keluarga, dan rekening hanya boleh diisi Admin HRD.'
        using errcode = '42501';
    end if;
    return new;
  end if;

  if new.ptkp_status          is distinct from old.ptkp_status
     or new.ptkp_scheme        is distinct from old.ptkp_scheme
     or new.tax_employment_status is distinct from old.tax_employment_status
     or new.family_verified_at is distinct from old.family_verified_at
     or new.marital_status     is distinct from old.marital_status
     or new.children_count     is distinct from old.children_count
     or new.dependents_others  is distinct from old.dependents_others
     or new.npwp_number        is distinct from old.npwp_number
     or new.bank_name          is distinct from old.bank_name
     or new.bank_account_number is distinct from old.bank_account_number
     or new.bank_account_name  is distinct from old.bank_account_name
  then
    raise exception 'Kolom pajak (PTKP/status/NPWP), data keluarga, dan rekening hanya boleh diubah Admin HRD.'
      using errcode = '42501';
  end if;

  return new;
end $$;

drop trigger if exists trg_guard_sensitive_profile_columns on public.employee_profiles;
create trigger trg_guard_sensitive_profile_columns
  before insert or update on public.employee_profiles
  for each row execute function public.guard_sensitive_profile_columns();

create or replace function public.guard_employee_salary()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if public.is_admin() then
    return new;
  end if;

  if tg_op = 'INSERT' then
    if coalesce(new.base_salary, 0) <> 0 or new.attendance_exempt is true then
      raise exception 'Gaji pokok dan bebas presensi hanya boleh ditetapkan Admin HRD.'
        using errcode = '42501';
    end if;
    return new;
  end if;

  if new.base_salary is distinct from old.base_salary
     or new.attendance_exempt is distinct from old.attendance_exempt
     or new.role is distinct from old.role
  then
    raise exception 'Gaji pokok, peran, dan status bebas presensi hanya boleh diubah Admin HRD.'
      using errcode = '42501';
  end if;

  return new;
end $$;

drop trigger if exists trg_guard_employee_salary on public.employees;
create trigger trg_guard_employee_salary
  before insert or update on public.employees
  for each row execute function public.guard_employee_salary();

-- ---------------------------------------------------------------------------
-- 5. Guard kolom workflow presensi, dokumen, cuti, lembur, tukar shift, tugas
-- ---------------------------------------------------------------------------
create or replace function public.guard_attendance_columns()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if public.is_admin() then
    return new;
  end if;

  if tg_op = 'INSERT' then
    if new.admin_validation_status <> 'Menunggu'
       or coalesce(new.admin_validation_notes, '') <> ''
       or coalesce(new.validated_by, '') <> ''
       or new.validated_at is not null
    then
      raise exception 'Status validasi presensi hanya boleh ditetapkan Admin/Supervisor.'
        using errcode = '42501';
    end if;
    return new;
  end if;

  if public.is_supervisor_of(new.employee_uid) then
    return new;
  end if;

  if new.employee_uid is distinct from old.employee_uid
     or new.attendance_date is distinct from old.attendance_date
     or new.shift_code is distinct from old.shift_code
     or new.clock_in_time is distinct from old.clock_in_time
     or new.late_minutes is distinct from old.late_minutes
     or new.admin_validation_status is distinct from old.admin_validation_status
     or new.admin_validation_notes is distinct from old.admin_validation_notes
     or new.validated_by is distinct from old.validated_by
     or new.validated_at is distinct from old.validated_at
  then
    raise exception 'Karyawan tidak diizinkan mengubah jam masuk, keterlambatan, atau hasil validasi presensi.'
      using errcode = '42501';
  end if;

  return new;
end $$;

drop trigger if exists trg_guard_attendance_columns on public.attendance_records;
create trigger trg_guard_attendance_columns
  before insert or update on public.attendance_records
  for each row execute function public.guard_attendance_columns();

create or replace function public.guard_employee_document_columns()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if public.is_admin() then
    return new;
  end if;

  if tg_op = 'INSERT' then
    if new.validation_status <> 'Menunggu'
       or coalesce(new.validation_notes, '') <> ''
       or coalesce(new.validated_by, '') <> ''
       or new.validated_at is not null
    then
      raise exception 'Status validasi KTP/KK hanya boleh ditetapkan Admin/Supervisor.'
        using errcode = '42501';
    end if;
    return new;
  end if;

  if public.is_supervisor_of(new.employee_uid) then
    return new;
  end if;

  if new.validation_status <> 'Menunggu'
     or coalesce(new.validation_notes, '') <> ''
     or coalesce(new.validated_by, '') <> ''
     or new.validated_at is not null
  then
    raise exception 'Karyawan tidak diizinkan menyetujui dokumen KTP/KK miliknya sendiri.'
      using errcode = '42501';
  end if;

  return new;
end $$;

drop trigger if exists trg_guard_employee_document_columns on public.employee_documents;
create trigger trg_guard_employee_document_columns
  before insert or update on public.employee_documents
  for each row execute function public.guard_employee_document_columns();

create or replace function public.guard_leave_and_overtime_columns()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if public.is_admin() or public.is_supervisor_of(new.employee_uid) then
    return new;
  end if;

  if tg_op = 'INSERT' then
    if new.status <> 'Menunggu'
       or coalesce(new.hrd_status, '') <> ''
       or coalesce(new.supervisor_status, '') not in ('', 'Menunggu')
       or coalesce(new.reviewed_by, '') <> ''
       or coalesce(new.hrd_reviewed_by, '') <> ''
       or new.hrd_reviewed_at is not null
       or coalesce(new.supervisor_reviewed_by, '') <> ''
       or new.supervisor_reviewed_at is not null
    then
      raise exception 'Pengajuan baru harus berstatus Menunggu.'
        using errcode = '42501';
    end if;
    return new;
  end if;

  if new.status is distinct from old.status
     or new.hrd_status is distinct from old.hrd_status
     or new.supervisor_status is distinct from old.supervisor_status
     or new.reviewed_by is distinct from old.reviewed_by
     or new.hrd_reviewed_by is distinct from old.hrd_reviewed_by
     or new.hrd_reviewed_at is distinct from old.hrd_reviewed_at
     or new.supervisor_reviewed_by is distinct from old.supervisor_reviewed_by
     or new.supervisor_reviewed_at is distinct from old.supervisor_reviewed_at
  then
    raise exception 'Status persetujuan hanya boleh diubah oleh Supervisor atau Admin HRD.'
      using errcode = '42501';
  end if;

  if tg_table_name = 'overtime_requests' and (
     new.hours is distinct from old.hours
     or new.estimated_pay is distinct from old.estimated_pay
  ) then
    raise exception 'Jam dan estimasi upah lembur tidak boleh diubah sepihak.'
      using errcode = '42501';
  end if;

  if tg_table_name = 'leave_requests' and (
     new.days is distinct from old.days
     or new.backup_activated is distinct from old.backup_activated
  ) then
    raise exception 'Jumlah hari atau aktivasi pengganti cuti hanya boleh diubah pengelola.'
      using errcode = '42501';
  end if;

  return new;
end $$;

drop trigger if exists trg_guard_leave_columns on public.leave_requests;
create trigger trg_guard_leave_columns
  before insert or update on public.leave_requests
  for each row execute function public.guard_leave_and_overtime_columns();

drop trigger if exists trg_guard_overtime_columns on public.overtime_requests;
create trigger trg_guard_overtime_columns
  before insert or update on public.overtime_requests
  for each row execute function public.guard_leave_and_overtime_columns();

create or replace function public.guard_shift_swap_columns()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if public.is_admin() or public.is_supervisor_of(new.employee_uid) then
    return new;
  end if;

  if tg_op = 'INSERT' then
    if new.status <> 'Menunggu'
       or coalesce(new.hrd_status, '') <> ''
       or coalesce(new.supervisor_status, '') not in ('', 'Menunggu')
       or coalesce(new.peer_status, 'Menunggu') <> 'Menunggu'
       or coalesce(new.reviewed_by, '') <> ''
    then
      raise exception 'Pengajuan tukar shift baru harus berstatus Menunggu.'
        using errcode = '42501';
    end if;
    return new;
  end if;

  if old.status <> 'Menunggu' then
    raise exception 'Pengajuan tukar shift yang sudah diputuskan tidak dapat diubah.'
      using errcode = '42501';
  end if;

  if auth.uid()::text = old.employee_uid and new.peer_status is distinct from old.peer_status then
    raise exception 'Persetujuan rekan hanya boleh diisi oleh rekan tujuan tukar shift.'
      using errcode = '42501';
  end if;

  if new.status is distinct from old.status
     or new.hrd_status is distinct from old.hrd_status
     or new.supervisor_status is distinct from old.supervisor_status
     or new.reviewed_by is distinct from old.reviewed_by
     or new.employee_uid is distinct from old.employee_uid
     or new.target_uid is distinct from old.target_uid
     or new.swap_date is distinct from old.swap_date
     or new.from_shift is distinct from old.from_shift
     or new.to_shift is distinct from old.to_shift
     or new.target_shift_code is distinct from old.target_shift_code
  then
    raise exception 'Keputusan akhir dan detail jadwal tukar shift hanya boleh diubah Supervisor/HRD.'
      using errcode = '42501';
  end if;

  return new;
end $$;

drop trigger if exists trg_guard_shift_swap_columns on public.shift_swap_requests;
create trigger trg_guard_shift_swap_columns
  before insert or update on public.shift_swap_requests
  for each row execute function public.guard_shift_swap_columns();

create or replace function public.guard_todo_task_columns()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if public.is_admin() or public.is_supervisor_of(new.assigned_to_uid) then
    return new;
  end if;

  if new.status = 'Selesai'
     or new.reviewed_by is distinct from old.reviewed_by
     or new.reviewed_at is distinct from old.reviewed_at
     or new.review_notes is distinct from old.review_notes
     or new.assigned_to_uid is distinct from old.assigned_to_uid
     or new.assigned_by_uid is distinct from old.assigned_by_uid
  then
    raise exception 'Penilaian akhir tugas hanya boleh dilakukan oleh Supervisor atau Admin HRD.'
      using errcode = '42501';
  end if;

  return new;
end $$;

drop trigger if exists trg_guard_todo_task_columns on public.todo_tasks;
create trigger trg_guard_todo_task_columns
  before update on public.todo_tasks
  for each row execute function public.guard_todo_task_columns();

-- ---------------------------------------------------------------------------
-- 6. Validasi skema photo_url di update_my_contact()
-- ---------------------------------------------------------------------------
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
  v_photo text := btrim(p_photo_url);
begin
  if v_uid is null then
    raise exception 'Sesi login tidak aktif.';
  end if;
  if not public.is_verified_user() then
    raise exception 'Verifikasi email akun Anda terlebih dahulu.';
  end if;

  if p_photo_url is not null and v_photo <> '' then
    if not (
      v_photo ~ '^(profiles|documents|contracts|attendance|todos)/[A-Za-z0-9_-]{1,128}/[A-Za-z0-9._-]{1,160}$'
      or v_photo ~* '^https://'
      or v_photo ~* '^data:image/(jpeg|jpg|png|webp);base64,[A-Za-z0-9+/=]+$'
    ) then
      raise exception 'Format foto profil tidak diizinkan.' using errcode = '22023';
    end if;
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

commit;

notify pgrst, 'reload schema';
