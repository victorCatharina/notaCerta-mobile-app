-- NotaCerta v2 Initial Schema
-- Multi-user public tables with strict RLS + private schema for anonymous global NFC-e/catalog caches

create extension if not exists pg_trgm with schema extensions;
create extension if not exists unaccent with schema extensions;

-- =============================================================================
-- PRIVATE SCHEMA (Not exposed via PostgREST Data API; Edge Function service_role only)
-- =============================================================================
create schema if not exists private;
revoke all on schema private from public, anon, authenticated;

create table if not exists private.nfce_extraction_cache (
  access_key text primary key,
  uf text not null,
  cnpj text not null,
  store_name text not null,
  purchased_at timestamptz not null,
  subtotal_amount numeric(12, 2) not null,
  discount_amount numeric(12, 2) not null default 0,
  paid_total_amount numeric(12, 2) not null,
  raw_items jsonb not null,
  extraction_mode text not null,
  created_at timestamptz not null default now()
);

create table if not exists private.product_catalog_cache (
  normalized_raw_name text primary key,
  clean_name text not null,
  canonical_key text not null,
  canonical_display_name text not null,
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
  hit_count bigint not null default 1,
  updated_at timestamptz not null default now()
);

create table if not exists private.ai_usage_logs (
  id bigint generated always as identity primary key,
  user_id uuid,
  access_key text not null,
  extraction_mode text not null,
  total_items integer not null,
  catalog_cache_hits integer not null,
  ai_items_sent integer not null,
  input_tokens integer not null default 0,
  output_tokens integer not null default 0,
  latency_ms integer not null default 0,
  created_at timestamptz not null default now()
);

alter table private.nfce_extraction_cache enable row level security;
alter table private.product_catalog_cache enable row level security;
alter table private.ai_usage_logs enable row level security;

create index if not exists product_catalog_cache_canonical_idx
  on private.product_catalog_cache (canonical_key);
create index if not exists ai_usage_logs_created_at_idx
  on private.ai_usage_logs (created_at desc);

-- Pre-seed global semantic cache from real Compras-Mercado spreadsheet aliases
insert into private.product_catalog_cache (
  normalized_raw_name,
  clean_name,
  canonical_key,
  canonical_display_name,
  category
)
values
  ('cebola nacional kg', 'Cebola Nacional', 'cebola', 'Cebola', 'Hortifruti'),
  ('cebola granel', 'Cebola Granel', 'cebola', 'Cebola', 'Hortifruti'),
  ('leite longa vida piracanjuba integral 1l', 'Leite Longa Vida Piracanjuba Integral 1L', 'leite-longa-vida-1l', 'Leite Longa Vida 1L', 'Mercado (Mercearia)'),
  ('leite longa vida italac desnatado 1l', 'Leite Longa Vida Italac Desnatado 1L', 'leite-longa-vida-1l', 'Leite Longa Vida 1L', 'Mercado (Mercearia)'),
  ('peito de frango fatiado kg', 'Peito de Frango Fatiado', 'peito-frango-fatiado', 'Peito de Frango Fatiado', 'Açougue & Frios'),
  ('ovos bregantin branco grande 12 unidades', 'Ovos Brancos Grandes 12 UN', 'ovos-brancos-12un', 'Ovos Brancos 12 UN', 'Mercado (Mercearia)'),
  ('detergente liquido ype neutro 500 ml', 'Detergente Líquido Ypê Neutro 500ml', 'detergente-ype-500ml', 'Detergente Ypê 500ml', 'Limpeza & Casa'),
  ('detergente liquido ype coco 500 ml', 'Detergente Líquido Ypê Coco 500ml', 'detergente-ype-500ml', 'Detergente Ypê 500ml', 'Limpeza & Casa'),
  ('creme de leite italac tp 200g', 'Creme de Leite Italac 200g', 'creme-de-leite-italac-200g', 'Creme de Leite Italac 200g', 'Mercado (Mercearia)'),
  ('iogurte integral nestle natural 170g', 'Iogurte Natural Nestlé 170g', 'iogurte-natural-nestle-170g', 'Iogurte Natural Nestlé 170g', 'Açougue & Frios')
on conflict (normalized_raw_name) do nothing;

-- =============================================================================
-- PUBLIC SCHEMA (Multi-user isolated via RLS using (select auth.uid()) = user_id)
-- =============================================================================
create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  full_name text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create or replace function private.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id, full_name)
  values (new.id, coalesce(new.raw_user_meta_data ->> 'full_name', ''));
  return new;
end;
$$;

revoke execute on function private.handle_new_user() from public, anon, authenticated, service_role;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function private.handle_new_user();

create table if not exists public.stores (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  cnpj text not null,
  name text not null,
  short_name text not null,
  created_at timestamptz not null default now(),
  unique (user_id, cnpj)
);

