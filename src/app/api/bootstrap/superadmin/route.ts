import { canBootstrap } from '@/lib/access';
import { getCaller, jsonErr, jsonOk, serverErr } from '@/lib/api-auth';
import { slugify } from '@/lib/format';
import { createAdminSupabase } from '@/lib/supabase-admin';

/** First-run setup: turns the owner named in BOOTSTRAP_OWNER_EMAIL into the first super admin. */
export async function POST() {
  const caller = await getCaller();
  if (caller instanceof Response) return caller;
  if (!canBootstrap(caller.user, process.env.BOOTSTRAP_OWNER_EMAIL)) {
    return jsonErr('Setup is not available for this account.', 403);
  }

  // The count and the insert happen under one lock inside the database, see 0002.
  const { full_name } = caller.user.user_metadata;
  const name = (typeof full_name === 'string' && full_name.trim()) || 'My organization';
  const { data: org_id, error } = await createAdminSupabase().rpc('bootstrap_super_admin', {
    p_user_id: caller.user.id,
    p_org_name: name,
    p_org_slug: slugify(name) || 'my-organization',
  });
  if (error) return serverErr('BOOTSTRAP', error);
  if (!org_id) return jsonErr('A super admin already exists.', 409);
  return jsonOk({ org_id, role: 'SUPER_ADMIN' });
}
