-- ============================================================================
-- Access control (idempotent, safe to run again).
--
-- The browser talks to Supabase directly with a public key, so these rules, not
-- the API routes, are what finally decides who can read or change a row.
--
-- WARNING for an existing project: this REPLACES every policy on the seven
-- tables below, because one forgotten permissive policy would undo the rest.
-- Save the current ones first:
--   select * from pg_policies where schemaname = 'public';
--
-- Running 0001 again brings back its wider comment policies. Run this file
-- again after it.
-- ============================================================================

begin;

-- ---------------------------------------------------------------------------
-- Who is asking. These read memberships as the owner, which avoids a policy on
-- memberships having to consult itself. They only ever describe the caller.
-- ---------------------------------------------------------------------------
create schema if not exists private;
revoke all on schema private from public;
grant usage on schema private to authenticated;

create or replace function private.is_super_admin()
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.memberships
     where user_id = auth.uid() and role::text = 'SUPER_ADMIN'
  );
$$;

create or replace function private.admin_org_ids()
returns setof uuid language sql stable security definer set search_path = '' as $$
  select org_id from public.memberships
   where user_id = auth.uid() and role::text in ('ADMIN', 'SUPER_ADMIN');
$$;

create or replace function private.member_org_ids()
returns setof uuid language sql stable security definer set search_path = '' as $$
  select org_id from public.memberships where user_id = auth.uid();
$$;

revoke execute on all functions in schema private from public;
grant execute on function private.is_super_admin(), private.admin_org_ids(), private.member_org_ids()
  to authenticated;

-- ---------------------------------------------------------------------------
-- Start from nothing: drop old policies, turn row-level security on, and take
-- away every write. Each write the app needs is granted back below.
-- ---------------------------------------------------------------------------
do $$
declare
  t text;
  p record;
begin
  foreach t in array array[
    'organizations', 'profiles', 'memberships', 'services', 'tickets', 'ticket_comments', 'shifts'
  ] loop
    for p in select policyname from pg_policies where schemaname = 'public' and tablename = t loop
      execute format('drop policy %I on public.%I', p.policyname, t);
    end loop;
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
    execute format('grant select, insert, update, delete on public.%I to service_role', t);
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- memberships and profiles: readable here, written only by the server
-- ---------------------------------------------------------------------------
create policy memberships_select on public.memberships for select to authenticated using (
  user_id = (select auth.uid())
  or org_id in (select private.admin_org_ids())
  or (select private.is_super_admin())
);

create policy profiles_select on public.profiles for select to authenticated using (
  id = (select auth.uid())
  or id in (
    select m.user_id from public.memberships m where m.org_id in (select private.admin_org_ids())
  )
  or (select private.is_super_admin())
);

alter table public.memberships drop constraint if exists memberships_role_check;
-- "not valid" checks new writes without failing on old rows.
alter table public.memberships add constraint memberships_role_check
  check (role::text in ('SUPER_ADMIN', 'ADMIN', 'EMPLOYEE')) not valid;

-- The platform must always have a super admin. The lock makes two super admins
-- who demote each other at the same moment take turns, so the second one fails.
create or replace function private.keep_a_super_admin()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if old.role::text = 'SUPER_ADMIN'
     and (tg_op = 'DELETE' or new.role::text is distinct from 'SUPER_ADMIN') then
    perform pg_advisory_xact_lock(hashtext('shiftdesk.super_admin'));
    if not exists (
      select 1 from public.memberships
       where role::text = 'SUPER_ADMIN' and (user_id, org_id) <> (old.user_id, old.org_id)
    ) then
      raise exception 'The last super admin cannot be removed' using errcode = 'SD001';
    end if;
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$$;

drop trigger if exists memberships_keep_super_admin on public.memberships;
create trigger memberships_keep_super_admin
  before update or delete on public.memberships
  for each row execute function private.keep_a_super_admin();

