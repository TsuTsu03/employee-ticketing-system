import { z } from 'zod';

import { LAST_SUPER_ADMIN, ROLES, canAdministerOrg, denyRoleChange } from '@/lib/access';
import { getCaller, jsonErr, jsonOk, readBody, serverErr } from '@/lib/api-auth';
import { createAdminSupabase } from '@/lib/supabase-admin';

const Body = z.object({ user_id: z.uuid(), org_id: z.uuid(), role: z.enum(ROLES) });

/** Changes the role of an existing member. Joining an organization is only possible by invite. */
export async function PATCH(req: Request) {
  const caller = await getCaller();
  if (caller instanceof Response) return caller;

  const body = await readBody(req, Body);
  if (!body) return jsonErr('That role change is not valid.', 422);
  const { user_id, org_id, role } = body;
  // Checked before any lookup, so an outsider cannot probe who is a member.
  if (!canAdministerOrg(caller.memberships, org_id)) {
    return jsonErr('Only an admin of this organization can change roles.', 403);
  }

  const admin = createAdminSupabase();
  const target = await admin
    .from('memberships')
    .select('role')
    .eq('user_id', user_id)
    .eq('org_id', org_id)
    .maybeSingle();
  if (target.error) return serverErr('MEMBER_READ', target.error);
  if (!target.data) return jsonErr('That person is not a member of this organization.', 404);

  const supers = await admin
    .from('memberships')
    .select('user_id, org_id')
    .eq('role', 'SUPER_ADMIN');
  if (supers.error) return serverErr('SUPER_ADMINS_READ', supers.error);

  const denial = denyRoleChange({
    actor: caller.memberships,
    orgId: org_id,
    current: target.data.role,
    next: role,
    otherSuperAdmins: supers.data.filter((m) => m.user_id !== user_id || m.org_id !== org_id)
      .length,
  });
  if (denial) return jsonErr(denial.message, denial.status);

  const { data, error } = await admin
    .from('memberships')
    .update({ role })
    .eq('user_id', user_id)
    .eq('org_id', org_id)
    .eq('role', target.data.role) // the decision above was about this role
    .select('role')
    .maybeSingle();
  if (error?.code === 'SD001') return jsonErr(LAST_SUPER_ADMIN, 409);
  if (error) return serverErr('ROLE_UPDATE', error);
  if (!data) return jsonErr('Someone else just changed this role. Reload and try again.', 409);
  return jsonOk(data);
}
