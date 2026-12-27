-- NotaCerta v3 Phase 3 — Geo Radar, 2-Level Price Comparison, Catalog & Receipt X-Ray RPCs
-- All RPCs are SECURITY INVOKER with fixed search_path, zero anon access,
-- progressive cold-start expansion (radius -> city -> state), and zero exposure
-- of user_id / receipt_id / access_key in community queries.

-- =============================================================================
-- 1. get_nearby_promotions
-- =============================================================================
create or replace function public.get_nearby_promotions(
  p_lat double precision default null,
  p_lng double precision default null,
  p_radius_km integer default 5,
  p_city text default null,
  p_uf text default null,
  p_category text default null,
  p_limit integer default 20,
  p_offset integer default 0
)
returns jsonb
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  v_user_point extensions.geography := null;
  v_radius_m double precision := greatest(1, least(coalesce(p_radius_km, 5), 50)) * 1000.0;
  v_city text := nullif(btrim(p_city), '');
  v_uf text := nullif(upper(btrim(p_uf)), '');
  v_category text := nullif(btrim(p_category), '');
  v_limit integer := greatest(1, least(coalesce(p_limit, 20), 100));
  v_offset integer := greatest(0, coalesce(p_offset, 0));
  v_scope text := 'state';
  v_radius_stores integer := 0;
  v_radius_promos integer := 0;
  v_city_promos integer := 0;
  v_result jsonb;
begin
  if p_lat is not null and p_lng is not null then
    v_user_point := extensions.ST_SetSRID(extensions.ST_MakePoint(p_lng, p_lat), 4326)::extensions.geography;
  end if;

  if v_user_point is not null then
    select
      count(distinct po.community_store_id)::integer,
      count(*)::integer
    into v_radius_stores, v_radius_promos
    from public.price_observations po
    inner join public.community_stores cs on cs.id = po.community_store_id
    inner join public.canonical_products cp on cp.id = po.canonical_product_id
    where po.status = 'active'
      and po.expires_at > now()
      and po.is_promo = true
      and cs.location is not null
      and extensions.ST_DWithin(cs.location, v_user_point, v_radius_m)
      and (v_category is null or cp.category = v_category);

    if v_radius_stores >= 2 or v_radius_promos >= 5 then
      v_scope := 'radius';
    else
      -- Infer city/UF from nearest geocoded store if not manually provided
      if v_city is null or v_uf is null then
        select
          coalesce(v_city, nullif(btrim(cs.city), '')),
          coalesce(v_uf, nullif(upper(btrim(cs.uf)), ''))
        into v_city, v_uf
        from public.community_stores cs
        where cs.location is not null
        order by cs.location <-> v_user_point
        limit 1;
      end if;
    end if;
  end if;

  if v_scope <> 'radius' and v_city is not null then
    select count(*)::integer
    into v_city_promos
    from public.price_observations po
    inner join public.community_stores cs on cs.id = po.community_store_id
    inner join public.canonical_products cp on cp.id = po.canonical_product_id
    where po.status = 'active'
      and po.expires_at > now()
      and po.is_promo = true
      and lower(btrim(cs.city)) = lower(v_city)
      and (v_uf is null or upper(btrim(cs.uf)) = v_uf)
      and (v_category is null or cp.category = v_category);

    if v_city_promos >= 1 then
      v_scope := 'city';
    end if;
  end if;

  with ranked as (
    select distinct on (
      po.community_store_id,
      coalesce(po.product_variant_id, -po.canonical_product_id),
      po.unit
    )
      po.id as observation_id,
      po.community_store_id,
      cs.display_name as store_name,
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
          and ufs.community_store_id = po.community_store_id
      ) as is_favorite_store,
      cp.canonical_key,
      cp.display_name as canonical_display_name,
      pv.variant_key,
      pv.display_name as variant_display_name,
      cp.category,
      po.unit_price,
      po.unit,
      po.promo_discount_pct,
      po.source,
      po.observed_at,
      po.expires_at,
      po.confirm_count,
      po.reject_count
    from public.price_observations po
    inner join public.community_stores cs on cs.id = po.community_store_id
    inner join public.canonical_products cp on cp.id = po.canonical_product_id
    left join public.product_variants pv on pv.id = po.product_variant_id
    where po.status = 'active'
      and po.expires_at > now()
      and po.is_promo = true
      and (v_category is null or cp.category = v_category)
      and (
        (v_scope = 'radius' and cs.location is not null and extensions.ST_DWithin(cs.location, v_user_point, v_radius_m))
        or (v_scope = 'city' and lower(btrim(cs.city)) = lower(v_city) and (v_uf is null or upper(btrim(cs.uf)) = v_uf))
        or (v_scope = 'state' and (v_uf is null or upper(btrim(cs.uf)) = v_uf or not exists (
          select 1
          from public.price_observations po2
          inner join public.community_stores cs2 on cs2.id = po2.community_store_id
          where po2.status = 'active'
            and po2.expires_at > now()
            and po2.is_promo = true
            and upper(btrim(cs2.uf)) = v_uf
        )))
      )
    order by
      po.community_store_id,
      coalesce(po.product_variant_id, -po.canonical_product_id),
      po.unit,
      po.observed_at desc,
      po.unit_price asc
  ),
  paged as (
    select *
    from ranked
    order by is_favorite_store desc, promo_discount_pct desc nulls last, observed_at desc
    limit v_limit offset v_offset
  )
  select coalesce(jsonb_agg(
    jsonb_build_object(
      'observationId', p.observation_id,
      'communityStoreId', p.community_store_id,
      'storeName', p.store_name,
      'neighborhood', p.neighborhood,
      'city', p.city,
      'uf', p.uf,
      'distanceKm', p.distance_km,
      'isFavoriteStore', p.is_favorite_store,
      'canonicalKey', p.canonical_key,
      'canonicalDisplayName', p.canonical_display_name,
      'variantKey', p.variant_key,
      'variantDisplayName', p.variant_display_name,
      'category', p.category,
      'unitPrice', p.unit_price,
      'unit', p.unit,
      'promoDiscountPct', p.promo_discount_pct,
      'source', p.source,
      'observedAt', p.observed_at,
      'expiresAt', p.expires_at,
      'confirmCount', p.confirm_count,
      'rejectCount', p.reject_count,
      'scopeApplied', v_scope
    )
  ), '[]'::jsonb)
  into v_result
  from paged p;

  return v_result;
