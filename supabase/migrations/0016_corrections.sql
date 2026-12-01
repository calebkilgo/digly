-- What autocorrect changed ("chiwawa" counted as Chihuahua), counted per
-- prompt, so admins can spot bad corrections and block them. A blocked
-- spelling never counts and is never corrected again.
-- Safe to run more than once.

create table if not exists public.corrections (
  slug text not null,
  text text not null,
  answer_id text not null,
  kind text not null,
  n integer not null default 1,
  blocked boolean not null default false,
  last_at timestamptz not null default now(),
  primary key (slug, text)
);
alter table public.corrections enable row level security;

-- one round trip per corrected guess: add it, or count it again
create or replace function public.digly_log_correction(p_slug text, p_text text, p_answer text, p_kind text)
returns void
language sql
security definer
set search_path = public
as $$
  insert into public.corrections (slug, text, answer_id, kind)
  values (p_slug, p_text, p_answer, p_kind)
  on conflict (slug, text) do update
    set n = corrections.n + 1, answer_id = excluded.answer_id, kind = excluded.kind, last_at = now();
$$;

do $$
begin
  revoke all on function public.digly_log_correction(text, text, text, text) from public;
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke all on public.corrections from anon, authenticated;
    revoke all on function public.digly_log_correction(text, text, text, text) from anon, authenticated;
  end if;
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant all on public.corrections to service_role;
    grant execute on function public.digly_log_correction(text, text, text, text) to service_role;
  end if;
end $$;