-- First-run setup. Same lock, so of two callers one gets an organization id and
-- the other gets null. Only the server may call it, after checking the caller
-- against BOOTSTRAP_OWNER_EMAIL.
create or replace function public.bootstrap_super_admin(p_user_id uuid, p_org_name text, p_org_slug text)
returns uuid language plpgsql set search_path = '' as $$
declare
  v_org uuid;
begin
  perform pg_advisory_xact_lock(hashtext('shiftdesk.super_admin'));
  if exists (select 1 from public.memberships where role::text = 'SUPER_ADMIN') then
    return null;
  end if;

  select org_id into v_org from public.memberships where user_id = p_user_id order by org_id limit 1;
  if v_org is null then
    insert into public.organizations (name, slug) values (p_org_name, p_org_slug) returning id into v_org;
    insert into public.memberships (user_id, org_id, role) values (p_user_id, v_org, 'SUPER_ADMIN');
  else
    update public.memberships set role = 'SUPER_ADMIN' where user_id = p_user_id and org_id = v_org;
  end if;
  return v_org;
end;
$$;

revoke execute on function public.bootstrap_super_admin(uuid, text, text) from public, anon, authenticated;
grant execute on function public.bootstrap_super_admin(uuid, text, text) to service_role;

-- ---------------------------------------------------------------------------
-- organizations and services: members read, super admins create
-- ---------------------------------------------------------------------------
create policy organizations_select on public.organizations for select to authenticated using (
  id in (select private.member_org_ids()) or (select private.is_super_admin())
);
create policy organizations_insert on public.organizations for insert to authenticated
  with check ((select private.is_super_admin()));
grant insert on public.organizations to authenticated;

create policy services_select on public.services for select to authenticated using (
  org_id in (select private.member_org_ids()) or (select private.is_super_admin())
);
create policy services_insert on public.services for insert to authenticated
  with check ((select private.is_super_admin()));
grant insert on public.services to authenticated;

-- ---------------------------------------------------------------------------
-- tickets: the reporter and the assignee see their own, admins see the
-- organization's. Column grants keep the reporter, organization and timestamps
-- out of reach of a hand-written request.
-- ---------------------------------------------------------------------------
create policy tickets_select on public.tickets for select to authenticated using (
  org_id in (select private.admin_org_ids())
  or (select private.is_super_admin())
  or (
    org_id in (select private.member_org_ids())
    and (employee_id = (select auth.uid()) or assignee_id = (select auth.uid()))
  )
);

create policy tickets_insert on public.tickets for insert to authenticated with check (
  employee_id = (select auth.uid())
  and org_id in (select private.member_org_ids())
  and status = 'OPEN'
  and exists (
    select 1 from public.services s where s.id = tickets.service_id and s.org_id = tickets.org_id
  )
);
grant insert (org_id, employee_id, service_id, title, description, priority, status)
  on public.tickets to authenticated;

create policy tickets_update on public.tickets for update to authenticated
  using (org_id in (select private.admin_org_ids()) or (select private.is_super_admin()))
  with check (org_id in (select private.admin_org_ids()) or (select private.is_super_admin()));
grant update (status, priority, assignee_id) on public.tickets to authenticated;

create index if not exists tickets_employee_idx on public.tickets (employee_id, created_at desc);

-- ---------------------------------------------------------------------------
-- ticket_comments: whoever can see the ticket can read and add to its thread.
-- The subquery runs under the ticket policy above, so the rule lives in one place.
-- ---------------------------------------------------------------------------
create policy ticket_comments_select on public.ticket_comments for select to authenticated using (
  exists (select 1 from public.tickets t where t.id = ticket_comments.ticket_id)
);
create policy ticket_comments_insert on public.ticket_comments for insert to authenticated with check (
  author_id = (select auth.uid())
  and exists (select 1 from public.tickets t where t.id = ticket_comments.ticket_id)
);
grant insert (ticket_id, author_id, body) on public.ticket_comments to authenticated;