end;
$$;

revoke all on function public.get_nearby_promotions(double precision, double precision, integer, text, text, text, integer, integer)
  from public, anon;
grant execute on function public.get_nearby_promotions(double precision, double precision, integer, text, text, text, integer, integer)
  to authenticated;

-- =============================================================================
-- 2. compare_community_prices (2-level canonical vs variant)
-- =============================================================================
create or replace function public.compare_community_prices(
  p_canonical_key text,
  p_variant_key text default null,
  p_level text default 'canonical',
  p_lat double precision default null,
  p_lng double precision default null,
  p_radius_km integer default 5,
  p_city text default null,
  p_uf text default null
)
returns jsonb
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  v_user_point extensions.geography := null;
  v_radius_m double precision := greatest(1, least(coalesce(p_radius_km, 5), 50)) * 1000.0;
  v_city text := nullif(btrim(p_city), '');
  v_uf text := nullif(upper(btrim(p_uf)), '');
  v_level text := case when p_level = 'variant' and nullif(btrim(p_variant_key), '') is not null then 'variant' else 'canonical' end;
  v_scope text := 'state';
  v_radius_stores integer := 0;
  v_city_offers integer := 0;
  v_min numeric;
  v_median numeric;
  v_max numeric;
  v_saving_pct numeric := 0;
  v_display_name text;
  v_category text;
  v_unit text;
  v_offers jsonb;
