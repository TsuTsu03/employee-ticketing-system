import { z } from 'zod';

import { chooseOrg } from '@/lib/access';
import { getCaller, jsonErr, jsonOk, readBody, serverErr } from '@/lib/api-auth';
import { reverseGeocode } from '@/lib/geocode';
import { GeoSchema, toGeo } from '@/lib/shifts';

const Body = GeoSchema.extend({ org_id: z.uuid().optional() });
const ALREADY_IN = 'You are already clocked in. Clock out first.';

export async function POST(req: Request) {
  const caller = await getCaller();
  if (caller instanceof Response) return caller;

  const body = await readBody(req, Body);
  if (!body) return jsonErr('Your location could not be read. Try again.', 422);

  const { supabase, user, memberships } = caller;
  const org = chooseOrg(memberships, body.org_id);
  if (typeof org !== 'string') return jsonErr(org.message, org.status);

  const open = await supabase
    .from('shifts')
    .select('id')
    .eq('user_id', user.id)
    .is('end_at', null)
    .limit(1);
  if (open.error) return serverErr('SHIFT_READ', open.error);
  if (open.data.length > 0) return jsonErr(ALREADY_IN, 409);

  const { data, error } = await supabase
    .from('shifts')
    .insert({
      org_id: org,
      user_id: user.id,
      start_at: new Date().toISOString(), // replaced by the database clock once 0002 has run
      start_geo: toGeo(body),
      start_address: await reverseGeocode(body.lat, body.lng),
    })
    .select('id, start_at, start_address')
    .single();
  // Two taps can both pass the check above. The unique index lets one through.
  if (error?.code === '23505') return jsonErr(ALREADY_IN, 409);
  return error ? serverErr('SHIFT_START', error) : jsonOk(data);
}
