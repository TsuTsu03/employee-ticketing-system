import { z } from 'zod';

import { canAdministerOrg } from '@/lib/access';
import { getCaller, jsonErr, jsonOk, readBody, serverErr } from '@/lib/api-auth';
import { createAdminSupabase } from '@/lib/supabase-admin';

const Body = z.object({
  org_id: z.uuid(),
  email: z.email().max(254),
  full_name: z.string().trim().max(120).nullish(),
  role: z.enum(['EMPLOYEE', 'ADMIN']).default('EMPLOYEE'),
});

/** Invites a person by email and adds them to the organization. Safe to repeat if a later step fails. */
export async function POST(req: Request) {
  const caller = await getCaller();
  if (caller instanceof Response) return caller;

  const body = await readBody(req, Body);
  if (!body) return jsonErr('Enter a valid email address.', 422);
  const { org_id, email, full_name, role } = body;
  if (!canAdministerOrg(caller.memberships, org_id)) {
    return jsonErr('Only an admin of this organization can invite people.', 403);
  }

  const admin = createAdminSupabase();
  const invite = await admin.auth.admin.inviteUserByEmail(email, {
    data: full_name ? { full_name } : undefined,
  });
  if (invite.error) {
    if (invite.error.code === 'email_exists') {
      return jsonErr('Someone already has an account with that email.', 409);
    }
    if (invite.error.status === 429) {
      return jsonErr('Too many invitations were sent. Wait a few minutes and try again.', 429);
    }
    return serverErr('INVITE_SEND', invite.error);
  }
  const user_id = invite.data.user.id;

  const profile = await admin
    .from('profiles')
    .upsert(full_name ? { id: user_id, full_name } : { id: user_id });
  if (profile.error) return serverErr('INVITE_PROFILE', profile.error);

  const { error } = await admin.from('memberships').insert({ user_id, org_id, role });
  // 23505: already a member, which is what a repeated invite looks like.
  if (error && error.code !== '23505') return serverErr('INVITE_MEMBERSHIP', error);
  return jsonOk({ user_id });
}
