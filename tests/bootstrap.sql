-- Only for an isolated Postgres test database, not for Supabase production.
create role anon;
create role authenticated;
create role service_role;
create schema auth;
create function auth.uid() returns uuid language sql stable
as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
create table auth.users(id uuid primary key);
create table auth.identities(
  user_id uuid not null references auth.users,
  provider text not null,
  provider_id text not null,
  identity_data jsonb not null,
  created_at timestamptz not null default now(),
  unique(provider,provider_id)
);
create function public.test_assert(p_pass boolean,p_message text) returns void language plpgsql
as $$ begin if p_pass is distinct from true then raise exception 'Test failed: %',p_message; end if; end $$;

-- A v1 status should survive the upgrade.
create table public.season_events (
  season_id text, event_id text, status text, unlocked boolean,
  primary key (season_id,event_id)
);
insert into public.season_events values ('december-2026','mystery-bag','done',false);
