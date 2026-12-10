import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { SESSION_COOKIE_NAME } from "@/lib/session";

/**
 * Auth gate for the dashboard. Runs before any route renders, so a
 * signed-out visitor gets a real 307 to /login instead of a prerendered
 * shell.
 *
 * This checks only for the *presence* of the session cookie. It does not
 * validate the session: validation (expiry, decryption, cache lookup)
 * still happens in the dashboard page itself, which redirects to /login
 * when the session is missing or invalid. Presence-only is deliberate:
 * the session store may be in-process memory, which this proxy does not
 * share, so a full check here would log out every memory-cache user.
 */
export function proxy(request: NextRequest) {
  const sessionId = request.cookies.get(SESSION_COOKIE_NAME)?.value;
  if (!sessionId) {
    return NextResponse.redirect(new URL("/login", request.url));
  }
  return NextResponse.next();
}

export const config = {
  matcher: "/dashboard/:path*",
};
