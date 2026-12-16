/**
 * Template Supabase Edge Function: `monitoring-cron`
 * Salin ke: supabase/functions/monitoring-cron/index.ts
 * Tambahkan ke supabase/config.toml:
 *   [functions.monitoring-cron]
 *   verify_jwt = false
 *
 * Set secret di Supabase Dashboard -> Edge Functions -> Secrets:
 *   MONITORING_CRON_SECRET = <random 32+ chars>
 *   TELEGRAM_BOT_TOKEN     = <opsional, untuk laporan HRD & alert base64>
 *   TELEGRAM_CHAT_ID       = <opsional>
 *
 * Dipanggil oleh GitHub Actions harian (atau setiap pagi 09:30 WIB):
 *   POST https://iabolqijqtqnzcvcwzlt.supabase.co/functions/v1/monitoring-cron
 *   Header: x-cron-secret: <MONITORING_CRON_SECRET>
 */
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

Deno.serve(async (req) => {
  if (req.method !== 'POST') {
    return new Response(JSON.stringify({ error: 'Method not allowed' }), {
      status: 405,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  const expectedSecret = (Deno.env.get('MONITORING_CRON_SECRET') ?? '').trim();
  const providedSecret = (req.headers.get('x-cron-secret') ?? '').trim();
  if (!expectedSecret || providedSecret !== expectedSecret) {
    return new Response(JSON.stringify({ error: 'Unauthorized' }), {
      status: 401,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
  const admin = createClient(supabaseUrl, serviceKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  const body = (await req.json().catch(() => ({}))) as {
    keepDays?: number;
    notifyTelegram?: boolean;
  };
  const keepDays = typeof body.keepDays === 'number' ? body.keepDays : 7;

  const { data, error } = await admin.rpc('run_monitoring_maintenance', {
    p_keep_days: keepDays,
  });

  if (error) {
    console.error('run_monitoring_maintenance error:', error.message);
    return new Response(JSON.stringify({ error: error.message }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  const tgToken = (Deno.env.get('TELEGRAM_BOT_TOKEN') ?? '').trim();
  const tgChatId = (Deno.env.get('TELEGRAM_CHAT_ID') ?? '').trim();
  const summary = data as {
    date_wib: string;
    db_size_mb: number;
    app_events_size_mb: number;
    base64_fallback?: { total: number; attendance_records: number; employee_documents: number };
    attendance_today?: {
      scheduled_required: number;
      clocked_in: number;
      missing_count: number;
      missing_sample: Array<{ nik: string; name: string; shift: string }>;
    };
  };

  if (body.notifyTelegram !== false && tgToken && tgChatId) {
    const att = summary.attendance_today;
    const b64Total = summary.base64_fallback?.total ?? 0;
    const lines = [
      `[LAPORAN PAGI & AUDIT DB SBUM] (${summary.date_wib})`,
      `DB Postgres: ${summary.db_size_mb} MB / 500 MB (app_events: ${summary.app_events_size_mb} MB)`,
      `Audit Fallback Base64: ${b64Total} baris${b64Total > 0 ? ' [PERHATIAN: CEK WORKER R2!]' : ' (bersih)'}`,
    ];
    if (att) {
      lines.push(
        `Presensi Hari Ini: ${att.clocked_in}/${att.scheduled_required} wajib absen masuk (${att.missing_count} belum masuk)`
      );
      if (att.missing_count > 0 && Array.isArray(att.missing_sample)) {
        const top = att.missing_sample
          .slice(0, 12)
          .map((m) => `  - ${m.nik} ${m.name} (${m.shift})`)
          .join('\n');
        lines.push('Belum presensi:', top);
        if (att.missing_count > 12) {
          lines.push(`  ...dan ${att.missing_count - 12} lainnya`);
        }
      }
    }
    await fetch(`https://api.telegram.org/bot${tgToken}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: tgChatId,
        text: lines.join('\n'),
        disable_web_page_preview: true,
      }),
    }).catch((e) => console.warn('Telegram send failed:', e));
  }

  return new Response(JSON.stringify({ ok: true, maintenance: data }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
});
