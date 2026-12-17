# Live testing checklist

The client was confirmed against a real parent account in December
2026. Re-run this checklist after Blackbaud changes the portal, or when
adding a school. Do any capture in your own browser, on your own account.

## 0. Prepare

1. Copy `.env.example` to `.env.local` and set:
   - `NEXT_PUBLIC_SITE_URL=http://localhost:3000`
   - `SESSION_SECRET` to a throwaway dev value (at least 32 chars)
   - `MYSCS_SCHOOL_SUBDOMAIN` to your school's subdomain
   - Leave `REDIS_URL` unset (memory cache) and `DEMO_MODE=true`.
2. `npm install && npx playwright install chromium && npm run dev`
3. Open http://localhost:3000 and confirm the demo link works
   (`/api/auth/demo` shows the clearly-fake sample dashboard).

## 1. Sign in with a real parent account

1. Go to `/` and sign in with a real mySCS parent email/password.
2. Expected: the dashboard loads (possibly with warnings at first) and
   a background refresh runs.
3. If Blackbaud emails a 6-digit confirmation code, the code step should
   appear. Enter the code and confirm the dashboard loads.
4. If sign-in fails, read the server log (`[auth] ...`, `[myscs] ...`).
   Sign-in screens are driven by `src/lib/myscs/browser-login.ts`.
   Each sign-in step logs one `[auth] sign-in-step {...}` line saying
   how far it got; the fields are documented in
   `src/lib/myscs/sign-in-log.ts`.

## 2. Capture what the portal actually sends (browser devtools)

Only needed when a section breaks. In your own browser, signed in to the
portal directly:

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
5. For the cafeteria item-name read, also capture the billing page's
   Recent activity as the refresh sees it: with devtools open on
   `/tms-billing/current-bill`, note the JSON request that returns the
   itemized Odin rows (path and one example record, values faked) and
   the table's DOM structure (which element holds the date, the item
   name, the amount, and the student, if shown). The reader
   (`fetchBillingItems`) currently works from the rendered rows and
   any JSON the page fetches, without knowing either shape for sure;
   a real capture replaces the guess.

## 3. Update the client

Endpoints are called in `src/lib/myscs/client.ts`; responses are mapped
in `src/lib/myscs/portal.ts` (unit-tested in
`src/__tests__/myscs-portal.test.ts` with fake data shaped like the real
responses). Update both, keeping test data fake.

## 4. Verify each dashboard section

Sign in and check:

- [ ] Grades show for every child, with the right percents and teachers.
- [ ] Assignments show, missing work first, with correct due dates.
- [ ] Attendance shows absences/infractions.
- [ ] Cafeteria charges show with the right items and amounts.
      Exact live check for the item-name read: sign in, refresh, open
      each child's Lunch card and confirm every charge shows its item
      name (e.g. Water, Pizza Slice PEPPERONI) with the amount
      matching the portal's Billing > Current bill > Recent activity
      for that child and date. If a charge still shows only its date
      and amount, or the dashboard warns that lunch item names could
      not be loaded, the billing-page read found nothing usable:
      capture the Recent activity DOM structure and the JSON the page
      fetched (see section 2, step 5) and record them before changing
      the reader.
- [ ] Billing (bottom section) shows current bill, total remaining,
      last paid, upcoming payments, and the per-student breakdown, and
      the numbers match the portal's billing page.
- [ ] Refresh updates the data (change something visible in the portal
      first, or just confirm `pulledAtIso` advances and no warnings
      appear).
- [ ] Signing out clears the session; visiting `/dashboard` signed out
      redirects to `/`.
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
   not redirect you back to `/`. (Earlier the in-memory cache
   failed this check: the login route and the dashboard page run in
   separate module realms, so a session written by one was invisible
   to the other. The file backend exists specifically to fix that.)

## 6. Verify SEO

1. `curl -s http://localhost:3000/sitemap.xml` lists `/` only.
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

- Cafeteria item names are implemented but not yet live-verified. The
  TMS billing-activity rows carry no item name ("Charge - Odin -
  Lunch"), so the refresh also reads the billing page's Recent
  activity in a headless browser seeded with the portal session
  (`fetchBillingItems` in `src/lib/myscs/client.ts`): it opens
  `/tms-billing/current-bill`, captures the JSON the page fetches as
  it loads, and reads the rendered Odin rows, then merges by student,
  date, and amount (`mapCafeteria` in `src/lib/myscs/portal.ts`,
  unit-tested in `src/__tests__/myscs-portal.test.ts`). A charge with
  no matching row keeps "Lunch", and when the page read finds nothing
  while the TMS rows have Odin charges, the dashboard warns that
  lunch item names could not be loaded. The exact DOM structure and
  JSON endpoint are still unconfirmed: no live capture exists yet, so
  run the section 4 cafeteria check before trusting the names.
- Teacher notes and activities are not loaded yet (the test account had
  no notes to confirm the shape against).
- Blackbaud can change the portal or sign-in flow without notice. When
  it does, sign-in or a section fails with a clear error and the
  dashboard keeps serving the last good cache.
- The Blackbaud ON API path (`MYSCS_USE_ON_API=true`) needs
  school-issued API credentials; the token exchange is implemented,
  but the per-section ON API mapping is a follow-up once a school
  provides credentials.
