// Every "is this person allowed to" decision, as plain functions with no I/O.
// Roles come from the memberships table only. A person can edit their own
// user_metadata from the browser, so nothing here may ever read it.

export const ROLES = ['SUPER_ADMIN', 'ADMIN', 'EMPLOYEE'] as const;
export type Role = (typeof ROLES)[number];
export type Membership = { org_id: string; role: Role };

type Denial = { status: number; message: string };

/** SUPER_ADMIN in any organization covers the whole platform. */
export const isSuperAdmin = (memberships: Membership[]) =>
  memberships.some((m) => m.role === 'SUPER_ADMIN');

export const isMember = (memberships: Membership[], orgId: string) =>
  memberships.some((m) => m.org_id === orgId);

export const canAdministerOrg = (memberships: Membership[], orgId: string) =>
  isSuperAdmin(memberships) || memberships.some((m) => m.org_id === orgId && m.role === 'ADMIN');

/** The most powerful role held anywhere, or null. ROLES is in that order. */
export const highestRole = (memberships: Membership[]): Role | null =>
  ROLES.find((role) => memberships.some((m) => m.role === role)) ?? null;

/** Organizations whose records the person may export: every one, a list, or an empty list. */
export const exportScope = (memberships: Membership[]): 'all' | string[] =>
  isSuperAdmin(memberships)
    ? 'all'
    : memberships.filter((m) => m.role === 'ADMIN').map((m) => m.org_id);

/** Admins see every ticket in their organization. Members see ones they raised or were given. */
export const canSeeTicket = (
  memberships: Membership[],
  userId: string,
  ticket: { org_id: string; employee_id: string; assignee_id: string | null }
) =>
  canAdministerOrg(memberships, ticket.org_id) ||
  (isMember(memberships, ticket.org_id) &&
    (ticket.employee_id === userId || ticket.assignee_id === userId));

/** Why this role change must be refused, or null when it is allowed. */
export function denyRoleChange(change: {
  actor: Membership[];
  orgId: string;
  current: Role;
  next: Role;
  otherSuperAdmins: number;
}): Denial | null {
  const { actor, orgId, current, next, otherSuperAdmins } = change;
  if (!canAdministerOrg(actor, orgId)) {
    return { status: 403, message: 'Only an admin of this organization can change roles.' };
  }
  if ((current === 'SUPER_ADMIN' || next === 'SUPER_ADMIN') && !isSuperAdmin(actor)) {
    return { status: 403, message: 'Only a super admin can grant or remove the super admin role.' };
  }
  if (current === 'SUPER_ADMIN' && next !== 'SUPER_ADMIN' && otherSuperAdmins === 0) {
    return { status: 409, message: LAST_SUPER_ADMIN };
  }
  return null;
}

export const LAST_SUPER_ADMIN = 'This is the last super admin. Give someone else that role first.';

/** The organization a punch belongs to. Never guesses between several. */
export function chooseOrg(memberships: Membership[], requested?: string): string | Denial {
  if (memberships.length === 0) {
    return { status: 403, message: 'Your account is not linked to an organization yet.' };
  }
  if (requested) {
    return isMember(memberships, requested)
      ? requested
      : { status: 403, message: 'You are not a member of that organization.' };
  }
  return memberships.length === 1
    ? memberships[0].org_id
    : { status: 422, message: 'Choose which organization this shift is for.' };
}

/** First-run setup is off unless the server names the owner, and the owner's email is confirmed. */
export function canBootstrap(
  user: { email?: string; email_confirmed_at?: string },
  ownerEmail: string | undefined
) {
  const owner = ownerEmail?.trim().toLowerCase();
  return !!owner && !!user.email_confirmed_at && user.email?.toLowerCase() === owner;
}
