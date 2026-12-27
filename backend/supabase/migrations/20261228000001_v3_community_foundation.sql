-- NotaCerta v3 — Community Foundation, Geolocation & 2-Level Product Catalog
-- Adds PostGIS-ready global community stores, canonical products + product variants,
-- anonymous price observations, votes, merge suggestions, private audit/dedup tables,
-- and additive columns on personal tables and private.product_catalog_cache.

-- =============================================================================
-- 1. Extensions
-- =============================================================================
create extension if not exists pg_trgm with schema extensions;
create extension if not exists unaccent with schema extensions;
create extension if not exists postgis with schema extensions;

-- =============================================================================
-- 2. Additive columns on personal tables (public.*)
-- =============================================================================
alter table public.profiles
  add column if not exists share_prices_anonymously boolean not null default true,
  add column if not exists preferred_radius_km smallint not null default 5,
  add column if not exists preferred_city text,
  add column if not exists preferred_uf text,
  add column if not exists preferred_neighborhood text;

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'profiles_preferred_radius_km_chk'
      and conrelid = 'public.profiles'::regclass
  ) then
    alter table public.profiles
      add constraint profiles_preferred_radius_km_chk
      check (preferred_radius_km in (3, 5, 10));
  end if;
end $$;

alter table public.receipts
  add column if not exists updated_at timestamptz not null default now(),
  add column if not exists deleted_at timestamptz;

create index if not exists receipts_user_updated_at_idx
  on public.receipts (user_id, updated_at desc);

alter table public.receipt_items
  add column if not exists variant_key text,
  add column if not exists variant_display_name text,
  add column if not exists brand text,
  add column if not exists pack_size numeric(12, 3),
  add column if not exists pack_unit text,
  add column if not exists gtin_ean text,
  add column if not exists line_discount numeric(12, 2) not null default 0;

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'receipt_items_line_discount_non_negative_chk'
      and conrelid = 'public.receipt_items'::regclass
  ) then
    alter table public.receipt_items
      add constraint receipt_items_line_discount_non_negative_chk
      check (line_discount >= 0);
  end if;
end $$;

