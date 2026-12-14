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
import {
  UNSUPPORTED_SIGN_IN,
  finishBrowserLogin,
  startBrowserLogin,
} from "@/lib/myscs/browser-login";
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
type Frame = ReturnType<FakeSite["frame"]>;

class FakeSite {
  url = PORTAL;
  /** Where the portal sends the browser for Blackbaud ID. */
  signInUrl = SIGNIN;
  /** Frame URL each box sits in; boxes without one sit on the top page. */
  boxFrames: Partial<Record<Kind, string>> = {};
  visible = new Set<Kind>();
  alertText = "";
  cookies: { name: string; value: string; domain: string; path: string }[] = [];
  /** What the worker typed into each box, and the URL of the frame it went to. */
  typed: Record<string, { value: string; at: string }> = {};
  connected = true;
  /** Blackbaud's reaction to the password; default: email a code. */
  onPassword = () => {
    this.visible = new Set(["code"]);
  };
  onCode: (code: string) => void = () => {};
  /** Blackbaud's reaction to Continue; default: show the password box. */
  onContinue = () => {
    this.visible.add("password");
  };
  /** Runs when the worker pins a box, before it checks the box's origin. */
  onPin: (kind: string) => void = () => {};

  signIn() {
    this.url = SIGNED_IN;
    this.visible.clear();
    this.cookies = [{ name: "t", value: COOKIE, domain: "fakeschool.myschoolapp.com", path: "/" }];
  }

  /** A frame whose URL is read live; `holds` says which boxes are in it. */
  frame(url: () => string, holds: (kind: string) => boolean) {
    const box = (kind: string) => {
      const locator = {
        first: () => locator,
        isVisible: async () => holds(kind) && this.visible.has(kind as Kind),
        elementHandle: async () => {
          this.onPin(kind);
          return {
            fill: async (value: string) => {
              this.typed[kind] = { value, at: url() };
            },
            press: async () => {
              if (kind === "password") this.onPassword();
            },
          };
        },
        click: async () => {
          if (kind === "confirm") this.onCode(this.typed.code.value);
          if (kind === "Continue") this.onContinue();
        },
        innerText: async () => this.alertText,
      };
      return locator;
    };
    return {
      url,
      getByLabel: () => box("code"),
      getByRole: (_role: string, { name }: { name: string | RegExp }) =>
        box(name instanceof RegExp ? "confirm" : name),
      locator: (selector: string) =>
        box(selector === "input[type=password]" ? "password" : selector.includes("alert") ? "alert" : selector),
    };
  }

  frames(): Frame[] {
    const kinds = (Object.keys(this.boxFrames) as Kind[]).filter((kind) => this.boxFrames[kind]);
    return [
      this.frame(() => this.url, (kind) => !this.boxFrames[kind as Kind]),
      ...kinds.map((own) => this.frame(() => this.boxFrames[own] ?? "about:blank", (kind) => kind === own)),
    ];
  }

