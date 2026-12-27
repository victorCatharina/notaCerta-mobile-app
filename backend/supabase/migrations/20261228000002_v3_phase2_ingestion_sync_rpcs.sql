-- NotaCerta v3 Phase 2 — Ingestion, Soft-Delete Sync, Pull-Sync & Impact RPCs
-- Adds updated_at trigger on public.receipts, updates user_receipt_periods trigger
-- for deleted_at tombstones, exposes personal RPCs (delete_user_receipt,
-- pull_user_receipts_since, get_my_contribution_impact), and private helpers
-- (get_product_median_30d, set_community_store_geocode) for Edge Functions.

-- =============================================================================
-- 1. Auto-touch updated_at on public.receipts
-- =============================================================================
create or replace function private.touch_receipt_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

revoke execute on function private.touch_receipt_updated_at()
  from public, anon, authenticated, service_role;

drop trigger if exists trg_receipts_touch_updated_at on public.receipts;
create trigger trg_receipts_touch_updated_at
  before update on public.receipts
  for each row execute function private.touch_receipt_updated_at();

-- =============================================================================
-- 2. Update monthly period rollup trigger to respect deleted_at tombstones
-- =============================================================================
create or replace function private.sync_user_receipt_periods()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_year smallint;
  v_month smallint;
  v_old_active boolean;
  v_new_active boolean;
begin
  if tg_op = 'INSERT' then
    if new.deleted_at is not null then
      return new;
    end if;
    v_year := substring(new.purchased_year_month from 1 for 4)::smallint;
    v_month := substring(new.purchased_year_month from 6 for 2)::smallint;
    insert into public.user_receipt_periods (
      user_id, year_month, year, month, receipt_count, total_amount, updated_at
    )
    values (
      new.user_id, new.purchased_year_month, v_year, v_month, 1, new.total_amount, now()
    )
    on conflict (user_id, year_month) do update set
      receipt_count = public.user_receipt_periods.receipt_count + 1,
      total_amount = round(public.user_receipt_periods.total_amount + excluded.total_amount, 2),
      updated_at = now();
    return new;
  end if;

  if tg_op = 'DELETE' then
    if old.deleted_at is not null then
      return old;
    end if;
    update public.user_receipt_periods
    set
      receipt_count = greatest(receipt_count - 1, 0),
      total_amount = round(total_amount - old.total_amount, 2),
      updated_at = now()
    where user_id = old.user_id
      and year_month = old.purchased_year_month;

    delete from public.user_receipt_periods
    where user_id = old.user_id
      and year_month = old.purchased_year_month
      and receipt_count <= 0;
    return old;
  end if;

  if tg_op = 'UPDATE' then
    v_old_active := (old.deleted_at is null);
    v_new_active := (new.deleted_at is null);

    if not v_old_active and not v_new_active then
      return new;
    end if;

    if v_old_active and not v_new_active then
      update public.user_receipt_periods
      set
        receipt_count = greatest(receipt_count - 1, 0),
        total_amount = round(total_amount - old.total_amount, 2),
        updated_at = now()
      where user_id = old.user_id
        and year_month = old.purchased_year_month;

      delete from public.user_receipt_periods
      where user_id = old.user_id
        and year_month = old.purchased_year_month
        and receipt_count <= 0;
      return new;
    end if;

    if not v_old_active and v_new_active then
      v_year := substring(new.purchased_year_month from 1 for 4)::smallint;
      v_month := substring(new.purchased_year_month from 6 for 2)::smallint;
      insert into public.user_receipt_periods (
        user_id, year_month, year, month, receipt_count, total_amount, updated_at
      )
      values (
        new.user_id, new.purchased_year_month, v_year, v_month, 1, new.total_amount, now()
      )
      on conflict (user_id, year_month) do update set
        receipt_count = public.user_receipt_periods.receipt_count + 1,
        total_amount = round(public.user_receipt_periods.total_amount + excluded.total_amount, 2),
        updated_at = now();
      return new;
    end if;

    -- Both active
    if old.user_id = new.user_id
       and old.purchased_year_month = new.purchased_year_month then
      update public.user_receipt_periods
      set
        total_amount = round(total_amount + (new.total_amount - old.total_amount), 2),
        updated_at = now()
      where user_id = new.user_id
        and year_month = new.purchased_year_month;
    else
      update public.user_receipt_periods
      set
        receipt_count = greatest(receipt_count - 1, 0),
        total_amount = round(total_amount - old.total_amount, 2),
        updated_at = now()
      where user_id = old.user_id
        and year_month = old.purchased_year_month;

      delete from public.user_receipt_periods
      where user_id = old.user_id
        and year_month = old.purchased_year_month
        and receipt_count <= 0;

      v_year := substring(new.purchased_year_month from 1 for 4)::smallint;
      v_month := substring(new.purchased_year_month from 6 for 2)::smallint;
      insert into public.user_receipt_periods (
        user_id, year_month, year, month, receipt_count, total_amount, updated_at
      )
      values (
        new.user_id, new.purchased_year_month, v_year, v_month, 1, new.total_amount, now()
      )
      on conflict (user_id, year_month) do update set
        receipt_count = public.user_receipt_periods.receipt_count + 1,
        total_amount = round(public.user_receipt_periods.total_amount + excluded.total_amount, 2),
        updated_at = now();
    end if;
    return new;
  end if;

  return null;
