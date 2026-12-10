import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import {
  SESSION_COOKIE_NAME,
  clearSessionCookieHeader,
  destroySession,
} from "@/lib/session";


/** POST /api/auth/logout — end the session and clear the cookie. */
export async function POST() {
  const cookieStore = await cookies();
  const sessionId = cookieStore.get(SESSION_COOKIE_NAME)?.value;
  await destroySession(sessionId);
  // 303 so the browser follows with GET; relative so it works behind a proxy.
  return new NextResponse(null, {
    status: 303,
    headers: { Location: "/", "Set-Cookie": clearSessionCookieHeader() },
  });
}