begin
  if p_lat is not null and p_lng is not null then
    v_user_point := extensions.ST_SetSRID(extensions.ST_MakePoint(p_lng, p_lat), 4326)::extensions.geography;
  end if;

  if v_user_point is not null then
    select count(distinct po.community_store_id)::integer
    into v_radius_stores
    from public.price_observations po
    inner join public.community_stores cs on cs.id = po.community_store_id
    inner join public.canonical_products cp on cp.id = po.canonical_product_id
    left join public.product_variants pv on pv.id = po.product_variant_id
    where po.status = 'active'
      and po.expires_at > now()
      and cs.location is not null
      and extensions.ST_DWithin(cs.location, v_user_point, v_radius_m)
      and cp.canonical_key = btrim(p_canonical_key)
      and (v_level = 'canonical' or pv.variant_key = btrim(p_variant_key));

    if v_radius_stores >= 2 then
      v_scope := 'radius';
    elsif v_city is null or v_uf is null then
      select
        coalesce(v_city, nullif(btrim(cs.city), '')),
        coalesce(v_uf, nullif(upper(btrim(cs.uf)), ''))
      into v_city, v_uf
      from public.community_stores cs
      where cs.location is not null
      order by cs.location <-> v_user_point
      limit 1;
    end if;
  end if;

  if v_scope <> 'radius' and v_city is not null then
    select count(*)::integer
    into v_city_offers
    from public.price_observations po
    inner join public.community_stores cs on cs.id = po.community_store_id
    inner join public.canonical_products cp on cp.id = po.canonical_product_id
    left join public.product_variants pv on pv.id = po.product_variant_id
    where po.status = 'active'
      and po.expires_at > now()
      and lower(btrim(cs.city)) = lower(v_city)
      and (v_uf is null or upper(btrim(cs.uf)) = v_uf)
      and cp.canonical_key = btrim(p_canonical_key)
      and (v_level = 'canonical' or pv.variant_key = btrim(p_variant_key));

    if v_city_offers >= 1 then
      v_scope := 'city';
    end if;
  end if;

  with latest_per_store as (
    select distinct on (po.community_store_id)
      po.id as observation_id,
      po.community_store_id,
      cs.display_name as store_name,
      case
        when v_user_point is not null and cs.location is not null
          then round((extensions.ST_Distance(cs.location, v_user_point) / 1000.0)::numeric, 2)::double precision
        else null
      end as distance_km,
      exists (
        select 1
        from public.user_favorite_stores ufs
        where ufs.user_id = (select auth.uid())
          and ufs.community_store_id = po.community_store_id
      ) as is_favorite_store,
      cp.display_name as canonical_display_name,
      cp.category,
      pv.variant_key,
      pv.display_name as variant_display_name,
      po.unit_price,
      po.unit,
      po.source,
      po.is_promo,
      po.promo_discount_pct,
      po.observed_at,
      po.expires_at,
      po.confirm_count,
      po.reject_count
    from public.price_observations po
    inner join public.community_stores cs on cs.id = po.community_store_id
    inner join public.canonical_products cp on cp.id = po.canonical_product_id
    left join public.product_variants pv on pv.id = po.product_variant_id
    where po.status = 'active'
      and po.expires_at > now()
      and cp.canonical_key = btrim(p_canonical_key)
      and (v_level = 'canonical' or pv.variant_key = btrim(p_variant_key))
      and (
        (v_scope = 'radius' and cs.location is not null and extensions.ST_DWithin(cs.location, v_user_point, v_radius_m))
        or (v_scope = 'city' and lower(btrim(cs.city)) = lower(v_city) and (v_uf is null or upper(btrim(cs.uf)) = v_uf))
        or (v_scope = 'state')
      )
    order by po.community_store_id, po.observed_at desc, po.unit_price asc
  ),
  stats as (
    select
      min(unit_price) as min_price,
      round((percentile_cont(0.5) within group (order by unit_price))::numeric, 2) as median_price,
      max(unit_price) as max_price,
      (array_agg(case when v_level = 'variant' then coalesce(variant_display_name, canonical_display_name) else canonical_display_name end order by observed_at desc))[1] as disp_name,
      (array_agg(category order by observed_at desc))[1] as cat,
      (array_agg(unit order by observed_at desc))[1] as u
    from latest_per_store
  )
  select
    s.min_price,
    s.median_price,
    s.max_price,
    s.disp_name,
    s.cat,
    s.u,
    coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'observationId', o.observation_id,
          'communityStoreId', o.community_store_id,
          'storeName', o.store_name,
          'distanceKm', o.distance_km,
          'isFavoriteStore', o.is_favorite_store,
          'variantKey', o.variant_key,
          'variantDisplayName', o.variant_display_name,
          'unitPrice', o.unit_price,
          'unit', o.unit,
          'source', o.source,
          'isPromo', o.is_promo,
          'promoDiscountPct', o.promo_discount_pct,
          'observedAt', o.observed_at,
          'expiresAt', o.expires_at,
          'confirmCount', o.confirm_count,
          'rejectCount', o.reject_count,
          'diffFromBest', round((o.unit_price - s.min_price)::numeric, 2)
        )
        order by o.unit_price asc, o.is_favorite_store desc, o.observed_at desc
      )
      from latest_per_store o
    ), '[]'::jsonb)
  into v_min, v_median, v_max, v_display_name, v_category, v_unit, v_offers
  from stats s;

  if v_min is null then
    return null;
  end if;

  if v_max > 0 then
    v_saving_pct := round((((v_max - v_min) / v_max) * 100)::numeric, 2);
  end if;

  return jsonb_build_object(
    'level', v_level,
    'scopeApplied', v_scope,
    'canonicalKey', btrim(p_canonical_key),
    'variantKey', case when v_level = 'variant' then btrim(p_variant_key) else null end,
    'displayName', v_display_name,
    'category', v_category,
    'unit', v_unit,
    'minPrice', v_min,
    'medianPrice', v_median,
    'maxPrice', v_max,
    'savingPercent', v_saving_pct,
    'offers', v_offers
  );
