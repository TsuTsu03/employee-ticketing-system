import { getCaller, jsonErr, jsonOk, readBody, serverErr } from '@/lib/api-auth';
import { GeoSchema, toGeo } from '@/lib/shifts';

export async function POST(req: Request) {
  const caller = await getCaller();
  if (caller instanceof Response) return caller;

  const body = await readBody(req, GeoSchema);
  if (!body) return jsonErr('Your location could not be read. Try again.', 422);

  // Every open shift, so a duplicate left from before 0002 cannot stay open.
  const { data, error } = await caller.supabase
    .from('shifts')
    .update({ end_at: new Date().toISOString(), end_geo: toGeo(body) })
    .eq('user_id', caller.user.id)
    .is('end_at', null)
    .select('id, end_at');
  if (error) return serverErr('SHIFT_END', error);
  if (data.length === 0) return jsonErr('You are not clocked in.', 409);
  return jsonOk(data[0]);
}