-- ---------------------------------------------------------------------------
-- shifts: one open shift per person, with times set by the database
-- ---------------------------------------------------------------------------
create policy shifts_select on public.shifts for select to authenticated using (
  user_id = (select auth.uid())
  or org_id in (select private.admin_org_ids())
  or (select private.is_super_admin())
);
create policy shifts_insert on public.shifts for insert to authenticated with check (
  user_id = (select auth.uid()) and org_id in (select private.member_org_ids())
);
grant insert (org_id, user_id, start_at, start_geo, start_address) on public.shifts to authenticated;

-- Only an open shift can be changed, so a finished one is final for its owner.
create policy shifts_update on public.shifts for update to authenticated
  using (user_id = (select auth.uid()) and end_at is null)
  with check (user_id = (select auth.uid()));
grant update (end_at, end_geo) on public.shifts to authenticated;

-- An employee cannot choose the time of a punch. The server key and the SQL
-- editor have no auth.uid(), so an owner can still correct a record.
create or replace function private.stamp_shift()
returns trigger language plpgsql set search_path = '' as $$
begin
  if auth.uid() is not null then
    if tg_op = 'INSERT' then
      new.start_at := now();
    else
      new.end_at := now();
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists shifts_stamp on public.shifts;
create trigger shifts_stamp
  before insert or update on public.shifts
  for each row execute function private.stamp_shift();

-- Where a person already has several open shifts, keep the newest and end each
-- older one when the next began.
update public.shifts s
   set end_at = coalesce(o.next_start, now())
  from (
    select id,
           lag(start_at) over w as next_start,
           row_number() over w as position
      from public.shifts
     where end_at is null
    window w as (partition by user_id order by start_at desc nulls last, id desc)
  ) o
 where s.id = o.id and o.position > 1;

alter table public.shifts drop constraint if exists shifts_geo_check;
alter table public.shifts add constraint shifts_geo_check check (
  (start_geo is null or coalesce(
    (start_geo::jsonb ->> 'lat')::float8 between -90 and 90
    and (start_geo::jsonb ->> 'lng')::float8 between -180 and 180, false))
  and (end_geo is null or coalesce(
    (end_geo::jsonb ->> 'lat')::float8 between -90 and 90
    and (end_geo::jsonb ->> 'lng')::float8 between -180 and 180, false))
) not valid;

create unique index if not exists shifts_one_open_per_person on public.shifts (user_id) where end_at is null;
create index if not exists shifts_org_start_idx on public.shifts (org_id, start_at desc);

-- ---------------------------------------------------------------------------
-- Read functions used by the admin dashboard. Dropped first because an older
-- hand-made version may return different columns, or skip the caller check.
-- ---------------------------------------------------------------------------
drop function if exists public.my_org_rows();
create function public.my_org_rows()
returns table (id uuid, name text, slug text)
language sql stable security invoker set search_path = '' as $$
  select o.id, o.name::text, o.slug::text
    from public.organizations o
   where o.id in (select private.admin_org_ids()) or (select private.is_super_admin())
   order by o.name;
$$;

-- Emails live in auth.users, which only the function owner can read.
drop function if exists public.get_members(uuid);
create function public.get_members(p_org_id uuid)
returns table (user_id uuid, org_id uuid, role text, email text, full_name text)
language sql stable security definer set search_path = '' as $$
  select m.user_id, m.org_id, m.role::text, u.email::text, p.full_name::text
    from public.memberships m
    join auth.users u on u.id = m.user_id
    left join public.profiles p on p.id = m.user_id
   where m.org_id = p_org_id
     and (p_org_id in (select private.admin_org_ids()) or (select private.is_super_admin()))
   order by p.full_name nulls last, u.email;
$$;

revoke execute on function public.my_org_rows(), public.get_members(uuid) from public, anon;
grant execute on function public.my_org_rows(), public.get_members(uuid) to authenticated;

create index if not exists memberships_org_idx on public.memberships (org_id);

commit;

-- Tell the Supabase API about the new and replaced functions.
notify pgrst, 'reload schema';
