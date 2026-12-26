# ShiftDesk

ShiftDesk is a web app for teams that work on site. Employees clock in and out with their location and report problems as tickets. Admins assign and resolve those tickets, invite people, and review shifts. One installation can serve several organizations, and each one sees only its own data.

Live: https://employee-system-nine-rosy.vercel.app/

Built with Next.js 16 (App Router), React 19, Supabase (sign-in and Postgres) and Tailwind CSS 4.

## Who may do what

Roles are stored in the `memberships` table, one per person per organization. A person can have different roles in different organizations.

| Action | Employee | Admin | Super admin |
| --- | --- | --- | --- |
| Clock in and out, for themselves | yes | yes | yes |
| Raise a ticket in their organization | yes | yes | yes |
| Read a ticket and its comments | tickets they raised or were assigned | all in their organization | all |
| Change status, priority or assignee | no | in their organization | all |
| See members and shifts of other people | no | in their organization | all |
| Export shifts and tickets as CSV | no | their organization | all |
| Invite people, switch a person between employee and admin | no | in their organization | all |
| Grant or remove the super admin role | no | no | yes, except the last one |
| Create organizations and services | no | no | yes |

Clocking in and raising tickets need a membership in that organization, for every role.

| Page | For |
| --- | --- |
| `/app/dashboard` | employees |
| `/admin/dashboard` | admins |
| `/superadmin/dashboard` | super admins |
| `/portal` | sends a signed-in person to the right one |

There is no public registration in the app. People join by invitation.

## Setup

You need Node.js 22.18 or newer, pnpm 10 and a Supabase project.

1. Install the packages with `pnpm install`.

2. Create a file named `.env.local`:

   | Variable | What it is |
   | --- | --- |
   | `NEXT_PUBLIC_SUPABASE_URL` | Project URL |
   | `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Public key, visible in the browser by design |
   | `SUPABASE_SERVICE_ROLE_KEY` | Secret server key, which bypasses all database rules. Never expose it |
   | `BOOTSTRAP_OWNER_EMAIL` | Only for first-run setup, see step 5. Remove it afterwards |

3. Run the migrations in the Supabase SQL Editor, in this order:

   | File | New project | Existing project |
   | --- | --- | --- |
   | `supabase/migrations/0000_base_schema.sql` | run | skip (it does nothing if the tables exist) |
   | `supabase/migrations/0001_shiftdesk_refactor.sql` | run | run once, if you have not |
   | `supabase/migrations/0002_access_control.sql` | run | **run, see below** |

   Each file can be run again safely. If you run 0001 again, run 0002 after it, because 0001 contains older and wider comment rules.

4. In Supabase, under Authentication:
   - Turn off "Allow new users to sign up". Hiding the sign-up page does not stop someone from calling the sign-up address directly.
   - In the "Invite user" email template, point the link to `{{ .SiteURL }}/auth/verify?token_hash={{ .TokenHash }}&type=invite`.

5. Create the first super admin. Add yourself as a user in Supabase, set `BOOTSTRAP_OWNER_EMAIL` to your email, sign in to the app, and run this in the browser console:

   ```js
   await fetch('/api/bootstrap/superadmin', { method: 'POST' }).then((r) => r.json())
   ```

   It works once. With the variable unset it refuses everyone.

6. Start the app with `pnpm dev`.

### Running 0002 on an existing project

The app works before and after this migration, but until it has run, the database rules are whatever was set up by hand. The browser talks to Supabase directly, so those rules matter more than the checks in the API routes.

The migration replaces every policy on the seven ShiftDesk tables. Save the current ones first with `select * from pg_policies where schemaname = 'public';`. It also closes duplicate open shifts, ending each older one when the next one began.

## Commands

```bash
pnpm dev         # development server
pnpm typecheck
pnpm lint
pnpm test        # rules, database policies and API routes
pnpm build
```

The tests need no Supabase project. They start a Postgres database in memory (PGlite), apply the three migrations, and act as an anonymous visitor, an employee, admins of two organizations and a super admin. The route tests call the real API handlers and run twice: once with wide-open database policies, to prove the routes check for themselves, and once after 0002.

## Main decisions

**Access is checked twice.** `src/lib/access.ts` holds every permission rule as a plain function, used by the API routes. The policies in `0002_access_control.sql` repeat the rules in the database, because anyone can call Supabase directly with the public key. The cost is that a rule change has to be made in two places, and the tests cover both.

**Roles never come from the user profile.** Supabase lets people edit their own `user_metadata`, so it is only used for display names.

**Routes act as the signed-in person.** The secret key is used in three places only: invitations, role changes and first-run setup. Everything else goes through the database rules, so a mistake in a route is still caught.

**The database sets shift times.** A trigger replaces the start and end time sent by an employee with its own clock, and a finished shift cannot be edited. An owner can still correct a record in the SQL Editor.

**One open shift per person is a unique index.** Checking first and inserting after leaves a gap that a double tap can slip through. The index closes it. If someone forgets to clock out, they have to clock out before starting again, instead of the old shift being closed without telling them.

**Location accuracy is stored inside the existing JSON.** `start_geo` and `end_geo` hold `lat`, `lng` and `accuracy` in metres, which needed no change to the live table.

**`src/proxy.ts` only refreshes the session and redirects signed-out visitors.** It makes no role decision. Each page and route does that itself, so skipping the proxy gains nothing.

**Errors are logged with a short code.** The visitor sees a plain message and the code. The database message stays in the server log.

## Known limits

- A browser location can be faked. ShiftDesk records what the browser reports and does not verify it.
- Before 0002 has run, two clock-in requests in the same instant can still open two shifts.
- Dashboard lists and counts cover the newest rows the Supabase API returns in one request, 1,000 by default. CSV exports read everything.
- Someone who already has an account cannot be invited to a second organization from the app. Add the row to `memberships` in the SQL Editor.
- An account with shifts or tickets cannot be deleted in a project created from 0000, so that records are kept. Remove the membership instead.
- Area names come from the public OpenStreetMap service, using coordinates rounded to about 100 metres. It is meant for light use. If it is slow or down, the clock-in is saved without a name.
- There is no button for granting the super admin role. The API route supports it.
- Role and ticket changes are not kept in an audit history.
- 0000 is reconstructed from the code, because the original tables were made by hand. Column types in the live project may differ.
