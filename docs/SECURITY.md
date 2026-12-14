# Security notes

## What this app holds

| Data | Where it lives | How it is protected |
| --- | --- | --- |
| Parent's mySCS password | Nowhere by default (in memory only, for the sign-in; up to 10 minutes while waiting for Blackbaud's emailed code) | Never written to disk, cache, or logs |
| Portal session cookies | Server-side session record in the cache backend | AES-256-GCM under `SESSION_SECRET`; browser holds only a random session id in an `HttpOnly`, `SameSite=Lax`, `Secure` (prod) cookie |
| Cached snapshots (grades, billing, etc.) | Cache backend, keyed `snapshot:{userKey}` | Keyed per parent by a sha256 hash of email + school; never keyed by raw email. With the default file backend the records live as JSON files under `.data/cache/` (git-ignored); the portal session cookies inside are AES-256-GCM sealed, so a stolen cache file alone does not expose a portal session without `SESSION_SECRET`. |
| Stored credentials (opt-in only) | Cache backend, keyed `credentials:{userKey}` | AES-256-GCM under a separate `CREDENTIAL_ENCRYPTION_KEY`; off by default |

## Defaults (safe)

- Passwords are never stored. After sign-in, only the encrypted portal
  session is kept, for 12 hours. When it expires, the parent signs in
  again.
- Sessions and snapshots are keyed per parent. One parent cannot read
  another parent's data by guessing a URL: every dashboard and API
  route checks the session cookie first.
- The dashboard is `noindex`, excluded from `robots.txt` and the
  sitemap, so no student data is ever crawled.
- The sign-in browser types the parent's email only on the school's
  `https://<school>.myschoolapp.com` page, and the password and code only
  into frames on `https://app.blackbaud.com` or `https://id.blackbaud.com`
  while the page itself is on one of those. Anywhere else (Google,
  Microsoft, Apple, Facebook, SSO, lookalike or plain-HTTP pages), it
  stops without typing (`src/lib/myscs/browser-login.ts`).
- Each sign-in drives a headless browser and may email the parent a
  code, so sign-in is limited: 10 attempts per IP per 15 minutes, 5 per
  email per hour, and 3 sign-in browsers at once (`src/lib/rate-limit.ts`,
  `src/lib/myscs/browser-login.ts`). The limits are per server process.
- `.env.local`, `data/`, `snapshots/`, and credential files are
  git-ignored. The repo ships with fixture data only.

## The opt-in credential vault (read before enabling)

Setting `ALLOW_CREDENTIAL_STORAGE=true` **and**
`CREDENTIAL_ENCRYPTION_KEY` lets the app store a parent's sealed
email/password so a scheduled refresh can re-establish the portal
session without the parent present.

Think carefully before enabling it:

- Anyone who obtains `CREDENTIAL_ENCRYPTION_KEY` **and** a copy of the
  cache can decrypt stored passwords. Treat the key like a master
  password. Keep it out of git, out of screenshots, out of chat, and
  rotate it if it is ever exposed. Rotating the key invalidates every
  stored credential (parents just sign in again).
- Use a **different** value from `SESSION_SECRET`.
- This is a convenience for a family-run deployment, not a pattern to
  offer to strangers. Do not enable it on a public multi-tenant
  deployment unless every user has consented in plain language and you
  understand the risk.
- The module (`src/lib/credentials.ts`) refuses to read or write
  anything unless both env vars are set correctly. There is no silent
  fallback and no partial enablement.

## Secrets hygiene for contributors

- Never paste a real password, session cookie, `SESSION_SECRET`, or
  `CREDENTIAL_ENCRYPTION_KEY` into an issue, a PR, a log, or a test.
- Never commit `.env.local` or any file under `data/` or `snapshots/`.
- Before pushing, grep the tree for real family names, school billing
  amounts, and credential-like strings (see the pre-push checklist in
  `docs/LIVE_TESTING.md` step 7).
- If a secret is ever committed, rotate it immediately (new
  `SESSION_SECRET`, new `CREDENTIAL_ENCRYPTION_KEY`, and ask affected
  parents to change their portal passwords) and purge it from git
  history; deleting the file from a later commit is not enough.

## Reporting a vulnerability

Open a GitHub issue titled `[security]` with the minimum detail needed
to reproduce, and do not include real credentials or real student data.
