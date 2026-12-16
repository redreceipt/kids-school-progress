# Kids School Progress

One at-a-glance dashboard for parents at schools that use Blackbaud
mySchoolApp (mySCS). Sign in with the same email and password you use on
the school portal, and see all your kids in one place: grades,
assignments (missing work first), attendance, cafeteria charges, and
billing.

This started as a single-family dashboard for Southside Christian School
in Simpsonville, SC. It is now multi-tenant: any parent at any mySCS
school can sign in and see only their own kids.

> **Independent project.** Kids School Progress is not affiliated with,
> endorsed by, or supported by Blackbaud or any school. Your portal
> credentials stay between you and the portal.

## What you see

Sections, in order:

1. **Grades** — current percent by subject, with the teacher.
2. **Assignments** — missing work first, then upcoming work, with due
   dates and points.
3. **Attendance** — absences and infractions this term.
4. **Cafeteria** — lunch purchases per child.
5. **Teacher Notes** — notes teachers sent home through the portal.
6. **Billing** — at the bottom, styled like every other section:
   - **Current bill**: what you owe right now, and its due date.
   - **Total remaining**: what is still owed across the year.
   - **Last paid**: your most recent payment and its date.
   - Upcoming scheduled payments, plus a per-student breakdown
     (plan vs. incidentals vs. total due).

One **Refresh** button does a full refresh every time. There is no
quick-vs-full choice anymore: the dashboard shows your last saved data
while a fresh pull runs in the background.

## Run it locally

Requirements: Node.js 20+ and npm.

```bash
git clone https://github.com/redreceipt/kids-school-progress.git
cd kids-school-progress
cp .env.example .env.local
# Edit .env.local: set NEXT_PUBLIC_SITE_URL, SESSION_SECRET, and
# MYSCS_SCHOOL_SUBDOMAIN (your school's mySchoolApp subdomain, e.g.
# southsidechristian for southsidechristian.myschoolapp.com).
npm install
npx playwright install chromium   # headless browser used for sign-in
npm run dev
```

Open http://localhost:3000. Sign in with your mySCS parent email and
password, or click **View demo** to see the dashboard with clearly
fake sample data (no sign-in needed).

Useful commands:

```bash
npm run build      # production build (also runs type checking)
npm start          # run the production build locally
npm test           # unit tests (billing math, cache, portal parsing)
npm run typecheck  # tsc --noEmit
npm run lint       # eslint
```

## Deploy on Vercel

> Sign-in and the lunch item-name read drive a headless Chromium (Playwright), which Vercel functions
> do not ship. Until that is solved, deploy on a VM or container instead:
> `npm ci && npx playwright install --with-deps chromium && npm run build && npm start`.

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fredreceipt%2Fkids-school-progress)

Or deploy manually:

