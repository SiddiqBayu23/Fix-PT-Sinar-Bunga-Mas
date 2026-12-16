-- =============================================================================
-- MIGRASI PRODUKSI — TABEL/OBJEK YANG BELUM ADA
-- Proyek Supabase: iabolqijqtqnzcvcwzlt (sbum-presensi)
-- Dibuat: 2026-12-14
--
-- CARA PAKAI
--   1. Supabase Dashboard -> SQL Editor -> New query.
--   2. Tempel SELURUH isi berkas ini, lalu Run.
--   3. Setelah sukses, PostgREST di-reload (notify pgrst di akhir berkas).
--
-- SIFAT BERKAS
--   - Idempoten: aman dijalankan ulang.
--   - Hanya menambah objek (tabel, kolom, indeks, policy, fungsi, trigger).
--   - Tidak menghapus/mengubah data bisnis yang sudah ada.
--   - Berisi migrasi 05, 07, 08, 10, 11, 12, 13, 14, 15, 16, 17 dari Demo/supabase.
--
-- CATATAN
--   - 09-push-cron.sql ikut di akhir; ia hanya melakukan sesuatu bila pg_cron,
--     pg_net, Vault, dan Edge Function send-push sudah siap. Bila belum, ia
--     hanya memberi NOTICE dan tidak gagal.
--   - Setelah SQL ini: deploy ulang Edge Function send-push + set secret VAPID,
--     lalu isi VITE_VAPID_PUBLIC_KEY di frontend.
-- =============================================================================



-- =============================================================================
-- MULAI: 05-invoice-period-extras.sql
-- =============================================================================

-- =============================================================================
-- MIGRASI: NOTA TAMBAHAN PER PERIODE PADA INVOICE KLIEN (mis. PEMINJAMAN SERAGAM)
-- Proyek: Sistem Presensi, HRIS, Payroll & Invoice — PT Sinar Bunga Emas
--
-- Jalankan file ini di Supabase SQL Editor SETELAH supabase/01-schema.sql.
-- Skema segar yang dibuat dari 01-schema.sql sudah memuat kolom ini, sehingga
-- file ini cukup dijalankan pada instalasi lama (idempoten, aman dijalankan ulang).
--
-- Latar belakang: invoice klien hanya menagih biaya tenaga kerja + management fee,
-- sehingga tagihan non-payroll seperti peminjaman seragam oleh perusahaan klien
-- tidak punya tempat. Tanpa kolom ini, upsert `invoice_settings` dari menu Invoice
-- Klien gagal dengan "column period_extras does not exist" dan pengaturan invoice
-- (termasuk nota tambahan) tidak tersimpan.
--
-- Bentuk data: {"2026-11": {"charges": [{"id","description","qty","unit","unitPrice"}], "note": ""}}
-- =============================================================================

ALTER TABLE invoice_settings
    ADD COLUMN IF NOT EXISTS period_extras JSONB NOT NULL DEFAULT '{}'::jsonb;

COMMENT ON COLUMN invoice_settings.period_extras IS
    'Nota tambahan per periode invoice (key YYYY-MM): baris tagihan non-payroll + catatan bebas.';


-- =============================================================================
-- SELESAI: 05-invoice-period-extras.sql
-- =============================================================================


-- =============================================================================
-- MULAI: 07-push-subscriptions.sql
-- =============================================================================

-- =============================================================================
-- MIGRASI: WEB PUSH SUBSCRIPTIONS (FASE 1)
-- Proyek: Sistem Presensi, HRIS, Payroll & Invoice — PT Sinar Bunga Mas
--
-- Menyimpan endpoint push browser per perangkat. Endpoint bersifat unik:
-- satu perangkat hanya boleh menerima notifikasi untuk satu akun. Saat akun
-- lain login di perangkat yang sama, RPC register memindahkan endpoint itu.
--
-- Jalankan di Supabase SQL Editor SETELAH supabase/02-rls-seed.sql.
-- Idempoten: aman dijalankan ulang.
-- =============================================================================

BEGIN;

CREATE TABLE IF NOT EXISTS public.push_subscriptions (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_uid     VARCHAR(128) NOT NULL REFERENCES public.employees(uid) ON DELETE CASCADE,
  endpoint     TEXT NOT NULL,
  p256dh       TEXT NOT NULL,
  auth         TEXT NOT NULL,
  platform     TEXT,
  user_agent   TEXT,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  revoked_at   TIMESTAMPTZ,
  CONSTRAINT push_subscriptions_endpoint_key UNIQUE (endpoint),
  CONSTRAINT push_subscriptions_endpoint_len CHECK (char_length(endpoint) BETWEEN 16 AND 2048),
  CONSTRAINT push_subscriptions_p256dh_len CHECK (char_length(p256dh) BETWEEN 16 AND 512),
  CONSTRAINT push_subscriptions_auth_len CHECK (char_length(auth) BETWEEN 8 AND 128)
);

CREATE INDEX IF NOT EXISTS idx_push_subscriptions_user
  ON public.push_subscriptions(user_uid);

ALTER TABLE public.push_subscriptions ENABLE ROW LEVEL SECURITY;

-- Klien hanya boleh membaca/menghapus langganan miliknya sendiri.
-- Pendaftaran (termasuk perpindahan perangkat antar-akun) lewat RPC di bawah.
DROP POLICY IF EXISTS "push_subscriptions_select_own" ON public.push_subscriptions;
CREATE POLICY "push_subscriptions_select_own" ON public.push_subscriptions
  FOR SELECT USING (
    public.is_verified_user() AND user_uid = auth.uid()::text
  );

DROP POLICY IF EXISTS "push_subscriptions_delete_own" ON public.push_subscriptions;
CREATE POLICY "push_subscriptions_delete_own" ON public.push_subscriptions
  FOR DELETE USING (
    public.is_verified_user() AND user_uid = auth.uid()::text
  );

