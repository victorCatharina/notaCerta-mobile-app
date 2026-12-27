-- NotaCerta v3 Phase 5 — Hardening, Least-Privilege, FK Indexes & Operational Views
-- 1. Switches public.suggest_catalog_merge from SECURITY DEFINER to SECURITY INVOKER
--    (authenticated already has SELECT on catalog tables and RLS-protected INSERT on suggestions).
-- 2. Adds covering partial indexes for the 3 private schema foreign keys flagged by Supabase advisors.
-- 3. Adds private operational views for normalization quality & community health monitoring.

-- =============================================================================
-- 1. Least-privilege RPC: public.suggest_catalog_merge -> SECURITY INVOKER
-- =============================================================================
create or replace function public.suggest_catalog_merge(
  p_entity_type text,
  p_source_key text,
  p_target_key text default null,
  p_reason text default ''
)
returns bigint
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_source_id bigint;
  v_target_id bigint := null;
  v_clean_reason text := left(btrim(coalesce(p_reason, '')), 500);
  v_new_id bigint;
begin
  if v_uid is null then
    raise exception 'UNAUTHORIZED';
  end if;

  if p_entity_type not in ('canonical', 'variant') then
    raise exception 'INVALID_ENTITY_TYPE';
  end if;

  if p_entity_type = 'canonical' then
    select id into v_source_id from public.canonical_products where canonical_key = btrim(p_source_key);
    if nullif(btrim(coalesce(p_target_key, '')), '') is not null then
      select id into v_target_id from public.canonical_products where canonical_key = btrim(p_target_key);
    end if;
  else
    select id into v_source_id from public.product_variants where variant_key = btrim(p_source_key);
    if nullif(btrim(coalesce(p_target_key, '')), '') is not null then
      select id into v_target_id from public.product_variants where variant_key = btrim(p_target_key);
    end if;
  end if;

  if v_source_id is null then
    raise exception 'SOURCE_PRODUCT_NOT_FOUND';
  end if;

  insert into public.catalog_merge_suggestions (
    reported_by_user_id,
    entity_type,
    source_id,
    target_id,
    reason,
    status
  )
  values (
    v_uid,
    p_entity_type,
    v_source_id,
    v_target_id,
    case when v_clean_reason = '' then 'Possível duplicidade ou erro de normalização' else v_clean_reason end,
    'open'
  )
  returning id into v_new_id;

  return v_new_id;
end;
$$;

revoke all on function public.suggest_catalog_merge(text, text, text, text) from public, anon;
grant execute on function public.suggest_catalog_merge(text, text, text, text) to authenticated;

-- =============================================================================
-- 2. Covering partial indexes for private schema foreign keys
-- =============================================================================
create index if not exists ingested_receipt_hashes_store_id_idx
  on private.ingested_receipt_hashes (community_store_id)
  where community_store_id is not null;

create index if not exists product_catalog_cache_canonical_product_id_idx
  on private.product_catalog_cache (canonical_product_id)
  where canonical_product_id is not null;

create index if not exists product_catalog_cache_product_variant_id_idx
  on private.product_catalog_cache (product_variant_id)
  where product_variant_id is not null;

-- =============================================================================
-- 3. Private operational views (inaccessible via PostgREST Data API)
-- =============================================================================
create or replace view private.v_normalization_quality_daily as
select
  date_trunc('day', created_at) as day,
  count(*)::integer as total_extractions,
  coalesce(sum(total_items), 0)::bigint as total_items,
  coalesce(sum(gtin_cache_hits), 0)::bigint as gtin_cache_hits,
  coalesce(sum(catalog_cache_hits), 0)::bigint as catalog_cache_hits,
  coalesce(sum(ai_items_sent), 0)::bigint as ai_items_sent,
  coalesce(sum(trgm_candidates_used), 0)::bigint as trgm_candidates_used,
  case
    when coalesce(sum(total_items), 0) > 0
      then round(
        (
          (coalesce(sum(gtin_cache_hits), 0) + coalesce(sum(catalog_cache_hits), 0))::numeric
          / sum(total_items)::numeric
        ) * 100,
        2
      )
    else 0
  end as zero_ai_rate_pct
from private.ai_usage_logs
where status = 'success'
group by 1
order by 1 desc;

create or replace view private.v_community_health_daily as
select
  date_trunc('day', created_at) as day,
  source,
  count(*)::bigint as total_observations,
  count(*) filter (where status = 'active')::bigint as active_count,
  count(*) filter (where status = 'expired')::bigint as expired_count,
  count(*) filter (where status = 'rejected')::bigint as rejected_count,
  count(*) filter (where is_promo)::bigint as promo_count,
  round(coalesce(avg(confirm_count), 0)::numeric, 2) as avg_confirm_count,
  round(coalesce(avg(reject_count), 0)::numeric, 2) as avg_reject_count
from public.price_observations
group by 1, 2
order by 1 desc, 2 asc;
