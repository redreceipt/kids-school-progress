import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// A scripted fake of the portal and Blackbaud pages. Nothing here talks to
// the network or starts a browser.
const playwright = vi.hoisted(() => ({
  chromium: { launch: vi.fn() },
  errors: { TimeoutError: class TimeoutError extends Error {} },
}));
vi.mock("playwright", () => playwright);
vi.mock("next/headers", () => ({ cookies: vi.fn() }));
vi.mock("@/lib/session", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/session")>()),
  getSession: vi.fn(),
  updateSession: vi.fn(),
  destroySession: vi.fn(),
}));

import { cookies } from "next/headers";
import { POST as verify } from "@/app/api/auth/verify/route";
import { finishBrowserLogin, startBrowserLogin } from "@/lib/myscs/browser-login";
import { getSession, type SessionRecord } from "@/lib/session";

// Sensitive samples: none of these may reach any log output.
const EMAIL = "parent.sample@example.test";
const PASSWORD = "pw-SAMPLE-hunter2";
const CODE = "918273";
const COOKIE = "cookie-SAMPLE-value";
const ALERT = "ALERT-SAMPLE: code 918273 for parent.sample@example.test";
const SESSION_ID = "session-SAMPLE-id";
const PORTAL = "https://fakeschool.myschoolapp.com/app/parent?svcid=edu";
const SIGNIN = "https://app.blackbaud.com/signin/path-SAMPLE?query=QUERY-SAMPLE#hash-SAMPLE";
const SIGNED_IN = "https://fakeschool.myschoolapp.com/app/path-SAMPLE?query=QUERY-SAMPLE#parent";
const SENSITIVE = [
  EMAIL, PASSWORD, CODE, COOKIE, ALERT, SESSION_ID, "SAMPLE", "fakeschool", "myschoolapp.com",
  "blackbaud.com", "http", "svcid", "Error:", "    at ",
];

type Kind = "password" | "code" | "alert";

class FakeSite {
  url = PORTAL;
  visible = new Set<Kind>();
  alertText = "";
  cookies: { name: string; value: string; domain: string; path: string }[] = [];
  typed: Record<string, string> = {};
  connected = true;
  /** Blackbaud's reaction to the password; default: email a code. */
  onPassword = () => {
    this.visible = new Set(["code"]);
  };
  onCode: (code: string) => void = () => {};

  signIn() {
    this.url = SIGNED_IN;
    this.visible.clear();
    this.cookies = [{ name: "t", value: COOKIE, domain: "fakeschool.myschoolapp.com", path: "/" }];
  }

  locator(kind: string) {
    const locator = {
      first: () => locator,
      isVisible: async () => this.visible.has(kind as Kind),
      fill: async (value: string) => {
        this.typed[kind] = value;
      },
      press: async () => {
        if (kind === "password") this.onPassword();
      },
      click: async () => {
        if (kind === "confirm") this.onCode(this.typed.code);
        if (kind === "Continue") this.visible.add("password");
      },
      innerText: async () => this.alertText,
    };
    return locator;
  }

  browser() {
    const frame = {
      getByLabel: () => this.locator("code"),
      getByRole: (_role: string, { name }: { name: string | RegExp }) =>
        this.locator(name instanceof RegExp ? "confirm" : name),
      locator: (selector: string) =>
        this.locator(selector === "input[type=password]" ? "password" : selector.includes("alert") ? "alert" : selector),
    };
    const page = {
      ...frame,
      url: () => this.url,
      goto: async () => {},
      waitForURL: async () => {
        this.url = SIGNIN;
      },
      frames: () => [frame],
      context: () => ({ cookies: async () => this.cookies }),
      waitForTimeout: async (ms: number) => {
        vi.setSystemTime(Date.now() + ms);
      },
    };
    let onDisconnect = () => {};
    return {
      newPage: async () => page,
      once: (_event: string, listener: () => void) => {
        onDisconnect = listener;
      },
      isConnected: () => this.connected,
      close: async () => {
        if (this.connected) onDisconnect();
        this.connected = false;
      },
    };
  }
}

let output: string[];

/** The sign-in-step lines logged so far, parsed. */
function steps() {
  return output
    .filter((line) => line.startsWith("[auth] sign-in-step "))
    .map((line) => JSON.parse(line.slice("[auth] sign-in-step ".length)));
}

async function startAt(site: FakeSite) {
  playwright.chromium.launch.mockResolvedValue(site.browser());
  return startBrowserLogin(PORTAL, EMAIL, PASSWORD);
}

