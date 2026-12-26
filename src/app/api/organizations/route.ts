import { z } from 'zod';

import { isSuperAdmin } from '@/lib/access';
import { getCaller, jsonErr, jsonOk, readBody, serverErr } from '@/lib/api-auth';

const Body = z.object({
  name: z.string().trim().min(1).max(120),
  slug: z
    .string()
    .max(60)
    .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/),
});

export async function POST(req: Request) {
  const caller = await getCaller();
  if (caller instanceof Response) return caller;
  if (!isSuperAdmin(caller.memberships)) {
    return jsonErr('Only a super admin can create an organization.', 403);
  }

  const body = await readBody(req, Body);
  if (!body) {
    return jsonErr('Enter a name, and a slug made of lowercase letters, numbers and dashes.', 422);
  }

  const { data, error } = await caller.supabase
    .from('organizations')
    .insert(body)
    .select('id, name, slug')
    .single();
  if (error?.code === '23505') return jsonErr('That slug is already taken.', 409);
  return error ? serverErr('ORG_INSERT', error) : jsonOk(data);
}
