import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import {
  SESSION_COOKIE_NAME,
  clearSessionCookieHeader,
  destroySession,
} from "@/lib/session";


/** POST /api/auth/logout — end the session and clear the cookie. */
export async function POST(request: Request) {
  const cookieStore = await cookies();
  const sessionId = cookieStore.get(SESSION_COOKIE_NAME)?.value;
  await destroySession(sessionId);
  const response = NextResponse.redirect(new URL("/", request.url));
  response.headers.set("Set-Cookie", clearSessionCookieHeader());
  return response;
}
