import { z } from 'zod';

import { isMember } from '@/lib/access';
import { getCaller, jsonErr, jsonOk, readBody, serverErr } from '@/lib/api-auth';
import { TICKET_PRIORITIES } from '@/lib/tickets';

const Body = z.object({
  service_id: z.uuid(),
  title: z.string().trim().min(1).max(120).optional(),
  description: z.string().trim().min(1).max(4000),
  priority: z.enum(TICKET_PRIORITIES).default('MEDIUM'),
});

export async function POST(req: Request) {
  const caller = await getCaller();
  if (caller instanceof Response) return caller;

  const body = await readBody(req, Body);
  if (!body) {
    return jsonErr(
      'Pick a service and describe the issue. Titles are limited to 120 characters.',
      422
    );
  }

  // The service decides the organization, so a person who belongs to several
  // cannot file a ticket in the wrong one.
  const { supabase, user, memberships } = caller;
  const service = await supabase
    .from('services')
    .select('org_id')
    .eq('id', body.service_id)
    .maybeSingle();
  if (service.error) return serverErr('SERVICE_READ', service.error);
  if (!service.data || !isMember(memberships, service.data.org_id)) {
    return jsonErr('That service is not available to you.', 403);
  }

  const { data, error } = await supabase
    .from('tickets')
    .insert({
      org_id: service.data.org_id,
      employee_id: user.id,
      service_id: body.service_id,
      title: body.title ?? body.description.slice(0, 80),
      description: body.description,
      priority: body.priority,
      status: 'OPEN',
    })
    .select('id')
    .single();
  return error ? serverErr('TICKET_INSERT', error) : jsonOk(data);
}
