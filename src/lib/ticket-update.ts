import 'server-only';

import { z } from 'zod';

import { canAdministerOrg } from '@/lib/access';
import { getCaller, jsonErr, jsonOk, readBody, serverErr, type Caller } from '@/lib/api-auth';

export type TicketContext = { params: Promise<{ id: string }> };

/** Shared by the status, priority and assign routes: an admin of the ticket's organization changes one field. */
export async function updateTicket<T extends object>(
  req: Request,
  ctx: TicketContext,
  schema: z.ZodType<T>,
  refuse?: (caller: Caller, orgId: string, change: T) => Promise<Response | null>
): Promise<Response> {
  const caller = await getCaller();
  if (caller instanceof Response) return caller;

  const change = await readBody(req, schema);
  if (!change) return jsonErr('That value is not valid.', 422);

  const id = z.uuid().safeParse((await ctx.params).id);
  if (!id.success) return jsonErr('Ticket not found.', 404);

  const { supabase, memberships } = caller;
  const ticket = await supabase.from('tickets').select('org_id').eq('id', id.data).maybeSingle();
  if (ticket.error) return serverErr('TICKET_READ', ticket.error);
  if (!ticket.data) return jsonErr('Ticket not found.', 404);
  if (!canAdministerOrg(memberships, ticket.data.org_id)) {
    return jsonErr('Only an admin can change a ticket.', 403);
  }

  const refusal = await refuse?.(caller, ticket.data.org_id, change);
  if (refusal) return refusal;

  const { data, error } = await supabase
    .from('tickets')
    .update(change)
    .eq('id', id.data)
    .select('id')
    .maybeSingle();
  if (error) return serverErr('TICKET_UPDATE', error);
  // Row-level security refuses an update by matching no rows, not with an error.
  if (!data) return jsonErr('The change was not saved. You may not have access.', 403);
  return jsonOk(data);
}