  browser() {
    const page = {
      url: () => this.url,
      mainFrame: () => this.frames()[0],
      locator: (selector: string) => this.frames()[0].locator(selector),
      getByRole: (role: string, options: { name: string | RegExp }) => this.frames()[0].getByRole(role, options),
      goto: async () => {},
      waitForURL: async (matches: (url: URL) => boolean) => {
        this.url = this.signInUrl;
        if (!matches(new URL(this.url))) throw new playwright.errors.TimeoutError("waitForURL: Timeout");
      },
      frames: () => this.frames(),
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
    expect(site.typed.code.value).toBe(CODE);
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

  it("stops a parked page that left Blackbaud before the code arrived", async () => {
    const site = new FakeSite();
    const loginId = await parkAt(site);
    site.url = "https://www.example.test/path-SAMPLE?query=QUERY-SAMPLE";
    expect(await finishBrowserLogin(loginId, CODE)).toEqual({ status: "failed", message: UNSUPPORTED_SIGN_IN });
    expect(site.typed.code).toBeUndefined();
    expect(steps()).toEqual([
      { ...base, mode: "verify", exit: "unsupported", ms: 0, waitedMs: 180_000, page: "other", codeSeen: false, codeSent: false },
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

// Where Blackbaud ID puts the boxes: the password in its Azure B2C frame,
// the emailed code in its add-in frame on the sign-in app.
const B2C_FRAME = "https://id.blackbaud.com/path-SAMPLE?query=QUERY-SAMPLE";
const CODE_FRAME = "https://app.blackbaud.com/otp-addin/?query=QUERY-SAMPLE";
const LOOKALIKES = [
  "http://app.blackbaud.com/signin/path-SAMPLE",
  "http://id.blackbaud.com/path-SAMPLE",
  "https://app.blackbaud.com.example.test/signin/path-SAMPLE",
  "https://app.blackbaud.com:8443/signin/path-SAMPLE",
  "https://example.test/signin/?next=https://app.blackbaud.com/signin/path-SAMPLE",
  "https://idblackbaud.com/path-SAMPLE",
];
const PROVIDERS = [
  ["https://accounts.google.com/path-SAMPLE?query=QUERY-SAMPLE", "google"],
  ["https://login.microsoftonline.com/path-SAMPLE", "microsoft"],
  ["https://login.live.com/path-SAMPLE", "microsoft"],
  ["https://appleid.apple.com/path-SAMPLE", "apple"],
  ["https://www.facebook.com/path-SAMPLE", "facebook"],
  ["https://sso.example.test/path-SAMPLE", "other"],
];

/** A fake laid out like the real Blackbaud ID sign-in. */
function realSite() {
  const site = new FakeSite();
  site.boxFrames = { password: B2C_FRAME, code: CODE_FRAME, alert: CODE_FRAME };
  return site;
}

describe("credential origin guard", () => {
  it.each([
    ["emailed code add-in", CODE_FRAME],
    ["B2C MFA prompt", B2C_FRAME],
  ])("signs in through the real route with the code in the %s", async (_name, codeFrame) => {
    const site = realSite();
    site.boxFrames.code = codeFrame;
    site.onCode = () => site.signIn();
    const loginId = await parkAt(site);
    expect(await finishBrowserLogin(loginId, CODE)).toMatchObject({ status: "ok" });
    expect(site.typed).toEqual({
      "#Username": { value: EMAIL, at: PORTAL },
      password: { value: PASSWORD, at: B2C_FRAME },
      code: { value: CODE, at: codeFrame },
    });
    expect(steps()).toMatchObject([{ mode: "verify", exit: "ok", page: "portal", codeSent: true }]);
  });

  it.each(LOOKALIKES)("never types the password into a lookalike frame: %s", async (url) => {
    const site = realSite();
    site.boxFrames.password = url;
    expect(await startAt(site)).toEqual({ status: "failed", message: UNSUPPORTED_SIGN_IN });
    expect(site.typed.password).toBeUndefined();
    expect(steps()).toEqual([
      { ...base, mode: "login", exit: "unsupported", ms: 0, page: "blackbaud-signin", passwordSeen: true, codeSeen: false, codeSent: false },
    ]);
  });

  it.each(LOOKALIKES)("never asks for or types a code shown in a lookalike frame: %s", async (url) => {
    const site = realSite();
    site.boxFrames.code = url;
    expect(await startAt(site)).toEqual({ status: "failed", message: UNSUPPORTED_SIGN_IN });
    expect(site.typed.code).toBeUndefined();
    expect(steps()).toMatchObject([{ exit: "unsupported", passwordSent: true, codeSeen: true, codeSent: false }]);
  });

  it.each(LOOKALIKES)("does not continue past a lookalike sign-in page: %s", async (url) => {
    const site = realSite();
    site.signInUrl = url;
    await expect(startAt(site)).rejects.toThrow("Timeout");
    expect(Object.keys(site.typed)).toEqual(["#Username"]);
    expect(site.visible.size).toBe(0);
  });

  it.each(LOOKALIKES)("stops when the page moves to a lookalike after Continue: %s", async (url) => {
    const site = new FakeSite();
    site.onContinue = () => {
      site.url = url;
      site.visible.add("password");
    };
    expect(await startAt(site)).toEqual({ status: "failed", message: UNSUPPORTED_SIGN_IN });
    expect(Object.keys(site.typed)).toEqual(["#Username"]);
    expect(steps()).toMatchObject([{ exit: "unsupported", ms: 0, page: "other", passwordSent: false }]);
  });

  it.each(PROVIDERS)("stops at once when Blackbaud hands the account to %s", async (url, page) => {
    const site = new FakeSite();
    site.onContinue = () => {
      site.url = url;
      site.visible.add("password");
      site.visible.add("code");
    };
    expect(await startAt(site)).toEqual({ status: "failed", message: UNSUPPORTED_SIGN_IN });
    expect(Object.keys(site.typed)).toEqual(["#Username"]);
    expect(steps()).toEqual([
      { ...base, mode: "login", exit: "unsupported", ms: 0, page, codeSeen: false, codeSent: false },
    ]);
  });

  it.each([
    ["the page", (site: FakeSite) => (site.url = PROVIDERS[0][0])],
    ["the B2C frame", (site: FakeSite) => (site.boxFrames.password = PROVIDERS[0][0])],
  ])("does not type the password if %s moves offsite while it is pinned", async (_name, move) => {
    const site = realSite();
    site.onPin = (kind) => {
      if (kind === "password") move(site);
    };
    expect(await startAt(site)).toEqual({ status: "failed", message: UNSUPPORTED_SIGN_IN });
    expect(site.typed.password).toBeUndefined();
    expect(steps()).toMatchObject([{ exit: "unsupported", passwordSeen: true, passwordSent: false }]);
  });

  it("does not type the code if the page moves offsite while it is pinned", async () => {
    const site = realSite();
    const loginId = await parkAt(site);
    site.onPin = (kind) => {
      if (kind === "code") site.url = PROVIDERS[0][0];
    };
    expect(await finishBrowserLogin(loginId, CODE)).toEqual({ status: "failed", message: UNSUPPORTED_SIGN_IN });
    expect(site.typed.code).toBeUndefined();
    expect(steps()).toMatchObject([{ mode: "verify", exit: "unsupported", page: "google", codeSent: false }]);
  });

  it("stops on a browser error page with the usual retry message", async () => {
    const site = new FakeSite();
    site.onContinue = () => {
      site.url = "chrome-error://chromewebdata/";
    };
    expect(await startAt(site)).toEqual({ status: "failed", message: "Blackbaud sign-in did not finish. Please try again." });
    expect(steps()).toMatchObject([{ exit: "unsupported", ms: 0, page: "browser-error" }]);
  });

  it("shows only Blackbaud ID's own error text", async () => {
    const site = realSite();
    site.boxFrames.alert = "https://example.test/path-SAMPLE";
    site.onPassword = () => {
      site.visible = new Set(["alert"]);
      site.alertText = ALERT;
    };
    expect(await startAt(site)).toEqual({ status: "failed", message: "Blackbaud sign-in did not finish. Please try again." });
    expect(steps()).toMatchObject([{ exit: "timeout", alert: false }]);
  });

  it.each([
    "https://example.test/path-SAMPLE",
    "http://fakeschool.myschoolapp.com/app/parent?svcid=edu",
  ])("types the email only on the portal itself, not %s", async (url) => {
    const site = new FakeSite();
    site.url = url;
    await expect(startAt(site)).rejects.toMatchObject({ code: "portal-changed" });
    expect(site.typed).toEqual({});
    expect(steps()).toEqual([{ mode: "login", exit: "unsupported", page: "other" }]);
  });

  it.each([
    "http://fakeschool.myschoolapp.com/app/parent?svcid=edu",
    "https://fakeschool.myschoolapp.com.example.test/app/parent",
    "https://example.test/app/parent",
  ])("refuses a portal URL that is not an https myschoolapp.com school: %s", async (url) => {
    playwright.chromium.launch.mockClear();
    await expect(startBrowserLogin(url, EMAIL, PASSWORD)).rejects.toMatchObject({ code: "not-configured" });
    expect(playwright.chromium.launch).not.toHaveBeenCalled();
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
