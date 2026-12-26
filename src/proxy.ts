import { createServerClient } from '@supabase/ssr';
import { NextResponse, type NextRequest } from 'next/server';

/**
 * Keeps the session cookie fresh, which pages cannot do themselves, and sends
 * signed-out visitors to the login page early. It does not decide what a role
 * may do: every page and route checks that itself, and so does the database.
 */
export async function proxy(request: NextRequest) {
  let response = NextResponse.next({ request });

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll: () => request.cookies.getAll(),
        setAll: (changes, headers) => {
          for (const { name, value } of changes) request.cookies.set(name, value);
          response = NextResponse.next({ request });
          for (const { name, value, options } of changes)
            response.cookies.set(name, value, options);
          for (const [key, value] of Object.entries(headers)) response.headers.set(key, value);
        },
      },
    }
  );

  // Refreshes an expired token as a side effect. Do not remove.
  const { data, error } = await supabase.auth.getClaims();
  if (!data && !error) return NextResponse.redirect(new URL('/auth/login', request.url));
  return response;
}

export const config = {
  matcher: ['/portal', '/admin/:path*', '/app/:path*', '/superadmin/:path*'],
};
