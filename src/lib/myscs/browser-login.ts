/**
 * Blackbaud ID sign-in through a headless browser.
 *
 * The portal hands sign-in to Blackbaud ID (app.blackbaud.com), a
 * JavaScript app protected by reCAPTCHA Enterprise, so a plain HTTP form
 * post cannot sign in. When reCAPTCHA does not trust the browser,
 * Blackbaud falls back to emailing the parent a 6-digit confirmation code;
 * the parent types that code into this app and we enter it for them.
 *
 * A sign-in waiting for that code keeps its browser page (and the password,
 * in memory only) for up to 10 minutes, then is discarded. At most
 * MAX_BROWSERS sign-ins (running or waiting for a code) run at once.
 *
 * The email is only typed into the school's portal page, and the password
 * and code only into Blackbaud ID's own frames on Blackbaud ID's page.
 * Accounts that Blackbaud hands to Google, Microsoft, Apple, Facebook or
 * an organization's SSO are not supported: the sign-in stops as soon as
 * the page leaves the portal and Blackbaud, without typing anything there.
 */
import { randomBytes } from "node:crypto";
import { chromium, errors, type Browser, type Frame, type Locator, type Page } from "playwright";
import type { PortalCookie } from "../session";
import { MyScsError } from "./errors";
import {
  logSignInStep,
  pageKind,
  type PageKind,
  type SignInExit,
  type SignInStep,
} from "./sign-in-log";

const PENDING_TTL_MS = 10 * 60 * 1000;
const STEP_TIMEOUT_MS = 60 * 1000;
const MAX_BROWSERS = 3;

/**
 * Origins that may receive the password or code: the Blackbaud ID sign-in
 * app (with its code add-in frame) and its Azure B2C password frame.
 */
const BLACKBAUD_ID_ORIGINS = new Set(["https://app.blackbaud.com", "https://id.blackbaud.com"]);
/** Pages the sign-in passes through. Any other page ends it. */
const IN_FLOW = new Set<PageKind>(["portal", "portal-login", "myschoolapp", "blackbaud-signin", "blackbaud"]);

const NOT_FINISHED = "Blackbaud sign-in did not finish. Please try again.";
export const UNSUPPORTED_SIGN_IN =
  "Blackbaud sent this sign-in to a page this app doesn't support, such as Google, Microsoft or Apple sign-in, so nothing was entered there. Please sign in on the school portal directly.";

export type BrowserLoginResult =
  | { status: "ok"; jar: PortalCookie[] }
  | { status: "needs-code"; loginId: string; message: string }
  | { status: "failed"; message: string };

interface Login {
  browser: Browser;
  page: Page;
  password: string;
  portalOrigin: string;
  parkedAt?: number;
}

interface Field {
  locator: Locator;
  frame: Frame;
}

// globalThis: Next.js route handlers run in separate module realms.
const store = globalThis as {
  __kspPendingLogins?: Map<string, Login & { timer: NodeJS.Timeout }>;
  __kspLiveBrowsers?: number;
};
const pending = (store.__kspPendingLogins ??= new Map());

export async function startBrowserLogin(
  portalUrl: string,
  email: string,
  password: string,
): Promise<BrowserLoginResult | { status: "busy"; message: string }> {
  const portalOrigin = new URL(portalUrl).origin;
  if (!/^https:\/\/[a-z0-9-]+\.myschoolapp\.com$/.test(portalOrigin)) {
    throw new MyScsError("not-configured", "The portal must be an https://<school>.myschoolapp.com address.");
  }
  // Reserve a slot before the first await so concurrent requests can't overshoot.
  const live = store.__kspLiveBrowsers ?? 0;
  if (live >= MAX_BROWSERS) {
    return { status: "busy", message: "Too many people are signing in right now. Try again in a minute." };
  }
  store.__kspLiveBrowsers = live + 1;
  const release = () => {
    store.__kspLiveBrowsers = (store.__kspLiveBrowsers ?? 1) - 1;
  };
  const browser = await chromium.launch().catch((error: unknown) => {
    release();
    throw error;
  });
  browser.once("disconnected", release);
  try {
    const page = await browser.newPage();
    await page.goto(portalUrl);
    const username = { locator: page.locator("#Username"), frame: page.mainFrame() };
    if (!(await typeInto(username, email, () => originOf(page.url()) === portalOrigin))) {
      logSignInStep({ mode: "login", exit: "unsupported", page: pageKind(page.url(), portalOrigin) });
      throw new MyScsError("portal-changed", "The portal sign-in page is not on the portal.");
    }
    await page.locator("#nextBtn").click();
    await page.waitForURL((url) => pageKind(url.href, portalOrigin) === "blackbaud-signin");
    await page.getByRole("button", { name: "Continue", exact: true }).click();
    return await advance({ browser, page, password, portalOrigin }, null);
  } catch (error) {
    await browser.close();
    throw error;
  }
}

export async function finishBrowserLogin(
  loginId: string,
  code: string,
): Promise<BrowserLoginResult> {
  const login = pending.get(loginId);
  if (!login) {
    logSignInStep({ mode: "verify", exit: "expired", expired: "browser" });
    return { status: "failed", message: "The sign-in expired. Please sign in again." };
  }
  pending.delete(loginId);
  clearTimeout(login.timer);
  return advance(login, code);
}

/**
 * Drive the Blackbaud screens until the portal is signed in, a code is
 * needed, or Blackbaud shows an error. Closes the browser unless the
 * sign-in is parked waiting for a code.
 */
