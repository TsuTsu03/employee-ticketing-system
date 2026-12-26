import { z } from 'zod';

import { updateTicket, type TicketContext } from '@/lib/ticket-update';
import { TICKET_PRIORITIES } from '@/lib/tickets';

const Body = z.object({ priority: z.enum(TICKET_PRIORITIES) });

export const PATCH = (req: Request, ctx: TicketContext) => updateTicket(req, ctx, Body);
