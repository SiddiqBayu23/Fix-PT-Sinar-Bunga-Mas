-- =============================================================================
-- MIGRASI PRODUKSI 22 — INTEGRITAS PRESENSI SISI SERVER & BYPASS SERVICE_ROLE
-- Proyek Supabase: iabolqijqtqnzcvcwzlt (sbum-presensi)
-- Dibuat: 2026-12-24 (diselaraskan dengan Demo commit 98e4b30 / migrasi 23 & 24)
--
-- CARA PAKAI
--   Supabase Dashboard -> SQL Editor -> tempel seluruh isi -> Run.
--   Jalankan SETELAH sql-produksi-tambahan-05-17.sql, 18-19.sql, 20, dan 21.
--
-- SIFAT BERKAS
--   Idempoten: aman dijalankan ulang tanpa menghapus data lama.
-- =============================================================================

begin;

-- ---------------------------------------------------------------------------
-- 1. Bypass service_role / SQL Editor pada fungsi guard trigger (migrasi 21)
--    Mencegah operasi admin backend/SQL Editor (auth.uid() IS NULL) ditolak
--    oleh trigger guard kolom sensitif & workflow.
-- ---------------------------------------------------------------------------
create or replace function public.guard_sensitive_profile_columns()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null or coalesce(auth.jwt() ->> 'role', '') = 'service_role' then
    return new;
  end if;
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

create or replace function public.guard_employee_salary()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null or coalesce(auth.jwt() ->> 'role', '') = 'service_role' then
    return new;
  end if;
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

create or replace function public.guard_employee_document_columns()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null or coalesce(auth.jwt() ->> 'role', '') = 'service_role' then
    return new;
  end if;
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

create or replace function public.guard_leave_and_overtime_columns()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null or coalesce(auth.jwt() ->> 'role', '') = 'service_role' then
    return new;
  end if;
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

create or replace function public.guard_shift_swap_columns()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null or coalesce(auth.jwt() ->> 'role', '') = 'service_role' then
    return new;
  end if;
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

create or replace function public.guard_todo_task_columns()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null or coalesce(auth.jwt() ->> 'role', '') = 'service_role' then
    return new;
  end if;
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

-- ---------------------------------------------------------------------------
-- 2. Integritas presensi sisi server (GPS, waktu WIB, jadwal, cuti, & foto)
--    Memastikan payload REST API klien tidak dapat memalsukan absensi mandiri.
-- ---------------------------------------------------------------------------
create or replace function public.guard_attendance_columns()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_now_wib         timestamp;
  v_today_wib       date;
  v_now_time        time;
  v_emp_active      boolean;
  v_emp_exempt      boolean;
  v_emp_division_id varchar(36);
  v_sched_shift     varchar(16);
  v_loc             record;
  v_dist_m          double precision;
  v_tpl_start       time;
  v_tpl_end         time;
  v_tpl_tol         integer;
  v_rule_start      time;
  v_rule_late_in    integer;
  v_eff_start       time;
  v_late_tol        integer;
  v_in_min          integer;
  v_start_min       integer;
  v_out_min         integer;
  v_delta_min       integer;
  v_work_min        integer;
  v_photo           text;