/** Sign in, park at the code prompt, and return the parked login's id. */
async function parkAt(site: FakeSite): Promise<string> {
  const result = await startAt(site);
  if (result.status !== "needs-code") throw new Error(`expected needs-code, got ${result.status}`);
  output = [];
  vi.setSystemTime(Date.now() + 3 * 60 * 1000);
  return result.loginId;
}

beforeEach(() => {
  // Parked fake sign-ins hold browser slots; free them between tests.
  (globalThis as { __kspLiveBrowsers?: number }).__kspLiveBrowsers = 0;
  vi.useFakeTimers({ toFake: ["Date"] });
  output = [];
  for (const method of ["log", "info", "warn", "error", "debug"] as const) {
    vi.spyOn(console, method).mockImplementation((...args: unknown[]) => {
      output.push(args.map((arg) => (arg instanceof Error ? `${arg.stack}` : String(arg))).join(" "));
    });
  }
});

afterEach(() => {
  const all = output.join("\n");
  for (const sample of SENSITIVE) expect(all).not.toContain(sample);
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const base = {
  passwordSeen: false,
  passwordSent: false,
  codeSeen: true,
  codeSent: true,
  codeVisible: false,
  alert: false,
  callback: false,
  sessionCookie: false,
};

describe("sign-in step diagnostics", () => {
  it("logs the password step parking at the code prompt", async () => {
    await startAt(new FakeSite());
    expect(steps()).toEqual([
      {
        ...base,
        mode: "login",
        exit: "needs-code",
        ms: 500,
        page: "blackbaud-signin",
        passwordSeen: true,
        passwordSent: true,
        codeSent: false,
        codeVisible: true,
      },
    ]);
  });

  it("logs a sign-in that needs no code", async () => {
    const site = new FakeSite();
    site.onPassword = () => site.signIn();
    expect((await startAt(site)).status).toBe("ok");
    expect(steps()).toEqual([
      {
        ...base,
        mode: "login",
        exit: "ok",
        ms: 500,
        page: "portal",
        passwordSeen: true,
        passwordSent: true,
        codeSeen: false,
        codeSent: false,
        callback: true,
        sessionCookie: true,
      },
    ]);
  });

  it("logs an accepted code", async () => {
    const site = new FakeSite();
    site.onCode = () => site.signIn();
    const result = await finishBrowserLogin(await parkAt(site), CODE);
    expect(result.status).toBe("ok");
    expect(site.typed.code).toBe(CODE);
    expect(steps()).toEqual([
      // codeVisible is from the last check, made before the code was submitted.
      { ...base, mode: "verify", exit: "ok", ms: 500, waitedMs: 180_000, page: "portal", codeVisible: true, callback: true, sessionCookie: true },
    ]);
  });

  it("logs a code that stays on screen without a recognized error", async () => {
    const site = new FakeSite();
    const result = await finishBrowserLogin(await parkAt(site), CODE);
    expect(result).toEqual({ status: "failed", message: "Blackbaud sign-in did not finish. Please try again." });
    expect(steps()).toEqual([
      { ...base, mode: "verify", exit: "timeout", ms: 60_000, waitedMs: 180_000, page: "blackbaud-signin", codeVisible: true },
    ]);
  });

  it("logs a recognized Blackbaud error without its text", async () => {
    const site = new FakeSite();
    site.onCode = () => {
      site.visible.add("alert");
      site.alertText = ALERT;
    };
    const result = await finishBrowserLogin(await parkAt(site), CODE);
    expect(result).toEqual({ status: "failed", message: ALERT });
    expect(steps()).toEqual([
      { ...base, mode: "verify", exit: "alert", ms: 0, waitedMs: 180_000, page: "blackbaud-signin", codeVisible: true, alert: true },
    ]);
  });

  it("logs an unrecognized screen after the code", async () => {
    const site = new FakeSite();
    site.onCode = () => {
      site.visible.clear();
      site.url = "https://app.blackbaud.com/signin/mfa-SAMPLE";
    };
    await finishBrowserLogin(await parkAt(site), CODE);
    expect(steps()).toEqual([
      { ...base, mode: "verify", exit: "timeout", ms: 60_000, waitedMs: 180_000, page: "blackbaud-signin" },
    ]);
  });

  it("logs a portal callback without the session cookie", async () => {
    const site = new FakeSite();
    site.onCode = () => {
      site.signIn();
      site.cookies = [{ name: "other", value: COOKIE, domain: "fakeschool.myschoolapp.com", path: "/" }];
    };
    await finishBrowserLogin(await parkAt(site), CODE);
    expect(steps()).toEqual([
      { ...base, mode: "verify", exit: "timeout", ms: 60_000, waitedMs: 180_000, page: "portal", callback: true },
    ]);
  });

  it("logs a portal that stays on its #login page", async () => {
    const site = new FakeSite();
    site.onCode = () => {
      site.signIn();
      site.url = "https://fakeschool.myschoolapp.com/app?query=QUERY-SAMPLE#login";
    };
    await finishBrowserLogin(await parkAt(site), CODE);
    expect(steps()).toEqual([
      { ...base, mode: "verify", exit: "timeout", ms: 60_000, waitedMs: 180_000, page: "portal-login" },
    ]);
  });

  it("logs a parked page that changed before the code arrived", async () => {
    const site = new FakeSite();
    const loginId = await parkAt(site);
    site.visible.clear();
    site.url = "https://www.example.test/path-SAMPLE?query=QUERY-SAMPLE";
    await finishBrowserLogin(loginId, CODE);
    expect(steps()).toEqual([
      { ...base, mode: "verify", exit: "timeout", ms: 60_000, waitedMs: 180_000, page: "other", codeSeen: false, codeSent: false },
    ]);
  });

  it("logs browser errors by kind only", async () => {
    const site = new FakeSite();
    site.onCode = () => {
      throw new playwright.errors.TimeoutError(`locator.click: Timeout. ${CODE} ${PASSWORD} ${SIGNIN}`);
    };
    await expect(finishBrowserLogin(await parkAt(site), CODE)).rejects.toThrow("Timeout");
    expect(steps()).toEqual([
      {
        ...base,
        mode: "verify",
        exit: "error",
        error: "playwright-timeout",
        ms: 0,
        waitedMs: 180_000,
        page: "blackbaud-signin",
        codeSent: false,
        codeVisible: true,
      },
    ]);

    const closed = new FakeSite();
    closed.onCode = () => {
      closed.connected = false;
      throw new Error(`Target closed ${EMAIL}`);
    };
    await expect(finishBrowserLogin(await parkAt(closed), CODE)).rejects.toThrow("Target closed");
    expect(steps()).toMatchObject([{ exit: "error", error: "browser-closed" }]);
  });

  it("logs an unknown or expired parked sign-in", async () => {
    expect((await finishBrowserLogin("unknown-SAMPLE", CODE)).status).toBe("failed");
    expect(steps()).toEqual([{ mode: "verify", exit: "expired", expired: "browser" }]);
  });
});

describe("verify route diagnostics", () => {
  const request = () =>
    new Request("http://localhost/api/auth/verify", {
      method: "POST",
      body: JSON.stringify({ code: CODE }),
      headers: { "x-forwarded-for": `10.0.0.${Math.floor(Math.random() * 250)}` },
    });
  const withCookie = (value?: string) =>
    vi.mocked(cookies).mockResolvedValue({
      get: () => (value ? { name: "ksp_session", value } : undefined),
    } as unknown as Awaited<ReturnType<typeof cookies>>);

  it("logs a missing or expired session", async () => {
    withCookie(undefined);
    vi.mocked(getSession).mockResolvedValue(null);
    expect((await verify(request())).status).toBe(401);
    withCookie(SESSION_ID);
    expect((await verify(request())).status).toBe(401);
    expect(steps()).toEqual([
      { mode: "verify", exit: "expired", expired: "no-cookie" },
      { mode: "verify", exit: "expired", expired: "session" },
    ]);
  });

  it("logs an expired verification step", async () => {
    withCookie(SESSION_ID);
    vi.mocked(getSession).mockResolvedValue({
      pendingVerification: { loginId: "login-SAMPLE", message: "", expiresAt: Date.now() - 1 },
    } as SessionRecord);
    expect((await verify(request())).status).toBe(401);
    expect(steps()).toEqual([{ mode: "verify", exit: "expired", expired: "verification" }]);
  });

  it("logs exactly one line for a failed code", async () => {
    withCookie(SESSION_ID);
    const site = new FakeSite();
    const loginId = await parkAt(site);
    vi.mocked(getSession).mockResolvedValue({
      pendingVerification: { loginId, message: "", expiresAt: Date.now() + 60_000 },
    } as SessionRecord);
    const response = await verify(request());
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({
      status: "failed",
      message: "Blackbaud sign-in did not finish. Please try again. Please sign in again.",
    });
    expect(steps()).toMatchObject([{ mode: "verify", exit: "timeout", codeSent: true, codeVisible: true }]);
  });
});
