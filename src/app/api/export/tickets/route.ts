import { exportScope } from '@/lib/access';
import { getCaller, jsonErr, serverErr } from '@/lib/api-auth';
import { csvFile, readAll, toCsv } from '@/lib/csv';

const COLUMNS = [
  'id',
  'org_id',
  'employee_id',
  'service_id',
  'status',
  'description',
  'created_at',
] as const;
type Row = Record<(typeof COLUMNS)[number], string | null>;

export async function GET() {
  const caller = await getCaller();
  if (caller instanceof Response) return caller;
  const scope = exportScope(caller.memberships);
  if (scope.length === 0) return jsonErr('Only admins can export tickets.', 403);

  try {
    const rows = await readAll<Row>((from, to) => {
      const query = caller.supabase.from('tickets').select(COLUMNS.join(', '));
      return (scope === 'all' ? query : query.in('org_id', scope))
        .order('created_at') // oldest first, so rows added meanwhile do not shift the pages
        .order('id')
        .range(from, to)
        .overrideTypes<Row[], { merge: false }>();
    });
    return csvFile('tickets', toCsv<Row>([...COLUMNS], rows));
  } catch (e) {
    return serverErr('EXPORT_TICKETS', e);
  }
}
