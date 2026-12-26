import 'server-only';

import { createServerClient } from '@supabase/ssr';
import { isAuthRetryableFetchError, type SupabaseClient, type User } from '@supabase/supabase-js';
import { cookies } from 'next/headers';
import type { ZodType } from 'zod';

import type { Membership } from '@/lib/access';

/** Supabase client bound to the caller's session, so row-level security applies to them. */
export async function routeClient(): Promise<SupabaseClient> {
  const jar = await cookies();
  return createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll: () => jar.getAll(),
        setAll: (changes) => {
          try {
            for (const { name, value, options } of changes) jar.set(name, value, options);
          } catch {
            // Pages cannot write cookies. src/proxy.ts has already refreshed them.
          }
        },
      },
    }
  );
}

export function jsonOk<T>(data: T) {
  return Response.json({ data });
}
export function jsonErr(message: string, status = 400) {
  return Response.json({ error: message }, { status });
}

/** Details go to the server log under a short code. The caller only gets the code. */
export function serverErr(code: string, cause: unknown) {
  const { code: dbCode, message } = (cause ?? {}) as { code?: string; message?: string };
  console.error(`[${code}]`, dbCode ?? '', message ?? cause);
  return jsonErr(`Something went wrong. Please try again. (${code})`, 500);
}

/** The validated JSON body, or null when it is not acceptable. */
export async function readBody<T>(req: Request, schema: ZodType<T>): Promise<T | null> {
  return schema.safeParse(await req.json().catch(() => null)).data ?? null;
}

/** The signed-in user, or null. Throws when the auth service is down, which is not "signed out". */
export async function getUser(supabase: SupabaseClient): Promise<User | null> {
  const { data, error } = await supabase.auth.getUser();
  if (isAuthRetryableFetchError(error)) throw error;
  return data.user;
}

export async function getMemberships(
  supabase: SupabaseClient,
  userId: string
): Promise<Membership[]> {
  const { data, error } = await supabase
    .from('memberships')
    .select('org_id, role')
    .eq('user_id', userId)
    .order('org_id');
  if (error) throw error;
  return data as Membership[];
}

export type Caller = { supabase: SupabaseClient; user: User; memberships: Membership[] };

/** Who is calling and what they belong to, or the response to send back instead. */
export async function getCaller(): Promise<Caller | Response> {
  try {
    const supabase = await routeClient();
    const user = await getUser(supabase);
    if (!user) return jsonErr('Please sign in again.', 401);
    return { supabase, user, memberships: await getMemberships(supabase, user.id) };
  } catch (e) {
    return serverErr('CALLER_LOOKUP', e);
  }
}
