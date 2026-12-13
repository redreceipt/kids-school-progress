import { NextResponse, after } from "next/server";
import { cookies } from "next/headers";
import { z } from "zod";
import { finishBrowserLogin } from "@/lib/myscs/browser-login";
import { isMyScsError, publicMessage } from "@/lib/myscs/errors";
import { logSignInStep } from "@/lib/myscs/sign-in-log";
import {
  SESSION_COOKIE_NAME,
  destroySession,
  getSession,
  sealJar,
  updateSession,
} from "@/lib/session";
import { clientIp, rateLimit } from "@/lib/rate-limit";
import { refreshSnapshot } from "@/lib/snapshot";


const verifyBodySchema = z.object({
  code: z.string().min(1).max(20),
});

/**
 * POST /api/auth/verify — submit the verification code the school portal
 * sent the parent after sign-in. Completes the pending login.
 */
export async function POST(request: Request) {
  if (!rateLimit(`verify-ip:${clientIp(request)}`, 10, 15 * 60 * 1000)) {
    return NextResponse.json(
      { status: "failed", message: "Too many attempts. Try again in a few minutes." },
      { status: 429 },
    );
  }
  const cookieStore = await cookies();
  const sessionId = cookieStore.get(SESSION_COOKIE_NAME)?.value;
  const session = await getSession(sessionId);
  if (!session) {
    logSignInStep({ mode: "verify", exit: "expired", expired: sessionId ? "session" : "no-cookie" });
    return NextResponse.json(
      { status: "failed", message: "No sign-in in progress. Please sign in again." },
      { status: 401 },
    );
  }
  const pending = session.pendingVerification;
  if (!pending) {
    return NextResponse.json(
      { status: "failed", message: "No verification step is waiting." },
      { status: 400 },
    );
  }
  if (pending.expiresAt < Date.now()) {
    logSignInStep({ mode: "verify", exit: "expired", expired: "verification" });
    await updateSession(sessionId as string, { pendingVerification: null });
    return NextResponse.json(
      {
        status: "failed",
        message: "The verification step expired. Please sign in again.",
      },
      { status: 401 },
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
  const parsed = verifyBodySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { status: "failed", message: "Enter the verification code." },
      { status: 400 },
    );
  }

  try {
    const result = await finishBrowserLogin(pending.loginId, parsed.data.code);
    if (result.status === "failed") {
      await destroySession(sessionId);
      return NextResponse.json(
        { status: "failed", message: `${result.message} Please sign in again.` },
        { status: 401 },
      );
    }
    if (result.status === "needs-code") {
      await updateSession(sessionId as string, {
        pendingVerification: {
          loginId: result.loginId,
          message: result.message,
          expiresAt: Date.now() + 10 * 60 * 1000,
        },
      });
      return NextResponse.json(
        { status: "needs-verification", message: result.message },
        { status: 202 },
      );
    }
    await updateSession(sessionId as string, {
      sealedJar: sealJar(result.jar),
      pendingVerification: null,
    });
    const freshSession = await getSession(sessionId);
    if (freshSession) {
      after(async () => {
        await refreshSnapshot(freshSession);
      });
    }
    return NextResponse.json({ status: "ok" });
  } catch (error) {
    if (isMyScsError(error)) {
      return NextResponse.json(
        { status: "failed", message: publicMessage(error) },
        { status: 401 },
      );
    }
    console.error("[auth] verification failed:", error);
    return NextResponse.json(
      { status: "failed", message: "Verification failed. Please try again." },
      { status: 500 },
    );
  }
}