end;
$$;

revoke all on function public.compare_community_prices(text, text, text, double precision, double precision, integer, text, text)
  from public, anon;
grant execute on function public.compare_community_prices(text, text, text, double precision, double precision, integer, text, text)
  to authenticated;

-- =============================================================================
-- 3. get_community_catalog
-- =============================================================================
create or replace function public.get_community_catalog(
  p_search text default null,
  p_limit integer default 30
)
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  with q as (
    select nullif(lower(extensions.unaccent(btrim(coalesce(p_search, '')))), '') as term
  ),
  catalog_rows as (
    select
      cp.id,
      cp.canonical_key,
      cp.display_name,
      cp.category,
      cp.default_unit,
      (
        select count(*)::integer
        from public.price_observations po
        where po.canonical_product_id = cp.id
          and po.status = 'active'
          and po.expires_at > now()
      ) as active_offers_count,
      coalesce((
        select jsonb_agg(
          jsonb_build_object(
            'variantKey', pv.variant_key,
            'displayName', pv.display_name,
            'brand', pv.brand,
            'packSize', pv.pack_size,
            'packUnit', pv.pack_unit
          )
          order by pv.display_name asc
        )
        from public.product_variants pv
        where pv.canonical_product_id = cp.id
      ), '[]'::jsonb) as variants
    from public.canonical_products cp
    cross join q
    where q.term is null
      or cp.normalized_search ilike '%' || q.term || '%'
      or cp.display_name ilike '%' || btrim(p_search) || '%'
      or extensions.similarity(cp.normalized_search, q.term) >= 0.25
      or exists (
        select 1
        from public.product_variants pv
        where pv.canonical_product_id = cp.id
          and (
            pv.normalized_search ilike '%' || q.term || '%'
            or pv.display_name ilike '%' || btrim(p_search) || '%'
          )
      )
    order by active_offers_count desc, cp.display_name asc
    limit greatest(1, least(coalesce(p_limit, 30), 60))
  )
  select coalesce(jsonb_agg(
    jsonb_build_object(
      'canonicalKey', c.canonical_key,
      'displayName', c.display_name,
      'category', c.category,
      'defaultUnit', c.default_unit,
      'activeOffersCount', c.active_offers_count,
      'variants', c.variants
    )
  ), '[]'::jsonb)
  from catalog_rows c;
$$;

revoke all on function public.get_community_catalog(text, integer) from public, anon;
grant execute on function public.get_community_catalog(text, integer) to authenticated;

