-- Site visit counter: single-row stats table + anonymous-safe increment RPC.
-- Visitors only execute record_site_visit() (SECURITY DEFINER); the row itself
-- is readable by authenticated users only (admin portal, after Supabase login).

create table if not exists public.site_stats (
  id int primary key check (id = 1),
  visit_count bigint not null default 0,
  last_visit_at timestamptz,
  updated_at timestamptz not null default now()
);

insert into public.site_stats (id, visit_count)
values (1, 0)
on conflict (id) do nothing;

alter table public.site_stats enable row level security;

drop policy if exists "site_stats admin read" on public.site_stats;
create policy "site_stats admin read"
  on public.site_stats
  for select
  to authenticated
  using (true);

create or replace function public.record_site_visit()
returns bigint
language sql
security definer
set search_path = public
as $$
  insert into public.site_stats (id, visit_count, last_visit_at, updated_at)
  values (1, 1, now(), now())
  on conflict (id) do update
    set visit_count = public.site_stats.visit_count + 1,
        last_visit_at = now(),
        updated_at = now()
  returning visit_count;
$$;

revoke all on function public.record_site_visit() from public;
grant execute on function public.record_site_visit() to anon, authenticated;
