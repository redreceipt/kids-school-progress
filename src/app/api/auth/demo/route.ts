import { NextResponse } from "next/server";
import { createSession, sessionCookieHeader } from "@/lib/session";
import { sampleSnapshot } from "@/lib/fixtures";
import { writeSnapshot } from "@/lib/snapshot";


/**
 * GET /api/auth/demo — start a demo session with clearly-fake sample data.
 * No mySCS credentials, no portal access. Disabled when DEMO_MODE=false.
 */
export async function GET(request: Request) {
  if (process.env.DEMO_MODE === "false") {
    return NextResponse.json(
      { error: "Demo mode is disabled on this deployment." },
      { status: 404 },
    );
  }
  const userKey = "demo";
  const sessionId = await createSession({
    userKey,
    schoolSubdomain: process.env.MYSCS_SCHOOL_SUBDOMAIN ?? "demo",
    demo: true,
    sealedJar: null,
    pendingVerification: null,
  });
  await writeSnapshot(userKey, sampleSnapshot());
  const response = NextResponse.redirect(
    new URL("/dashboard", request.url),
  );
  response.headers.set("Set-Cookie", sessionCookieHeader(sessionId));
  return response;
}