async function advance(login: Login, code: string | null): Promise<BrowserLoginResult> {
  const { browser, page, password, portalOrigin } = login;
  const started = Date.now();
  const step: Omit<SignInStep, "exit"> = {
    mode: code === null ? "login" : "verify",
    waitedMs: login.parkedAt && started - login.parkedAt,
    passwordSeen: false,
    passwordSent: false,
    codeSeen: false,
    codeSent: false,
    codeVisible: false,
    alert: false,
    callback: false,
    sessionCookie: false,
  };
  const log = (exit: SignInExit, error?: SignInStep["error"]) =>
    logSignInStep({
      ...step,
      exit,
      error,
      ms: Date.now() - started,
      page: pageKind(page.url(), portalOrigin),
    });
  const fail = async (exit: SignInExit, message: string): Promise<BrowserLoginResult> => {
    log(exit);
    await browser.close();
    return { status: "failed", message };
  };
  const onBlackbaudId = (field: Field) => isBlackbaudId(page.url()) && isBlackbaudId(field.frame.url());
  try {
    for (const deadline = Date.now() + STEP_TIMEOUT_MS; Date.now() < deadline; ) {
      const kind = pageKind(page.url(), portalOrigin);
      if (kind === "portal") {
        step.callback = true;
        const cookies = await page.context().cookies(portalOrigin);
        step.sessionCookie = cookies.some((cookie) => cookie.name === "t");
        if (step.sessionCookie) {
          log("ok");
          await browser.close();
          return {
            status: "ok",
            jar: cookies.map(({ name, value, domain, path }) => ({ name, value, domain, path })),
          };
        }
      }
      if (!IN_FLOW.has(kind)) {
        return await fail("unsupported", kind === "browser-error" ? NOT_FINISHED : UNSUPPORTED_SIGN_IN);
      }

      const codeInput = await firstVisible(page.frames(), (frame) =>
        frame.getByLabel(/pin code|confirmation code/i),
      );
      step.codeVisible = Boolean(codeInput);
      step.codeSeen ||= step.codeVisible;
      if (codeInput && !step.codeSent) {
        if (!onBlackbaudId(codeInput)) return await fail("unsupported", UNSUPPORTED_SIGN_IN);
        if (!code) {
          log("needs-code");
          return park(login);
        }
        if (!(await typeInto(codeInput, code, () => onBlackbaudId(codeInput)))) {
          return await fail("unsupported", UNSUPPORTED_SIGN_IN);
        }
        await codeInput.frame.getByRole("button", { name: /confirm/i }).click();
        step.codeSent = true;
      }

      const passwordInput = await firstVisible(page.frames(), (frame) =>
        frame.locator("input[type=password]"),
      );
      step.passwordSeen ||= Boolean(passwordInput);
      if (passwordInput && !step.passwordSent) {
        const typed = await typeInto(passwordInput, password, () => onBlackbaudId(passwordInput));
        if (!typed) return await fail("unsupported", UNSUPPORTED_SIGN_IN);
        await typed.press("Enter");
        step.passwordSent = true;
      }

      if (step.passwordSent || step.codeSent) {
        const blackbaudIdFrames = page.frames().filter((frame) => isBlackbaudId(frame.url()));
        const alert = await firstVisible(blackbaudIdFrames, (frame) =>
          frame.locator("[role=alert], .error.pageLevel, .error.itemLevel"),
        );
        step.alert ||= Boolean(alert);
        const message = (await alert?.locator.innerText().catch(() => ""))?.trim();
        if (message) {
          log("alert");
          await browser.close();
          return { status: "failed", message };
        }
      }
      await page.waitForTimeout(500);
    }
  } catch (error) {
    log(
      "error",
      error instanceof errors.TimeoutError
        ? "playwright-timeout"
        : browser.isConnected()
          ? "other"
          : "browser-closed",
    );
    await browser.close();
    throw error;
  }
  return fail("timeout", NOT_FINISHED);
}

function park(login: Login): BrowserLoginResult {
  const loginId = randomBytes(16).toString("hex");
  const timer = setTimeout(() => {
    pending.delete(loginId);
    void login.browser.close();
  }, PENDING_TTL_MS);
  timer.unref();
  pending.set(loginId, { ...login, parkedAt: Date.now(), timer });
  return {
    status: "needs-code",
    loginId,
    message: "Blackbaud emailed you a 6-digit code.",
  };
}

/**
 * Types `value` into the field only if `trusted()` still holds once the
 * element is pinned. The element handle is bound to that exact document,
 * so a navigation after the check makes the fill fail instead of typing
 * into the new page (a locator would re-resolve there).
 */
async function typeInto(field: Field, value: string, trusted: () => boolean) {
  const input = await field.locator.elementHandle();
  if (!trusted()) return null;
  await input.fill(value);
  return input;
}

function originOf(rawUrl: string): string {
  try {
    return new URL(rawUrl).origin;
  } catch {
    return "null";
  }
}

function isBlackbaudId(rawUrl: string): boolean {
  return BLACKBAUD_ID_ORIGINS.has(originOf(rawUrl));
}

/** First visible match across the given frames. */
async function firstVisible(
  frames: Frame[],
  find: (frame: Frame) => Locator,
): Promise<Field | null> {
  for (const frame of frames) {
    const locator = find(frame).first();
    if (await locator.isVisible().catch(() => false)) return { locator, frame };
  }
  return null;
}
