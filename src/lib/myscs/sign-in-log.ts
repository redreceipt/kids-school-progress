/**
 * One log line per sign-in step exit, so a failed sign-in shows which
 * stage it reached. Allowlisted: only the fields below, as booleans,
 * durations, and fixed labels. Never URLs, hosts, page text, cookies,
 * codes, passwords, emails, or error messages.
 */
const EXITS = ["ok", "needs-code", "alert", "timeout", "error", "expired", "unsupported"] as const;
const PAGES = [
  "blackbaud-signin", "blackbaud", "portal", "portal-login", "myschoolapp",
  "google", "microsoft", "apple", "facebook", "browser-error", "other",
] as const;
const LABELS = new Set<unknown>([
  ...EXITS,
  ...PAGES,
  "login",
  "verify",
  "playwright-timeout",
  "browser-closed",
  "session",
  "no-cookie",
  "verification",
  "browser",
]);

export type SignInExit = (typeof EXITS)[number];
export type PageKind = (typeof PAGES)[number];

export interface SignInStep {
  /** login: email/password request; verify: emailed-code request. */
  mode: "login" | "verify";
  exit: SignInExit;
  /** Time spent driving Blackbaud in this request. */
  ms?: number;
  /** verify only: time the sign-in sat parked waiting for the code. */
  waitedMs?: number;
  /**
   * Where the browser was at exit. google/microsoft/apple/facebook are
   * those providers' sign-in hosts; browser-error is Chromium's error page.
   * unsupported exits: the page left the portal and Blackbaud, or a
   * password/code box was outside Blackbaud ID; nothing was typed there.
   */
  page?: PageKind;
  passwordSeen?: boolean;
  passwordSent?: boolean;
  codeSeen?: boolean;
  codeSent?: boolean;
  /** Code box still visible at the last check (after submitting: not accepted). */
  codeVisible?: boolean;
  /** A recognized Blackbaud error element was visible after submitting. */
  alert?: boolean;
  /** Reached the portal outside its #login page. */
  callback?: boolean;
  /** The portal's `t` session cookie was present there. */
  sessionCookie?: boolean;
  error?: "playwright-timeout" | "browser-closed" | "other";
  expired?: "session" | "no-cookie" | "verification" | "browser";
}

const KEYS = [
  "mode", "exit", "ms", "waitedMs", "page", "passwordSeen", "passwordSent", "codeSeen",
  "codeSent", "codeVisible", "alert", "callback", "sessionCookie", "error", "expired",
] as const satisfies readonly (keyof SignInStep)[];

export function logSignInStep(step: SignInStep): void {
  const line: Record<string, unknown> = {};
  for (const key of KEYS) {
    const value = step[key];
    if (typeof value === "boolean" || LABELS.has(value)) line[key] = value;
    else if (typeof value === "number" && Number.isFinite(value)) line[key] = Math.round(value);
  }
  const log = step.exit === "ok" || step.exit === "needs-code" ? console.info : console.warn;
  log(`[auth] sign-in-step ${JSON.stringify(line)}`);
}

/** Sign-in pages of the providers Blackbaud ID hands social or SSO accounts to. */
const PROVIDERS = new Map<string, PageKind>([
  ["accounts.google.com", "google"],
  ["login.microsoftonline.com", "microsoft"],
  ["login.live.com", "microsoft"],
  ["appleid.apple.com", "apple"],
  ["www.facebook.com", "facebook"],
  ["m.facebook.com", "facebook"],
]);

/** Coarse page category. Only HTTPS on the default port counts; lookalikes are "other". */
export function pageKind(rawUrl: string, portalOrigin: string): PageKind {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    return "other";
  }
  if (url.protocol === "chrome-error:") return "browser-error";
  if (url.protocol !== "https:" || url.port) return "other";
  if (url.origin === portalOrigin) return url.hash.startsWith("#login") ? "portal-login" : "portal";
  if (url.hostname.endsWith(".myschoolapp.com")) return "myschoolapp";
  if (url.hostname === "app.blackbaud.com" && url.pathname.startsWith("/signin")) {
    return "blackbaud-signin";
  }
  if (url.hostname.endsWith(".blackbaud.com")) return "blackbaud";
  return PROVIDERS.get(url.hostname) ?? "other";
}
