import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  canAdministerOrg,
  canBootstrap,
  canSeeTicket,
  chooseOrg,
  denyRoleChange,
  exportScope,
  highestRole,
  type Membership,
  type Role,
} from '@/lib/access';
import { GeoSchema } from '@/lib/shifts';

const as = (...pairs: [string, Role][]): Membership[] =>
  pairs.map(([org_id, role]) => ({ org_id, role }));
const employee = as(['A', 'EMPLOYEE']);
const admin = as(['A', 'ADMIN']);
const superAdmin = as(['A', 'SUPER_ADMIN']);

test('an admin administers their own organization and no other', () => {
  assert.equal(canAdministerOrg(admin, 'A'), true);
  assert.equal(canAdministerOrg(admin, 'B'), false);
  assert.equal(canAdministerOrg(employee, 'A'), false);
  assert.equal(canAdministerOrg([], 'A'), false);
  assert.equal(canAdministerOrg(superAdmin, 'B'), true);
});

test('being an admin somewhere gives no power where you are an employee', () => {
  const mixed = as(['A', 'ADMIN'], ['B', 'EMPLOYEE']);
  assert.equal(canAdministerOrg(mixed, 'B'), false);
  assert.deepEqual(exportScope(mixed), ['A']);
});

test('the highest role wins and no membership means no role', () => {
  assert.equal(highestRole(as(['A', 'EMPLOYEE'], ['B', 'ADMIN'])), 'ADMIN');
  assert.equal(highestRole([]), null);
});

test('exports: super admins get everything, employees nothing', () => {
  assert.equal(exportScope(superAdmin), 'all');
  assert.deepEqual(exportScope(employee), []);
  assert.deepEqual(exportScope([]), []);
});

test('a ticket is visible to its reporter, its assignee and admins only', () => {
  const ticket = { org_id: 'A', employee_id: 'ana', assignee_id: 'ali' };
  assert.equal(canSeeTicket(employee, 'ana', ticket), true);
  assert.equal(canSeeTicket(employee, 'ali', ticket), true);
  assert.equal(canSeeTicket(employee, 'someone else', ticket), false);
  assert.equal(canSeeTicket(admin, 'ada', ticket), true);
  assert.equal(canSeeTicket(as(['B', 'ADMIN']), 'bea', ticket), false);
  assert.equal(canSeeTicket([], 'ana', ticket), false, 'a reporter who left loses access');
});

test('role changes: every refusal', () => {
  const change = (actor: Membership[], current: Role, next: Role, otherSuperAdmins = 1) =>
    denyRoleChange({ actor, orgId: 'A', current, next, otherSuperAdmins })?.status ?? 'allowed';

  assert.equal(change(employee, 'EMPLOYEE', 'ADMIN'), 403, 'an employee cannot promote');
  assert.equal(change(as(['B', 'ADMIN']), 'EMPLOYEE', 'ADMIN'), 403, 'an admin of another org');
  assert.equal(
    change(admin, 'EMPLOYEE', 'SUPER_ADMIN'),
    403,
    'an admin cannot create a super admin'
  );
  assert.equal(
    change(admin, 'SUPER_ADMIN', 'EMPLOYEE'),
    403,
    'an admin cannot demote a super admin'
  );
  assert.equal(change(superAdmin, 'SUPER_ADMIN', 'ADMIN', 0), 409, 'the last super admin stays');

  assert.equal(change(admin, 'EMPLOYEE', 'ADMIN'), 'allowed');
  assert.equal(change(superAdmin, 'SUPER_ADMIN', 'ADMIN'), 'allowed');
  assert.equal(change(superAdmin, 'SUPER_ADMIN', 'SUPER_ADMIN', 0), 'allowed');
});

test('a punch never guesses between organizations', () => {
  const two = as(['A', 'EMPLOYEE'], ['B', 'EMPLOYEE']);
  assert.equal(chooseOrg(employee), 'A');
  assert.equal(chooseOrg(two, 'B'), 'B');
  assert.equal((chooseOrg(two) as { status: number }).status, 422);
  assert.equal((chooseOrg(employee, 'B') as { status: number }).status, 403);
  assert.equal((chooseOrg(superAdmin, 'B') as { status: number }).status, 403);
  assert.equal((chooseOrg([]) as { status: number }).status, 403);
});

test('first-run setup is closed unless the confirmed owner asks', () => {
  const owner = { email: 'Owner@Example.test', email_confirmed_at: '2026-01-01T00:00:00Z' };
  assert.equal(canBootstrap(owner, ' owner@example.test '), true);
  assert.equal(canBootstrap(owner, undefined), false);
  assert.equal(canBootstrap(owner, '  '), false);
  assert.equal(
    canBootstrap({ ...owner, email_confirmed_at: undefined }, 'owner@example.test'),
    false
  );
  assert.equal(
    canBootstrap({ ...owner, email: 'other@example.test' }, 'owner@example.test'),
    false
  );
  assert.equal(
    canBootstrap({ email_confirmed_at: owner.email_confirmed_at }, 'owner@example.test'),
    false
  );
});

test('a position has to be on Earth', () => {
  const ok = (value: unknown) => GeoSchema.safeParse(value).success;
  assert.equal(ok({ lat: 14.6, lng: 121 }), true, 'accuracy is optional');
  assert.equal(ok({ lat: -90, lng: 180, accuracy: 12.5 }), true);
  for (const bad of [
    { lat: 90.1, lng: 0 },
    { lat: 0, lng: -181 },
    { lat: NaN, lng: 0 },
    { lat: Infinity, lng: 0 },
    { lat: '14.6', lng: 121 },
    { lat: 14.6 },
    { lat: 1, lng: 1, accuracy: -1 },
    null,
    [],
  ])
    assert.equal(ok(bad), false, JSON.stringify(bad));
});
