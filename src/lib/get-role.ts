import 'server-only';

import { highestRole, type Role } from '@/lib/access';
import { getMemberships, getUser, routeClient } from '@/lib/api-auth';

/** For pages. A failed lookup throws, so an outage never looks like "no role". */
export async function getCurrentUserRole(): Promise<{
  user: { id: string; email: string | null } | null;
  role: Role | null;
}> {
  const supabase = await routeClient();
  const user = await getUser(supabase);
  if (!user) return { user: null, role: null };
  return {
    user: { id: user.id, email: user.email ?? null },
    role: highestRole(await getMemberships(supabase, user.id)),
  };
}
