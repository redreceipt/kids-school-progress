import { NextResponse, after } from "next/server";
import { cookies } from "next/headers";
import { SESSION_COOKIE_NAME, getSession } from "@/lib/session";
import {
  runRefresh,
  tryAcquireRefreshLock,
} from "@/lib/snapshot";


/**
 * POST /api/dashboard/refresh — the one Refresh button.
 * Always a full refresh: grades, assignments, attendance, billing, and
 * cafeteria. Returns immediately; the fetch runs in the background via
 * `after()` and the client polls /api/dashboard/snapshot until it lands.
 * A second refresh for the same parent while one is running returns
 * `already-refreshing` instead of fetching the portal twice.
 */
export async function POST() {
  const cookieStore = await cookies();
  const sessionId = cookieStore.get(SESSION_COOKIE_NAME)?.value;
  const session = await getSession(sessionId);
  if (!session) {
    return NextResponse.json(
      { status: "failed", message: "Sign in again to refresh." },
      { status: 401 },
    );
  }
  if (session.demo) {
    return NextResponse.json({
      status: "failed",
      message: "Demo data does not refresh from the portal.",
    });
  }
  const wonLock = await tryAcquireRefreshLock(session.userKey);
  if (!wonLock) {
    return NextResponse.json({ status: "already-refreshing" });
  }
  after(async () => {
    await runRefresh(session);
  });
  return NextResponse.json({ status: "started" });
}
