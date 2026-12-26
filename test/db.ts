import { readFile } from 'node:fs/promises';
import { PGlite, type Transaction } from '@electric-sql/pglite';

const migration = (name: string) =>
  readFile(new URL(`../supabase/migrations/${name}.sql`, import.meta.url), 'utf8');

export const BASE = await migration('0000_base_schema');
export const REFACTOR = await migration('0001_shiftdesk_refactor');
export const ACCESS = await migration('0002_access_control');

/** The parts of a Supabase project the migrations expect, with its default grants. */
const SUPABASE = `
  create role anon; create role authenticated; create role service_role bypassrls;
  create schema auth;
  grant usage on schema auth, public to anon, authenticated, service_role;
  create table auth.users (id uuid primary key default gen_random_uuid(), email text unique);
  create function auth.uid() returns uuid language sql stable
    as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
  alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
`;

/** Wide-open policies, the worst case for a project where 0002 has not run yet. */
export const PERMISSIVE = [
  'organizations',
  'profiles',
  'memberships',
  'services',
  'tickets',
  'ticket_comments',
  'shifts',
]
  .map(
    (t) => `alter table public.${t} enable row level security;
            create policy "anyone signed in" on public.${t} for all to authenticated using (true) with check (true);`
  )
  .join('\n');

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
export const ORG_A = id(1);
export const ORG_B = id(2);
export const SERVICE_A = id(11);
export const SERVICE_B = id(12);
export const TICKET_A = id(21); // raised by ANA
export const TICKET_A2 = id(22); // raised by ALI
export const TICKET_B = id(23); // raised by BEN
export const ANA = id(101); // employee of A
export const ALI = id(102); // employee of A
export const ADA = id(103); // admin of A
export const BEN = id(104); // employee of B
export const BEA = id(105); // admin of B
export const SAM = id(106); // the super admin, through A
export const DUO = id(107); // employee of both A and B
export const NEW = id(108); // signed up, belongs to nothing

const SEED = `
  insert into auth.users (id, email) values
    ('${ANA}', 'ana@example.test'), ('${ALI}', 'ali@example.test'), ('${ADA}', 'ada@example.test'),
    ('${BEN}', 'ben@example.test'), ('${BEA}', 'bea@example.test'), ('${SAM}', 'sam@example.test'),
    ('${DUO}', 'duo@example.test'), ('${NEW}', 'new@example.test');
  insert into profiles (id, full_name) select id, initcap(split_part(email, '@', 1)) from auth.users;
  insert into organizations (id, name, slug) values ('${ORG_A}', 'Org A', 'a'), ('${ORG_B}', 'Org B', 'b');
  insert into memberships (user_id, org_id, role) values
    ('${ANA}', '${ORG_A}', 'EMPLOYEE'), ('${ALI}', '${ORG_A}', 'EMPLOYEE'), ('${ADA}', '${ORG_A}', 'ADMIN'),
    ('${BEN}', '${ORG_B}', 'EMPLOYEE'), ('${BEA}', '${ORG_B}', 'ADMIN'), ('${SAM}', '${ORG_A}', 'SUPER_ADMIN'),
    ('${DUO}', '${ORG_A}', 'EMPLOYEE'), ('${DUO}', '${ORG_B}', 'EMPLOYEE');
  insert into services (id, org_id, name) values ('${SERVICE_A}', '${ORG_A}', 'IT'), ('${SERVICE_B}', '${ORG_B}', 'Repairs');
  insert into tickets (id, org_id, employee_id, service_id, title, description) values
    ('${TICKET_A}', '${ORG_A}', '${ANA}', '${SERVICE_A}', 'Printer', 'Printer is jammed'),
    ('${TICKET_A2}', '${ORG_A}', '${ALI}', '${SERVICE_A}', 'Badge', 'Badge does not open the door'),
    ('${TICKET_B}', '${ORG_B}', '${BEN}', '${SERVICE_B}', 'Lift', 'Lift is stuck');
`;

export async function createDb({ seed = true, access = true, extra = '' } = {}): Promise<PGlite> {
  const db = new PGlite();
  await db.exec(SUPABASE);
  await db.exec(BASE);
  await db.exec(REFACTOR);
  if (extra) await db.exec(extra);
  if (seed) await db.exec(SEED);
  if (access) await db.exec(ACCESS);
  return db;
}

export type DbRole = 'anon' | 'authenticated' | 'service_role';

/** Runs work the way the Supabase API does: one transaction, as a role, carrying the caller's id. */
export function actAs<T>(
  db: PGlite,
  role: DbRole,
  userId: string | null,
  work: (tx: Transaction) => Promise<T>
): Promise<T> {
  return db.transaction(async (tx) => {
    await tx.query(`select set_config('request.jwt.claim.sub', $1, true)`, [userId ?? '']);
    await tx.exec(`set local role ${role}`);
    return work(tx);
  });
}
