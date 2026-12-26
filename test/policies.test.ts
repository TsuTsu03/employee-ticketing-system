// What the database itself allows when someone skips the app and calls the
// Supabase API by hand with their own session.
import assert from 'node:assert/strict';
import { after, afterEach, beforeEach, test } from 'node:test';
import type { PGlite } from '@electric-sql/pglite';

import {
  ACCESS,
  ADA,
  ALI,
  ANA,
  BASE,
  BEA,
  BEN,
  DUO,
  NEW,
  ORG_A,
  ORG_B,
  PERMISSIVE,
  REFACTOR,
  SAM,
  SERVICE_A,
  SERVICE_B,
  TICKET_A,
  TICKET_A2,
  TICKET_B,
  actAs,
  createDb,
} from './db.ts';

// Starts from wide-open policies to prove the migration removes what it finds.
const template = await createDb({ extra: PERMISSIVE });
let db: PGlite;
beforeEach(async () => {
  db = (await template.clone()) as PGlite;
});
afterEach(() => db.close());
after(() => template.close());

const TABLES = [
  'organizations',
  'profiles',
  'memberships',
  'services',
  'tickets',
  'ticket_comments',
  'shifts',
];
const as = (userId: string, sql: string, params: unknown[] = []) =>
  actAs(
    db,
    'authenticated',
    userId,
    async (tx) => (await tx.query<Record<string, unknown>>(sql, params)).rows
  );
const ids = async (userId: string, sql: string) =>
  (await as(userId, sql)).map((row) => Object.values(row)[0]).sort();
const refused = (work: Promise<unknown>) =>
  assert.rejects(work, /row-level security|permission denied/);
const roleOf = async (userId: string, orgId: string) =>
  (
    await db.query<{ role: string }>(
      'select role from memberships where user_id = $1 and org_id = $2',
      [userId, orgId]
    )
  ).rows[0]?.role;

test('every table has row-level security on', async () => {
  const { rows } = await db.query<{ relname: string }>(
    `select relname from pg_class where relnamespace = 'public'::regnamespace and relkind = 'r' and relrowsecurity`
  );
  assert.deepEqual(rows.map((r) => r.relname).sort(), [...TABLES].sort());
});

test('an anonymous visitor can read and write nothing', async () => {
  const anon = (sql: string) => actAs(db, 'anon', null, (tx) => tx.query(sql));
  for (const table of TABLES) {
    await refused(anon(`select * from ${table}`));
    await refused(anon(`delete from ${table}`));
  }
  await refused(anon(`insert into organizations (name, slug) values ('x', 'x')`));
  await refused(anon(`select * from get_members('${ORG_A}')`));
  await refused(anon('select * from my_org_rows()'));
});

test('someone who signed up without an invitation sees only their own profile', async () => {
  for (const table of TABLES.filter((t) => t !== 'profiles')) {
    assert.deepEqual(await as(NEW, `select * from ${table}`), [], table);
  }
  assert.deepEqual(await ids(NEW, 'select id from profiles'), [NEW]);
});

test('nobody can write a membership, not even a super admin', async () => {
  for (const user of [NEW, ANA, ADA, SAM]) {
    await refused(as(user, `insert into memberships values ('${NEW}', '${ORG_A}', 'SUPER_ADMIN')`));
    await refused(as(user, `update memberships set role = 'SUPER_ADMIN' where user_id = '${ANA}'`));
    await refused(as(user, `delete from memberships where user_id = '${ANA}'`));
  }
  assert.equal(await roleOf(ANA, ORG_A), 'EMPLOYEE');
});

test('an employee sees their own rows, not their colleagues', async () => {
  assert.deepEqual(await ids(ANA, 'select id from tickets'), [TICKET_A]);
  assert.deepEqual(await ids(ANA, 'select user_id from memberships'), [ANA]);
  assert.deepEqual(await ids(ANA, 'select id from profiles'), [ANA]);
  assert.deepEqual(await ids(ANA, 'select id from organizations'), [ORG_A]);
  assert.deepEqual(await ids(ANA, 'select id from services'), [SERVICE_A]);
  assert.deepEqual(await as(ANA, `select * from get_members('${ORG_A}')`), []);
  assert.deepEqual(await as(ANA, 'select * from my_org_rows()'), []);
});

test('an admin sees their organization and nothing of another', async () => {
  assert.deepEqual(await ids(ADA, 'select id from tickets'), [TICKET_A, TICKET_A2]);
  assert.deepEqual(await ids(BEA, 'select id from tickets'), [TICKET_B]);
  assert.deepEqual(await ids(BEA, 'select user_id from memberships'), [BEN, BEA, DUO]);
  assert.deepEqual(await ids(BEA, 'select id from my_org_rows()'), [ORG_B]);
  assert.deepEqual(await ids(BEA, `select user_id from get_members('${ORG_B}')`), [BEN, BEA, DUO]);
  assert.deepEqual(await as(BEA, `select * from get_members('${ORG_A}')`), []);
});

