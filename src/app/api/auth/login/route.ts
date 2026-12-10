import { NextResponse, after } from "next/server";
import { z } from "zod";
import { isCredentialStorageEnabled, storeCredentials } from "@/lib/credentials";
import { startBrowserLogin } from "@/lib/myscs/browser-login";
import { buildEndpoints } from "@/lib/myscs/endpoints";
import { isMyScsError, publicMessage } from "@/lib/myscs/errors";
import {
  createSession,
  getSession,
  sealJar,
  sessionCookieHeader,
  userKeyFor,
} from "@/lib/session";
import { clientIp, rateLimit } from "@/lib/rate-limit";
import { refreshSnapshot } from "@/lib/snapshot";


const loginBodySchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

function schoolSubdomain(): string {
  const subdomain = process.env.MYSCS_SCHOOL_SUBDOMAIN ?? "";
  if (!subdomain) {
    throw new Error(
      "MYSCS_SCHOOL_SUBDOMAIN is not set. See .env.example.",
    );
  }
  return subdomain;
}

/**
 * POST /api/auth/login — sign in with a parent's mySCS email/password.
 * The password is used once, in memory, to establish the portal session.
 * Only the encrypted session cookies are kept afterwards.
 */
export async function POST(request: Request) {
  // Each attempt drives a real browser and can email the parent a code.
  if (!rateLimit(`login-ip:${clientIp(request)}`, 10, 15 * 60 * 1000)) {
    return NextResponse.json(
      { status: "failed", message: "Too many sign-in attempts. Try again in a few minutes." },
      { status: 429 },
    );
  }
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { status: "failed", message: "Request body must be JSON." },
      { status: 400 },
    );
  }
  const parsed = loginBodySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { status: "failed", message: "Enter a valid email and password." },
      { status: 400 },
    );
  }
  const { email, password } = parsed.data;
  if (!rateLimit(`login-email:${email.toLowerCase()}`, 5, 60 * 60 * 1000)) {
    return NextResponse.json(
      { status: "failed", message: "Too many sign-in attempts. Try again in a few minutes." },
      { status: 429 },
    );
  }

  let subdomain: string;
  try {
    subdomain = schoolSubdomain();
  } catch (error) {
    console.error("[auth] not configured:", error);
    return NextResponse.json(
      {
        status: "failed",
        message:
          "This deployment is not configured for a school yet. Set MYSCS_SCHOOL_SUBDOMAIN.",
      },
      { status: 500 },
    );
  }

  try {
    console.info(`[auth] signing in at ${subdomain}`);
    const result = await startBrowserLogin(
      buildEndpoints(subdomain).parentPortal,
      email,
      password,
    );
    const userKey = userKeyFor(email, subdomain);

    if (result.status === "busy") {
      return NextResponse.json(
        { status: "failed", message: result.message },
        { status: 503 },
      );
    }

    if (result.status === "failed") {
      return NextResponse.json(
        { status: "failed", message: result.message },
        { status: 401 },
      );
    }

    if (result.status === "needs-code") {
      const sessionId = await createSession({
        userKey,
        schoolSubdomain: subdomain,
        demo: false,
        sealedJar: null,
        pendingVerification: {
          loginId: result.loginId,
          message: result.message,
          expiresAt: Date.now() + 10 * 60 * 1000,
        },
      });
      const response = NextResponse.json(
        { status: "needs-verification", message: result.message },
        { status: 202 },
      );
      response.headers.set("Set-Cookie", sessionCookieHeader(sessionId));
      return response;
    }

    // Signed in. Keep only the encrypted session cookies.
    const sessionId = await createSession({
      userKey,
      schoolSubdomain: subdomain,
      demo: false,
      sealedJar: sealJar(result.jar),
      pendingVerification: null,
    });

    // Opt-in only: when the deployment deliberately enabled the credential
    // vault, store the credentials (sealed) so scheduled refreshes can
    // re-establish the session. Off by default; a failure here never
    // blocks the sign-in.
    if (isCredentialStorageEnabled()) {
      try {
        await storeCredentials(userKey, email, password);
      } catch (error) {
        console.error("[auth] credential vault store failed:", error);
      }
    }

    const sessionForRefresh = await getSession(sessionId);
    if (sessionForRefresh) {
      after(async () => {
        await refreshSnapshot(sessionForRefresh);
      });
    }

    const response = NextResponse.json({ status: "ok" });
    response.headers.set("Set-Cookie", sessionCookieHeader(sessionId));
    return response;
  } catch (error) {
    if (isMyScsError(error)) {
      const status =
        error.code === "invalid-credentials"
          ? 401
          : error.code === "network-error"
            ? 502
            : 500;
      return NextResponse.json(
        { status: "failed", message: publicMessage(error) },
        { status },
      );
    }
    console.error("[auth] login failed:", error);
    return NextResponse.json(
      { status: "failed", message: "Sign-in failed. Please try again." },
      { status: 500 },
    );
  }
}
