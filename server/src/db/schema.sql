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
  source_scan_id text,
  last_scan_at timestamptz,
  alerts_enabled boolean not null default true,
  created_at timestamptz not null default now()
);

-- Additive columns for existing databases that already ran v1 of schema.sql
alter table public.projects
  add column if not exists source_scan_id text,
  add column if not exists last_scan_at timestamptz,
  add column if not exists last_check_at timestamptz,
  add column if not exists last_check_failed_count integer not null default 0;

create index if not exists projects_user_id_created_at_idx
  on public.projects (user_id, created_at desc);

-- Prevent double-click duplicate saves of the same scan by the same user.
-- Plain text column (no FK to scans) so projects survive 30-day scan expiry.
create unique index if not exists projects_user_source_scan_uidx
  on public.projects (user_id, source_scan_id)
  where source_scan_id is not null;

create table if not exists public.project_dependencies (
  project_id uuid not null references public.projects (id) on delete cascade,
  package text not null,
  version text not null,
  type text not null check (type in ('runtime', 'development')),
  last_status text,
  last_risk_label text,
  last_release text,
  last_deprecated boolean not null default false,
  last_warning_signals jsonb not null default '[]'::jsonb,
  last_scoped_less_tested boolean not null default false,
  last_scored_at date,
  last_model_version text,
  primary key (project_id, package)
);

alter table public.project_dependencies
  add column if not exists last_status text,
  add column if not exists last_risk_label text,
  add column if not exists last_release text,
  add column if not exists last_deprecated boolean not null default false,
  add column if not exists last_warning_signals jsonb not null default '[]'::jsonb,
  add column if not exists last_scoped_less_tested boolean not null default false,
  add column if not exists last_scored_at date,
  add column if not exists last_model_version text;

create table if not exists public.alerts (
  id bigserial primary key,
  project_id uuid not null references public.projects (id) on delete cascade,
  package text not null,
  old_status text not null,
  new_status text not null,
  check_date date,
  change_type text,
  old_value text,
  new_value text,
  old_model_version text,
  new_model_version text,
  is_model_change boolean not null default false,
  created_at timestamptz not null default now()
);

alter table public.alerts
  add column if not exists check_date date,
  add column if not exists change_type text,
  add column if not exists old_value text,
  add column if not exists new_value text,
  add column if not exists old_model_version text,
  add column if not exists new_model_version text,
  add column if not exists is_model_change boolean not null default false;

create unique index if not exists alerts_project_date_pkg_type_uidx
  on public.alerts (project_id, check_date, package, change_type)
  where check_date is not null and change_type is not null;

create table if not exists public.project_history (
  id bigserial primary key,
  project_id uuid not null references public.projects (id) on delete cascade,
  check_date date not null,
  high_count integer not null default 0,
  medium_count integer not null default 0,
  low_count integer not null default 0,
  already_quiet_count integer not null default 0,
  not_scored_count integer not null default 0,
  model_version text not null,
  created_at timestamptz not null default now(),
  unique (project_id, check_date)
);

-- Enable Row Level Security on EVERY table.
alter table public.packages enable row level security;
alter table public.snapshots enable row level security;
alter table public.scans enable row level security;
alter table public.projects enable row level security;
alter table public.project_dependencies enable row level security;
alter table public.alerts enable row level security;
alter table public.project_history enable row level security;

-- Server-only tables (packages, snapshots, scans): no anon/authenticated grants or policies.
-- Only the Express API using the server-side SUPABASE_SERVICE_ROLE_KEY can read/write them.
revoke all on table public.packages from anon, authenticated;
revoke all on table public.snapshots from anon, authenticated;
revoke all on table public.scans from anon, authenticated;
revoke all on table public.projects from anon, authenticated;
revoke all on table public.project_dependencies from anon, authenticated;
revoke all on table public.alerts from anon, authenticated;
revoke all on table public.project_history from anon, authenticated;

grant select, insert, update, delete on table public.packages to service_role;
grant select, insert, update, delete on table public.snapshots to service_role;
grant select, insert, update, delete on table public.scans to service_role;
grant select, insert, update, delete on table public.projects to service_role;
grant select, insert, update, delete on table public.project_dependencies to service_role;
grant select, insert, update, delete on table public.alerts to service_role;
grant select, insert, update, delete on table public.project_history to service_role;
grant usage, select on all sequences in schema public to service_role;