1. Push this repo to GitHub and import it in Vercel as a Next.js project.
2. In **Settings → Environment Variables**, set:
   - `NEXT_PUBLIC_SITE_URL` — your deployment URL, no trailing slash
     (e.g. `https://kids-school-progress.vercel.app`).
   - `SESSION_SECRET` — a long random string (at least 32 characters).
     Generate one with `openssl rand -hex 32`. Changing it signs
     everyone out.
   - `MYSCS_SCHOOL_SUBDOMAIN` — your school's subdomain.
   - `REDIS_URL` — optional; leave unset for the file-backed cache
     (`.data/cache/`). Set it to a Redis/Upstash URL on Vercel or any
     multi-instance deployment, where files are not shared between
     requests. `CACHE_DIR` moves the file cache if you need it
     elsewhere (e.g. `/tmp/ksp-cache` on a read-only filesystem).
   - `CACHE_TTL_SECONDS` — optional; default 900 (15 minutes).
   - `DEMO_MODE` — optional; `false` hides the demo link.
   - `ALLOW_CREDENTIAL_STORAGE` / `CREDENTIAL_ENCRYPTION_KEY` —
     optional, off by default. See [Security](#security).
3. Deploy. No build settings need changing; the defaults work.

## Publishing (first push)

The GitHub repo already exists: [`redreceipt/kids-school-progress`](https://github.com/redreceipt/kids-school-progress) (public, empty, default branch `master`). From this directory:

```bash
git init -b master
git add .
git commit -m "Kids School Progress: multi-tenant mySCS parent dashboard"
git remote add origin https://github.com/redreceipt/kids-school-progress.git
git push -u origin master
```

Before pushing, run the checks in `docs/LIVE_TESTING.md` step 7 and
confirm no real names, grades, amounts, or credentials are in the
tree. Never force-push a secret out of history after the fact; rotate
it instead (see `docs/SECURITY.md`).

## How login, sessions, and caching work

### Login

A parent signs in with their mySCS email and password on the landing page. The
portal hands sign-in to Blackbaud ID, a JavaScript app behind reCAPTCHA,
so the server (`src/lib/myscs/browser-login.ts`) signs in with a headless
browser and keeps the portal's session cookies. When Blackbaud does not
trust that browser, it emails the parent a 6-digit code; the parent
enters it there and the server finishes the sign-in. Data is then
read from the portal's JSON endpoints (`src/lib/myscs/client.ts`).

Only Blackbaud ID's email-and-password sign-in is supported. If Blackbaud
hands the account to Google, Microsoft, Apple, Facebook or an
organization's SSO, the sign-in stops with a message and nothing is
typed there. The email is only typed on the school's portal, and the
password and code only into Blackbaud ID's own frames
(`app.blackbaud.com`, `id.blackbaud.com`).

### Sessions

- The browser holds one opaque cookie (`ksp_session`) with only a random
  session id. It is `HttpOnly`, `SameSite=Lax`, and `Secure` in
  production.
- The session record lives server-side in the cache, keyed per parent
  (`session:{id}`), and holds the portal session cookies encrypted with
  AES-256-GCM under `SESSION_SECRET`. Sessions last 12 hours.
- The parent's password is used once, in memory, to sign in. It is
  **never stored** unless the deployment deliberately opts into the
  credential vault (see below).

### Caching

- Dashboard reads are cache-first: the server returns the parent's
  cached snapshot (`snapshot:{userKey}`) immediately.
- If the cached copy is older than `CACHE_TTL_SECONDS`, the page still
  shows it and a background refresh re-fetches from the portal
  (Next.js `after()` in the dashboard page and the refresh route).
- One refresh per parent runs at a time (a short-lived lock), so double
  clicks and double loads never fetch the portal twice.
- **The default cache is file-backed.** Snapshots, sessions, and locks
  live as JSON files under `.data/cache/` (git-ignored; move it with
  `CACHE_DIR`). Files are the default for a reason: Next.js runs pages
  and route handlers in separate module realms, so a process-local
  in-memory cache is not shared between the login route that creates a
  session and the dashboard page that reads it. Files are shared by
  every part of one server, so login works end to end with zero setup.
- **Redis is a drop-in for multi-instance deploys.** Set `REDIS_URL`
  to a Redis URL (or an Upstash Redis URL, `rediss://…`) and the same
  keys, TTLs, and locks move to Redis with no code changes. Use Redis
  on Vercel or anywhere requests can land on different instances,
  where neither files nor process memory are shared. The seam is
  `getCache()` in `src/lib/cache.ts`: everything else talks to the
  `CacheBackend` interface and never imports a Redis client. The
  in-memory backend still exists for unit tests.
- Cached data is keyed per parent by a hash of their email + school, so
  one parent can never read another parent's snapshot.

### Billing figures

Derived in `src/lib/billing.ts` (unit-tested):

- **Current bill**: the portal's account-level total due now; if the
  portal reports none, the sum of the per-student totals.
- **Total remaining**: the portal's account balance when present; otherwise
  the current bill plus every scheduled upcoming payment.
- **Last paid**: the most recent payment in the portal's payment history
  (receipts); null when the portal exposes no history.

## Security

Read `docs/SECURITY.md` for the full notes. The short version:

- Passwords are never stored by default. The only thing kept after
  sign-in is the encrypted portal session.
- `ALLOW_CREDENTIAL_STORAGE` (opt-in auto-refresh) stores a parent's
  email/password sealed with AES-256-GCM under a separate key, only when
  you set `ALLOW_CREDENTIAL_STORAGE=true` **and**
  `CREDENTIAL_ENCRYPTION_KEY`. It is off by default, and the module
  refuses to operate unless both are set. Do not enable it on a public
  deployment without understanding the risk; see `docs/SECURITY.md`.
- Sessions and snapshots are keyed per parent. The dashboard is
  `noindex` and excluded from `robots.txt` and the sitemap.
- `.env.local` and any real data are git-ignored. Never commit
  credentials, session data, or real student data.

## Live testing status

Confirmed against a real parent account (December 2026): sign-in
(including Blackbaud's emailed code), grades, assignments, attendance,
conduct, billing, and Odin lunch charges; billing totals match the
portal's billing page. Not yet covered: teacher notes (the test account
had none) and activities. When Blackbaud changes something, re-check
with [`docs/LIVE_TESTING.md`](docs/LIVE_TESTING.md). Sections that fail
to load become dashboard warnings, never silent wrong data.

The Blackbaud ON API (`MYSCS_USE_ON_API=true`) is an alternative for
schools that have enabled it and issued an API key/secret — but a parent
cannot create those credentials; the school's Blackbaud administrator
issues them.

## Project layout

```
src/
  app/
    page.tsx                 # public landing page (indexable)
    login/page.tsx           # public sign-in page (indexable)
    dashboard/page.tsx       # logged-in dashboard (noindex, dynamic)
    sitemap.ts  robots.ts    # SEO: public pages only
    api/auth/                # login, verify, logout, demo
    api/dashboard/           # refresh (POST), snapshot (GET)
  components/
    Dashboard.tsx            # Grades, Assignments, Attendance, Cafeteria, Notes, Billing
    Section.tsx              # the one section style every area shares
    RefreshButton.tsx        # the single full-refresh button
    LoginForm.tsx            # sign-in + verification-code steps
  lib/
    billing.ts               # current bill / total remaining / last paid
    cache.ts                 # CacheBackend: memory default, Redis via REDIS_URL
    session.ts               # encrypted per-user sessions
    credentials.ts           # opt-in credential vault (off by default)
    snapshot.ts              # cache-first reads + background refresh
    fixtures.ts              # clearly-fake sample data for the demo
    myscs/
      browser-login.ts       # Blackbaud ID sign-in via headless Chromium
      client.ts              # portal JSON + TMS billing fetches
      portal.ts              # pure mappers from portal JSON (unit-tested)
      endpoints.ts           # portal and ON API base URLs
      parse.ts               # snapshot validation schema
      errors.ts              # typed errors + user-facing messages
  __tests__/                 # vitest: billing, cache, portal parsing
docs/
  LIVE_TESTING.md            # exact steps to verify against a real account
  SECURITY.md                # threat notes and the credential-vault warnings
```

## License

MIT. See [LICENSE](LICENSE).
