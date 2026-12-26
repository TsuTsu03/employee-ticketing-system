import { z } from 'zod';

import { canSeeTicket } from '@/lib/access';
import { getCaller, jsonErr, jsonOk, readBody, serverErr, type Caller } from '@/lib/api-auth';
import type { TicketContext } from '@/lib/ticket-update';

const Body = z.object({ body: z.string().trim().min(1).max(4000) });
const COLUMNS = 'id, ticket_id, author_id, body, created_at';

/** The caller and a ticket they may see. Someone else's ticket looks the same as a missing one. */
async function openThread(ctx: TicketContext): Promise<{ caller: Caller; id: string } | Response> {
  const caller = await getCaller();
  if (caller instanceof Response) return caller;

  const id = z.uuid().safeParse((await ctx.params).id);
  if (!id.success) return jsonErr('Ticket not found.', 404);

  const { data, error } = await caller.supabase
    .from('tickets')
    .select('org_id, employee_id, assignee_id')
    .eq('id', id.data)
    .maybeSingle();
  if (error) return serverErr('TICKET_READ', error);
  if (!data || !canSeeTicket(caller.memberships, caller.user.id, data)) {
    return jsonErr('Ticket not found.', 404);
  }
  return { caller, id: id.data };
}

export async function GET(_req: Request, ctx: TicketContext) {
  const thread = await openThread(ctx);
  if (thread instanceof Response) return thread;

  const { data, error } = await thread.caller.supabase
    .from('ticket_comments')
    .select(COLUMNS)
    .eq('ticket_id', thread.id)
    .order('created_at');
  return error ? serverErr('COMMENTS_READ', error) : jsonOk(data);
}

export async function POST(req: Request, ctx: TicketContext) {
  const thread = await openThread(ctx);
  if (thread instanceof Response) return thread;

  const comment = await readBody(req, Body);
  if (!comment) return jsonErr('Write a comment of up to 4,000 characters.', 422);

  const { data, error } = await thread.caller.supabase
    .from('ticket_comments')
    .insert({ ticket_id: thread.id, author_id: thread.caller.user.id, body: comment.body })
    .select(COLUMNS)
    .single();
  return error ? serverErr('COMMENT_INSERT', error) : jsonOk(data);
}
