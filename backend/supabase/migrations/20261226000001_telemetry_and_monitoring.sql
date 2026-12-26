-- NotaCerta v2 — Telemetry & Monitoring Migration
-- Extends private.ai_usage_logs for full extraction observability,
-- adds insert-only public.client_telemetry_events (RLS-protected),
-- and creates private operational health views (not exposed via Data API).

-- =============================================================================
-- 1. Additive observability columns on private.ai_usage_logs
-- =============================================================================
alter table private.ai_usage_logs
  add column if not exists request_id text,
  add column if not exists uf text,
  add column if not exists model text,
  add column if not exists cache_hit boolean not null default false,
  add column if not exists client_html_used boolean not null default false,
  add column if not exists has_total_mismatch boolean not null default false,
  add column if not exists status text not null default 'success'
    check (status in ('success', 'error')),
  add column if not exists error_code text,
  add column if not exists stage_timings jsonb;

create index if not exists ai_usage_logs_status_created_idx
  on private.ai_usage_logs (created_at desc, status);

create index if not exists ai_usage_logs_errors_partial_idx
  on private.ai_usage_logs (created_at desc, error_code)
  where status = 'error';

create index if not exists ai_usage_logs_request_id_idx
  on private.ai_usage_logs (request_id)
  where request_id is not null;

-- =============================================================================
-- 2. Insert-only client telemetry events (authenticated users only via RLS)
-- =============================================================================
create table if not exists public.client_telemetry_events (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  event_name text not null,
  severity text not null default 'info'
    check (severity in ('debug', 'info', 'warn', 'error', 'fatal')),
  area text not null,
  request_id text,
  error_code text,
  message text,
  platform text not null,
  app_version text not null,
  runtime text not null default 'unknown',
  metadata jsonb not null default '{}'::jsonb,
  occurred_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);

create index if not exists client_telemetry_events_occurred_idx
  on public.client_telemetry_events (occurred_at desc);

create index if not exists client_telemetry_events_errors_idx
  on public.client_telemetry_events (occurred_at desc, area, error_code)
  where severity in ('error', 'fatal');

create index if not exists client_telemetry_events_user_idx
  on public.client_telemetry_events (user_id, occurred_at desc);

revoke all on table public.client_telemetry_events from anon, authenticated;
grant insert on table public.client_telemetry_events to authenticated;
grant usage, select on sequence public.client_telemetry_events_id_seq to authenticated;

alter table public.client_telemetry_events enable row level security;

create policy "client_telemetry_insert_own" on public.client_telemetry_events
  for insert to authenticated
  with check ((select auth.uid()) = user_id);

-- =============================================================================
-- 3. Private operational views (inaccessible via PostgREST Data API)
-- =============================================================================
create or replace view private.v_extraction_health_daily as
select
  date_trunc('day', created_at) as day,
  coalesce(uf, 'unknown') as uf,
  count(*) as total_requests,
  count(*) filter (where status = 'success') as success_count,
  count(*) filter (where status = 'error') as error_count,
  count(*) filter (where cache_hit) as cache_hit_count,
  count(*) filter (where extraction_mode = 'ai_fallback') as ai_fallback_count,
  count(*) filter (where error_code = 'SEFAZ_CAPTCHA_REQUIRED') as captcha_error_count,
  count(*) filter (where error_code = 'SEFAZ_BLOCKED') as blocked_error_count,
  count(*) filter (where client_html_used) as client_html_count,
  count(*) filter (where has_total_mismatch) as total_mismatch_count,
  percentile_cont(0.5) within group (order by latency_ms) as latency_p50_ms,
  percentile_cont(0.95) within group (order by latency_ms) as latency_p95_ms,
  coalesce(sum(input_tokens + output_tokens), 0) as total_tokens
from private.ai_usage_logs
group by 1, 2
order by 1 desc, 2 asc;

create or replace view private.v_client_errors_24h as
select
  area,
  event_name,
  coalesce(error_code, 'none') as error_code,
  platform,
  app_version,
  runtime,
  count(*) as event_count,
  count(distinct user_id) as affected_users,
  max(occurred_at) as last_seen_at
from public.client_telemetry_events
where occurred_at >= now() - interval '24 hours'
  and severity in ('warn', 'error', 'fatal')
group by 1, 2, 3, 4, 5, 6
order by event_count desc, last_seen_at desc;