begin
  if auth.uid() is null or coalesce(auth.jwt() ->> 'role', '') = 'service_role' then
    return new;
  end if;

  if public.is_admin() then
    return new;
  end if;

  if tg_op = 'UPDATE' and new.employee_uid is distinct from old.employee_uid then
    raise exception 'Kepemilikan data presensi tidak boleh dipindahkan.'
      using errcode = '42501';
  end if;
  if public.is_supervisor_of(new.employee_uid) then
    return new;
  end if;

  if not public.is_verified_user() then
    raise exception 'Verifikasi email akun Anda terlebih dahulu.'
      using errcode = '42501';
  end if;
  if new.employee_uid is distinct from auth.uid()::text then
    raise exception 'Anda hanya dapat mencatat presensi untuk akun sendiri.'
      using errcode = '42501';
  end if;

  select is_active, attendance_exempt, division_id
    into v_emp_active, v_emp_exempt, v_emp_division_id
    from public.employees
   where uid = new.employee_uid;

  if not found or v_emp_active is not true then
    raise exception 'Akun karyawan tidak ditemukan atau sedang nonaktif.'
      using errcode = '42501';
  end if;
  if v_emp_exempt is true then
    raise exception 'Akun berstatus bebas presensi tidak memerlukan absensi.'
      using errcode = '42501';
  end if;

  v_now_wib := (now() at time zone 'UTC') + interval '7 hours';
  v_today_wib := v_now_wib::date;
  v_now_time := date_trunc('second', v_now_wib)::time;

  if tg_op = 'INSERT' then
    if new.attendance_date is distinct from v_today_wib then
      raise exception 'Tanggal presensi harus tanggal hari ini (WIB).'
        using errcode = '42501';
    end if;

    if exists (
      select 1
        from public.leave_requests l
       where l.employee_uid = new.employee_uid
         and l.status = 'Disetujui'
         and v_today_wib between l.start_date and l.end_date
    ) then
      raise exception 'Anda sedang menjalani izin/cuti disetujui pada tanggal ini.'
        using errcode = '42501';
    end if;

    select s.shift_code
      into v_sched_shift
      from public.schedules s
     where s.employee_uid = new.employee_uid
       and s.schedule_date = v_today_wib
     limit 1;

    if not found then
      raise exception 'Anda belum memiliki jadwal masuk kerja hari ini.'
        using errcode = '42501';
    end if;
    new.shift_code := v_sched_shift;

    v_photo := btrim(coalesce(new.clock_in_photo_url, ''));
    if v_photo <> '' and not (
      (
        split_part(v_photo, '/', 1) = 'attendance'
        and split_part(v_photo, '/', 2) = new.employee_uid
        and split_part(v_photo, '/', 3) ~ '^[A-Za-z0-9._-]{1,160}$'
        and split_part(v_photo, '/', 4) = ''
      )
      or v_photo ~* '^data:image/(jpeg|jpg|png|webp);base64,[A-Za-z0-9+/=]+$'
    ) then
      raise exception 'Format foto presensi tidak diizinkan.'
        using errcode = '22023';
    end if;

    if new.clock_in_lat is null or new.clock_in_lng is null
       or new.clock_in_lat < -90 or new.clock_in_lat > 90
       or new.clock_in_lng < -180 or new.clock_in_lng > 180
    then
      raise exception 'Koordinat GPS absen masuk tidak valid.'
        using errcode = '22023';
    end if;

    select l.lat, l.lng, l.radius_meters, l.enforce_radius
      into v_loc
      from public.attendance_locations l
     where l.is_active = true
     order by l.updated_at desc, l.id asc
     limit 1;

    if found then
      v_dist_m := 6371000.0 * 2.0 * asin(least(1.0::double precision, sqrt(
        power(sin(radians((new.clock_in_lat::double precision - v_loc.lat::double precision) / 2.0)), 2)
        + cos(radians(v_loc.lat::double precision))
        * cos(radians(new.clock_in_lat::double precision))
        * power(sin(radians((new.clock_in_lng::double precision - v_loc.lng::double precision) / 2.0)), 2)
      )));
      if v_loc.enforce_radius is true then
        if (new.clock_in_lat = 0 and new.clock_in_lng = 0)
           or round(v_dist_m) > v_loc.radius_meters
        then
          raise exception 'Lokasi absen masuk berada di luar radius (% m > maks % m).',
            round(v_dist_m)::int, v_loc.radius_meters
            using errcode = '42501';
        end if;
      end if;
      new.clock_in_distance_meters := round(v_dist_m)::numeric(10, 2);
    else
      new.clock_in_distance_meters := 0;
    end if;

    new.clock_in_time := v_now_time;

    select st.start_time, st.end_time, st.tolerance_minutes
      into v_tpl_start, v_tpl_end, v_tpl_tol
      from public.shift_templates st
     where st.code = new.shift_code;

    select r.custom_start_time, r.late_in_minutes
      into v_rule_start, v_rule_late_in
      from public.division_shift_rules r
     where r.division_id = v_emp_division_id
       and r.shift_code = new.shift_code
     limit 1;

    v_eff_start := coalesce(v_rule_start, v_tpl_start, time '08:00');
    v_late_tol := greatest(0, coalesce(v_rule_late_in, v_tpl_tol, 15));

    v_in_min := floor(extract(epoch from new.clock_in_time) / 60)::int;
    v_start_min := floor(extract(epoch from v_eff_start) / 60)::int;
    v_delta_min := v_in_min - v_start_min;
    while v_delta_min > 720 loop v_delta_min := v_delta_min - 1440; end loop;
    while v_delta_min < -720 loop v_delta_min := v_delta_min + 1440; end loop;

    new.late_minutes := case when v_delta_min <= v_late_tol then 0 else v_delta_min end;
    new.status := case when new.late_minutes > 0 then 'Terlambat' else 'Tepat Waktu' end;
    new.clock_out_time := null;
    new.clock_out_photo_verified := false;
    new.clock_out_photo_url := '';
    new.clock_out_lat := null;
    new.clock_out_lng := null;
    new.clock_out_address := '';
    new.work_minutes := 0;
    new.admin_validation_status := 'Menunggu';
    new.admin_validation_notes := '';
    new.validated_by := '';
    new.validated_at := null;
    return new;
  end if;

  if new.id is distinct from old.id
     or new.employee_uid is distinct from old.employee_uid
     or new.attendance_date is distinct from old.attendance_date
     or new.shift_code is distinct from old.shift_code
     or new.supervisor_uid is distinct from old.supervisor_uid
     or new.clock_in_time is distinct from old.clock_in_time
     or new.clock_in_photo_verified is distinct from old.clock_in_photo_verified
     or new.clock_in_photo_url is distinct from old.clock_in_photo_url
     or new.clock_in_lat is distinct from old.clock_in_lat
     or new.clock_in_lng is distinct from old.clock_in_lng
     or new.clock_in_address is distinct from old.clock_in_address
     or new.clock_in_distance_meters is distinct from old.clock_in_distance_meters
     or new.late_minutes is distinct from old.late_minutes
     or new.admin_validation_status is distinct from old.admin_validation_status
     or new.admin_validation_notes is distinct from old.admin_validation_notes
     or new.validated_by is distinct from old.validated_by
     or new.validated_at is distinct from old.validated_at
  then
    raise exception 'Karyawan tidak diizinkan mengubah jam masuk, foto masuk, keterlambatan, atau hasil validasi presensi.'
      using errcode = '42501';
  end if;

  if old.clock_out_time is not null then
    raise exception 'Absen pulang sudah tercatat dan tidak dapat diubah lagi.'
      using errcode = '42501';
  end if;
  if new.clock_out_time is null then
    raise exception 'Pembaruan presensi hanya diperbolehkan untuk mencatat absen pulang.'
      using errcode = '42501';
  end if;

  if exists (
    select 1
      from public.leave_requests l
     where l.employee_uid = old.employee_uid
       and l.status = 'Disetujui'
       and old.attendance_date between l.start_date and l.end_date
  ) then
    raise exception 'Anda sedang menjalani izin/cuti disetujui pada tanggal sesi ini.'
      using errcode = '42501';
  end if;

  v_photo := btrim(coalesce(new.clock_out_photo_url, ''));
  if v_photo <> '' and not (
    (
      split_part(v_photo, '/', 1) = 'attendance'
      and split_part(v_photo, '/', 2) = old.employee_uid
      and split_part(v_photo, '/', 3) ~ '^[A-Za-z0-9._-]{1,160}$'
      and split_part(v_photo, '/', 4) = ''
    )
    or v_photo ~* '^data:image/(jpeg|jpg|png|webp);base64,[A-Za-z0-9+/=]+$'
  ) then
    raise exception 'Format foto absen pulang tidak diizinkan.'
      using errcode = '22023';
  end if;

  select l.lat, l.lng, l.radius_meters, l.enforce_radius
    into v_loc
    from public.attendance_locations l
   where l.is_active = true
   order by l.updated_at desc, l.id asc
   limit 1;

  if found and v_loc.enforce_radius is true then
    if new.clock_out_lat is null or new.clock_out_lng is null
       or new.clock_out_lat < -90 or new.clock_out_lat > 90
       or new.clock_out_lng < -180 or new.clock_out_lng > 180
       or (new.clock_out_lat = 0 and new.clock_out_lng = 0)
    then
      raise exception 'Koordinat GPS absen pulang tidak valid.'
        using errcode = '22023';
    end if;
    v_dist_m := 6371000.0 * 2.0 * asin(least(1.0::double precision, sqrt(
      power(sin(radians((new.clock_out_lat::double precision - v_loc.lat::double precision) / 2.0)), 2)
      + cos(radians(v_loc.lat::double precision))
      * cos(radians(new.clock_out_lat::double precision))
      * power(sin(radians((new.clock_out_lng::double precision - v_loc.lng::double precision) / 2.0)), 2)
    )));
    if round(v_dist_m) > v_loc.radius_meters then
      raise exception 'Lokasi absen pulang berada di luar radius (% m > maks % m).',
        round(v_dist_m)::int, v_loc.radius_meters
        using errcode = '42501';
    end if;
  end if;

  new.clock_out_time := v_now_time;

  select st.start_time, st.end_time
    into v_tpl_start, v_tpl_end
    from public.shift_templates st
   where st.code = old.shift_code;

  v_in_min := floor(extract(epoch from old.clock_in_time) / 60)::int;
  v_out_min := floor(extract(epoch from new.clock_out_time) / 60)::int;
  if v_out_min < v_in_min then
    v_out_min := v_out_min + 1440;
  end if;
  v_work_min := v_out_min - v_in_min;
  if (upper(old.shift_code) = 'SECURITY24' or (v_tpl_start is not null and v_tpl_start = v_tpl_end))
     and v_work_min <= 180
  then
    v_work_min := v_work_min + 1440;
  end if;

  new.work_minutes := least(1440, greatest(0, v_work_min));
  new.status := case when old.late_minutes > 0 then 'Terlambat' else 'Selesai' end;
  return new;
end $$;

drop trigger if exists trg_guard_attendance_columns on public.attendance_records;
create trigger trg_guard_attendance_columns
  before insert or update on public.attendance_records
  for each row execute function public.guard_attendance_columns();

commit;

notify pgrst, 'reload schema';