-- Atomic save: inserts a project and all its dependencies in a single transaction
-- so a project is never left without its dependencies. Enforces 20-project cap per user.
create or replace function public.save_project_with_deps(
  p_user_id uuid,
  p_name text,
  p_source_scan_id text,
  p_last_scan_at timestamptz,
  p_deps jsonb,
  p_max_projects integer default 20
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_existing public.projects%rowtype;
  v_count integer;
  v_project public.projects%rowtype;
begin
  -- Serialize concurrent project saves per user so the 20-project cap and
  -- duplicate-scan check cannot race across parallel requests.
  perform pg_advisory_xact_lock(hashtext(p_user_id::text));

  if p_source_scan_id is not null then
    select * into v_existing
    from public.projects
    where user_id = p_user_id and source_scan_id = p_source_scan_id
    limit 1;
    if found then
      return jsonb_build_object('status', 'duplicate', 'project', to_jsonb(v_existing));
    end if;
  end if;

  select count(*) into v_count
  from public.projects
  where user_id = p_user_id;

  if v_count >= p_max_projects then
    return jsonb_build_object('status', 'limit_reached');
  end if;

  insert into public.projects (user_id, name, source_scan_id, last_scan_at)
  values (p_user_id, p_name, p_source_scan_id, p_last_scan_at)
  returning * into v_project;

  insert into public.project_dependencies (
    project_id, package, version, type,
    last_status, last_risk_label, last_release,
    last_deprecated, last_warning_signals,
    last_scoped_less_tested, last_scored_at, last_model_version
  )
  select
    v_project.id,
    d->>'package',
    coalesce(d->>'version', ''),
    d->>'type',
    d->>'last_status',
    d->>'last_risk_label',
    d->>'last_release',
    coalesce((d->>'last_deprecated')::boolean, false),
    coalesce(d->'last_warning_signals', '[]'::jsonb),
    coalesce((d->>'last_scoped_less_tested')::boolean, false),
    case when nullif(d->>'last_scored_at', '') is null then null else (d->>'last_scored_at')::date end,
    d->>'last_model_version'
  from jsonb_array_elements(coalesce(p_deps, '[]'::jsonb)) as d;

  insert into public.project_history (
    project_id, check_date, high_count, medium_count, low_count,
    already_quiet_count, not_scored_count, model_version
  )
  select
    v_project.id,
    coalesce(p_last_scan_at::date, current_date),
    count(*) filter (where last_status = 'high'),
    count(*) filter (where last_status = 'medium'),
    count(*) filter (where last_status = 'low'),
    count(*) filter (where last_status = 'already_quiet'),
    count(*) filter (where last_status not in ('high', 'medium', 'low', 'already_quiet') or last_status is null),
    coalesce(max(last_model_version), 'lgbm-no-dl-v1')
  from public.project_dependencies
  where project_id = v_project.id
  on conflict (project_id, check_date) do nothing;

  return jsonb_build_object('status', 'created', 'project', to_jsonb(v_project));
end;
$$;

revoke all on function public.save_project_with_deps(uuid, text, text, timestamptz, jsonb, integer) from public, anon, authenticated;
grant execute on function public.save_project_with_deps(uuid, text, text, timestamptz, jsonb, integer) to service_role;

-- F7 atomic weekly re-score write: updates dependencies, inserts changes into alerts,
-- upserts project_history, and updates projects.last_check_at in ONE transaction.
create or replace function public.apply_project_rescore(
  p_project_id uuid,
  p_check_at timestamptz,
  p_check_date date,
  p_model_version text,
  p_dep_updates jsonb,
  p_changes jsonb,
  p_failed_count integer,
  p_update_last_check boolean
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  -- Update only successfully checked dependencies (or confirmed 404/unpublished -> unavailable).
  update public.project_dependencies pd
  set
    last_status = u->>'last_status',
    last_risk_label = u->>'last_risk_label',
    last_release = u->>'last_release',
    last_deprecated = coalesce((u->>'last_deprecated')::boolean, false),
    last_warning_signals = coalesce(u->'last_warning_signals', '[]'::jsonb),
    last_scoped_less_tested = coalesce((u->>'last_scoped_less_tested')::boolean, false),
    last_scored_at = case when nullif(u->>'last_scored_at', '') is null then null else (u->>'last_scored_at')::date end,
    last_model_version = u->>'last_model_version'
  from jsonb_array_elements(coalesce(p_dep_updates, '[]'::jsonb)) as u
  where pd.project_id = p_project_id
    and pd.package = u->>'package';

  -- Record detected changes idempotently (old_status / new_status always populated for NOT NULL).
  insert into public.alerts (
    project_id, package, old_status, new_status,
    check_date, change_type, old_value, new_value,
    old_model_version, new_model_version, is_model_change
  )
  select
    p_project_id,
    c->>'package',
    coalesce(c->>'old_status', 'unknown'),
    coalesce(c->>'new_status', 'unknown'),
    p_check_date,
    c->>'change_type',
    c->>'old_value',
    c->>'new_value',
    c->>'old_model_version',
    c->>'new_model_version',
    coalesce((c->>'is_model_change')::boolean, false)
  from jsonb_array_elements(coalesce(p_changes, '[]'::jsonb)) as c
  on conflict (project_id, check_date, package, change_type) where check_date is not null and change_type is not null
  do update set
    old_status = excluded.old_status,
    new_status = excluded.new_status,
    old_value = excluded.old_value,
    new_value = excluded.new_value,
    old_model_version = excluded.old_model_version,
    new_model_version = excluded.new_model_version,
    is_model_change = excluded.is_model_change;

  if p_update_last_check then
    insert into public.project_history (
      project_id, check_date, high_count, medium_count, low_count,
      already_quiet_count, not_scored_count, model_version
    )
    select
      p_project_id,
      p_check_date,
      count(*) filter (where last_status = 'high'),
      count(*) filter (where last_status = 'medium'),
      count(*) filter (where last_status = 'low'),
      count(*) filter (where last_status = 'already_quiet'),
      count(*) filter (where last_status not in ('high', 'medium', 'low', 'already_quiet') or last_status is null),
      p_model_version
    from public.project_dependencies
    where project_id = p_project_id
    on conflict (project_id, check_date) do update set
      high_count = excluded.high_count,
      medium_count = excluded.medium_count,
      low_count = excluded.low_count,
      already_quiet_count = excluded.already_quiet_count,
      not_scored_count = excluded.not_scored_count,
      model_version = excluded.model_version;

    update public.projects
    set
      last_check_at = p_check_at,
      last_check_failed_count = p_failed_count
    where id = p_project_id;
  else
    update public.projects
    set last_check_failed_count = p_failed_count
    where id = p_project_id;
  end if;
end;
$$;

revoke all on function public.apply_project_rescore(uuid, timestamptz, date, text, jsonb, jsonb, integer, boolean) from public, anon, authenticated;
grant execute on function public.apply_project_rescore(uuid, timestamptz, date, text, jsonb, jsonb, integer, boolean) to service_role;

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
