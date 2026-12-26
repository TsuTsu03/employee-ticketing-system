-- ============================================================================
-- Base schema, for a NEW Supabase project only.
--
-- The original tables were created by hand in the Supabase dashboard, so this
-- file is reconstructed from what the application reads and writes. If the
-- memberships table already exists it does nothing, so it is safe to run
-- against a live project by mistake.
--
-- Run order: 0000, 0001, 0002. Row-level security is on from the start with no
-- policies, so nothing is readable until 0002 adds them.
-- ============================================================================

do $$
begin
  if to_regclass('public.memberships') is not null then
    raise notice 'Tables already exist, base schema skipped.';
    return;
  end if;

  create table public.organizations (
    id uuid primary key default gen_random_uuid(),
    name text not null check (length(trim(name)) > 0),
    slug text not null unique,
    is_active boolean not null default true,
    created_at timestamptz not null default now()
  );

  create table public.profiles (
    id uuid primary key references auth.users (id) on delete cascade,
    full_name text,
    created_at timestamptz not null default now()
  );

  create table public.memberships (
    user_id uuid not null references auth.users (id) on delete cascade,
    org_id uuid not null references public.organizations (id) on delete cascade,
    role text not null default 'EMPLOYEE',
    created_at timestamptz not null default now(),
    primary key (user_id, org_id)
  );

  create table public.services (
    id uuid primary key default gen_random_uuid(),
    org_id uuid not null references public.organizations (id) on delete cascade,
    name text not null check (length(trim(name)) > 0),
    created_at timestamptz not null default now()
  );

  -- No "on delete cascade" for the person: tickets and shifts are records, so
  -- an account that has them cannot be deleted. Remove its membership instead.
  create table public.tickets (
    id uuid primary key default gen_random_uuid(),
    org_id uuid not null references public.organizations (id) on delete cascade,
    employee_id uuid not null references auth.users (id),
    service_id uuid references public.services (id) on delete set null,
    description text,
    status text not null default 'OPEN',
    created_at timestamptz not null default now()
  );

  create table public.shifts (
    id uuid primary key default gen_random_uuid(),
    org_id uuid not null references public.organizations (id) on delete cascade,
    user_id uuid not null references auth.users (id),
    start_at timestamptz not null default now(),
    end_at timestamptz,
    start_geo jsonb,
    end_geo jsonb,
    start_address text
  );

  alter table public.organizations enable row level security;
  alter table public.profiles enable row level security;
  alter table public.memberships enable row level security;
  alter table public.services enable row level security;
  alter table public.tickets enable row level security;
  alter table public.shifts enable row level security;
end $$;