-- -----------------------------------------------------------------------------
-- RPC: daftarkan/perbarui langganan push perangkat ini.
-- SECURITY DEFINER agar dapat memindahkan endpoint dari akun lama ke akun baru.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.register_push_subscription(
  p_endpoint TEXT,
  p_p256dh TEXT,
  p_auth TEXT,
  p_platform TEXT DEFAULT NULL,
  p_user_agent TEXT DEFAULT NULL
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_uid TEXT := auth.uid()::TEXT;
  v_id UUID;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Sesi login tidak aktif.';
  END IF;
  IF NOT public.is_verified_user() THEN
    RAISE EXCEPTION 'Verifikasi email akun Anda terlebih dahulu.';
  END IF;
  IF p_endpoint IS NULL OR char_length(p_endpoint) < 16 OR char_length(p_endpoint) > 2048 THEN
    RAISE EXCEPTION 'Endpoint push tidak valid.';
  END IF;
  IF p_p256dh IS NULL OR char_length(p_p256dh) < 16 OR char_length(p_p256dh) > 512 THEN
    RAISE EXCEPTION 'Kunci p256dh tidak valid.';
  END IF;
  IF p_auth IS NULL OR char_length(p_auth) < 8 OR char_length(p_auth) > 128 THEN
    RAISE EXCEPTION 'Kunci auth tidak valid.';
  END IF;

  -- Satu perangkat = satu akun. Lepas endpoint dari pemilik lama agar
  -- notifikasi jadwal tidak bocor ke pengguna sebelumnya.
  DELETE FROM public.push_subscriptions
   WHERE endpoint = p_endpoint
     AND user_uid <> v_uid;

  INSERT INTO public.push_subscriptions
    (user_uid, endpoint, p256dh, auth, platform, user_agent, last_seen_at, revoked_at)
  VALUES
    (
      v_uid,
      p_endpoint,
      p_p256dh,
      p_auth,
      left(p_platform, 40),
      left(p_user_agent, 300),
      NOW(),
      NULL
    )
  ON CONFLICT (endpoint) DO UPDATE
    SET user_uid     = EXCLUDED.user_uid,
        p256dh       = EXCLUDED.p256dh,
        auth         = EXCLUDED.auth,
        platform     = EXCLUDED.platform,
        user_agent   = EXCLUDED.user_agent,
        last_seen_at = NOW(),
        revoked_at   = NULL
  RETURNING id INTO v_id;

  RETURN v_id;
END;
$$;

-- -----------------------------------------------------------------------------
-- RPC: cabut langganan perangkat ini (logout atau toggle dimatikan).
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.revoke_push_subscription(p_endpoint TEXT)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_uid TEXT := auth.uid()::TEXT;
  v_deleted BOOLEAN;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Sesi login tidak aktif.';
  END IF;

  DELETE FROM public.push_subscriptions
   WHERE user_uid = v_uid
     AND endpoint = p_endpoint;

  v_deleted := FOUND;
  RETURN v_deleted;
END;
$$;

REVOKE ALL ON FUNCTION public.register_push_subscription(TEXT, TEXT, TEXT, TEXT, TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.revoke_push_subscription(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.register_push_subscription(TEXT, TEXT, TEXT, TEXT, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.revoke_push_subscription(TEXT) TO authenticated;

GRANT SELECT ON public.push_subscriptions TO authenticated;
GRANT ALL ON public.push_subscriptions TO service_role;

COMMIT;


-- =============================================================================
-- SELESAI: 07-push-subscriptions.sql
-- =============================================================================


-- =============================================================================
-- MULAI: 08-push-outbox.sql
-- =============================================================================

-- =============================================================================
-- MIGRASI: OUTBOX NOTIFIKASI PUSH (FASE 2)
-- Proyek: Sistem Presensi, HRIS, Payroll & Invoice — PT Sinar Bunga Mas
--
-- Outbox memisahkan pembuatan event (jadwal berubah, pengingat H-1) dari
-- pengiriman. Edge Function `send-push` mengklaim baris secara atomik lewat RPC
-- di bawah, sehingga cron yang berjalan bersamaan tidak mengirim dobel.
--
-- Jalankan SETELAH supabase/07-push-subscriptions.sql.
-- Idempoten: aman dijalankan ulang.
-- =============================================================================

BEGIN;

CREATE TABLE IF NOT EXISTS public.notification_outbox (
  id           BIGSERIAL PRIMARY KEY,
  user_uid     VARCHAR(128) NOT NULL REFERENCES public.employees(uid) ON DELETE CASCADE,
  channel      TEXT NOT NULL DEFAULT 'push',
  event_key    TEXT NOT NULL,
  title        TEXT NOT NULL,
  body         TEXT NOT NULL,
  url          TEXT,
  tag          TEXT,
  priority     TEXT NOT NULL DEFAULT 'normal',
  scheduled_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  status       TEXT NOT NULL DEFAULT 'pending',
  attempts     INTEGER NOT NULL DEFAULT 0,
  last_error   TEXT,
  locked_at    TIMESTAMPTZ,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  sent_at      TIMESTAMPTZ,
  CONSTRAINT notification_outbox_channel_check CHECK (channel IN ('push', 'inapp')),
  CONSTRAINT notification_outbox_priority_check CHECK (priority IN ('low', 'normal', 'high')),
  CONSTRAINT notification_outbox_status_check CHECK (
    status IN ('pending', 'sending', 'sent', 'failed', 'skipped')
  ),
  CONSTRAINT notification_outbox_attempts_check CHECK (attempts >= 0),
  CONSTRAINT notification_outbox_title_len CHECK (char_length(title) BETWEEN 1 AND 200),
  CONSTRAINT notification_outbox_body_len CHECK (char_length(body) BETWEEN 1 AND 2000),
  CONSTRAINT notification_outbox_event_key_len CHECK (char_length(event_key) BETWEEN 1 AND 200),
  CONSTRAINT notification_outbox_event_key_unique UNIQUE (user_uid, channel, event_key)
);

CREATE INDEX IF NOT EXISTS idx_notification_outbox_due
  ON public.notification_outbox(status, scheduled_at);

CREATE INDEX IF NOT EXISTS idx_notification_outbox_user
  ON public.notification_outbox(user_uid, created_at DESC);

ALTER TABLE public.notification_outbox ENABLE ROW LEVEL SECURITY;

-- Hanya service role (Edge Function/cron) yang boleh menyentuh outbox.
-- Tidak ada policy: anon/authenticated tidak punya akses.
REVOKE ALL ON public.notification_outbox FROM anon, authenticated;
GRANT ALL ON public.notification_outbox TO service_role;
GRANT USAGE, SELECT ON SEQUENCE public.notification_outbox_id_seq TO service_role;

-- -----------------------------------------------------------------------------
-- RPC: klaim baris yang siap dikirim. attempts dinaikkan saat klaim, bukan saat
-- selesai, agar percobaan yang crash tetap terhitung.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.claim_push_outbox(p_limit INTEGER DEFAULT 20)
RETURNS SETOF public.notification_outbox
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF p_limit IS NULL OR p_limit < 1 OR p_limit > 100 THEN
    RAISE EXCEPTION 'p_limit harus antara 1 dan 100.';
  END IF;

  -- Kembalikan baris yang tertinggal oleh invocation yang mati.
  UPDATE public.notification_outbox
     SET status = 'pending',
         locked_at = NULL
   WHERE status = 'sending'
     AND locked_at IS NOT NULL
     AND locked_at < NOW() - INTERVAL '10 minutes';

  RETURN QUERY
  UPDATE public.notification_outbox AS o
     SET status = 'sending',
         attempts = o.attempts + 1,
         locked_at = NOW()
    FROM (
      SELECT id
        FROM public.notification_outbox
       WHERE status = 'pending'
         AND channel = 'push'
         AND scheduled_at <= NOW()
       ORDER BY (priority = 'high') DESC, scheduled_at ASC, id ASC
       LIMIT p_limit
       FOR UPDATE SKIP LOCKED
    ) AS claimed
   WHERE o.id = claimed.id
  RETURNING o.*;
END;
$$;

-- -----------------------------------------------------------------------------
-- RPC: selesaikan klaim. Status `pending` berarti retry pada p_retry_at.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.complete_push_outbox(
  p_id BIGINT,
  p_status TEXT,
  p_error TEXT DEFAULT NULL,
  p_retry_at TIMESTAMPTZ DEFAULT NULL
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_updated INTEGER;
BEGIN
  IF p_status NOT IN ('sent', 'failed', 'skipped', 'pending') THEN
    RAISE EXCEPTION 'p_status tidak valid: %', p_status;
  END IF;

  UPDATE public.notification_outbox
     SET status = p_status,
         last_error = CASE
           WHEN p_status = 'sent' THEN NULL
           ELSE left(COALESCE(p_error, ''), 500)
         END,
         sent_at = CASE
           WHEN p_status = 'sent' THEN NOW()
           ELSE sent_at
         END,
         scheduled_at = CASE
           WHEN p_status = 'pending' THEN
             COALESCE(p_retry_at, NOW() + INTERVAL '1 minute')
           ELSE scheduled_at
         END,
         locked_at = NULL
   WHERE id = p_id
     AND status = 'sending';

  GET DIAGNOSTICS v_updated = ROW_COUNT;
  RETURN v_updated > 0;
END;
$$;

REVOKE ALL ON FUNCTION public.claim_push_outbox(INTEGER) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.complete_push_outbox(BIGINT, TEXT, TEXT, TIMESTAMPTZ) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.claim_push_outbox(INTEGER) TO service_role;
GRANT EXECUTE ON FUNCTION public.complete_push_outbox(BIGINT, TEXT, TEXT, TIMESTAMPTZ) TO service_role;

COMMIT;


-- =============================================================================
-- SELESAI: 08-push-outbox.sql
-- =============================================================================


-- =============================================================================
-- MULAI: 10-schedule-events.sql
-- =============================================================================

-- =============================================================================
-- MIGRASI: EVENT JADWAL & PENGINGAT H-1 (FASE 3)
-- Proyek: Sistem Presensi, HRIS, Payroll & Invoice — PT Sinar Bunga Mas
--
-- 1. Trigger schedules (UPDATE/DELETE) -> notification_outbox.
--    - Hanya perubahan bermakna: tanggal, shift, lokasi, catatan, backup,
--      pengganti, supervisor, atau karyawan.
--    - patrol_completed / updated_at tidak memicu notifikasi.
--    - Hanya jadwal hari ini s/d 7 hari ke depan.
--    - Perubahan <= H+1 langsung (high); selebihnya dijadwalkan 19:00 WIB.
--    - Event key memakai bucket 5 menit agar edit beruntun tidak spam.
-- 2. enqueue_schedule_reminders(): pengingat H-1 untuk jadwal besok.
--    Dipanggil cron 12:00 UTC (19:00 WIB). Idempoten.
--
-- Jalankan SETELAH supabase/08-push-outbox.sql.
-- Idempoten: aman dijalankan ulang (trigger di-drop lalu dibuat).
-- =============================================================================

BEGIN;

-- -----------------------------------------------------------------------------
-- Label tanggal bahasa Indonesia, dipakai body notifikasi.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.format_schedule_date(p_date DATE)
RETURNS TEXT
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT (
    CASE EXTRACT(ISODOW FROM p_date)
      WHEN 1 THEN 'Senin'
      WHEN 2 THEN 'Selasa'
      WHEN 3 THEN 'Rabu'
      WHEN 4 THEN 'Kamis'
      WHEN 5 THEN 'Jumat'
      WHEN 6 THEN 'Sabtu'
      WHEN 7 THEN 'Minggu'
    END
  ) || ', ' || to_char(p_date, 'DD/MM/YYYY');
$$;

-- -----------------------------------------------------------------------------
-- Waktu kirim berikutnya: 19:00 WIB (UTC+7). Jika sudah lewat, besok.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.next_schedule_notify_at(
  p_from TIMESTAMPTZ DEFAULT NOW()
)
RETURNS TIMESTAMPTZ
LANGUAGE plpgsql
STABLE
AS $$
DECLARE
  v_wib_now TIMESTAMP := (p_from AT TIME ZONE 'UTC') + INTERVAL '7 hours';
  v_target TIMESTAMP;
BEGIN
  v_target := date_trunc('day', v_wib_now) + TIME '19:00';
  IF v_target <= v_wib_now THEN
    v_target := v_target + INTERVAL '1 day';
  END IF;
  -- Kembalikan sebagai timestamptz UTC.
  RETURN (v_target - INTERVAL '7 hours') AT TIME ZONE 'UTC';
END;
$$;

-- -----------------------------------------------------------------------------
-- Trigger perubahan jadwal.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.enqueue_schedule_change_notification()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_uid VARCHAR(128);
  v_date DATE;
  v_today DATE := ((NOW() AT TIME ZONE 'UTC') + INTERVAL '7 hours')::date;
  v_send_at TIMESTAMPTZ;
  v_priority TEXT;
  v_old_desc TEXT;
  v_new_desc TEXT;
  v_event_key TEXT;
  v_title TEXT;
  v_body TEXT;
  v_url TEXT;
  v_tag TEXT;
BEGIN
  -- Seed/migrasi di SQL Editor berjalan tanpa auth.uid(); jangan kirim notifikasi.
  IF auth.uid() IS NULL THEN
    RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
  END IF;

  IF TG_OP = 'DELETE' THEN
    v_uid := OLD.employee_uid;
    v_date := OLD.schedule_date;

    IF v_date < v_today OR v_date > v_today + 7 THEN
      RETURN OLD;
    END IF;

    IF NOT EXISTS (
      SELECT 1 FROM public.employees e WHERE e.uid = v_uid AND e.is_active
    ) THEN
      RETURN OLD;
    END IF;

    SELECT format(
      '%s (%s–%s)',
      st.label,
      to_char(st.start_time, 'HH24:MI'),
      to_char(st.end_time, 'HH24:MI')
    )
      INTO v_old_desc
      FROM public.shift_templates st
     WHERE st.code = OLD.shift_code;

    IF v_date <= v_today + 1 THEN
      v_priority := 'high';
      v_send_at := NOW();
    ELSE
      v_priority := 'normal';
      v_send_at := public.next_schedule_notify_at();
    END IF;

    v_event_key := format(
      'schedule-change:%s:%s:%s',
      v_uid,
      v_date,
      floor(extract(epoch FROM clock_timestamp()) / 300)::bigint
    );
    v_title := 'Jadwal kerja dibatalkan';
    v_body := format(
      'Jadwal kerja Anda pada %s dibatalkan.%sShift: %s',
      public.format_schedule_date(OLD.schedule_date),
      E'\n',
      COALESCE(v_old_desc, OLD.shift_code)
    );
    v_url := format('/?tab=schedule&date=%s&push=1', to_char(v_date, 'YYYY-MM-DD'));
    v_tag := format('schedule-%s', to_char(v_date, 'YYYY-MM-DD'));

    INSERT INTO public.notification_outbox
      (user_uid, channel, event_key, title, body, url, tag, priority, scheduled_at)
    VALUES
      (v_uid, 'push', v_event_key, v_title, v_body, v_url, v_tag, v_priority, v_send_at)
    ON CONFLICT (user_uid, channel, event_key) DO UPDATE
      SET title = EXCLUDED.title,
          body = EXCLUDED.body,
          url = EXCLUDED.url,
          tag = EXCLUDED.tag,
          priority = EXCLUDED.priority,
          scheduled_at = EXCLUDED.scheduled_at,
          status = CASE
            WHEN public.notification_outbox.status = 'sending' THEN 'sending'
            ELSE 'pending'
          END,
          attempts = CASE
            WHEN public.notification_outbox.status = 'sending'
              THEN public.notification_outbox.attempts
            ELSE 0
          END,
          last_error = CASE
            WHEN public.notification_outbox.status = 'sending'
              THEN public.notification_outbox.last_error
            ELSE NULL
          END,
          locked_at = CASE
            WHEN public.notification_outbox.status = 'sending'
              THEN public.notification_outbox.locked_at
            ELSE NULL
          END,
          sent_at = CASE
            WHEN public.notification_outbox.status = 'sending'
              THEN public.notification_outbox.sent_at
            ELSE NULL
          END;

    RETURN OLD;
  END IF;

  -- UPDATE: abaikan perubahan yang tidak berdampak ke karyawan.
  IF NEW.employee_uid IS NOT DISTINCT FROM OLD.employee_uid
     AND NEW.schedule_date IS NOT DISTINCT FROM OLD.schedule_date
     AND NEW.shift_code IS NOT DISTINCT FROM OLD.shift_code
     AND NEW.location IS NOT DISTINCT FROM OLD.location
     AND NEW.notes IS NOT DISTINCT FROM OLD.notes
     AND NEW.is_backup IS NOT DISTINCT FROM OLD.is_backup
     AND NEW.replaced_uid IS NOT DISTINCT FROM OLD.replaced_uid
     AND NEW.supervisor_uid IS NOT DISTINCT FROM OLD.supervisor_uid
  THEN
    RETURN NEW;
  END IF;

  v_uid := NEW.employee_uid;
  v_date := NEW.schedule_date;

  IF v_date < v_today THEN
    RETURN NEW;
  END IF;

  -- Jadwal jauh (>7 hari) tidak dikirimi perubahan; pengingat H-1 tetap jalan.
  IF v_date > v_today + 7 AND OLD.schedule_date > v_today + 7 THEN
    RETURN NEW;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.employees e WHERE e.uid = v_uid AND e.is_active
  ) THEN
    RETURN NEW;
  END IF;

  SELECT format(
    '%s (%s–%s)',
    st.label,
    to_char(st.start_time, 'HH24:MI'),
    to_char(st.end_time, 'HH24:MI')
  )
    INTO v_old_desc
    FROM public.shift_templates st
   WHERE st.code = OLD.shift_code;

  SELECT format(
    '%s (%s–%s)',
    st.label,
    to_char(st.start_time, 'HH24:MI'),
    to_char(st.end_time, 'HH24:MI')
  )
    INTO v_new_desc
    FROM public.shift_templates st
   WHERE st.code = NEW.shift_code;

  IF v_date <= v_today + 1 OR OLD.schedule_date <= v_today + 1 THEN
    v_priority := 'high';
    v_send_at := NOW();
  ELSE
    v_priority := 'normal';
    v_send_at := public.next_schedule_notify_at();
  END IF;

  v_event_key := format(
    'schedule-change:%s:%s:%s',
    v_uid,
    v_date,
    floor(extract(epoch FROM clock_timestamp()) / 300)::bigint
  );
  v_title := 'Jadwal kerja berubah';
  v_body :=
    'Jadwal kerja Anda berubah.' || E'\n' ||
    'Semula: ' || public.format_schedule_date(OLD.schedule_date) || ' · ' ||
      COALESCE(v_old_desc, OLD.shift_code) || E'\n' ||
    'Menjadi: ' || public.format_schedule_date(NEW.schedule_date) || ' · ' ||
      COALESCE(v_new_desc, NEW.shift_code) || E'\n' ||
    'Lokasi: ' || NEW.location ||
    CASE WHEN NEW.notes <> '' THEN E'\nCatatan: ' || NEW.notes ELSE '' END ||
    CASE WHEN NEW.is_backup THEN E'\nStatus: Petugas backup' ELSE '' END ||
    CASE WHEN NEW.replaced_uid IS NOT NULL THEN
      E'\nMenggantikan: ' || COALESCE(
        (SELECT name FROM public.employees WHERE uid = NEW.replaced_uid),
        'Rekan'
      )
    ELSE '' END;
  v_url := format('/?tab=schedule&date=%s&push=1', to_char(v_date, 'YYYY-MM-DD'));
  v_tag := format('schedule-%s', to_char(v_date, 'YYYY-MM-DD'));

  INSERT INTO public.notification_outbox
    (user_uid, channel, event_key, title, body, url, tag, priority, scheduled_at)
  VALUES
    (v_uid, 'push', v_event_key, v_title, v_body, v_url, v_tag, v_priority, v_send_at)
  ON CONFLICT (user_uid, channel, event_key) DO UPDATE
    SET title = EXCLUDED.title,
        body = EXCLUDED.body,
        url = EXCLUDED.url,
        tag = EXCLUDED.tag,
        priority = EXCLUDED.priority,
        scheduled_at = EXCLUDED.scheduled_at,
        status = CASE
          WHEN public.notification_outbox.status = 'sending' THEN 'sending'
          ELSE 'pending'
        END,
        attempts = CASE
          WHEN public.notification_outbox.status = 'sending'
            THEN public.notification_outbox.attempts
          ELSE 0
        END,
        last_error = CASE
          WHEN public.notification_outbox.status = 'sending'
            THEN public.notification_outbox.last_error
          ELSE NULL
        END,
        locked_at = CASE
          WHEN public.notification_outbox.status = 'sending'
            THEN public.notification_outbox.locked_at
          ELSE NULL
        END,
        sent_at = CASE
          WHEN public.notification_outbox.status = 'sending'
            THEN public.notification_outbox.sent_at
          ELSE NULL
        END;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_schedules_push_notification ON public.schedules;
CREATE TRIGGER trg_schedules_push_notification
AFTER UPDATE OR DELETE ON public.schedules
FOR EACH ROW
EXECUTE FUNCTION public.enqueue_schedule_change_notification();

-- -----------------------------------------------------------------------------
-- Pengingat H-1: satu baris outbox per karyawan untuk jadwal besok.
-- Idempoten lewat unique (user_uid, channel, event_key).
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.enqueue_schedule_reminders()
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_today DATE := ((NOW() AT TIME ZONE 'UTC') + INTERVAL '7 hours')::date;
  v_count INTEGER;
BEGIN
  INSERT INTO public.notification_outbox
    (user_uid, channel, event_key, title, body, url, tag, priority, scheduled_at)
  SELECT
    s.employee_uid,
    'push',
    format('schedule-reminder:%s:%s', s.employee_uid, s.schedule_date),
    'Pengingat jadwal besok',
    'Besok, ' || public.format_schedule_date(s.schedule_date) ||
      ' Anda dijadwalkan.' || E'\n' ||
      st.label || ' (' || to_char(st.start_time, 'HH24:MI') || '–' ||
      to_char(st.end_time, 'HH24:MI') || ')' || E'\n' ||
      'Lokasi: ' || s.location ||
      CASE WHEN s.notes <> '' THEN E'\nCatatan: ' || s.notes ELSE '' END,
    '/?tab=schedule&date=' || to_char(s.schedule_date, 'YYYY-MM-DD') || '&push=1',
    'schedule-' || to_char(s.schedule_date, 'YYYY-MM-DD'),
    'normal',
    NOW()
  FROM public.schedules s
  JOIN public.shift_templates st ON st.code = s.shift_code
  JOIN public.employees e ON e.uid = s.employee_uid
  WHERE s.schedule_date = v_today + 1
    AND e.is_active = TRUE
  ON CONFLICT (user_uid, channel, event_key) DO NOTHING;

  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END;
$$;

REVOKE ALL ON FUNCTION public.format_schedule_date(DATE) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.next_schedule_notify_at(TIMESTAMPTZ) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.enqueue_schedule_change_notification() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.enqueue_schedule_reminders() FROM PUBLIC;

GRANT EXECUTE ON FUNCTION public.next_schedule_notify_at(TIMESTAMPTZ) TO service_role;
GRANT EXECUTE ON FUNCTION public.enqueue_schedule_reminders() TO service_role;

COMMIT;


-- =============================================================================
-- SELESAI: 10-schedule-events.sql
-- =============================================================================


-- =============================================================================
-- MULAI: 11-push-hardening.sql
-- =============================================================================

-- =============================================================================
-- 11-push-hardening.sql — kill switch, metrik, dan pencatatan klik (Fase 4)
--
-- Objek:
--   push_settings  — satu baris global, saklar pengiriman Web Push
--   push_clicks    — klik notifikasi (hanya untuk metrik, bukan data pribadi)
--   set_push_enabled()   — ubah saklar; hanya HRD/admin
--   record_push_click()  — catat klik milik user yang login
--   push_dashboard()     — ringkasan operasional untuk panel HRD
--
-- RLS: tabel tertutup untuk klien. Semua akses lewat fungsi SECURITY DEFINER
-- yang memeriksa public.is_admin() atau auth.uid().
-- =============================================================================

BEGIN;

CREATE TABLE IF NOT EXISTS public.push_settings (
  id          TEXT PRIMARY KEY DEFAULT 'global',
  enabled     BOOLEAN NOT NULL DEFAULT TRUE,
  updated_by  VARCHAR(128),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO public.push_settings (id, enabled)
VALUES ('global', TRUE)
ON CONFLICT (id) DO NOTHING;

ALTER TABLE public.push_settings ENABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS public.push_clicks (
  id          BIGSERIAL PRIMARY KEY,
  user_uid    VARCHAR(128) NOT NULL REFERENCES public.employees(uid) ON DELETE CASCADE,
  url         TEXT NOT NULL,
  clicked_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS push_clicks_clicked_at_idx
  ON public.push_clicks (clicked_at DESC);

ALTER TABLE public.push_clicks ENABLE ROW LEVEL SECURITY;

-- -----------------------------------------------------------------------------
-- Saklar global. Hanya HRD/admin yang boleh mengubah.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.set_push_enabled(p_enabled BOOLEAN)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_enabled BOOLEAN;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Hanya HRD/admin yang dapat mengubah pengiriman notifikasi.';
  END IF;

  UPDATE public.push_settings
     SET enabled = COALESCE(p_enabled, FALSE),
         updated_by = auth.uid()::text,
         updated_at = NOW()
   WHERE id = 'global'
  RETURNING enabled INTO v_enabled;

  IF v_enabled IS NULL THEN
    INSERT INTO public.push_settings (id, enabled, updated_by)
    VALUES ('global', COALESCE(p_enabled, FALSE), auth.uid()::text)
    ON CONFLICT (id) DO UPDATE
      SET enabled = EXCLUDED.enabled,
          updated_by = EXCLUDED.updated_by,
          updated_at = NOW()
    RETURNING enabled INTO v_enabled;
  END IF;

  RETURN v_enabled;
END;
$$;

-- -----------------------------------------------------------------------------
-- Klik notifikasi. URL wajib membawa penanda push=1 agar tidak bisa dipakai
-- mencatat klik biasa. Tidak menyimpan judul/isi notifikasi.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.record_push_click(p_url TEXT)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN FALSE;
  END IF;

  IF COALESCE(p_url, '') !~ '[?&]push=1([&#]|$)' THEN
    RETURN FALSE;
  END IF;

  IF NOT EXISTS (
    SELECT 1
      FROM public.employees e
     WHERE e.uid = auth.uid()::text
       AND e.is_active = TRUE
  ) THEN
    RETURN FALSE;
  END IF;

  INSERT INTO public.push_clicks (user_uid, url)
  VALUES (auth.uid()::text, left(p_url, 500));

  RETURN TRUE;
END;
$$;

-- -----------------------------------------------------------------------------
-- Ringkasan operasional. Angka 24 jam memakai created_at outbox, kecuali klik.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.push_dashboard()
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_enabled          BOOLEAN;
  v_active_employees INTEGER;
  v_subscriptions    INTEGER;
  v_opted_in         INTEGER;
  v_pending          INTEGER;
  v_sent             INTEGER;
  v_failed           INTEGER;
  v_expired          INTEGER;
  v_clicks           INTEGER;
  v_last_sent        TIMESTAMPTZ;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Hanya HRD/admin yang dapat melihat metrik notifikasi.';
  END IF;

  SELECT COALESCE(
    (SELECT enabled FROM public.push_settings WHERE id = 'global'),
    FALSE
  ) INTO v_enabled;

  SELECT count(*)::int INTO v_active_employees
    FROM public.employees
   WHERE is_active = TRUE;

  SELECT count(*)::int INTO v_subscriptions
    FROM public.push_subscriptions
   WHERE revoked_at IS NULL;

  SELECT count(DISTINCT s.user_uid)::int INTO v_opted_in
    FROM public.push_subscriptions s
    JOIN public.employees e ON e.uid = s.user_uid
   WHERE s.revoked_at IS NULL
     AND e.is_active = TRUE;

  SELECT
    count(*) FILTER (WHERE status = 'pending'),
    count(*) FILTER (WHERE status = 'sent' AND sent_at >= NOW() - INTERVAL '24 hours'),
    count(*) FILTER (WHERE status = 'failed' AND created_at >= NOW() - INTERVAL '24 hours'),
    count(*) FILTER (
      WHERE status IN ('failed', 'skipped')
        AND COALESCE(last_error, '') LIKE '%410%'
        AND created_at >= NOW() - INTERVAL '24 hours'
    )
  INTO v_pending, v_sent, v_failed, v_expired
  FROM public.notification_outbox
  WHERE channel = 'push';

  SELECT count(*)::int INTO v_clicks
    FROM public.push_clicks
   WHERE clicked_at >= NOW() - INTERVAL '24 hours';

  SELECT max(sent_at) INTO v_last_sent
    FROM public.notification_outbox
   WHERE channel = 'push'
     AND status = 'sent';

  RETURN jsonb_build_object(
    'enabled', v_enabled,
    'active_employees', v_active_employees,
    'active_subscriptions', v_subscriptions,
    'opted_in_employees', v_opted_in,
    'opt_in_rate', CASE
      WHEN v_active_employees = 0 THEN 0
      ELSE round(100.0 * v_opted_in / v_active_employees, 1)
    END,
    'pending', v_pending,
    'sent_24h', v_sent,
    'failed_24h', v_failed,
    'expired_24h', v_expired,
    'clicks_24h', v_clicks,
    'last_sent_at', v_last_sent
  );
END;
$$;

REVOKE ALL ON FUNCTION public.set_push_enabled(BOOLEAN) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.record_push_click(TEXT) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.push_dashboard() FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.set_push_enabled(BOOLEAN) TO authenticated;
GRANT EXECUTE ON FUNCTION public.record_push_click(TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.push_dashboard() TO authenticated;

GRANT SELECT ON public.push_settings TO service_role;
GRANT ALL ON public.push_clicks TO service_role;
GRANT USAGE, SELECT ON SEQUENCE public.push_clicks_id_seq TO service_role;

COMMIT;


-- =============================================================================
-- SELESAI: 11-push-hardening.sql
-- =============================================================================


-- =============================================================================
-- MULAI: 12-payroll-payouts.sql
-- =============================================================================

-- =============================================================================
-- 12-payroll-payouts.sql — bukti transfer gaji per karyawan per periode
--
-- Satu baris = gaji periode tersebut SUDAH ditransfer. Tidak ada baris = belum.
-- Nominal, rekening, tanggal, referensi, dan bukti di-snapshot saat HRD menandai
-- supaya perubahan absensi/slip setelahnya tidak menghapus bukti transfer.
--
-- RLS: HRD/admin boleh menulis; karyawan hanya boleh membaca baris miliknya.
-- =============================================================================

BEGIN;

CREATE TABLE IF NOT EXISTS public.payroll_payouts (
  id                  VARCHAR(64) PRIMARY KEY,
  employee_uid        VARCHAR(128) NOT NULL REFERENCES public.employees(uid) ON DELETE CASCADE,
  period_key          CHAR(7) NOT NULL, -- YYYY-MM
  amount              NUMERIC(15, 2) NOT NULL CHECK (amount >= 0),
  bank_name           VARCHAR(60) NOT NULL DEFAULT '',
  bank_account_number VARCHAR(30) NOT NULL DEFAULT '' CHECK (bank_account_number ~ '^[0-9]*$'),
  bank_account_name   VARCHAR(100) NOT NULL DEFAULT '',
  paid_date           DATE NOT NULL,
  transfer_ref        VARCHAR(80) NOT NULL DEFAULT '',
  proof_url           TEXT NOT NULL DEFAULT '',
  note                VARCHAR(300) NOT NULL DEFAULT '',
  recorded_by         VARCHAR(128) NOT NULL DEFAULT '',
  created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_payroll_payout_emp_period UNIQUE (employee_uid, period_key),
  CONSTRAINT chk_payroll_payout_period CHECK (period_key ~ '^\d{4}-(0[1-9]|1[0-2])$')
);

CREATE INDEX IF NOT EXISTS idx_payroll_payouts_period
  ON public.payroll_payouts(period_key);

ALTER TABLE public.payroll_payouts ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "payroll_payouts_admin" ON public.payroll_payouts;
CREATE POLICY "payroll_payouts_admin" ON public.payroll_payouts FOR ALL USING (
  public.is_admin()
) WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS "payroll_payouts_read_own" ON public.payroll_payouts;
CREATE POLICY "payroll_payouts_read_own" ON public.payroll_payouts FOR SELECT USING (
  public.is_active_employee() AND employee_uid = auth.uid()::text
);

DROP TRIGGER IF EXISTS trg_payroll_payouts_updated_at ON public.payroll_payouts;
CREATE TRIGGER trg_payroll_payouts_updated_at
  BEFORE UPDATE ON public.payroll_payouts
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime'
      AND schemaname = 'public'
      AND tablename = 'payroll_payouts'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.payroll_payouts;
  END IF;
END $$;

COMMIT;


-- =============================================================================
-- SELESAI: 12-payroll-payouts.sql
-- =============================================================================


-- =============================================================================
-- MULAI: 13-payroll-payout-audit.sql
-- =============================================================================

-- =============================================================================
-- 13-payroll-payout-audit.sql — aktor tepercaya + riwayat audit bukti transfer
--
-- Wajib untuk database yang sudah menjalankan 12-payroll-payouts.sql.
-- Skema segar dari 01-schema.sql sudah memuat kolom dan tabel ini.
--
-- `recorded_by` tidak lagi dipercaya dari client: trigger mengisinya dari
-- auth.uid(). Setiap INSERT/UPDATE/DELETE pada payroll_payouts dicatat ke
-- payroll_payout_audit beserta aktor dan snapshot baris lama/baru.
-- =============================================================================

BEGIN;

ALTER TABLE public.payroll_payouts
  ADD COLUMN IF NOT EXISTS recorded_by_uid VARCHAR(128) NOT NULL DEFAULT '';

-- Tanpa FK: riwayat harus tetap ada setelah payout atau karyawan dihapus.
CREATE TABLE IF NOT EXISTS public.payroll_payout_audit (
  id                  BIGSERIAL PRIMARY KEY,
  payout_id           VARCHAR(64) NOT NULL,
  employee_uid        VARCHAR(128) NOT NULL,
  period_key          CHAR(7) NOT NULL,
  action              VARCHAR(8) NOT NULL CHECK (action IN ('INSERT', 'UPDATE', 'DELETE')),
  actor_uid           VARCHAR(128) NOT NULL DEFAULT '',
  actor_name          VARCHAR(128) NOT NULL DEFAULT '',
  old_row             JSONB,
  new_row             JSONB,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Unique (employee_uid, period_key) sudah memberi index; hapus duplikat lama.
DROP INDEX IF EXISTS public.idx_payroll_payouts_employee;

CREATE INDEX IF NOT EXISTS idx_payroll_payout_audit_emp
  ON public.payroll_payout_audit(employee_uid, period_key, created_at DESC);

ALTER TABLE public.payroll_payout_audit ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "payroll_payout_audit_admin" ON public.payroll_payout_audit;
CREATE POLICY "payroll_payout_audit_admin" ON public.payroll_payout_audit FOR SELECT USING (
  public.is_admin()
);

CREATE OR REPLACE FUNCTION public.set_payroll_payout_recorded_by()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid TEXT := auth.uid()::text;
  v_name TEXT;
BEGIN
  IF TG_OP = 'INSERT' THEN
    SELECT e.name INTO v_name FROM public.employees e WHERE e.uid = v_uid;
    NEW.recorded_by_uid := COALESCE(v_uid, '');
    NEW.recorded_by := COALESCE(v_name, '');
  ELSIF OLD.recorded_by_uid = '' THEN
    SELECT e.name INTO v_name FROM public.employees e WHERE e.uid = v_uid;
    NEW.recorded_by_uid := COALESCE(v_uid, '');
    NEW.recorded_by := COALESCE(v_name, '');
  ELSE
    NEW.recorded_by_uid := OLD.recorded_by_uid;
    NEW.recorded_by := OLD.recorded_by;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_payroll_payouts_recorded_by ON public.payroll_payouts;
CREATE TRIGGER trg_payroll_payouts_recorded_by
  BEFORE INSERT OR UPDATE ON public.payroll_payouts
  FOR EACH ROW EXECUTE FUNCTION public.set_payroll_payout_recorded_by();

CREATE OR REPLACE FUNCTION public.log_payroll_payout_audit()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid TEXT := auth.uid()::text;
  v_name TEXT;
BEGIN
  SELECT e.name INTO v_name FROM public.employees e WHERE e.uid = v_uid;
  INSERT INTO public.payroll_payout_audit (
    payout_id, employee_uid, period_key, action, actor_uid, actor_name, old_row, new_row
  ) VALUES (
    COALESCE(NEW.id, OLD.id),
    COALESCE(NEW.employee_uid, OLD.employee_uid),
    COALESCE(NEW.period_key, OLD.period_key),
    TG_OP,
    COALESCE(v_uid, ''),
    COALESCE(v_name, ''),
    CASE WHEN TG_OP IN ('UPDATE', 'DELETE') THEN to_jsonb(OLD) END,
    CASE WHEN TG_OP IN ('INSERT', 'UPDATE') THEN to_jsonb(NEW) END
  );
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS trg_payroll_payouts_audit ON public.payroll_payouts;
CREATE TRIGGER trg_payroll_payouts_audit
  AFTER INSERT OR UPDATE OR DELETE ON public.payroll_payouts
  FOR EACH ROW EXECUTE FUNCTION public.log_payroll_payout_audit();

COMMIT;


-- =============================================================================
-- SELESAI: 13-payroll-payout-audit.sql
-- =============================================================================


-- =============================================================================
-- MULAI: 14-hardening-pajak-rekening.sql
-- =============================================================================

-- =============================================================================
-- MIGRASI 14 — PENGAMANAN KOLOM GAJI, PAJAK, DAN REKENING
-- =============================================================================
-- Kenapa perlu:
--   * RLS hanya membatasi BARIS, bukan KOLOM. Policy `employee_profiles_update_own`
--     dan `is_supervisor_of()` membuat karyawan bisa mengubah PTKP/status pegawai/
--     rekeningnya sendiri, dan supervisor bisa mengubah gaji/PTKP bawahannya
--     lewat REST API (sudah diuji: HTTP 200, 1 baris berubah).
--   * Aplikasi kini mengunci field itu di UI + context, tetapi lapisan database
--     tetap harus menolak agar tidak bisa dilewati dengan memanggil REST langsung.
--
-- Aman dijalankan berulang (idempoten). Jalankan di Supabase SQL Editor.
-- =============================================================================

BEGIN;

-- ---------------------------------------------------------------------------
-- 1. Lindungi kolom pajak & rekening pada employee_profiles
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.guard_sensitive_profile_columns()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF public.is_admin() THEN
    RETURN NEW;
  END IF;

  IF NEW.ptkp_status          IS DISTINCT FROM OLD.ptkp_status
     OR NEW.ptkp_scheme        IS DISTINCT FROM OLD.ptkp_scheme
     OR NEW.tax_employment_status IS DISTINCT FROM OLD.tax_employment_status
     OR NEW.family_verified_at IS DISTINCT FROM OLD.family_verified_at
     OR NEW.marital_status     IS DISTINCT FROM OLD.marital_status
     OR NEW.children_count     IS DISTINCT FROM OLD.children_count
     OR NEW.dependents_others  IS DISTINCT FROM OLD.dependents_others
     OR NEW.npwp_number        IS DISTINCT FROM OLD.npwp_number
     OR NEW.bank_name          IS DISTINCT FROM OLD.bank_name
     OR NEW.bank_account_number IS DISTINCT FROM OLD.bank_account_number
     OR NEW.bank_account_name  IS DISTINCT FROM OLD.bank_account_name
  THEN
    RAISE EXCEPTION 'Kolom pajak (PTKP/status/NPWP), data keluarga, dan rekening hanya boleh diubah Admin HRD.'
      USING ERRCODE = '42501';
  END IF;

  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS trg_guard_sensitive_profile_columns ON public.employee_profiles;
CREATE TRIGGER trg_guard_sensitive_profile_columns
  BEFORE UPDATE ON public.employee_profiles
  FOR EACH ROW EXECUTE FUNCTION public.guard_sensitive_profile_columns();

-- ---------------------------------------------------------------------------
-- 2. Lindungi gaji pokok pada employees
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.guard_employee_salary()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF public.is_admin() THEN
    RETURN NEW;
  END IF;

  IF NEW.base_salary IS DISTINCT FROM OLD.base_salary THEN
    RAISE EXCEPTION 'Gaji pokok hanya boleh diubah Admin HRD.' USING ERRCODE = '42501';
  END IF;

  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS trg_guard_employee_salary ON public.employees;
CREATE TRIGGER trg_guard_employee_salary
  BEFORE UPDATE ON public.employees
  FOR EACH ROW EXECUTE FUNCTION public.guard_employee_salary();

-- ---------------------------------------------------------------------------
-- 3. Penghasilan periodik (THR/bonus) tidak boleh dobel per karyawan+periode+jenis
--    Duplikat lama (bila ada) dipertahankan yang paling awal, sisanya dihapus.
-- ---------------------------------------------------------------------------
DELETE FROM public.employee_period_incomes a
USING public.employee_period_incomes b
WHERE a.employee_uid = b.employee_uid
  AND a.period_key   = b.period_key
  AND a.kind         = b.kind
  AND (a.created_at, a.id) < (b.created_at, b.id);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'employee_period_incomes_unique_kind'
  ) THEN
    ALTER TABLE public.employee_period_incomes
      ADD CONSTRAINT employee_period_incomes_unique_kind
      UNIQUE (employee_uid, period_key, kind);
  END IF;
END $$;

COMMIT;

-- Wajib: beri tahu PostgREST agar schema cache dimuat ulang.
NOTIFY pgrst, 'reload schema';

-- =============================================================================
-- VERIFIKASI (jalankan setelah migrasi):
--   1. Login sebagai karyawan, coba ubah PTKP sendiri -> harus 403/42501.
--   2. Login sebagai supervisor, coba ubah base_salary bawahan -> harus 403/42501.
--   3. Tambah THR dua kali untuk karyawan+periode yang sama -> baris tetap satu
--      (aplikasi meng-upsert, constraint mencegah duplikat dari luar aplikasi).
-- =============================================================================


-- =============================================================================
-- SELESAI: 14-hardening-pajak-rekening.sql
-- =============================================================================


-- =============================================================================
-- MULAI: 15-employee-document-kinds.sql
-- =============================================================================

-- 15-employee-document-kinds.sql
--
-- Meluaskan jenis dokumen karyawan pada tabel `employee_documents`.
--
-- Sebelumnya CHECK constraint hanya mengizinkan 'ktp' dan 'kk', sehingga unggahan
-- dokumen pendukung (Ijazah, Sertifikat, Dokumen lain — boleh PDF/Word/Excel yang
-- disimpan di Cloudflare R2) ditolak dengan:
--   ERROR 23514: new row for relation "employee_documents" violates check
--   constraint "employee_documents_kind_check"
--
-- Jalankan di Supabase SQL Editor, lalu skema di-reload agar PostgREST tahu
-- nilai baru. Idempoten: aman dijalankan berulang.

begin;

alter table public.employee_documents
  drop constraint if exists employee_documents_kind_check;

alter table public.employee_documents
  add constraint employee_documents_kind_check
  check (kind in ('ktp', 'kk', 'ijazah', 'sertifikat', 'lainnya'));

comment on constraint employee_documents_kind_check on public.employee_documents is
  'Jenis dokumen karyawan: ktp/kk berupa foto terkompresi; ijazah, sertifikat, dan lainnya boleh PDF/Word/Excel (disimpan di Cloudflare R2).';

commit;

notify pgrst, 'reload schema';


-- =============================================================================
-- SELESAI: 15-employee-document-kinds.sql
-- =============================================================================


-- =============================================================================
-- MULAI: 16-contract-templates-and-signatures.sql
-- =============================================================================

-- =============================================================================
-- 16-contract-templates-and-signatures.sql
-- Template PKO/PKWT/PKWTT, distribusi per karyawan, tombol "Saya Sudah
-- Membaca dan Setuju", serta coretan tanda tangan (PNG Data URL).
--
-- Jalankan di Supabase SQL Editor SETELAH 02-rls-seed.sql (dan 16 aman
-- dijalankan berulang). Idempoten: hanya menambah tabel/kolom/fungsi yang
-- belum ada, tidak menghapus data kontrak lama.
-- =============================================================================

begin;

-- -----------------------------------------------------------------------------
-- 1. Tabel template buatan HRD
-- -----------------------------------------------------------------------------
create table if not exists public.contract_templates (
  id              varchar(128) primary key,
  title           varchar(160) not null,
  contract_type   varchar(10) not null check (contract_type in ('PKWT', 'PKO', 'PKWTT')),
  contract_number varchar(80) not null,
  intro_text      text not null,
  clauses         jsonb not null default '[]'::jsonb,
  notes           varchar(500) not null default '',
  created_by      varchar(120) not null default '',
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);

grant select, insert, update, delete on public.contract_templates to authenticated;

alter table public.contract_templates enable row level security;
drop policy if exists "contract_templates_select" on public.contract_templates;
create policy "contract_templates_select" on public.contract_templates
  for select using (public.is_admin());
drop policy if exists "contract_templates_admin_write" on public.contract_templates;
create policy "contract_templates_admin_write" on public.contract_templates
  for all using (public.is_admin()) with check (public.is_admin());

-- -----------------------------------------------------------------------------
-- 2. Kolom distribusi + persetujuan + tanda tangan pada kontrak per karyawan
-- -----------------------------------------------------------------------------
alter table public.employee_contracts
  add column if not exists template_id        varchar(128),
  add column if not exists template_title     varchar(160) not null default '',
  add column if not exists contract_type      varchar(10) not null default 'PKWT',
  add column if not exists assigned_at        timestamptz,
  add column if not exists assigned_by        varchar(120) not null default '',
  add column if not exists signature_data_url text not null default '',
  add column if not exists consent_at         timestamptz,
  add column if not exists signed_at          timestamptz;

do $$
begin
  if not exists (
    select 1 from pg_constraint
     where conrelid = 'public.employee_contracts'::regclass
       and conname = 'chk_contract_signature_size'
  ) then
    alter table public.employee_contracts
      add constraint chk_contract_signature_size
      check (char_length(signature_data_url) <= 700000);
  end if;
end $$;

do $$
begin
  if not exists (
    select 1 from pg_constraint
     where conrelid = 'public.employee_contracts'::regclass
       and conname = 'employee_contracts_contract_type_check'
  ) then
    alter table public.employee_contracts
      add constraint employee_contracts_contract_type_check
      check (contract_type in ('PKWT', 'PKO', 'PKWTT'));
  end if;
end $$;

-- Komentar skema untuk dokumentasi PostgREST / dashboard.
comment on column public.employee_contracts.signature_data_url is
  'Coretan tanda tangan karyawan (PNG Data URL, maksimal 700.000 karakter).';
comment on column public.employee_contracts.consent_at is
  'Waktu karyawan menekan "Saya Sudah Membaca dan Setuju" saat menandatangani.';
comment on column public.employee_contracts.signed_at is
  'Waktu tanda tangan coretan disimpan.';

-- -----------------------------------------------------------------------------
-- 3. RPC tanda tangan mandiri: hanya boleh mengubah kontrak milik sendiri.
--    Dilindungi SECURITY DEFINER, karena karyawan tidak punya hak UPDATE
--    langsung pada tabel employee_contracts / employees.
-- -----------------------------------------------------------------------------
create or replace function public.submit_my_contract_signature(
  p_signature_data text
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid text := auth.uid()::text;
  v_sig text := coalesce(p_signature_data, '');
begin
  if v_uid is null then
    raise exception 'Sesi login tidak aktif.';
  end if;
  if not public.is_verified_user() then
    raise exception 'Verifikasi email akun Anda terlebih dahulu.';
  end if;
  if v_sig not like 'data:image/png;base64,%' then
    raise exception 'Tanda tangan tidak valid.';
  end if;
  if char_length(v_sig) > 700000 then
    raise exception 'Ukuran tanda tangan terlalu besar.';
  end if;

  update public.employee_contracts
     set signature_data_url = v_sig,
         consent_at = now(),
         signed_at = now(),
         updated_at = now()
   where employee_uid = v_uid;

  if not found then
    raise exception 'Dokumen kontrak belum ditetapkan HRD.';
  end if;

  update public.employees
     set contract_signed = true,
         contract_signed_at = now(),
         updated_at = now()
   where uid = v_uid
     and is_active = true;

  if not found then
    raise exception 'Akun karyawan tidak ditemukan atau sudah nonaktif.';
  end if;

  return true;
end;
$$;

revoke all on function public.submit_my_contract_signature(text) from public;
grant execute on function public.submit_my_contract_signature(text) to authenticated;

-- -----------------------------------------------------------------------------
-- 4. Realtime + reload PostgREST
-- -----------------------------------------------------------------------------
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
     where pubname = 'supabase_realtime'
       and schemaname = 'public'
       and tablename = 'contract_templates'
  ) then
    alter publication supabase_realtime add table public.contract_templates;
  end if;
end $$;

notify pgrst, 'reload schema';

commit;


-- =============================================================================
-- SELESAI: 16-contract-templates-and-signatures.sql
-- =============================================================================


-- =============================================================================
-- MULAI: 17-employee-inventory.sql
-- =============================================================================

-- =============================================================================
-- 17-employee-inventory.sql — INVENTARIS BARANG YANG DIPEGANG KARYAWAN
-- =============================================================================
-- Fitur:
--   * Master jenis barang (seragam, ID card, perangkat, kunci, dll) yang bisa
--     ditambah/diubah HRD tanpa mengubah kode.
--   * Penugasan barang ke karyawan: jumlah, tanggal serah, kondisi, status.
--   * Snapshot barang pada pengajuan Exit Clearance (`asset_checklist`) supaya
--     HRD tahu apa yang harus dikembalikan saat proses keluar.
--
-- Aman dijalankan berulang (IF NOT EXISTS / DROP POLICY IF EXISTS).
-- Jalankan di SQL Editor proyek DEMO, atau:
--   npx supabase db push
-- =============================================================================

BEGIN;

-- -----------------------------------------------------------------------------
-- 1. Master jenis barang inventaris
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.inventory_items (
    id              VARCHAR(64) PRIMARY KEY,
    name            VARCHAR(120) NOT NULL,
    category        VARCHAR(40) NOT NULL DEFAULT 'Lainnya',
    unit            VARCHAR(20) NOT NULL DEFAULT 'pcs',
    requires_return BOOLEAN NOT NULL DEFAULT TRUE,
    is_active       BOOLEAN NOT NULL DEFAULT TRUE,
    notes           VARCHAR(300) NOT NULL DEFAULT '',
    created_by      VARCHAR(120) NOT NULL DEFAULT '',
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- -----------------------------------------------------------------------------
-- 2. Barang yang dipegang karyawan
--    item_name/category/unit/requires_return disalin dari master saat serah
--    terima agar riwayat tetap utuh bila master diubah atau dihapus.
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.employee_inventory (
    id              VARCHAR(64) PRIMARY KEY,
    employee_uid    VARCHAR(128) NOT NULL REFERENCES public.employees(uid) ON DELETE CASCADE,
    item_id         VARCHAR(64) REFERENCES public.inventory_items(id) ON DELETE SET NULL,
    item_name       VARCHAR(120) NOT NULL,
    category        VARCHAR(40) NOT NULL DEFAULT 'Lainnya',
    unit            VARCHAR(20) NOT NULL DEFAULT 'pcs',
    requires_return BOOLEAN NOT NULL DEFAULT TRUE,
    quantity        INTEGER NOT NULL DEFAULT 1 CHECK (quantity BETWEEN 1 AND 999),
    issued_date     DATE NOT NULL DEFAULT CURRENT_DATE,
    condition       VARCHAR(20) NOT NULL DEFAULT 'Baik'
                    CHECK (condition IN ('Baik', 'Rusak Ringan', 'Rusak Berat')),
    status          VARCHAR(20) NOT NULL DEFAULT 'Dipegang'
                    CHECK (status IN ('Dipegang', 'Dikembalikan', 'Hilang', 'Rusak')),
    returned_at     TIMESTAMPTZ,
    notes           VARCHAR(300) NOT NULL DEFAULT '',
    recorded_by     VARCHAR(120) NOT NULL DEFAULT '',
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_employee_inventory_employee
    ON public.employee_inventory (employee_uid, status);
CREATE INDEX IF NOT EXISTS idx_employee_inventory_item
    ON public.employee_inventory (item_id);

-- -----------------------------------------------------------------------------
-- 3. Snapshot barang pada pengajuan Exit Clearance
--    Contoh isi: [{"inventoryId":"inv_...","itemName":"Seragam","quantity":2,
--    "requiresReturn":true,"status":"Dipegang",...}]
-- -----------------------------------------------------------------------------
ALTER TABLE public.exit_clearance_requests
    ADD COLUMN IF NOT EXISTS asset_checklist JSONB NOT NULL DEFAULT '[]'::jsonb;

-- -----------------------------------------------------------------------------
-- 4. Hak akses (RLS)
-- -----------------------------------------------------------------------------
ALTER TABLE public.inventory_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.employee_inventory ENABLE ROW LEVEL SECURITY;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.inventory_items TO anon, authenticated, service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.employee_inventory TO anon, authenticated, service_role;

DROP POLICY IF EXISTS "inventory_items_select" ON public.inventory_items;
CREATE POLICY "inventory_items_select" ON public.inventory_items FOR SELECT USING (
    public.is_admin() OR public.is_active_employee()
);

DROP POLICY IF EXISTS "inventory_items_insert" ON public.inventory_items;
CREATE POLICY "inventory_items_insert" ON public.inventory_items FOR INSERT WITH CHECK (
    public.is_admin()
);

DROP POLICY IF EXISTS "inventory_items_update" ON public.inventory_items;
CREATE POLICY "inventory_items_update" ON public.inventory_items FOR UPDATE USING (
    public.is_admin()
) WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS "inventory_items_delete" ON public.inventory_items;
CREATE POLICY "inventory_items_delete" ON public.inventory_items FOR DELETE USING (
    public.is_admin()
);

DROP POLICY IF EXISTS "employee_inventory_select" ON public.employee_inventory;
CREATE POLICY "employee_inventory_select" ON public.employee_inventory FOR SELECT USING (
    public.is_admin()
    OR (public.is_active_employee() AND employee_uid = auth.uid()::text)
    OR public.is_supervisor_of(employee_uid)
);

DROP POLICY IF EXISTS "employee_inventory_insert" ON public.employee_inventory;
CREATE POLICY "employee_inventory_insert" ON public.employee_inventory FOR INSERT WITH CHECK (
    public.is_admin()
);

DROP POLICY IF EXISTS "employee_inventory_update" ON public.employee_inventory;
CREATE POLICY "employee_inventory_update" ON public.employee_inventory FOR UPDATE USING (
    public.is_admin()
) WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS "employee_inventory_delete" ON public.employee_inventory;
CREATE POLICY "employee_inventory_delete" ON public.employee_inventory FOR DELETE USING (
    public.is_admin()
);

-- -----------------------------------------------------------------------------
-- 5. Trigger updated_at
-- -----------------------------------------------------------------------------
DROP TRIGGER IF EXISTS trg_inventory_items_updated_at ON public.inventory_items;
CREATE TRIGGER trg_inventory_items_updated_at
    BEFORE UPDATE ON public.inventory_items
    FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_employee_inventory_updated_at ON public.employee_inventory;
CREATE TRIGGER trg_employee_inventory_updated_at
    BEFORE UPDATE ON public.employee_inventory
    FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- -----------------------------------------------------------------------------
-- 6. Realtime (perubahan barang langsung terlihat di sesi lain)
-- -----------------------------------------------------------------------------
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_publication_tables
        WHERE pubname = 'supabase_realtime'
          AND schemaname = 'public'
          AND tablename = 'inventory_items'
    ) THEN
        ALTER PUBLICATION supabase_realtime ADD TABLE public.inventory_items;
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_publication_tables
        WHERE pubname = 'supabase_realtime'
          AND schemaname = 'public'
          AND tablename = 'employee_inventory'
    ) THEN
        ALTER PUBLICATION supabase_realtime ADD TABLE public.employee_inventory;
    END IF;
END $$;

-- Verifikasi cepat.
SELECT
    to_regclass('public.inventory_items')    AS tabel_master,
    to_regclass('public.employee_inventory') AS tabel_penugasan,
    (SELECT count(*) FROM information_schema.columns
      WHERE table_schema = 'public'
        AND table_name = 'exit_clearance_requests'
        AND column_name = 'asset_checklist')  AS kolom_asset_checklist;

COMMIT;


-- =============================================================================
-- SELESAI: 17-employee-inventory.sql
-- =============================================================================


-- =============================================================================
-- MULAI: 09-push-cron.sql
-- =============================================================================

-- =============================================================================
-- CRON: PANGGIL EDGE FUNCTION send-push SETIAP MENIT (FASE 2)
--
-- Ini TEMPLATE operasional, bukan bagian seed. Jalankan sekali setelah:
--   1. supabase/08-push-outbox.sql, 10-schedule-events.sql, dan 11-push-hardening.sql diterapkan
--   2. Edge Function send-push sudah di-deploy
--   3. extension pg_cron dan pg_net aktif (Supabase Dashboard → Database →
--      Extensions)
--
-- Buat dua secret di Vault (SQL Editor, ganti nilainya):
--   SELECT vault.create_secret(
--     'https://<project-ref>.supabase.co/functions/v1/send-push',
--     'push_function_url'
--   );
--   SELECT vault.create_secret('<random-panjang>', 'push_cron_secret');
--
-- Nilai `push_cron_secret` harus SAMA dengan Supabase secret PUSH_CRON_SECRET.
-- Command cron membaca Vault saat eksekusi, jadi secret tidak tersimpan di
-- cron.job.command.
-- =============================================================================

DO $$
BEGIN
  IF to_regclass('vault.decrypted_secrets') IS NULL THEN
    RAISE NOTICE 'Vault tidak tersedia; buat secret lewat Dashboard.';
    RETURN;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron')
     OR NOT EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_net') THEN
    RAISE NOTICE 'Aktifkan extension pg_cron dan pg_net terlebih dahulu.';
    RETURN;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM vault.decrypted_secrets WHERE name = 'push_function_url'
  ) OR NOT EXISTS (
    SELECT 1 FROM vault.decrypted_secrets WHERE name = 'push_cron_secret'
  ) THEN
    RAISE NOTICE 'Buat vault secret push_function_url dan push_cron_secret terlebih dahulu.';
    RETURN;
  END IF;

  IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'send-push-every-minute') THEN
    PERFORM cron.unschedule('send-push-every-minute');
  END IF;

  PERFORM cron.schedule(
    'send-push-every-minute',
    '* * * * *',
    $job$
    SELECT net.http_post(
      url := (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'push_function_url'),
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'x-push-secret', (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'push_cron_secret')
      ),
      body := '{}'::jsonb
    );
    $job$
  );

  -- Pengingat H-1: 12:00 UTC = 19:00 WIB. Fungsi dibuat oleh
  -- supabase/10-schedule-events.sql; jalankan ulang 09 setelah 10.
  IF to_regprocedure('public.enqueue_schedule_reminders()') IS NOT NULL THEN
    IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'schedule-reminders-daily') THEN
      PERFORM cron.unschedule('schedule-reminders-daily');
    END IF;

    PERFORM cron.schedule(
      'schedule-reminders-daily',
      '0 12 * * *',
      $job$SELECT public.enqueue_schedule_reminders();$job$
    );
  ELSE
    RAISE NOTICE 'Fungsi enqueue_schedule_reminders belum ada; jalankan 10-schedule-events.sql lalu ulangi 09.';
  END IF;
END;
$$;


-- =============================================================================
-- SELESAI: 09-push-cron.sql
-- =============================================================================

-- =============================================================================
-- RELOAD SKEMA POSTGREST
-- =============================================================================
notify pgrst, 'reload schema';

-- =============================================================================
-- VERIFIKASI (opsional — jalankan terpisah setelah migrasi)
-- =============================================================================
-- select 'contract_templates' as obj, to_regclass('public.contract_templates') is not null as ada
-- union all select 'inventory_items', to_regclass('public.inventory_items') is not null
-- union all select 'employee_inventory', to_regclass('public.employee_inventory') is not null
-- union all select 'payroll_payouts', to_regclass('public.payroll_payouts') is not null
-- union all select 'payroll_payout_audit', to_regclass('public.payroll_payout_audit') is not null
-- union all select 'push_subscriptions', to_regclass('public.push_subscriptions') is not null
-- union all select 'notification_outbox', to_regclass('public.notification_outbox') is not null
-- union all select 'push_settings', to_regclass('public.push_settings') is not null
-- union all select 'push_clicks', to_regclass('public.push_clicks') is not null
-- union all select 'invoice_settings.period_extras',
--   exists (select 1 from information_schema.columns where table_name='invoice_settings' and column_name='period_extras')
-- union all select 'employee_contracts.signature_data_url',
--   exists (select 1 from information_schema.columns where table_name='employee_contracts' and column_name='signature_data_url');