create table if not exists public.receipts (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  store_id bigint not null references public.stores (id) on delete restrict,
  access_key text not null,
  purchased_at timestamptz not null,
  subtotal_amount numeric(12, 2) not null,
  discount_amount numeric(12, 2) not null default 0,
  total_amount numeric(12, 2) not null,
  item_count integer not null,
  source text not null check (source in ('seed', 'qrcode', 'manual')),
  extraction_mode text not null default 'manual',
  created_at timestamptz not null default now(),
  unique (user_id, access_key)
);

create table if not exists public.receipt_items (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  receipt_id bigint not null references public.receipts (id) on delete cascade,
  raw_name text not null,
  clean_name text not null,
  normalized_name text not null,
  canonical_key text not null,
  canonical_display_name text not null,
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
  quantity numeric(12, 3) not null,
  unit text not null,
  unit_price numeric(12, 2) not null,
  total_price numeric(12, 2) not null,
  line_index integer not null
);

create table if not exists public.user_product_aliases (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  normalized_raw_name text not null,
  canonical_key text not null,
  canonical_display_name text not null,
  preferred_category text,
  updated_at timestamptz not null default now(),
  unique (user_id, normalized_raw_name)
);

create table if not exists public.shopping_list_items (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  canonical_key text,
  label text not null,
  quantity numeric(12, 3) not null default 1,
  unit text not null default 'UN',
  checked boolean not null default false,
  created_at timestamptz not null default now()
);

-- Foreign key & RLS query performance indexes
create index if not exists stores_user_id_idx on public.stores (user_id);
create index if not exists receipts_user_id_purchased_at_idx on public.receipts (user_id, purchased_at desc);
create index if not exists receipts_store_id_idx on public.receipts (store_id);
create index if not exists receipt_items_user_id_canonical_idx on public.receipt_items (user_id, canonical_key);
create index if not exists receipt_items_receipt_id_idx on public.receipt_items (receipt_id);
create index if not exists user_product_aliases_user_id_idx on public.user_product_aliases (user_id);
create index if not exists shopping_list_items_user_id_idx on public.shopping_list_items (user_id);

-- Explicit Grants (no anon access to user data)
revoke all on all tables in schema public from anon;
grant select, insert, update, delete on
  public.profiles,
  public.stores,
  public.receipts,
  public.receipt_items,
  public.user_product_aliases,
  public.shopping_list_items
  to authenticated;
grant usage, select on all sequences in schema public to authenticated;

-- Enable RLS on all public tables
alter table public.profiles enable row level security;
alter table public.stores enable row level security;
alter table public.receipts enable row level security;
alter table public.receipt_items enable row level security;
alter table public.user_product_aliases enable row level security;
alter table public.shopping_list_items enable row level security;

-- Profiles RLS
create policy "profiles_select_own" on public.profiles
  for select to authenticated using ((select auth.uid()) = id);
create policy "profiles_insert_own" on public.profiles
  for insert to authenticated with check ((select auth.uid()) = id);
create policy "profiles_update_own" on public.profiles
  for update to authenticated using ((select auth.uid()) = id) with check ((select auth.uid()) = id);

-- Stores RLS
create policy "stores_select_own" on public.stores
  for select to authenticated using ((select auth.uid()) = user_id);
create policy "stores_insert_own" on public.stores
  for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "stores_update_own" on public.stores
  for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "stores_delete_own" on public.stores
  for delete to authenticated using ((select auth.uid()) = user_id);

-- Receipts RLS
create policy "receipts_select_own" on public.receipts
  for select to authenticated using ((select auth.uid()) = user_id);
create policy "receipts_insert_own" on public.receipts
  for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "receipts_update_own" on public.receipts
  for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "receipts_delete_own" on public.receipts
  for delete to authenticated using ((select auth.uid()) = user_id);

-- Receipt Items RLS
create policy "receipt_items_select_own" on public.receipt_items
  for select to authenticated using ((select auth.uid()) = user_id);
create policy "receipt_items_insert_own" on public.receipt_items
  for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "receipt_items_update_own" on public.receipt_items
  for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "receipt_items_delete_own" on public.receipt_items
  for delete to authenticated using ((select auth.uid()) = user_id);

-- User Product Aliases RLS
create policy "user_product_aliases_select_own" on public.user_product_aliases
  for select to authenticated using ((select auth.uid()) = user_id);
create policy "user_product_aliases_insert_own" on public.user_product_aliases
  for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "user_product_aliases_update_own" on public.user_product_aliases
  for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "user_product_aliases_delete_own" on public.user_product_aliases
  for delete to authenticated using ((select auth.uid()) = user_id);

-- Shopping List Items RLS
create policy "shopping_list_items_select_own" on public.shopping_list_items
  for select to authenticated using ((select auth.uid()) = user_id);
create policy "shopping_list_items_insert_own" on public.shopping_list_items
  for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "shopping_list_items_update_own" on public.shopping_list_items
  for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "shopping_list_items_delete_own" on public.shopping_list_items
  for delete to authenticated using ((select auth.uid()) = user_id);