-- =============================================================================
-- 3. Community tables (public.* — read-only for authenticated, writes via backend)
-- =============================================================================
create table if not exists public.community_stores (
  id bigint generated always as identity primary key,
  cnpj text not null unique,
  legal_name text not null,
  display_name text not null,
  address_raw text,
  street text,
  neighborhood text,
  city text,
  uf text,
  postal_code text,
  lat double precision,
  lng double precision,
  location extensions.geography(Point, 4326),
  geocode_status text not null default 'pending'
    check (geocode_status in ('pending', 'ok', 'failed')),
  geocoded_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists community_stores_location_gist_idx
  on public.community_stores using gist (location);

create index if not exists community_stores_uf_city_idx
  on public.community_stores (uf, city);

create index if not exists community_stores_geocode_pending_idx
  on public.community_stores (geocode_status)
  where geocode_status = 'pending';

create table if not exists public.user_favorite_stores (
  user_id uuid not null references auth.users (id) on delete cascade,
  community_store_id bigint not null references public.community_stores (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, community_store_id)
);

create index if not exists user_favorite_stores_store_id_idx
  on public.user_favorite_stores (community_store_id);

-- Level 1: Base / Canonical Product
create table if not exists public.canonical_products (
  id bigint generated always as identity primary key,
  canonical_key text not null unique,
  display_name text not null,
  category text not null check (
    category in (
      'Mercado (Mercearia)',
      'Açougue & Frios',
      'Hortifruti',
      'Padaria & Lanches',
      'Bebidas',
      'Limpeza & Casa',
      'Higiene Pessoal',
      'Farmácia',
      'Combustível',
      'Pet',
      'Alimentação Fora',
      'Outros'
    )
  ),
  default_unit text not null default 'UN' check (
    default_unit in ('UN', 'KG', 'G', 'L', 'ML', 'PCT', 'CX', 'DZ')
  ),
  normalized_search text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists canonical_products_search_trgm_idx
  on public.canonical_products using gin (normalized_search extensions.gin_trgm_ops);

-- Level 2: Brand / Pack Variant
create table if not exists public.product_variants (
  id bigint generated always as identity primary key,
  canonical_product_id bigint not null references public.canonical_products (id) on delete restrict,
  variant_key text not null unique,
  display_name text not null,
  brand text,
  flavor_or_type text,
  pack_size numeric(12, 3),
  pack_unit text check (
    pack_unit is null or pack_unit in ('UN', 'KG', 'G', 'L', 'ML', 'PCT', 'CX', 'DZ')
  ),
  gtin_ean text unique,
  normalized_search text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists product_variants_canonical_id_idx
  on public.product_variants (canonical_product_id);

create index if not exists product_variants_search_trgm_idx
  on public.product_variants using gin (normalized_search extensions.gin_trgm_ops);

-- Anonymous community price observations (no user_id, receipt_id, or access_key)
create table if not exists public.price_observations (
  id bigint generated always as identity primary key,
  community_store_id bigint not null references public.community_stores (id) on delete restrict,
  canonical_product_id bigint not null references public.canonical_products (id) on delete restrict,
  product_variant_id bigint references public.product_variants (id) on delete restrict,
  unit_price numeric(12, 2) not null check (unit_price > 0),
  unit text not null check (
    unit in ('UN', 'KG', 'G', 'L', 'ML', 'PCT', 'CX', 'DZ')
  ),
  source text not null check (source in ('verified_nfce', 'community_report')),
  is_promo boolean not null default false,
  promo_discount_pct numeric(5, 2),
  has_label_photo boolean not null default false,
  observed_at timestamptz not null,
  expires_at timestamptz not null,
  confirm_count integer not null default 0 check (confirm_count >= 0),
  reject_count integer not null default 0 check (reject_count >= 0),
  status text not null default 'active'
    check (status in ('active', 'expired', 'rejected')),
  created_at timestamptz not null default now()
);

create index if not exists price_observations_canonical_active_idx
  on public.price_observations (canonical_product_id, status, expires_at desc);

create index if not exists price_observations_variant_active_idx
  on public.price_observations (product_variant_id, status, expires_at desc)
  where product_variant_id is not null;

create index if not exists price_observations_store_active_idx
  on public.price_observations (community_store_id, status, expires_at desc);

create index if not exists price_observations_active_promos_idx
  on public.price_observations (community_store_id, observed_at desc)
  where status = 'active' and is_promo = true;

create table if not exists public.price_observation_votes (
  observation_id bigint not null references public.price_observations (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  vote_type text not null check (vote_type in ('still_valid', 'ended', 'wrong_price')),
  created_at timestamptz not null default now(),
  primary key (observation_id, user_id)
);

create index if not exists price_observation_votes_user_created_idx
  on public.price_observation_votes (user_id, created_at desc);

create table if not exists public.catalog_merge_suggestions (
  id bigint generated always as identity primary key,
  reported_by_user_id uuid not null references auth.users (id) on delete cascade,
  entity_type text not null check (entity_type in ('canonical', 'variant')),
  source_id bigint not null,
  target_id bigint,
  reason text not null,
  status text not null default 'open'
    check (status in ('open', 'approved', 'rejected')),
  created_at timestamptz not null default now()
);

create index if not exists catalog_merge_suggestions_reporter_idx
  on public.catalog_merge_suggestions (reported_by_user_id, created_at desc);

create index if not exists catalog_merge_suggestions_status_idx
  on public.catalog_merge_suggestions (status, created_at desc);

-- =============================================================================
-- 4. Private schema evolution (not exposed via PostgREST Data API)
-- =============================================================================
alter table private.product_catalog_cache
  add column if not exists canonical_product_id bigint references public.canonical_products (id) on delete set null,
  add column if not exists product_variant_id bigint references public.product_variants (id) on delete set null,
  add column if not exists variant_key text,
  add column if not exists variant_display_name text,
  add column if not exists brand text,
  add column if not exists pack_size numeric(12, 3),
  add column if not exists pack_unit text,
  add column if not exists gtin_ean text;

create index if not exists product_catalog_cache_gtin_idx
  on private.product_catalog_cache (gtin_ean)
  where gtin_ean is not null;

create table if not exists private.ingested_receipt_hashes (
  receipt_hash text primary key,
  community_store_id bigint references public.community_stores (id) on delete set null,
  ingested_at timestamptz not null default now()
);

alter table private.ingested_receipt_hashes enable row level security;

create table if not exists private.price_observation_audit (
  observation_id bigint primary key references public.price_observations (id) on delete cascade,
  contributor_user_id uuid references auth.users (id) on delete set null,
  source text not null check (source in ('verified_nfce', 'community_report')),
  created_at timestamptz not null default now()
);

create index if not exists price_observation_audit_contributor_idx
  on private.price_observation_audit (contributor_user_id, source, created_at desc);

alter table private.price_observation_audit enable row level security;

alter table private.ai_usage_logs
  add column if not exists gtin_cache_hits integer not null default 0,
  add column if not exists trgm_candidates_used integer not null default 0;

-- Similarity search helper for Edge Functions (service_role only)
create or replace function private.find_catalog_candidates(
  p_queries text[],
  p_limit integer default 8
)
returns table (
  entity_type text,
  canonical_key text,
  canonical_display_name text,
  variant_key text,
  variant_display_name text,
  category text,
  brand text,
  pack_size numeric,
  pack_unit text,
  similarity_score real
)
language sql
stable
security definer
set search_path = ''
as $$
  with normalized_queries as (
    select distinct btrim(lower(extensions.unaccent(q))) as q
    from unnest(coalesce(p_queries, '{}'::text[])) as q
    where btrim(q) <> ''
  ),
  canonical_matches as (
    select
      'canonical'::text as entity_type,
      cp.canonical_key,
      cp.display_name as canonical_display_name,
      null::text as variant_key,
      null::text as variant_display_name,
      cp.category,
      null::text as brand,
      null::numeric as pack_size,
      cp.default_unit as pack_unit,
      max(extensions.similarity(cp.normalized_search, nq.q)) as similarity_score
    from public.canonical_products cp
    cross join normalized_queries nq
    where extensions.similarity(cp.normalized_search, nq.q) >= 0.25
    group by cp.id, cp.canonical_key, cp.display_name, cp.category, cp.default_unit
    order by similarity_score desc
    limit greatest(1, least(coalesce(p_limit, 8), 20))
  ),
  variant_matches as (
    select
      'variant'::text as entity_type,
      cp.canonical_key,
      cp.display_name as canonical_display_name,
      pv.variant_key,
      pv.display_name as variant_display_name,
      cp.category,
      pv.brand,
      pv.pack_size,
      pv.pack_unit,
      max(extensions.similarity(pv.normalized_search, nq.q)) as similarity_score
    from public.product_variants pv
    inner join public.canonical_products cp on cp.id = pv.canonical_product_id
    cross join normalized_queries nq
    where extensions.similarity(pv.normalized_search, nq.q) >= 0.25
    group by pv.id, cp.canonical_key, cp.display_name, pv.variant_key, pv.display_name, cp.category, pv.brand, pv.pack_size, pv.pack_unit
    order by similarity_score desc
    limit greatest(1, least(coalesce(p_limit, 8), 20))
  )
  select * from canonical_matches
  union all
  select * from variant_matches
  order by similarity_score desc;
$$;

revoke all on function private.find_catalog_candidates(text[], integer)
  from public, anon, authenticated;
grant execute on function private.find_catalog_candidates(text[], integer)
  to service_role;

-- =============================================================================
-- 5. Initial seed for 2-level catalog (idempotent)
-- =============================================================================
insert into public.canonical_products (
  canonical_key,
  display_name,
  category,
  default_unit,
  normalized_search
)
values
  ('cebola', 'Cebola', 'Hortifruti', 'KG', 'cebola nacional granel kg'),
  ('leite-longa-vida-1l', 'Leite Longa Vida 1L', 'Mercado (Mercearia)', 'UN', 'leite longa vida uht 1l'),
  ('peito-frango-fatiado', 'Peito de Frango Fatiado', 'Açougue & Frios', 'KG', 'peito de frango fatiado kg'),
  ('ovos-brancos-12un', 'Ovos Brancos 12 UN', 'Mercado (Mercearia)', 'UN', 'ovos brancos grandes 12 unidades duzia'),
  ('detergente-500ml', 'Detergente Líquido 500ml', 'Limpeza & Casa', 'UN', 'detergente liquido lava loucas 500ml'),
  ('creme-de-leite-200g', 'Creme de Leite 200g', 'Mercado (Mercearia)', 'UN', 'creme de leite tp caixinha 200g'),
  ('iogurte-natural-170g', 'Iogurte Natural 170g', 'Açougue & Frios', 'UN', 'iogurte integral natural 170g')
on conflict (canonical_key) do nothing;

insert into public.product_variants (
  canonical_product_id,
  variant_key,
  display_name,
  brand,
  flavor_or_type,
  pack_size,
  pack_unit,
  normalized_search
)
values
  (
    (select id from public.canonical_products where canonical_key = 'leite-longa-vida-1l'),
    'leite-longa-vida-piracanjuba-integral-1l',
    'Leite Longa Vida Piracanjuba Integral 1L',
    'Piracanjuba',
    'Integral',
    1,
    'L',
    'leite longa vida piracanjuba integral 1l'
  ),
  (
    (select id from public.canonical_products where canonical_key = 'leite-longa-vida-1l'),
    'leite-longa-vida-italac-desnatado-1l',
    'Leite Longa Vida Italac Desnatado 1L',
    'Italac',
    'Desnatado',
    1,
    'L',
    'leite longa vida italac desnatado 1l'
  ),
  (
    (select id from public.canonical_products where canonical_key = 'ovos-brancos-12un'),
    'ovos-bregantin-branco-grande-12un',
    'Ovos Bregantin Branco Grande 12 UN',
    'Bregantin',
    'Branco Grande',
    12,
    'UN',
    'ovos bregantin branco grande 12 unidades'
  ),
  (
    (select id from public.canonical_products where canonical_key = 'detergente-500ml'),
    'detergente-ype-neutro-500ml',
    'Detergente Líquido Ypê Neutro 500ml',
    'Ypê',
    'Neutro',
    500,
    'ML',
    'detergente liquido ype neutro 500 ml'
  ),
  (
    (select id from public.canonical_products where canonical_key = 'detergente-500ml'),
    'detergente-ype-coco-500ml',
    'Detergente Líquido Ypê Coco 500ml',
    'Ypê',
    'Coco',
    500,
    'ML',
    'detergente liquido ype coco 500 ml'
  ),
  (
    (select id from public.canonical_products where canonical_key = 'creme-de-leite-200g'),
    'creme-de-leite-italac-200g',
    'Creme de Leite Italac 200g',
    'Italac',
    null,
    200,
    'G',
    'creme de leite italac tp 200g'
  ),
  (
    (select id from public.canonical_products where canonical_key = 'iogurte-natural-170g'),
    'iogurte-natural-nestle-170g',
    'Iogurte Natural Nestlé 170g',
    'Nestlé',
    'Natural Integral',
    170,
    'G',
    'iogurte integral nestle natural 170g'
  )
on conflict (variant_key) do nothing;

-- Backfill private.product_catalog_cache links to canonical_products / product_variants
update private.product_catalog_cache pcc
set canonical_product_id = cp.id
from public.canonical_products cp
where pcc.canonical_key = cp.canonical_key
  and pcc.canonical_product_id is null;

update private.product_catalog_cache pcc
set
  canonical_product_id = pv.canonical_product_id,
  product_variant_id = pv.id,
  variant_key = pv.variant_key,
  variant_display_name = pv.display_name,
  brand = pv.brand,
  pack_size = pv.pack_size,
  pack_unit = pv.pack_unit
from public.product_variants pv
where (
  (pcc.normalized_raw_name = 'leite longa vida piracanjuba integral 1l' and pv.variant_key = 'leite-longa-vida-piracanjuba-integral-1l')
  or (pcc.normalized_raw_name = 'leite longa vida italac desnatado 1l' and pv.variant_key = 'leite-longa-vida-italac-desnatado-1l')
  or (pcc.normalized_raw_name = 'ovos bregantin branco grande 12 unidades' and pv.variant_key = 'ovos-bregantin-branco-grande-12un')
  or (pcc.normalized_raw_name = 'detergente liquido ype neutro 500 ml' and pv.variant_key = 'detergente-ype-neutro-500ml')
  or (pcc.normalized_raw_name = 'detergente liquido ype coco 500 ml' and pv.variant_key = 'detergente-ype-coco-500ml')
  or (pcc.normalized_raw_name = 'creme de leite italac tp 200g' and pv.variant_key = 'creme-de-leite-italac-200g')
  or (pcc.normalized_raw_name = 'iogurte integral nestle natural 170g' and pv.variant_key = 'iogurte-natural-nestle-170g')
)
and pcc.product_variant_id is null;

-- =============================================================================
-- 6. Grants and RLS for new public tables
-- =============================================================================
revoke all on
  public.community_stores,
  public.user_favorite_stores,
  public.canonical_products,
  public.product_variants,
  public.price_observations,
  public.price_observation_votes,
  public.catalog_merge_suggestions
  from anon, authenticated;

grant select on
  public.community_stores,
  public.canonical_products,
  public.product_variants,
  public.price_observations,
  public.price_observation_votes
  to authenticated;

grant select, insert, delete on public.user_favorite_stores to authenticated;
grant select, insert on public.catalog_merge_suggestions to authenticated;
grant usage, select on sequence public.catalog_merge_suggestions_id_seq to authenticated;

alter table public.community_stores enable row level security;
alter table public.user_favorite_stores enable row level security;
alter table public.canonical_products enable row level security;
alter table public.product_variants enable row level security;
alter table public.price_observations enable row level security;
alter table public.price_observation_votes enable row level security;
alter table public.catalog_merge_suggestions enable row level security;

-- Global read-only community tables (authenticated users)
drop policy if exists "community_stores_select_authenticated" on public.community_stores;
create policy "community_stores_select_authenticated" on public.community_stores
  for select to authenticated using (true);

drop policy if exists "canonical_products_select_authenticated" on public.canonical_products;
create policy "canonical_products_select_authenticated" on public.canonical_products
  for select to authenticated using (true);

drop policy if exists "product_variants_select_authenticated" on public.product_variants;
create policy "product_variants_select_authenticated" on public.product_variants
  for select to authenticated using (true);

drop policy if exists "price_observations_select_authenticated" on public.price_observations;
create policy "price_observations_select_authenticated" on public.price_observations
  for select to authenticated using (true);

-- User favorite stores (strict owner isolation)
drop policy if exists "user_favorite_stores_select_own" on public.user_favorite_stores;
create policy "user_favorite_stores_select_own" on public.user_favorite_stores
  for select to authenticated using ((select auth.uid()) = user_id);

drop policy if exists "user_favorite_stores_insert_own" on public.user_favorite_stores;
create policy "user_favorite_stores_insert_own" on public.user_favorite_stores
  for insert to authenticated with check ((select auth.uid()) = user_id);

drop policy if exists "user_favorite_stores_delete_own" on public.user_favorite_stores;
create policy "user_favorite_stores_delete_own" on public.user_favorite_stores
  for delete to authenticated using ((select auth.uid()) = user_id);

-- Votes (read own only; writes go through SECURITY DEFINER RPC)
drop policy if exists "price_observation_votes_select_own" on public.price_observation_votes;
create policy "price_observation_votes_select_own" on public.price_observation_votes
  for select to authenticated using ((select auth.uid()) = user_id);

-- Catalog merge suggestions (users view and create own suggestions only)
drop policy if exists "catalog_merge_suggestions_select_own" on public.catalog_merge_suggestions;
create policy "catalog_merge_suggestions_select_own" on public.catalog_merge_suggestions
  for select to authenticated using ((select auth.uid()) = reported_by_user_id);

drop policy if exists "catalog_merge_suggestions_insert_own" on public.catalog_merge_suggestions;
create policy "catalog_merge_suggestions_insert_own" on public.catalog_merge_suggestions
  for insert to authenticated with check ((select auth.uid()) = reported_by_user_id);
