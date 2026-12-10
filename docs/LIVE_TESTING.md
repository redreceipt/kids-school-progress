# Live testing checklist

This client was written from Blackbaud's published ON API docs
(https://docs.blackbaud.com/on-api-docs) and the portal's public page
URLs. It has **not** been run against a real parent account yet. Work
through this checklist with a real mySCS parent login before trusting a
live deployment. Nothing here needs the parent's password to leave their
own machine: do the capture in your own browser, on your own account.

## 0. Prepare

1. Copy `.env.example` to `.env.local` and set:
   - `NEXT_PUBLIC_SITE_URL=http://localhost:3000`
   - `SESSION_SECRET` to a throwaway dev value (at least 32 chars)
   - `MYSCS_SCHOOL_SUBDOMAIN` to your school's subdomain
   - Leave `REDIS_URL` unset (memory cache) and `DEMO_MODE=true`.
2. `npm install && npm run dev`
3. Open http://localhost:3000 and confirm the demo link works
   (`/api/auth/demo` shows the clearly-fake sample dashboard).

## 1. Sign in with a real parent account

1. Go to `/login` and sign in with a real mySCS parent email/password.
2. Expected: the dashboard loads (possibly with warnings at first) and
   a background refresh runs.
3. If the portal asks for a verification code, the code step should
   appear. Enter the code from the portal's email/message and confirm
   the dashboard loads.
4. If sign-in fails, read the server log: the client logs each step
   (`[myscs] ...`). A `portal-changed` error means the sign-in page
   markup moved; capture the page (step 2) and update the form parsing
   in `src/lib/myscs/parse.ts`.

## 2. Capture what the portal actually sends (browser devtools)

Do this once, in your own browser, signed in to the portal directly:

1. Open the portal at `https://<school>.myschoolapp.com/app/parent?svcid=edu`
   and sign in.
2. Open devtools → Network, filter to Fetch/XHR, and reload the page.
3. For each request the web app makes to load grades, assignments,
   attendance, billing, and cafeteria data, record:
   - method + full URL path (strip the host),
   - request headers that matter (accept, content type),
   - the response shape: top-level keys and one example record, with
     **all values replaced by fake ones** before you paste anything
     into this repo.
4. Visit the billing page (`/tms-billing/current-bill`) and the
   cafeteria/billing-history views the same way.

## 3. Fill in the endpoint map

In `src/lib/myscs/endpoints.ts`, replace the `portalJson` nulls with the
paths captured in step 2, and flip their comments from TO CONFIRM to
CONFIRMED with the date. Then, in `src/lib/myscs/client.ts`:

- Wire each endpoint into `fetchSnapshot` (add one fetch per section,
  reusing the existing `request()` helper and cookie jar).
- Map each response into the snapshot types in `src/lib/types.ts`
  (field names already match the original dashboard: grades
  `percent/subject/teacher`, assignments
  `category/dueDate/dueTime/id/points/status/subject/title`, billing
  `dueDate/incidentalCents/planCents/totalDueCents`, cafeteria
  `amountCents/chargeDate/id/item`, parent billing
  `accountBalanceCents/dueDate/totalDueCents/upcoming/payments`).
- Validate with `dashboardSnapshotSchema` (already in
  `src/lib/myscs/parse.ts`); add a parser unit test in
  `src/__tests__/myscs-parse.test.ts` using a fake response shaped like
  the real one.

## 4. Verify each dashboard section

After step 3, sign in again and check:

- [ ] Grades show for every child, with the right percents and teachers.
- [ ] Assignments show, missing work first, with correct due dates.
- [ ] Attendance shows absences/infractions.
- [ ] Cafeteria charges show with the right items and amounts.
- [ ] Billing (bottom section) shows current bill, total remaining,
      last paid, upcoming payments, and the per-student breakdown, and
      the numbers match the portal's billing page.
- [ ] Refresh updates the data (change something visible in the portal
      first, or just confirm `pulledAtIso` advances and no warnings
      appear).
- [ ] Signing out clears the session; visiting `/dashboard` signed out
      redirects to `/login`.
- [ ] A second parent account (different email) sees only their own
      kids, never the first parent's data.

## 5. Verify caching and Redis

1. With no `REDIS_URL`, load the dashboard twice: the second load
   should be instant (cache hit) and the log should show no portal
   fetch. Cache files live under `.data/cache/` (one JSON file per
   key); the directory is git-ignored.
2. Set `REDIS_URL` to a local or Upstash Redis URL, restart, sign in,
   and confirm the dashboard still works. Inspect the Redis keys:
   `ksp:snapshot:{userKey}` and `ksp:session:{id}` should exist.
3. Confirm a refresh while one is already running returns
   `already-refreshing` (click Refresh twice quickly).
4. Confirm the file cache is shared across realms: sign in through
   `/api/auth/login`, then load `/dashboard` — it must show your data,
   not redirect you back to `/login`. (Earlier the in-memory cache
   failed this check: the login route and the dashboard page run in
   separate module realms, so a session written by one was invisible
   to the other. The file backend exists specifically to fix that.)

## 6. Verify SEO

1. `curl -s http://localhost:3000/sitemap.xml` lists `/` and `/login` only.
2. `curl -s http://localhost:3000/robots.txt` disallows `/dashboard`
   and `/api/`.
3. View source on `/`: title, meta description, Open Graph, Twitter
   card, and the `WebApplication` JSON-LD block are present.
4. View source on `/dashboard` (signed in): the page carries
   `noindex, nofollow`.

## 7. Before going public

- [ ] `npm test`, `npm run typecheck`, `npm run lint`, `npm run build`
      all pass.
- [ ] No real names, grades, amounts, or credentials anywhere in the
      tree (grep for them; see `docs/SECURITY.md`).
- [ ] `.env.local` is git-ignored and was never committed.
- [ ] `SESSION_SECRET` in production is a fresh random value, different
      from any dev value.
- [ ] `DEMO_MODE=false` in production if you do not want the demo link.
- [ ] Credential storage is still off unless you deliberately enabled
      it after reading `docs/SECURITY.md`.

## Known unknowns (documented, not hidden)

- The exact JSON endpoints the portal web app calls are unconfirmed
  until step 2 is done. The client currently reads embedded JSON on
  the portal pages and reports anything it cannot read as a warning.
- Blackbaud can change the portal markup or login flow without notice.
  When it does, sign-in fails with a clear `portal-changed` error and
  the dashboard keeps serving the last good cache.
- The Blackbaud ON API path (`MYSCS_USE_ON_API=true`) needs
  school-issued API credentials; the token exchange is implemented,
  but the per-section ON API mapping is a follow-up once a school
  provides credentials.
