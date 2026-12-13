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
 */
import { randomBytes } from "node:crypto";
import { chromium, errors, type Browser, type Frame, type Locator, type Page } from "playwright";
import type { PortalCookie } from "../session";
import { logSignInStep, pageKind, type SignInExit, type SignInStep } from "./sign-in-log";

const PENDING_TTL_MS = 10 * 60 * 1000;
const STEP_TIMEOUT_MS = 60 * 1000;
const MAX_BROWSERS = 3;

export type BrowserLoginResult =
  | { status: "ok"; jar: PortalCookie[] }
  | { status: "needs-code"; loginId: string; message: string }
  | { status: "failed"; message: string };

interface Login {
  browser: Browser;
  page: Page;
  password: string;
  portalHost: string;
  parkedAt?: number;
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
    await page.locator("#Username").fill(email);
    await page.locator("#nextBtn").click();
    await page.waitForURL(/app\.blackbaud\.com\/signin/);
    await page.getByRole("button", { name: "Continue", exact: true }).click();
    return await advance({ browser, page, password, portalHost: new URL(portalUrl).host }, null);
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
  const { browser, page, password, portalHost } = login;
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
      page: pageKind(page.url(), portalHost),
    });
  try {
    for (const deadline = Date.now() + STEP_TIMEOUT_MS; Date.now() < deadline; ) {
      const url = new URL(page.url());
      if (url.host === portalHost && !url.hash.startsWith("#login")) {
        step.callback = true;
        const cookies = await page.context().cookies(url.origin);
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

      const codeInput = await firstVisible(page, (frame) =>
        frame.getByLabel(/pin code|confirmation code/i),
      );
      step.codeVisible = Boolean(codeInput);
      step.codeSeen ||= step.codeVisible;
      if (codeInput && !step.codeSent) {
        if (!code) {
          log("needs-code");
          return park(login);
        }
        await codeInput.locator.fill(code);
        await codeInput.frame.getByRole("button", { name: /confirm/i }).click();
        step.codeSent = true;
      }

      const passwordInput = await firstVisible(page, (frame) =>
        frame.locator("input[type=password]"),
      );
      step.passwordSeen ||= Boolean(passwordInput);
      if (passwordInput && !step.passwordSent) {
        await passwordInput.locator.fill(password);
        await passwordInput.locator.press("Enter");
        step.passwordSent = true;
      }

      if (step.passwordSent || step.codeSent) {
        const alert = await firstVisible(page, (frame) =>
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
  log("timeout");
  await browser.close();
  return { status: "failed", message: "Blackbaud sign-in did not finish. Please try again." };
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

/** First visible match across the page and its iframes. */
async function firstVisible(
  page: Page,
  find: (frame: Frame) => Locator,
): Promise<{ locator: Locator; frame: Frame } | null> {
  for (const frame of page.frames()) {
    const locator = find(frame).first();
    if (await locator.isVisible().catch(() => false)) return { locator, frame };
  }
  return null;
}