test('a super admin sees every organization', async () => {
  assert.deepEqual(await ids(SAM, 'select id from tickets'), [TICKET_A, TICKET_A2, TICKET_B]);
  assert.deepEqual(await ids(SAM, 'select id from my_org_rows()'), [ORG_A, ORG_B]);
  assert.equal((await as(SAM, `select * from get_members('${ORG_B}')`)).length, 3);
});

test('only a super admin creates organizations and services', async () => {
  for (const user of [ANA, ADA]) {
    await refused(as(user, `insert into organizations (name, slug) values ('C', 'c')`));
    await refused(as(user, `insert into services (org_id, name) values ('${ORG_A}', 'C')`));
  }
  await as(SAM, `insert into organizations (name, slug) values ('C', 'c')`);
  await as(SAM, `insert into services (org_id, name) values ('${ORG_B}', 'C')`);
});

test('tickets: filed as yourself, for a service of your organization, always open', async () => {
  const file = (user: string, org: string, employee: string, service: string, status = 'OPEN') =>
    as(
      user,
      `insert into tickets (org_id, employee_id, service_id, description, status) values ($1, $2, $3, 'x', $4) returning id`,
      [org, employee, service, status]
    );
  assert.equal((await file(ANA, ORG_A, ANA, SERVICE_A)).length, 1);
  await refused(file(ANA, ORG_A, ALI, SERVICE_A));
  await refused(file(ANA, ORG_B, ANA, SERVICE_B));
  await refused(file(DUO, ORG_A, DUO, SERVICE_B));
  await refused(file(ANA, ORG_A, ANA, SERVICE_A, 'RESOLVED'));
  await refused(
    as(
      ANA,
      `insert into tickets (org_id, employee_id, service_id, created_at) values ('${ORG_A}', '${ANA}', '${SERVICE_A}', '2020-01-01')`
    )
  );
});

test('tickets: changed by an admin of that organization, and only the working fields', async () => {
  const resolve = (user: string) =>
    as(user, `update tickets set status = 'RESOLVED' where id = '${TICKET_A}' returning id`);
  assert.equal((await resolve(ANA)).length, 0, 'the reporter');
  assert.equal((await resolve(BEA)).length, 0, 'an admin of another organization');
  assert.equal((await resolve(ADA)).length, 1);
  assert.equal((await resolve(SAM)).length, 1);
  await refused(as(ADA, `update tickets set employee_id = '${ADA}' where id = '${TICKET_A}'`));
  await refused(as(ADA, `update tickets set org_id = '${ORG_B}' where id = '${TICKET_A}'`));
  await refused(as(ADA, `delete from tickets where id = '${TICKET_A}'`));
});

test('comments follow the ticket: reporter, assignee and admins', async () => {
  const comment = (user: string, author = user) =>
    as(
      user,
      `insert into ticket_comments (ticket_id, author_id, body) values ('${TICKET_A}', '${author}', 'hi')`
    );
  await comment(ANA);
  await comment(ADA);
  await comment(SAM);
  await refused(comment(ALI));
  await refused(comment(BEA));
  await refused(comment(ADA, ANA));
  assert.equal((await as(ALI, 'select * from ticket_comments')).length, 0);
  assert.equal((await as(BEA, 'select * from ticket_comments')).length, 0);

  await as(ADA, `update tickets set assignee_id = '${ALI}' where id = '${TICKET_A}'`);
  assert.equal((await as(ALI, 'select * from ticket_comments')).length, 3);
  await refused(as(ANA, `update ticket_comments set body = 'edited'`));
});

test('losing a membership ends access to old tickets', async () => {
  await db.exec(`delete from memberships where user_id = '${ANA}'`);
  assert.deepEqual(await as(ANA, 'select id from tickets'), []);
});

const GEO = `'{"lat":14.6,"lng":121,"accuracy":9}'`;

test('shifts: the database sets the times and a finished shift is final', async () => {
  const [open] = await as(
    ANA,
    `insert into shifts (org_id, user_id, start_at, start_geo) values ('${ORG_A}', '${ANA}', '2020-01-01', ${GEO})
     returning start_at > now() - interval '1 minute' as fresh`
  );
  assert.equal(open.fresh, true, 'a backdated start is replaced');

  await refused(as(ANA, `update shifts set start_at = '2020-01-01'`));
  await refused(as(ANA, `update shifts set start_address = 'Office'`));
  const [closed] = await as(
    ANA,
    `update shifts set end_at = '2030-01-01', end_geo = ${GEO} returning end_at <= now() as honest`
  );
  assert.equal(closed.honest, true, 'a future end is replaced');
  assert.equal((await as(ANA, `update shifts set end_at = now() returning id`)).length, 0);
  await refused(as(ANA, 'delete from shifts'));
});

