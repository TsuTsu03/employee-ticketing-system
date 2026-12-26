// The real route handlers against a real (in-memory) Postgres. Every test runs
// twice: on a project where 0002 has not run and any signed-in person may do
// anything in the database, and on one where it has. Only the first proves that
// the routes check for themselves.
import assert from 'node:assert/strict';
import { after, afterEach, before, beforeEach, describe, test } from 'node:test';
import type { PGlite } from '@electric-sql/pglite';

import { PATCH as changeRole } from '@/app/api/admin/membership/route';
import { POST as invite } from '@/app/api/admin/users/route';
import { POST as bootstrap } from '@/app/api/bootstrap/superadmin/route';
import { GET as exportShifts } from '@/app/api/export/shifts/route';
import { GET as exportTickets } from '@/app/api/export/tickets/route';
import { POST as createOrg } from '@/app/api/organizations/route';
import { POST as createService } from '@/app/api/services/route';
import { POST as endShift } from '@/app/api/shifts/end/route';
import { POST as startShift } from '@/app/api/shifts/start/route';
import { PATCH as assign } from '@/app/api/tickets/[id]/assign/route';
import { GET as readComments, POST as comment } from '@/app/api/tickets/[id]/comments/route';
import { PATCH as setPriority } from '@/app/api/tickets/[id]/priority/route';
import { PATCH as setStatus } from '@/app/api/tickets/[id]/status/route';
import { POST as createTicket } from '@/app/api/tickets/route';
import {
  ADA,
  ALI,
  ANA,
  BEA,
  BEN,
  DUO,
  NEW,
  ORG_A,
  ORG_B,
  PERMISSIVE,
  SAM,
  SERVICE_A,
  SERVICE_B,
  TICKET_A,
  TICKET_A2,
  TICKET_B,
  createDb,
} from './db.ts';
import { session } from './supabase.ts';

const signIn = (id: string | null, metadata = {}) => {
  session.user =
    (id && {
      id,
      email: 'owner@example.test',
      email_confirmed_at: '2026-01-01T00:00:00Z',
      user_metadata: metadata,
    }) ||
    null;
};
const request = (body?: unknown, query = '') =>
  new Request(`http://localhost/api${query}`, {
    method: body === undefined ? 'GET' : 'POST',
    body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
  });
const on = (id: string) => ({ params: Promise.resolve({ id }) });
const json = async (res: Response) => ({ status: res.status, ...(await res.json()) });
const count = async (sql: string) =>
  (await session.db.query<{ n: number }>(`select count(*)::int as n from ${sql}`)).rows[0].n;
const roleOf = async (user: string, org: string) =>
  (
    await session.db.query<{ role: string }>(
      'select role from memberships where user_id = $1 and org_id = $2',
      [user, org]
    )
  ).rows[0]?.role;

const HERE = { lat: 14.5995, lng: 120.9842, accuracy: 12 };
const realFetch = globalThis.fetch;
const realError = console.error;
let logged: string[] = [];

