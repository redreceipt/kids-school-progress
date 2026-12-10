import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { SESSION_COOKIE_NAME, getSession } from "@/lib/session";
import { readCachedSnapshot } from "@/lib/snapshot";


/**
 * GET /api/dashboard/snapshot — the cached snapshot for the signed-in
 * parent, with freshness metadata. The Refresh button polls this while a
 * background refresh runs. Never touches the portal.
 */
export async function GET() {
  const cookieStore = await cookies();
  const sessionId = cookieStore.get(SESSION_COOKIE_NAME)?.value;
  const session = await getSession(sessionId);
  if (!session) {
    return NextResponse.json(
      { error: "Not signed in." },
      { status: 401 },
    );
  }
  const cached = await readCachedSnapshot(session.userKey);
  return NextResponse.json({
    snapshot: cached.snapshot,
    stale: cached.stale,
    refreshing: cached.refreshing,
    pulledAtIso: cached.pulledAtIso,
  });
}