test('shifts: own organization, one open at a time, real coordinates', async () => {
  const start = (user: string, org: string, person = user, geo = GEO) =>
    as(
      user,
      `insert into shifts (org_id, user_id, start_geo) values ('${org}', '${person}', ${geo})`
    );
  await refused(start(ANA, ORG_B));
  await refused(start(ANA, ORG_A, ALI));
  for (const bad of [`'{"lat":91,"lng":0}'`, `'{"lat":0,"lng":181}'`, `'{}'`, `'[]'`]) {
    await assert.rejects(start(ANA, ORG_A, ANA, bad), /shifts_geo_check/);
  }
  await start(ANA, ORG_A);
  await assert.rejects(start(ANA, ORG_A), /shifts_one_open_per_person/);
  await start(DUO, ORG_A);
  await assert.rejects(start(DUO, ORG_B), /shifts_one_open_per_person/, 'across organizations too');

  assert.equal((await as(ALI, 'select * from shifts')).length, 0);
  assert.equal((await as(BEA, 'select * from shifts')).length, 0);
  assert.equal((await as(ADA, 'select * from shifts')).length, 2);
  assert.equal((await as(ADA, `update shifts set end_at = now() returning id`)).length, 0);
});

test('the owner can still correct a shift from the SQL editor', async () => {
  await db.exec(`insert into shifts (org_id, user_id, start_at) values ('${ORG_A}', '${ANA}', '2026-01-01T08:00Z');
                 update shifts set end_at = '2026-01-01T17:00Z'`);
  const { rows } = await db.query<{ hours: number }>(
    'select extract(epoch from end_at - start_at)::int / 3600 as hours from shifts'
  );
  assert.equal(rows[0].hours, 9);
});

test('the last super admin cannot be demoted or removed by anyone', async () => {
  await assert.rejects(
    db.exec(`update memberships set role = 'ADMIN' where user_id = '${SAM}'`),
    /last super admin/
  );
  await assert.rejects(
    db.exec(`delete from memberships where user_id = '${SAM}'`),
    /last super admin/
  );
  await db.exec(`update memberships set role = 'SUPER_ADMIN' where user_id = '${ADA}'`);
  await assert.rejects(
    db.exec(`update memberships set role = 'EMPLOYEE'`),
    /last super admin/,
    'all at once'
  );
  await db.exec(`update memberships set role = 'ADMIN' where user_id = '${SAM}'`);
  assert.equal(await roleOf(SAM, ORG_A), 'ADMIN');
});

test('a role has to be one of the three', async () => {
  await assert.rejects(
    db.exec(`update memberships set role = 'OWNER' where user_id = '${ANA}'`),
    /memberships_role_check/
  );
});

test('first-run setup works once, and only for the server', async () => {
  const claim = (user: string) =>
    actAs(
      db,
      'service_role',
      null,
      async (tx) =>
        (
          await tx.query<{ org: string | null }>(
            `select bootstrap_super_admin($1, 'First', 'first') as org`,
            [user]
          )
        ).rows[0].org
    );
  await refused(as(ANA, `select bootstrap_super_admin('${ANA}', 'x', 'x')`));
  assert.equal(await claim(ANA), null, 'a super admin exists');

  db = await createDb({ seed: false });
  await db.exec(`insert into auth.users (id) values ('${ANA}'), ('${ALI}')`);
  const claims = await Promise.all([claim(ANA), claim(ALI)]);
  assert.equal(claims.filter(Boolean).length, 1);
  const { rows } = await db.query('select role from memberships');
  assert.deepEqual(rows, [{ role: 'SUPER_ADMIN' }]);
});

test('first-run setup promotes an owner who is already a member', async () => {
  db = await createDb({ access: false });
  await db.exec(`update memberships set role = 'EMPLOYEE' where user_id = '${SAM}'`);
  await db.exec(ACCESS);
  await db.query(`select bootstrap_super_admin('${ADA}', 'x', 'x')`);
  assert.equal(await roleOf(ADA, ORG_A), 'SUPER_ADMIN');
});

test('duplicate open shifts from before are closed when the next one began', async () => {
  db = await createDb({ access: false });
  await db.exec(`insert into shifts (org_id, user_id, start_at) values
    ('${ORG_A}', '${ANA}', '2026-01-01T08:00Z'), ('${ORG_A}', '${ANA}', '2026-01-02T08:00Z'), ('${ORG_A}', '${ALI}', '2026-01-01T09:00Z')`);
  await db.exec(ACCESS);
  const { rows } = await db.query<{ start: string; end: string | null }>(
    `select to_char(start_at at time zone 'utc', 'DD HH24') as start, to_char(end_at at time zone 'utc', 'DD HH24') as end
       from shifts order by start_at`
  );
  assert.deepEqual(rows, [
    { start: '01 08', end: '02 08' },
    { start: '01 09', end: null },
    { start: '02 08', end: null },
  ]);
});

test('all migrations can be run again on a live project', async () => {
  const policies = async () =>
    (
      await db.query<{ n: number }>(
        `select count(*)::int as n from pg_policies where schemaname = 'public'`
      )
    ).rows[0].n;
  const before = await policies();
  for (const sql of [BASE, REFACTOR, ACCESS]) await db.exec(sql);
  assert.equal(await policies(), before);
  assert.equal(await roleOf(SAM, ORG_A), 'SUPER_ADMIN');
});
