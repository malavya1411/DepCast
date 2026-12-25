-- DepCast Supabase PostgreSQL schema.
-- Service-role key MUST stay server-side only (never exposed to the client).
-- Row Level Security (RLS) is enabled on ALL tables.

create table if not exists public.packages (
  name text primary key,
  metadata jsonb not null,
  fetched_at timestamptz not null default now()
);

create table if not exists public.snapshots (
  id bigserial primary key,
  package text not null,
  date date not null,
  features jsonb,
  score double precision,
  status text not null,
  model_version text not null,
  created_at timestamptz not null default now()
);
create index if not exists snapshots_package_date_idx on public.snapshots (package, date desc);

create table if not exists public.scans (
  id text primary key,
  state text not null,
  total integer not null default 0,
  done integer not null default 0,
  results jsonb not null default '[]'::jsonb,
  meta jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '30 days')
);
create index if not exists scans_expires_at_idx on public.scans (expires_at);

-- P1 tables (created now so RLS is locked down from day one)
create table if not exists public.projects (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  name text not null,
  alerts_enabled boolean not null default true,
  created_at timestamptz not null default now()
);

create table if not exists public.project_dependencies (
  project_id uuid not null references public.projects (id) on delete cascade,
  package text not null,
  version text not null,
  type text not null check (type in ('runtime', 'development')),
  primary key (project_id, package)
);

create table if not exists public.alerts (
  id bigserial primary key,
  project_id uuid not null references public.projects (id) on delete cascade,
  package text not null,
  old_status text not null,
  new_status text not null,
  created_at timestamptz not null default now()
);

-- Enable Row Level Security on EVERY table.
alter table public.packages enable row level security;
alter table public.snapshots enable row level security;
alter table public.scans enable row level security;
alter table public.projects enable row level security;
alter table public.project_dependencies enable row level security;
alter table public.alerts enable row level security;

-- Server-only tables (packages, snapshots, scans): no anon/authenticated grants or policies.
-- Only the Express API using the server-side SUPABASE_SERVICE_ROLE_KEY can read/write them.
revoke all on table public.packages from anon, authenticated;
revoke all on table public.snapshots from anon, authenticated;
revoke all on table public.scans from anon, authenticated;
revoke all on table public.projects from anon, authenticated;
revoke all on table public.project_dependencies from anon, authenticated;
revoke all on table public.alerts from anon, authenticated;

grant select, insert, update, delete on table public.packages to service_role;
grant select, insert, update, delete on table public.snapshots to service_role;
grant select, insert, update, delete on table public.scans to service_role;
grant select, insert, update, delete on table public.projects to service_role;
grant select, insert, update, delete on table public.project_dependencies to service_role;
grant select, insert, update, delete on table public.alerts to service_role;
grant usage, select on all sequences in schema public to service_role;

-- P1 user-owned tables: users can only access their own rows (when authenticated grants are added in P1).
drop policy if exists "users manage own projects" on public.projects;
create policy "users manage own projects"
  on public.projects for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists "users manage own project dependencies" on public.project_dependencies;
create policy "users manage own project dependencies"
  on public.project_dependencies for all
  using (exists (
    select 1 from public.projects p
    where p.id = project_dependencies.project_id and p.user_id = auth.uid()
  ))
  with check (exists (
    select 1 from public.projects p
    where p.id = project_dependencies.project_id and p.user_id = auth.uid()
  ));

drop policy if exists "users read own alerts" on public.alerts;
create policy "users read own alerts"
  on public.alerts for select
  using (exists (
    select 1 from public.projects p
    where p.id = alerts.project_id and p.user_id = auth.uid()
  ));
