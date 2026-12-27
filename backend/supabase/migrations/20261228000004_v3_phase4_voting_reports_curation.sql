-- NotaCerta v3 Phase 4 — Voting, Manual Price Reports, Nearby Stores & Catalog Merge Suggestions
-- Adds vote_price_observation (anti self-vote + rate-limit + TTL extension / auto-expire),
-- suggest_catalog_merge, get_nearby_stores, and private.count_user_manual_reports.

-- =============================================================================
-- 1. vote_price_observation (Waze-style freshness & accuracy votes)
-- =============================================================================
create or replace function public.vote_price_observation(
  p_observation_id bigint,
  p_vote_type text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_contributor uuid;
  v_recent_votes integer;
  v_source text;
  v_status text;
  v_created_at timestamptz;
  v_expires_at timestamptz;
  v_confirm_count integer;
  v_reject_count integer;
  v_ended_count integer;
  v_wrong_price_count integer;
begin
  if v_uid is null then
    raise exception 'UNAUTHORIZED';
  end if;

  if p_vote_type not in ('still_valid', 'ended', 'wrong_price') then
    raise exception 'INVALID_VOTE_TYPE';
  end if;

  select po.source, po.status, po.created_at, po.expires_at
  into v_source, v_status, v_created_at, v_expires_at
  from public.price_observations po
  where po.id = p_observation_id;

  if not found then
    raise exception 'OBSERVATION_NOT_FOUND';
  end if;

  -- Prevent voting on own manual report / observation
  select a.contributor_user_id
  into v_contributor
  from private.price_observation_audit a
  where a.observation_id = p_observation_id;

  if v_contributor is not null and v_contributor = v_uid then
    raise exception 'SELF_VOTE_NOT_ALLOWED';
  end if;

  -- Basic hourly rate-limit (60 votes/hour)
  select count(*)::integer
  into v_recent_votes
  from public.price_observation_votes v
  where v.user_id = v_uid
    and v.created_at >= now() - interval '1 hour';

  if v_recent_votes >= 60 then
    raise exception 'RATE_LIMIT_EXCEEDED';
  end if;

  insert into public.price_observation_votes (observation_id, user_id, vote_type, created_at)
  values (p_observation_id, v_uid, p_vote_type, now())
  on conflict (observation_id, user_id) do update set
    vote_type = excluded.vote_type,
    created_at = now();

  select
    count(*) filter (where vote_type = 'still_valid')::integer,
    count(*) filter (where vote_type in ('ended', 'wrong_price'))::integer,
    count(*) filter (where vote_type = 'ended')::integer,
    count(*) filter (where vote_type = 'wrong_price')::integer
  into v_confirm_count, v_reject_count, v_ended_count, v_wrong_price_count
  from public.price_observation_votes
  where observation_id = p_observation_id;

  if p_vote_type = 'still_valid' and v_status = 'active' then
    if v_source = 'community_report' then
      v_expires_at := least(
        v_created_at + interval '7 days',
        greatest(v_expires_at, now()) + interval '48 hours'
      );
    else
      v_expires_at := greatest(v_expires_at, now() + interval '48 hours');
    end if;
  end if;

  if v_reject_count >= 2 and v_reject_count > v_confirm_count then
    v_status := case
      when v_wrong_price_count >= v_ended_count then 'rejected'
      else 'expired'
    end;
  end if;

  update public.price_observations
  set
    confirm_count = v_confirm_count,
    reject_count = v_reject_count,
    expires_at = v_expires_at,
    status = v_status
  where id = p_observation_id;

  return jsonb_build_object(
    'observationId', p_observation_id,
    'status', v_status,
    'confirmCount', v_confirm_count,
    'rejectCount', v_reject_count,
    'expiresAt', v_expires_at
  );
end;
$$;

revoke all on function public.vote_price_observation(bigint, text) from public, anon;
grant execute on function public.vote_price_observation(bigint, text) to authenticated;

-- =============================================================================
-- 2. suggest_catalog_merge
-- =============================================================================
create or replace function public.suggest_catalog_merge(
  p_entity_type text,
  p_source_key text,
  p_target_key text default null,
  p_reason text default ''
)
returns bigint
language plpgsql
security definer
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
-- 3. get_nearby_stores (for /report-price Step 1)
-- =============================================================================
create or replace function public.get_nearby_stores(
  p_lat double precision default null,
  p_lng double precision default null,
  p_radius_km integer default 10,
  p_search text default null,
  p_limit integer default 15
)
returns jsonb
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  v_user_point extensions.geography := null;
  v_radius_m double precision := greatest(1, least(coalesce(p_radius_km, 10), 50)) * 1000.0;
  v_search text := nullif(btrim(coalesce(p_search, '')), '');
  v_limit integer := greatest(1, least(coalesce(p_limit, 15), 40));
  v_has_in_radius boolean := false;
  v_result jsonb;
begin
  if p_lat is not null and p_lng is not null then
    v_user_point := extensions.ST_SetSRID(extensions.ST_MakePoint(p_lng, p_lat), 4326)::extensions.geography;
    if v_search is null then
      select exists (
        select 1
        from public.community_stores cs
        where cs.location is not null
          and extensions.ST_DWithin(cs.location, v_user_point, v_radius_m)
      ) into v_has_in_radius;
    end if;
  end if;

  with ranked as (
    select
      cs.id,
      cs.cnpj,
      cs.display_name,
      cs.neighborhood,
      cs.city,
      cs.uf,
      case
        when v_user_point is not null and cs.location is not null
          then round((extensions.ST_Distance(cs.location, v_user_point) / 1000.0)::numeric, 2)::double precision
        else null
      end as distance_km,
      exists (
        select 1
        from public.user_favorite_stores ufs
        where ufs.user_id = (select auth.uid())
          and ufs.community_store_id = cs.id
      ) as is_favorite_store
    from public.community_stores cs
    where (
      v_search is not null
      and (
        cs.display_name ilike '%' || v_search || '%'
        or cs.legal_name ilike '%' || v_search || '%'
        or cs.city ilike '%' || v_search || '%'
        or cs.neighborhood ilike '%' || v_search || '%'
        or cs.cnpj ilike '%' || v_search || '%'
      )
    ) or (
      v_search is null
      and (
        not v_has_in_radius
        or (cs.location is not null and extensions.ST_DWithin(cs.location, v_user_point, v_radius_m))
      )
    )
    order by distance_km asc nulls last, is_favorite_store desc, cs.display_name asc
    limit v_limit
  )
  select coalesce(jsonb_agg(
    jsonb_build_object(
      'id', r.id,
      'cnpj', r.cnpj,
      'displayName', r.display_name,
      'neighborhood', r.neighborhood,
      'city', r.city,
      'uf', r.uf,
      'distanceKm', r.distance_km,
      'isFavoriteStore', r.is_favorite_store
    )
  ), '[]'::jsonb)
  into v_result
  from ranked r;

  return v_result;
end;
$$;

revoke all on function public.get_nearby_stores(double precision, double precision, integer, text, integer)
  from public, anon;
grant execute on function public.get_nearby_stores(double precision, double precision, integer, text, integer)
  to authenticated;

-- =============================================================================
-- 4. Private rate-limit helper for manual reports (service_role only)
-- =============================================================================
create or replace function private.count_user_manual_reports(
  p_user_id uuid,
  p_window_hours integer
)
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select count(*)::integer
  from private.price_observation_audit a
  where a.contributor_user_id = p_user_id
    and a.source = 'community_report'
    and a.created_at >= now() - make_interval(hours => greatest(1, coalesce(p_window_hours, 1)));
$$;

revoke all on function private.count_user_manual_reports(uuid, integer)
  from public, anon, authenticated;
grant execute on function private.count_user_manual_reports(uuid, integer)
  to service_role;
