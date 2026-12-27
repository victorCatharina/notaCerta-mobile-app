-- NotaCerta v2 — Scalable Receipt Periods Migration
-- Adds indexed purchased_year_month on public.receipts,
-- maintains incremental per-user monthly rollups in public.user_receipt_periods,
-- and exposes SECURITY INVOKER RPC public.get_available_receipt_periods().

-- =============================================================================
-- 1. Add purchased_year_month column and trigger on public.receipts
-- =============================================================================
alter table public.receipts
  add column if not exists purchased_year_month text;

create or replace function private.set_receipt_purchased_year_month()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.purchased_year_month is null
     or btrim(new.purchased_year_month) = ''
     or (
       tg_op = 'UPDATE'
       and new.purchased_at is distinct from old.purchased_at
       and new.purchased_year_month is not distinct from old.purchased_year_month
     ) then
    new.purchased_year_month := to_char(new.purchased_at at time zone 'America/Sao_Paulo', 'YYYY-MM');
  else
    new.purchased_year_month := btrim(new.purchased_year_month);
  end if;
  return new;
end;
$$;

revoke execute on function private.set_receipt_purchased_year_month()
  from public, anon, authenticated, service_role;

drop trigger if exists trg_receipts_set_year_month on public.receipts;
create trigger trg_receipts_set_year_month
  before insert or update of purchased_at, purchased_year_month
  on public.receipts
  for each row execute function private.set_receipt_purchased_year_month();

update public.receipts
set purchased_year_month = to_char(purchased_at at time zone 'America/Sao_Paulo', 'YYYY-MM')
where purchased_year_month is null or btrim(purchased_year_month) = '';

alter table public.receipts
  alter column purchased_year_month set not null;

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'receipts_purchased_year_month_format_chk'
      and conrelid = 'public.receipts'::regclass
  ) then
    alter table public.receipts
      add constraint receipts_purchased_year_month_format_chk
      check (purchased_year_month ~ '^\d{4}-(0[1-9]|1[0-2])$');
  end if;
end $$;

create index if not exists receipts_user_ym_purchased_at_idx
  on public.receipts (user_id, purchased_year_month, purchased_at desc);

-- =============================================================================
-- 2. Materialized monthly rollup table per user (RLS-protected, read-only for clients)
-- =============================================================================
create table if not exists public.user_receipt_periods (
  user_id uuid not null references auth.users (id) on delete cascade,
  year_month text not null check (year_month ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  year smallint not null,
  month smallint not null check (month between 1 and 12),
  receipt_count integer not null default 0 check (receipt_count >= 0),
  total_amount numeric(14, 2) not null default 0,
  updated_at timestamptz not null default now(),
  primary key (user_id, year_month)
);

create index if not exists user_receipt_periods_user_order_idx
  on public.user_receipt_periods (user_id, year desc, month desc)
  where receipt_count > 0;

revoke all on table public.user_receipt_periods from anon, authenticated;
grant select on table public.user_receipt_periods to authenticated;

alter table public.user_receipt_periods enable row level security;

drop policy if exists "user_receipt_periods_select_own" on public.user_receipt_periods;
create policy "user_receipt_periods_select_own" on public.user_receipt_periods
  for select to authenticated
  using ((select auth.uid()) = user_id);

-- =============================================================================
-- 3. Incremental maintenance trigger in private schema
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
begin
  if tg_op = 'INSERT' then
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
  after insert or update of user_id, purchased_year_month, total_amount or delete
  on public.receipts
  for each row execute function private.sync_user_receipt_periods();

-- Backfill existing receipts into public.user_receipt_periods
insert into public.user_receipt_periods (
  user_id, year_month, year, month, receipt_count, total_amount, updated_at
)
select
  r.user_id,
  r.purchased_year_month,
  substring(r.purchased_year_month from 1 for 4)::smallint,
  substring(r.purchased_year_month from 6 for 2)::smallint,
  count(*)::integer,
  round(coalesce(sum(r.total_amount), 0), 2),
  now()
from public.receipts r
group by r.user_id, r.purchased_year_month
on conflict (user_id, year_month) do update set
  receipt_count = excluded.receipt_count,
  total_amount = excluded.total_amount,
  updated_at = now();

-- =============================================================================
-- 4. SECURITY INVOKER RPC for reading available periods under RLS
-- =============================================================================
create or replace function public.get_available_receipt_periods()
returns table (
  year_month text,
  year smallint,
  month smallint,
  receipt_count integer,
  total_amount numeric
)
language sql
stable
security invoker
set search_path = ''
as $$
  select
    p.year_month,
    p.year,
    p.month,
    p.receipt_count,
    p.total_amount
  from public.user_receipt_periods p
  where p.receipt_count > 0
  order by p.year desc, p.month desc;
$$;

revoke all on function public.get_available_receipt_periods() from public, anon;
grant execute on function public.get_available_receipt_periods() to authenticated;