for (const access of [false, true]) {
  describe(access ? 'after 0002' : 'before 0002, with wide-open policies', () => {
    let template: PGlite;
    before(async () => {
      template = await createDb({ extra: PERMISSIVE, access });
    });
    after(async () => {
      await template.close();
    });

    beforeEach(async () => {
      session.db = (await template.clone()) as PGlite;
      session.outage = false;
      signIn(null);
      delete process.env.BOOTSTRAP_OWNER_EMAIL;
      logged = [];
      console.error = (...args: unknown[]) => {
        logged.push(args.join(' '));
      };
      globalThis.fetch = async () =>
        Response.json({ address: { suburb: 'Ermita', city: 'Manila' } });
    });
    afterEach(() => session.db.close());
    after(() => {
      globalThis.fetch = realFetch;
      console.error = realError;
    });

    test('every route turns a signed-out visitor away', async () => {
      const responses = await Promise.all([
        changeRole(request({})),
        invite(request({})),
        bootstrap(),
        exportShifts(request()),
        exportTickets(),
        createOrg(request({})),
        createService(request({})),
        endShift(request({})),
        startShift(request({})),
        createTicket(request({})),
        assign(request({}), on(TICKET_A)),
        setPriority(request({}), on(TICKET_A)),
        setStatus(request({}), on(TICKET_A)),
        comment(request({}), on(TICKET_A)),
        readComments(request(), on(TICKET_A)),
      ]);
      assert.deepEqual(
        responses.map((r) => r.status),
        Array(15).fill(401)
      );
    });

    test('a role a person writes into their own profile data changes nothing', async () => {
      signIn(ANA, { role: 'SUPER_ADMIN' });
      assert.equal((await createOrg(request({ name: 'Mine', slug: 'mine' }))).status, 403);
      assert.equal((await exportShifts(request())).status, 403);
      assert.equal((await setStatus(request({ status: 'CLOSED' }), on(TICKET_A))).status, 403);
    });

    test('organizations and services: super admin only', async () => {
      const org = { name: 'Org C', slug: 'c' };
      const service = { org_id: ORG_A, name: 'Cleaning' };
      for (const user of [NEW, ANA, ADA]) {
        signIn(user);
        assert.equal((await createOrg(request(org))).status, 403);
        assert.equal((await createService(request(service))).status, 403);
      }
      signIn(SAM);
      assert.equal((await createOrg(request(org))).status, 200);
      assert.equal((await createOrg(request(org))).status, 409, 'slug already taken');
      assert.equal((await createOrg(request({ name: 'X', slug: 'Not A Slug' }))).status, 422);
      assert.equal((await createService(request(service))).status, 200);
      assert.equal((await createService(request({ ...service, name: '  ' }))).status, 422);
    });

    test('role changes: who may, for which organization, and what is refused', async () => {
      const change = async (user_id: string, org_id: string, role: string) =>
        (await changeRole(request({ user_id, org_id, role }))).status;

      signIn(ANA);
      assert.equal(await change(ANA, ORG_A, 'ADMIN'), 403, 'an employee promoting themselves');
      signIn(BEA);
      assert.equal(await change(ANA, ORG_A, 'ADMIN'), 403, 'an admin of another organization');
      signIn(ADA);
      assert.equal(await change(SAM, ORG_A, 'EMPLOYEE'), 403, 'an admin demoting a super admin');
      assert.equal(await change(ADA, ORG_A, 'SUPER_ADMIN'), 403, 'an admin promoting themselves');
      assert.equal(
        await change(BEN, ORG_A, 'EMPLOYEE'),
        404,
        'pulling in someone who was never invited'
      );
      assert.equal(await change(ANA, ORG_A, 'OWNER'), 422);
      signIn(SAM);
      assert.equal(await change(SAM, ORG_A, 'ADMIN'), 409, 'the last super admin stepping down');
      assert.equal(await roleOf(SAM, ORG_A), 'SUPER_ADMIN');
      assert.equal(await roleOf(BEN, ORG_A), undefined);

      signIn(ADA);
      assert.equal(await change(ANA, ORG_A, 'ADMIN'), 200);
      assert.equal(await roleOf(ANA, ORG_A), 'ADMIN');
      signIn(SAM);
      assert.equal(await change(ADA, ORG_A, 'SUPER_ADMIN'), 200);
      assert.equal(await change(SAM, ORG_A, 'ADMIN'), 200, 'fine once there is another one');
    });

    test('invites: admins of that organization, never as super admin, safe to repeat', async () => {
      const body = { org_id: ORG_A, email: 'kim@example.test', full_name: 'Kim' };
      for (const user of [ANA, BEA]) {
        signIn(user);
        assert.equal((await invite(request(body))).status, 403);
      }
      assert.equal(
        await count(`auth.users where email = 'kim@example.test'`),
        0,
        'no email was sent'
      );
      signIn(ADA);
      assert.equal((await invite(request({ ...body, role: 'SUPER_ADMIN' }))).status, 422);
      assert.equal((await invite(request({ ...body, email: 'nope' }))).status, 422);
      const { status, data } = await json(await invite(request(body)));
      assert.equal(status, 200);
      assert.equal(await roleOf(data.user_id, ORG_A), 'EMPLOYEE');
      assert.equal((await invite(request(body))).status, 409, 'the account exists now');
    });

    test('tickets: filed under the organization of the service', async () => {
      const file = async (service_id: string, extra = {}) =>
        (await createTicket(request({ service_id, description: 'Broken', ...extra }))).status;
      signIn(ANA);
      assert.equal(await file(SERVICE_A), 200);
      assert.equal(await file(SERVICE_B), 403, 'a service of another organization');
      assert.equal(await file('not-an-id'), 422);
      assert.equal(await file(SERVICE_A, { description: 'x'.repeat(4001) }), 422);
      assert.equal(await file(SERVICE_A, { priority: 'NOW' }), 422);
      signIn(NEW);
      assert.equal(await file(SERVICE_A), 403, 'no membership');
      signIn(DUO);
      assert.equal(await file(SERVICE_B), 200);
      assert.equal(
        await count(
          `tickets where employee_id = '${DUO}' and org_id = '${ORG_B}' and status = 'OPEN'`
        ),
        1
      );
    });

    test('ticket changes: admins of its organization only', async () => {
      for (const user of [ANA, BEA, NEW]) {
        signIn(user);
        for (const res of [
          await setStatus(request({ status: 'CLOSED' }), on(TICKET_A)),
          await setPriority(request({ priority: 'URGENT' }), on(TICKET_A)),
          await assign(request({ assignee_id: user }), on(TICKET_A)),
        ])
          assert.ok([403, 404].includes(res.status), String(res.status));
      }
      assert.equal(
        await count(
          `tickets where status = 'OPEN' and priority = 'MEDIUM' and assignee_id is null`
        ),
        3
      );

      signIn(ADA);
      assert.equal(
        (await setStatus(request({ status: 'IN_PROGRESS', org_id: ORG_B }), on(TICKET_A))).status,
        200
      );
      assert.equal((await setPriority(request({ priority: 'URGENT' }), on(TICKET_A))).status, 200);
      assert.equal((await assign(request({ assignee_id: ALI }), on(TICKET_A))).status, 200);
      assert.equal(
        (await assign(request({ assignee_id: BEN }), on(TICKET_A))).status,
        422,
        'an outsider'
      );
      assert.equal((await setStatus(request({ status: 'DONE' }), on(TICKET_A))).status, 422);
      assert.equal((await setStatus(request({ status: 'CLOSED' }), on('1 or 1=1'))).status, 404);
      assert.equal(
        await count(`tickets where id = '${TICKET_A}' and org_id = '${ORG_A}' and status = 'IN_PROGRESS'
                                and priority = 'URGENT' and assignee_id = '${ALI}'`),
        1
      );
    });

    test('comments: a colleague and another organization cannot read or add', async () => {
      signIn(ANA);
      assert.equal((await comment(request({ body: 'Still jammed' }), on(TICKET_A))).status, 200);
      assert.equal((await comment(request({ body: '   ' }), on(TICKET_A))).status, 422);
      for (const user of [ALI, BEN, BEA, NEW]) {
        signIn(user);
        assert.equal((await readComments(request(), on(TICKET_A))).status, 404);
        assert.equal((await comment(request({ body: 'hi' }), on(TICKET_A))).status, 404);
      }
      signIn(ADA);
      const { data } = await json(await readComments(request(), on(TICKET_A)));
      assert.deepEqual(
        data.map((c: { body: string }) => c.body),
        ['Still jammed']
      );
    });

    test('clock in and out, with accuracy and an address', async () => {
      signIn(ANA);
      const started = await json(await startShift(request(HERE)));
      assert.equal(started.status, 200);
      assert.equal(started.data.start_address, 'Ermita, Manila');
      assert.equal(
        await count(`shifts where (start_geo->>'accuracy')::int = 12 and org_id = '${ORG_A}'`),
        1
      );

      assert.equal(
        (await startShift(request(HERE))).status,
        409,
        'an open shift is not closed silently'
      );
      assert.equal(await count('shifts where end_at is null'), 1);
      assert.equal((await endShift(request(HERE))).status, 200);
      assert.equal(
        (await endShift(request(HERE))).status,
        409,
        'a second tap does not move the end time'
      );
      assert.equal(await count('shifts where end_at is not null and end_geo is not null'), 1);
    });

    test('clock in: refusals', async () => {
      signIn(ANA);
      for (const bad of [
        {},
        { lat: 91, lng: 0 },
        { lat: 0, lng: 999 },
        { lat: '1', lng: 1 },
        'not json',
      ]) {
        assert.equal((await startShift(request(bad))).status, 422);
        assert.equal((await endShift(request(bad))).status, 422);
      }
      assert.equal((await startShift(request({ ...HERE, org_id: ORG_B }))).status, 403);
      signIn(NEW);
      assert.equal((await startShift(request(HERE))).status, 403);
      signIn(DUO);
      assert.equal((await startShift(request(HERE))).status, 422, 'two organizations, none chosen');
      assert.equal((await startShift(request({ ...HERE, org_id: ORG_B }))).status, 200);
      assert.equal(await count(`shifts where org_id = '${ORG_B}'`), 1);
      assert.equal(await count('shifts'), 1);
    });

    test('clock in still works when the address lookup is down', async () => {
      globalThis.fetch = async () => {
        throw new Error('timeout');
      };
      signIn(ANA);
      const { status, data } = await json(await startShift(request(HERE)));
      assert.equal(status, 200);
      assert.equal(data.start_address, null);
    });

    // Before 0002 there is no unique index, so two requests in the same instant can both pass.
    if (access)
      test('a double tap opens one shift', async () => {
        signIn(ANA);
        const taps = await Promise.all([1, 2, 3].map(() => startShift(request(HERE))));
        assert.deepEqual(taps.map((r) => r.status).sort(), [200, 409, 409]);
        assert.equal(await count('shifts'), 1);
      });

    test('exports: only organizations the caller administers', async () => {
      await session.db.exec(`
        insert into shifts (org_id, user_id, start_at) values
          ('${ORG_A}', '${ANA}', '2026-01-05T08:00Z'), ('${ORG_A}', '${ALI}', '2026-02-05T08:00Z'), ('${ORG_B}', '${BEN}', '2026-01-05T08:00Z');
        update tickets set description = '=HYPERLINK("http://evil.test")' where id = '${TICKET_B}';`);
      const lines = async (res: Response) => (await res.text()).split('\n').length - 1;

      for (const user of [ANA, NEW]) {
        signIn(user);
        assert.equal((await exportTickets()).status, 403);
        assert.equal((await exportShifts(request())).status, 403);
      }
      signIn(BEA);
      const csv = await (await exportTickets()).text();
      assert.ok(csv.includes(TICKET_B) && !csv.includes(TICKET_A) && !csv.includes(TICKET_A2));
      assert.ok(csv.includes(`"'=HYPERLINK(`), 'formula neutralised');
      assert.equal(await lines(await exportShifts(request())), 1);
      assert.equal((await exportShifts(request(undefined, `?org_id=${ORG_A}`))).status, 403);
      assert.equal((await exportShifts(request(undefined, '?org_id=everything'))).status, 422);

      signIn(ADA);
      assert.equal(await lines(await exportShifts(request())), 2);
      const january = '?from=2026-01-01T00:00:00.000Z&to=2026-01-31T23:59:59.999Z';
      assert.equal(await lines(await exportShifts(request(undefined, january))), 1);
      signIn(SAM);
      assert.equal(await lines(await exportShifts(request())), 3);
      assert.equal(await lines(await exportTickets()), 3);
    });

    test('first-run setup: closed by default, for the named owner, once', async () => {
      signIn(NEW);
      assert.equal((await bootstrap()).status, 403, 'no owner configured');
      process.env.BOOTSTRAP_OWNER_EMAIL = 'someone-else@example.test';
      assert.equal((await bootstrap()).status, 403, 'not the owner');
      process.env.BOOTSTRAP_OWNER_EMAIL = 'owner@example.test';
      // Before 0002 the function does not exist, so setup fails closed.
      assert.equal((await bootstrap()).status, access ? 409 : 500);
      assert.equal(await roleOf(NEW, ORG_A), undefined);

      if (!access) return;
      session.db = await createDb({ seed: false });
      await session.db.exec(`insert into auth.users (id) values ('${NEW}')`);
      const claims = await Promise.all([bootstrap(), bootstrap()]);
      assert.deepEqual(claims.map((r) => r.status).sort(), [200, 409]);
      assert.equal(await count('organizations'), 1);
    });

    test('a database error reaches the log, not the visitor', async () => {
      signIn(ANA);
      await session.db.exec('alter table services rename column org_id to secret_column');
      const { status, error } = await json(
        await createTicket(request({ service_id: SERVICE_A, description: 'x' }))
      );
      assert.equal(status, 500);
      assert.equal(error, 'Something went wrong. Please try again. (SERVICE_READ)');
      assert.match(logged.join('\n'), /\[SERVICE_READ\].*org_id/);
    });

    test('an auth outage is not mistaken for being signed out', async () => {
      session.outage = true;
      assert.equal((await exportTickets()).status, 500);
    });
  });
}
