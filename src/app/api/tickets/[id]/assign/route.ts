import { z } from 'zod';

import { jsonErr, serverErr } from '@/lib/api-auth';
import { updateTicket, type TicketContext } from '@/lib/ticket-update';

const Body = z.object({ assignee_id: z.uuid().nullable() });

export const PATCH = (req: Request, ctx: TicketContext) =>
  updateTicket(req, ctx, Body, async ({ supabase }, orgId, { assignee_id }) => {
    if (!assignee_id) return null;
    const { data, error } = await supabase
      .from('memberships')
      .select('user_id')
      .eq('user_id', assignee_id)
      .eq('org_id', orgId)
      .maybeSingle();
    if (error) return serverErr('ASSIGNEE_READ', error);
    return data ? null : jsonErr('That person is not a member of this organization.', 422);
  });
