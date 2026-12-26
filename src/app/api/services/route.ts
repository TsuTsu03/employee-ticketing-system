import { z } from 'zod';

import { isSuperAdmin } from '@/lib/access';
import { getCaller, jsonErr, jsonOk, readBody, serverErr } from '@/lib/api-auth';

const Body = z.object({
  org_id: z.uuid(),
  name: z.string().trim().min(1).max(120),
  description: z.string().trim().max(500).nullish(),
});

export async function POST(req: Request) {
  const caller = await getCaller();
  if (caller instanceof Response) return caller;
  if (!isSuperAdmin(caller.memberships)) {
    return jsonErr('Only a super admin can add a service.', 403);
  }

  const body = await readBody(req, Body);
  if (!body) return jsonErr('Choose an organization and enter a name.', 422);

  const { data, error } = await caller.supabase
    .from('services')
    .insert({ ...body, description: body.description || null })
    .select('id, org_id, name, description')
    .single();
  return error ? serverErr('SERVICE_INSERT', error) : jsonOk(data);
}
