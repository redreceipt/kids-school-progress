import type { Metadata } from "next";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { after, connection } from "next/server";
import type { ReactNode } from "react";
import Dashboard from "@/components/Dashboard";
import Logo from "@/components/Logo";
import RefreshButton from "@/components/RefreshButton";
import { sampleSnapshot } from "@/lib/fixtures";
import { updatedAt } from "@/lib/format";
import { getSession, SESSION_COOKIE_NAME } from "@/lib/session";
import {
  readCachedSnapshot,
  refreshSnapshot,
  writeSnapshot,
} from "@/lib/snapshot";


/**
 * The logged-in dashboard is NEVER indexed: no robots entry, no sitemap
 * entry, and this metadata block. Only / is public.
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
  // particular, `redirect("/")` below must reach the browser as a
  // real redirect for signed-out visitors, not an error shell.
  await connection();
  const cookieStore = await cookies();
  const sessionId = cookieStore.get(SESSION_COOKIE_NAME)?.value;
  const session = await getSession(sessionId);
  if (!session) redirect("/");

  const cached = await readCachedSnapshot(session.userKey);

  if (session.demo) {
    // Demo sessions never touch the portal; seed the fake snapshot once.
    let snapshot = cached.snapshot;
    if (!snapshot) {
      snapshot = sampleSnapshot();
      await writeSnapshot(session.userKey, snapshot);
    }
    return (
      <Shell demo>
        <Dashboard snapshot={snapshot} />
      </Shell>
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
    <Shell
      actions={
        <>
          {cached.pulledAtIso ? (
            <span className="updated">Updated {updatedAt(cached.pulledAtIso)}</span>
          ) : null}
          <RefreshButton
            pulledAtIso={cached.pulledAtIso}
            following={!cached.snapshot || cached.stale || cached.refreshing}
          />
        </>
      }
    >
      {cached.snapshot ? (
        <Dashboard snapshot={cached.snapshot} />
      ) : (
        <section className="card loading" aria-label="Loading">
          <span className="spinner" aria-hidden="true" />
          Getting your kids&apos; latest from the school portal…
        </section>
      )}
    </Shell>
  );
}

function Shell({
  demo = false,
  actions,
  children,
}: {
  demo?: boolean;
  actions?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="page">
      <header className="topbar">
        <span className="brand">
          <Logo size={28} />
          Kids School Progress
          {demo ? <span className="tag">Demo</span> : null}
        </span>
        <div className="topbar-actions">
          {actions}
          <form action="/api/auth/logout" method="post">
            <button type="submit" className="link-button">
              Sign out
            </button>
          </form>
        </div>
      </header>
      <main>{children}</main>
    </div>
  );
}
