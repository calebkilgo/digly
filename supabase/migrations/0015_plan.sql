-- Prompt picks for upcoming days, made from the Discord post or the admin
-- Schedule tab. No row means the day uses the automatic rotation.
-- Safe to run more than once.

create table if not exists public.plan_overrides (
  day integer not null,
  level smallint not null check (level between 1 and 3),
  slug text not null,
  actor text not null,
  decided_at timestamptz not null default now(),
  primary key (day, level)
);
alter table public.plan_overrides enable row level security;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke all on public.plan_overrides from anon, authenticated;
  end if;
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant all on public.plan_overrides to service_role;
  end if;
end $$;