end;
$$;

revoke execute on function private.sync_user_receipt_periods()
  from public, anon, authenticated, service_role;

drop trigger if exists trg_receipts_sync_periods on public.receipts;
create trigger trg_receipts_sync_periods
  after insert or update of user_id, purchased_year_month, total_amount, deleted_at or delete
  on public.receipts
  for each row execute function private.sync_user_receipt_periods();

-- =============================================================================
-- 3. Personal RPCs: soft-delete receipt & incremental pull-sync
-- =============================================================================
create or replace function public.delete_user_receipt(
  p_access_key text
)
returns boolean
language plpgsql
security invoker
set search_path = ''
as $$
begin
  update public.receipts
  set
    deleted_at = now(),
    updated_at = now()
  where user_id = (select auth.uid())
    and access_key = btrim(p_access_key)
    and deleted_at is null;

  return found;
end;
$$;

revoke all on function public.delete_user_receipt(text) from public, anon;
grant execute on function public.delete_user_receipt(text) to authenticated;

create or replace function public.pull_user_receipts_since(
  p_since timestamptz default null
)
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  select jsonb_build_object(
    'serverTime', now(),
    'receipts', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'store', jsonb_build_object(
            'cnpj', s.cnpj,
            'name', s.name,
            'shortName', s.short_name
          ),
          'receipt', jsonb_build_object(
            'accessKey', r.access_key,
            'purchasedAt', r.purchased_at,
            'subtotalAmount', r.subtotal_amount,
            'discountAmount', r.discount_amount,
            'totalAmount', r.total_amount,
            'itemCount', r.item_count,
            'source', r.source,
            'extractionMode', r.extraction_mode,
            'updatedAt', r.updated_at,
            'deletedAt', r.deleted_at
          ),
          'items', case
            when r.deleted_at is not null then '[]'::jsonb
            else coalesce((
              select jsonb_agg(
                jsonb_build_object(
                  'rawName', ri.raw_name,
                  'cleanName', ri.clean_name,
                  'normalizedName', ri.normalized_name,
                  'canonicalKey', ri.canonical_key,
                  'canonicalDisplayName', ri.canonical_display_name,
                  'variantKey', ri.variant_key,
                  'variantDisplayName', ri.variant_display_name,
                  'brand', ri.brand,
                  'packSize', ri.pack_size,
                  'packUnit', ri.pack_unit,
                  'gtinEan', ri.gtin_ean,
                  'lineDiscount', ri.line_discount,
                  'category', ri.category,
                  'quantity', ri.quantity,
                  'unit', ri.unit,
                  'unitPrice', ri.unit_price,
                  'totalPrice', ri.total_price,
                  'lineIndex', ri.line_index
                )
                order by ri.line_index asc
              )
              from public.receipt_items ri
              where ri.receipt_id = r.id
            ), '[]'::jsonb)
          end
        )
        order by r.updated_at asc
      )
      from public.receipts r
      inner join public.stores s on s.id = r.store_id
      where r.user_id = (select auth.uid())
        and (p_since is null or r.updated_at > p_since)
    ), '[]'::jsonb)
  );
$$;

revoke all on function public.pull_user_receipts_since(timestamptz) from public, anon;
grant execute on function public.pull_user_receipts_since(timestamptz) to authenticated;

