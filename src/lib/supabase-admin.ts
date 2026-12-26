import 'server-only';

import { createClient } from '@supabase/supabase-js';

/** Bypasses row-level security. Check the caller with src/lib/access.ts before using it. */
export function createAdminSupabase() {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { persistSession: false, autoRefreshToken: false } }
  );
}