-- =============================================================================
-- 4. get_community_best_offers_batch (for Smart Shopping List)
-- =============================================================================
create or replace function public.get_community_best_offers_batch(
  p_canonical_keys text[],
  p_lat double precision default null,
  p_lng double precision default null,
  p_radius_km integer default 5,
  p_city text default null,
  p_uf text default null
)
returns jsonb
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  v_user_point extensions.geography := null;
  v_radius_m double precision := greatest(1, least(coalesce(p_radius_km, 5), 50)) * 1000.0;
  v_city text := nullif(btrim(p_city), '');
  v_uf text := nullif(upper(btrim(p_uf)), '');
  v_scope text := 'state';
  v_radius_stores integer := 0;
  v_city_offers integer := 0;
  v_result jsonb;
begin
  if coalesce(array_length(p_canonical_keys, 1), 0) = 0 then
    return '[]'::jsonb;
  end if;

  if p_lat is not null and p_lng is not null then
    v_user_point := extensions.ST_SetSRID(extensions.ST_MakePoint(p_lng, p_lat), 4326)::extensions.geography;
  end if;

  if v_user_point is not null then
    select count(distinct po.community_store_id)::integer
    into v_radius_stores
    from public.price_observations po
    inner join public.community_stores cs on cs.id = po.community_store_id
    inner join public.canonical_products cp on cp.id = po.canonical_product_id
    where po.status = 'active'
      and po.expires_at > now()
      and cs.location is not null
      and extensions.ST_DWithin(cs.location, v_user_point, v_radius_m)
      and cp.canonical_key = any(p_canonical_keys);

    if v_radius_stores >= 2 then
      v_scope := 'radius';
    elsif v_city is null or v_uf is null then
      select
        coalesce(v_city, nullif(btrim(cs.city), '')),
        coalesce(v_uf, nullif(upper(btrim(cs.uf)), ''))
      into v_city, v_uf
      from public.community_stores cs
      where cs.location is not null
      order by cs.location <-> v_user_point
      limit 1;
    end if;
  end if;

  if v_scope <> 'radius' and v_city is not null then
    select count(*)::integer
    into v_city_offers
    from public.price_observations po
    inner join public.community_stores cs on cs.id = po.community_store_id
    inner join public.canonical_products cp on cp.id = po.canonical_product_id
    where po.status = 'active'
      and po.expires_at > now()
      and lower(btrim(cs.city)) = lower(v_city)
      and (v_uf is null or upper(btrim(cs.uf)) = v_uf)
      and cp.canonical_key = any(p_canonical_keys);

    if v_city_offers >= 1 then
      v_scope := 'city';
    end if;
  end if;

  with scoped_offers as (
    select
      cp.canonical_key,
      po.community_store_id,
      cs.display_name as store_name,
      case
        when v_user_point is not null and cs.location is not null
          then round((extensions.ST_Distance(cs.location, v_user_point) / 1000.0)::numeric, 2)::double precision
        else null
      end as distance_km,
      exists (
        select 1
        from public.user_favorite_stores ufs
        where ufs.user_id = (select auth.uid())
          and ufs.community_store_id = po.community_store_id
      ) as is_favorite_store,
      po.unit_price,
      po.unit,
      po.is_promo,
      po.observed_at
    from public.price_observations po
    inner join public.community_stores cs on cs.id = po.community_store_id
    inner join public.canonical_products cp on cp.id = po.canonical_product_id
    where po.status = 'active'
      and po.expires_at > now()
      and cp.canonical_key = any(p_canonical_keys)
      and (
        (v_scope = 'radius' and cs.location is not null and extensions.ST_DWithin(cs.location, v_user_point, v_radius_m))
        or (v_scope = 'city' and lower(btrim(cs.city)) = lower(v_city) and (v_uf is null or upper(btrim(cs.uf)) = v_uf))
        or (v_scope = 'state')
      )
  ),
  bounds as (
    select canonical_key, max(unit_price) as max_unit_price
    from scoped_offers
    group by canonical_key
  ),
  best as (
    select distinct on (canonical_key) *
    from scoped_offers
    order by canonical_key, unit_price asc, is_favorite_store desc, observed_at desc
  )
  select coalesce(jsonb_agg(
    jsonb_build_object(
      'canonicalKey', b.canonical_key,
      'communityStoreId', b.community_store_id,
      'storeName', b.store_name,
      'distanceKm', b.distance_km,
      'isFavoriteStore', b.is_favorite_store,
      'unitPrice', b.unit_price,
      'maxUnitPrice', bd.max_unit_price,
      'unit', b.unit,
      'isPromo', b.is_promo,
      'observedAt', b.observed_at,
      'scopeApplied', v_scope
    )
  ), '[]'::jsonb)
  into v_result
  from best b
  inner join bounds bd on bd.canonical_key = b.canonical_key;

  return v_result;
