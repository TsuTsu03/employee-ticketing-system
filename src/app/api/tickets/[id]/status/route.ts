import { z } from 'zod';

import { updateTicket, type TicketContext } from '@/lib/ticket-update';
import { TICKET_STATUSES } from '@/lib/tickets';

const Body = z.object({ status: z.enum(TICKET_STATUSES) });

export const PATCH = (req: Request, ctx: TicketContext) => updateTicket(req, ctx, Body);
