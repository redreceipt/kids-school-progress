import type { Metadata } from "next";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { after, connection } from "next/server";
import Dashboard from "@/components/Dashboard";
import RefreshButton from "@/components/RefreshButton";
import { sampleSnapshot } from "@/lib/fixtures";
import { getSession, SESSION_COOKIE_NAME } from "@/lib/session";
import {
  readCachedSnapshot,
  refreshSnapshot,
  writeSnapshot,
} from "@/lib/snapshot";


/**
 * The logged-in dashboard is NEVER indexed: no robots entry, no sitemap
 * entry, and this metadata block. Only / and /login are public.
 *
 * It is also inherently per-request (it reads the session cookie), so
 * `instant = false` exempts it from Next.js instant-navigation
 * validation: the navigation blocks until the server render completes.
 */
export const instant = false;
export const metadata: Metadata = {
  title: "Dashboard",
  description: "Your kids' school progress.",
  robots: { index: false, follow: false },
};

export default async function DashboardPage() {
  // Wait for the incoming request before rendering anything: this page
  // is per-parent and must never be served as a prerendered shell. In
  // particular, `redirect("/login")` below must reach the browser as a
  // real redirect for signed-out visitors, not an error shell.
  await connection();
  const cookieStore = await cookies();
  const sessionId = cookieStore.get(SESSION_COOKIE_NAME)?.value;
  const session = await getSession(sessionId);
  if (!session) redirect("/login");

  const cached = await readCachedSnapshot(session.userKey);

  if (session.demo) {
    // Demo sessions never touch the portal; seed the fake snapshot once.
    let snapshot = cached.snapshot;
    if (!snapshot) {
      snapshot = sampleSnapshot();
      await writeSnapshot(session.userKey, snapshot);
    }
    return (
      <div className="container">
        <header className="site-header">
          <div>
            <h1>Dashboard</h1>
            <p>
              <span className="badge badge-demo">Sample data</span> This is
              the demo. Names, grades, and amounts are invented.
            </p>
          </div>
          <form action="/api/auth/logout" method="post">
            <button type="submit" className="button button-secondary">
              Sign out
            </button>
          </form>
        </header>
        <main>
          <Dashboard snapshot={snapshot} />
        </main>
      </div>
    );
  }

  // Cache-first: serve what we have, and refresh in the background when
  // it is stale or missing. The page never blocks on the portal.
  if (!cached.snapshot || cached.stale) {
    const sessionForRefresh = session;
    after(async () => {
      await refreshSnapshot(sessionForRefresh);
    });
  }

  return (
    <div className="container">
      <header className="site-header">
        <div>
          <h1>Dashboard</h1>
          <p>
            {cached.snapshot
              ? cached.stale
                ? "Showing your last saved data while a fresh pull runs."
                : "Up to date."
              : "Pulling your kids' data from the school portal…"}
          </p>
        </div>
        <form action="/api/auth/logout" method="post">
          <button type="submit" className="button button-secondary">
            Sign out
          </button>
        </form>
      </header>
      <main>
        <div className="toolbar">
          <RefreshButton
            pulledAtIso={cached.pulledAtIso}
            following={!cached.snapshot || cached.stale || cached.refreshing}
          />
          <span className="meta">
            {cached.pulledAtIso
              ? `Last pulled ${new Date(cached.pulledAtIso).toLocaleString("en-US")}`
              : "No data pulled yet."}
          </span>
        </div>
        {cached.snapshot ? (
          <Dashboard snapshot={cached.snapshot} />
        ) : (
          <section className="section" aria-label="Loading">
            <h2>Fetching your data</h2>
            <p>
              Pulling your kids&apos; grades, assignments, attendance,
              cafeteria charges, and billing from the school portal. This
              usually takes about 10 seconds; this page updates by itself.
            </p>
          </section>
        )}
      </main>
    </div>
  );
}