end;
$$;

revoke all on function public.get_community_best_offers_batch(text[], double precision, double precision, integer, text, text)
  from public, anon;
grant execute on function public.get_community_best_offers_batch(text[], double precision, double precision, integer, text, text)
  to authenticated;

-- =============================================================================
-- 5. get_receipt_xray (Compares user receipt items against +-7d regional prices)
-- =============================================================================
create or replace function public.get_receipt_xray(
  p_access_key text,
  p_lat double precision default null,
  p_lng double precision default null,
  p_radius_km integer default 5,
  p_city text default null,
  p_uf text default null
)
returns jsonb
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  v_receipt_id bigint;
  v_purchased_at timestamptz;
  v_user_point extensions.geography := null;
  v_radius_m double precision := greatest(1, least(coalesce(p_radius_km, 5), 50)) * 1000.0;
  v_city text := nullif(btrim(p_city), '');
  v_uf text := nullif(upper(btrim(p_uf)), '');
  v_scope text := 'none';
  v_radius_stores integer := 0;
  v_city_matches integer := 0;
  v_state_matches integer := 0;
  v_items jsonb;
  v_total_saving numeric := 0;
begin
  select r.id, r.purchased_at
  into v_receipt_id, v_purchased_at
  from public.receipts r
  where r.user_id = (select auth.uid())
    and r.access_key = btrim(p_access_key)
    and r.deleted_at is null
  limit 1;

  if v_receipt_id is null then
    return null;
  end if;

  if p_lat is not null and p_lng is not null then
    v_user_point := extensions.ST_SetSRID(extensions.ST_MakePoint(p_lng, p_lat), 4326)::extensions.geography;
  end if;

  if v_user_point is not null then
    select count(distinct po.community_store_id)::integer
    into v_radius_stores
    from public.price_observations po
    inner join public.community_stores cs on cs.id = po.community_store_id
    inner join public.canonical_products cp on cp.id = po.canonical_product_id
    where po.status = 'active'
      and cs.location is not null
      and extensions.ST_DWithin(cs.location, v_user_point, v_radius_m)
      and po.observed_at between v_purchased_at - interval '7 days' and v_purchased_at + interval '7 days'
      and cp.canonical_key in (
        select distinct ri.canonical_key from public.receipt_items ri where ri.receipt_id = v_receipt_id
      );

    if v_radius_stores >= 2 then
      v_scope := 'radius';
    elsif v_city is null or v_uf is null then
      select
        coalesce(v_city, nullif(btrim(cs.city), '')),
        coalesce(v_uf, nullif(upper(btrim(cs.uf)), ''))
      into v_city, v_uf
      from public.community_stores cs
      where cs.location is not null
      order by cs.location <-> v_user_point
      limit 1;
    end if;
  end if;

  if v_scope = 'none' and v_city is not null then
    select count(*)::integer
    into v_city_matches
    from public.price_observations po
    inner join public.community_stores cs on cs.id = po.community_store_id
    inner join public.canonical_products cp on cp.id = po.canonical_product_id
    where po.status = 'active'
      and lower(btrim(cs.city)) = lower(v_city)
      and (v_uf is null or upper(btrim(cs.uf)) = v_uf)
      and po.observed_at between v_purchased_at - interval '7 days' and v_purchased_at + interval '7 days'
      and cp.canonical_key in (
        select distinct ri.canonical_key from public.receipt_items ri where ri.receipt_id = v_receipt_id
      );

    if v_city_matches >= 1 then
      v_scope := 'city';
    end if;
  end if;

  if v_scope = 'none' then
    select count(*)::integer
    into v_state_matches
    from public.price_observations po
    inner join public.canonical_products cp on cp.id = po.canonical_product_id
    where po.status = 'active'
      and po.observed_at between v_purchased_at - interval '7 days' and v_purchased_at + interval '7 days'
      and cp.canonical_key in (
        select distinct ri.canonical_key from public.receipt_items ri where ri.receipt_id = v_receipt_id
      );

    if v_state_matches >= 1 then
      v_scope := 'state';
    end if;
  end if;

  with consolidated_items as (
    select
      ri.canonical_key,
      nullif(btrim(coalesce(ri.variant_key, '')), '') as variant_key,
      ri.unit,
      (array_agg(coalesce(ri.variant_display_name, ri.canonical_display_name, ri.clean_name, ri.raw_name) order by ri.line_index asc))[1] as display_name,
      round(sum(ri.quantity)::numeric, 3) as total_qty,
      round((sum(greatest(0, ri.total_price - coalesce(ri.line_discount, 0))) / nullif(sum(ri.quantity), 0))::numeric, 2) as paid_unit_price
    from public.receipt_items ri
    where ri.receipt_id = v_receipt_id
      and ri.quantity > 0
      and ri.total_price > 0
    group by ri.canonical_key, nullif(btrim(coalesce(ri.variant_key, '')), ''), ri.unit
  ),
  evaluated as (
    select
      ci.canonical_key,
      ci.variant_key,
      ci.display_name,
      ci.paid_unit_price,
      ci.total_qty as quantity,
      ci.unit,
      reg.min_price as region_min_price,
      reg.median_price as region_median_price,
      reg.best_store_name,
      case
        when reg.min_price is not null and ci.paid_unit_price > reg.min_price
          then round(((ci.paid_unit_price - reg.min_price) * ci.total_qty)::numeric, 2)
        else 0
      end as potential_saving,
      case
        when reg.median_price is null or reg.median_price <= 0 then 'no_data'
        when ci.paid_unit_price <= reg.median_price * 0.95 then 'good_deal'
        when ci.paid_unit_price <= reg.median_price * 1.08 then 'average'
        else 'expensive'
      end as status
    from consolidated_items ci
    left join lateral (
      select
        min(po.unit_price) as min_price,
        round((percentile_cont(0.5) within group (order by po.unit_price))::numeric, 2) as median_price,
        (array_agg(cs.display_name order by po.unit_price asc, po.observed_at desc))[1] as best_store_name
      from public.price_observations po
      inner join public.community_stores cs on cs.id = po.community_store_id
      inner join public.canonical_products cp on cp.id = po.canonical_product_id
      where v_scope <> 'none'
        and po.status = 'active'
        and po.unit = ci.unit
        and cp.canonical_key = ci.canonical_key
        and po.observed_at between v_purchased_at - interval '7 days' and v_purchased_at + interval '7 days'
        and (
          (v_scope = 'radius' and cs.location is not null and extensions.ST_DWithin(cs.location, v_user_point, v_radius_m))
          or (v_scope = 'city' and lower(btrim(cs.city)) = lower(v_city) and (v_uf is null or upper(btrim(cs.uf)) = v_uf))
          or (v_scope = 'state')
        )
    ) reg on true
  )
  select
    coalesce(round(sum(e.potential_saving)::numeric, 2), 0),
    coalesce(jsonb_agg(
      jsonb_build_object(
        'canonicalKey', e.canonical_key,
        'variantKey', e.variant_key,
        'displayName', e.display_name,
        'paidUnitPrice', e.paid_unit_price,
        'quantity', e.quantity,
        'unit', e.unit,
        'regionMinPrice', e.region_min_price,
        'regionMedianPrice', e.region_median_price,
        'bestStoreName', e.best_store_name,
        'potentialSaving', e.potential_saving,
        'status', e.status
      )
      order by e.potential_saving desc, e.display_name asc
    ), '[]'::jsonb)
  into v_total_saving, v_items
  from evaluated e;

  return jsonb_build_object(
    'accessKey', btrim(p_access_key),
    'scopeApplied', v_scope,
    'potentialSavingsTotal', v_total_saving,
    'items', v_items
  );
end;
$$;

revoke all on function public.get_receipt_xray(text, double precision, double precision, integer, text, text)
  from public, anon;
grant execute on function public.get_receipt_xray(text, double precision, double precision, integer, text, text)
  to authenticated;
