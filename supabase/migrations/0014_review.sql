-- Answer review: approved changes from the admin Review tab go live on the
-- next game day, and the deep tail can be edited. Safe to run more than once.

alter table public.answer_edits add column if not exists effective_day integer;
alter table public.answer_edits add column if not exists deep boolean not null default false;

-- one row per reviewed change; no row means it's still waiting
create table if not exists public.review_decisions (
  change_id text primary key,
  slug text not null,
  status text not null check (status in ('approved', 'denied')),
  note text,
  actor text not null,
  decided_at timestamptz not null default now(),
  published_at timestamptz
);
create index if not exists review_decisions_slug on public.review_decisions (slug);
alter table public.review_decisions enable row level security;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke all on public.review_decisions from anon, authenticated;
  end if;
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant all on public.review_decisions to service_role;
  end if;
end $$;
