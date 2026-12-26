import { z } from 'zod';

import { canAdministerOrg, exportScope } from '@/lib/access';
import { getCaller, jsonErr, serverErr } from '@/lib/api-auth';
import { csvFile, readAll, toCsv } from '@/lib/csv';

const COLUMNS = ['id', 'org_id', 'user_id', 'start_at', 'end_at', 'start_geo', 'end_geo'] as const;
type Row = Record<(typeof COLUMNS)[number], unknown>;

const Filters = z.object({
  org_id: z.uuid().optional(),
  from: z.iso.datetime().optional(),
  to: z.iso.datetime().optional(),
});

export async function GET(req: Request) {
  const caller = await getCaller();
  if (caller instanceof Response) return caller;

  const filters = Filters.safeParse(Object.fromEntries(new URL(req.url).searchParams)).data;
  if (!filters) return jsonErr('Those export filters are not valid.', 422);
  const { org_id, from: since, to: until } = filters;

  const scope = org_id
    ? canAdministerOrg(caller.memberships, org_id)
      ? [org_id]
      : []
    : exportScope(caller.memberships);
  if (scope.length === 0)
    return jsonErr('Only an admin of the organization can export its shifts.', 403);

  try {
    const rows = await readAll<Row>((from, to) => {
      let query = caller.supabase.from('shifts').select(COLUMNS.join(', '));
      if (scope !== 'all') query = query.in('org_id', scope);
      if (since) query = query.gte('start_at', since);
      if (until) query = query.lte('start_at', until);
      return query
        .order('start_at') // oldest first, so rows added meanwhile do not shift the pages
        .order('id')
        .range(from, to)
        .overrideTypes<Row[], { merge: false }>();
    });
    return csvFile('shifts', toCsv<Row>([...COLUMNS], rows));
  } catch (e) {
    return serverErr('EXPORT_SHIFTS', e);
  }
}