-- =============================================================================
-- 4. Contribution impact RPC (reads private audit strictly for auth.uid())
-- =============================================================================
create or replace function public.get_my_contribution_impact()
returns table (
  nfce_observations_count bigint,
  manual_reports_count bigint,
  total_confirmations_received bigint
)
language sql
stable
security definer
set search_path = ''
as $$
  select
    count(*) filter (where a.source = 'verified_nfce')::bigint as nfce_observations_count,
    count(*) filter (where a.source = 'community_report')::bigint as manual_reports_count,
    coalesce(sum(po.confirm_count), 0)::bigint as total_confirmations_received
  from private.price_observation_audit a
  inner join public.price_observations po on po.id = a.observation_id
  where a.contributor_user_id = (select auth.uid());
$$;

revoke all on function public.get_my_contribution_impact() from public, anon;
grant execute on function public.get_my_contribution_impact() to authenticated;

-- =============================================================================
-- 5. Private server-side helpers (service_role only)
-- =============================================================================
create or replace function private.get_product_median_30d(
  p_store_id bigint,
  p_city text,
  p_uf text,
  p_canonical_product_id bigint,
  p_product_variant_id bigint,
  p_unit text,
  p_reference_time timestamptz default now()
)
returns numeric
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_store_count integer;
  v_store_median numeric;
  v_region_count integer;
  v_region_median numeric;
begin
  -- First try trailing 30-day median at the exact store
  select
    count(*)::integer,
    percentile_cont(0.5) within group (order by po.unit_price)::numeric
  into v_store_count, v_store_median
  from public.price_observations po
  where po.community_store_id = p_store_id
    and po.status = 'active'
    and po.unit = p_unit
    and po.observed_at >= p_reference_time - interval '30 days'
    and po.observed_at <= p_reference_time
    and (
      (p_product_variant_id is not null and po.product_variant_id = p_product_variant_id)
      or (p_product_variant_id is null and po.canonical_product_id = p_canonical_product_id)
    );

  if v_store_count >= 2 and v_store_median is not null then
    return round(v_store_median, 2);
  end if;

  -- Fallback: trailing 30-day median across the same city/UF
  if p_city is not null and btrim(p_city) <> '' and p_uf is not null and btrim(p_uf) <> '' then
    select
      count(*)::integer,
      percentile_cont(0.5) within group (order by po.unit_price)::numeric
    into v_region_count, v_region_median
    from public.price_observations po
    inner join public.community_stores cs on cs.id = po.community_store_id
    where po.status = 'active'
      and po.unit = p_unit
      and lower(btrim(cs.city)) = lower(btrim(p_city))
      and upper(btrim(cs.uf)) = upper(btrim(p_uf))
      and po.observed_at >= p_reference_time - interval '30 days'
      and po.observed_at <= p_reference_time
      and (
        (p_product_variant_id is not null and po.product_variant_id = p_product_variant_id)
        or (p_product_variant_id is null and po.canonical_product_id = p_canonical_product_id)
      );

    if v_region_count >= 2 and v_region_median is not null then
      return round(v_region_median, 2);
    end if;
  end if;

  return null;
end;
$$;

revoke all on function private.get_product_median_30d(bigint, text, text, bigint, bigint, text, timestamptz)
  from public, anon, authenticated;
grant execute on function private.get_product_median_30d(bigint, text, text, bigint, bigint, text, timestamptz)
  to service_role;

create or replace function private.set_community_store_geocode(
  p_store_id bigint,
  p_lat double precision,
  p_lng double precision,
  p_status text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_status = 'ok' and p_lat is not null and p_lng is not null then
    update public.community_stores
    set
      lat = p_lat,
      lng = p_lng,
      location = extensions.ST_SetSRID(extensions.ST_MakePoint(p_lng, p_lat), 4326)::extensions.geography,
      geocode_status = 'ok',
      geocoded_at = now(),
      updated_at = now()
    where id = p_store_id;
  else
    update public.community_stores
    set
      geocode_status = case when p_status in ('pending', 'failed') then p_status else 'failed' end,
      geocoded_at = now(),
      updated_at = now()
    where id = p_store_id;
  end if;
end;
$$;

revoke all on function private.set_community_store_geocode(bigint, double precision, double precision, text)
  from public, anon, authenticated;
grant execute on function private.set_community_store_geocode(bigint, double precision, double precision, text)
  to service_role;
