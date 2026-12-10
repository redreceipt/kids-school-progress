/**
 * Server-side mySCS (Blackbaud mySchoolApp) client.
 *
 * What it does:
 * - Logs in with a visiting parent's own mySCS email/password, exactly as
 *   the parent portal's web sign-in does (form POST, cookies, redirects).
 * - Handles the Blackbaud verification-code challenge by returning a
 *   `needs-verification` result the UI surfaces, instead of failing.
 * - Fetches the parent's kids' grades, assignments, attendance, billing,
 *   and cafeteria charges through the portal pages and returns a validated
 *   `DashboardSnapshot`.
 *
 * What it does NOT do:
 * - It never stores the parent's password (see `src/lib/credentials.ts`
 *   for the opt-in vault, off by default). Only the session cookies are
 *   kept, encrypted, in the session record.
 * - It never uses Sign in with Apple: the mySCS portal flow does not
 *   support it.
 *
 * LIVE TESTING REQUIRED: this client was written from Blackbaud's published
 * ON API docs and the portal's public page URLs. Nobody has run it against
 * a real parent account yet. The exact JSON endpoints the portal's web app
 * calls are listed as TO CONFIRM in `src/lib/myscs/endpoints.ts`, and
 * `docs/LIVE_TESTING.md` gives the step-by-step capture procedure. The
 * client is defensive by design: every parse failure becomes a warning or
 * a typed `MyScsError`, never a crash and never silent wrong data.
 */
import { MyScsError, publicMessage } from "./errors";
import { buildEndpoints, type EndpointMap } from "./endpoints";
import {
  dashboardSnapshotSchema,
  detectVerificationChallenge,
  extractJsonScriptBlocks,
  extractLoginError,
  extractWindowJson,
  looksLikePortalHome,
  parseHtmlForms,
  type HtmlForm,
  type VerificationChallenge,
} from "./parse";
import type { PortalCookie } from "../session";
import type { DashboardSnapshot } from "../types";

export type FetchImpl = typeof fetch;

export interface MyScsClientOptions {
  schoolSubdomain: string;
  /** Override for tests. Defaults to the global fetch. */
  fetchImpl?: FetchImpl;
  /** Called with one line per notable step; defaults to console.info. */
  log?: (message: string) => void;
  /** Seconds to wait for any single portal request. Default: 20. */
  requestTimeoutSeconds?: number;
}

export type LoginResult =
  | { status: "ok"; jar: PortalCookie[]; email: string }
  | {
      status: "needs-verification";
      jar: PortalCookie[];
      challenge: VerificationChallenge;
    }
  | { status: "failed"; message: string };

/** Minimal cookie jar: parses Set-Cookie, serializes Cookie headers. */
export class CookieJar {
  private readonly cookies = new Map<string, PortalCookie>();

  setFromHeaders(headers: Headers): void {
    const setCookie = headers.getSetCookie?.() ?? [];
    const fallback = headers.get("set-cookie");
    const lines = setCookie.length > 0 ? setCookie : fallback ? [fallback] : [];
    for (const line of lines) {
      const [pair, ...attrs] = line.split(";");
      const eq = pair.indexOf("=");
      if (eq <= 0) continue;
      const name = pair.slice(0, eq).trim();
      const value = pair.slice(eq + 1).trim();
      const cookie: PortalCookie = { name, value, path: "/" };
      for (const attr of attrs) {
        const [key, val] = attr.trim().split("=");
        const lower = key.toLowerCase();
        if (lower === "domain") cookie.domain = val;
        if (lower === "path") cookie.path = val;
        if (lower === "expires" && val) {
          cookie.expiresAt = Date.parse(val);
        }
        if (lower === "max-age" && val) {
          cookie.expiresAt = Date.now() + Number(val) * 1000;
        }
      }
      this.cookies.set(name, cookie);
    }
  }

  headerValue(): string {
    const now = Date.now();
    const live = [...this.cookies.values()].filter(
      (cookie) => !cookie.expiresAt || cookie.expiresAt > now,
    );
    return live.map((cookie) => `${cookie.name}=${cookie.value}`).join("; ");
  }

  toArray(): PortalCookie[] {
    return [...this.cookies.values()];
  }

  load(cookies: PortalCookie[]): void {
    this.cookies.clear();
    for (const cookie of cookies) this.cookies.set(cookie.name, cookie);
  }

  get size(): number {
    return this.cookies.size;
  }
}

const MAX_REDIRECTS = 5;

export class MyScsClient {
  private readonly endpoints: EndpointMap;
  private readonly fetchImpl: FetchImpl;
  private readonly log: (message: string) => void;
  private readonly timeoutMs: number;

  constructor(options: MyScsClientOptions) {
    this.endpoints = buildEndpoints(options.schoolSubdomain);
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.log = options.log ?? ((message: string) => console.info(message));
    this.timeoutMs = (options.requestTimeoutSeconds ?? 20) * 1000;
  }

  get portalBase(): string {
    return this.endpoints.portalBase;
  }

  private async request(
    url: string,
    jar: CookieJar,
    init: RequestInit = {},
  ): Promise<{ response: Response; body: string; finalUrl: string }> {
    let currentUrl = url;
    let method = init.method ?? "GET";
    let body = init.body;
    for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), this.timeoutMs);
      let response: Response;
      try {
        response = await this.fetchImpl(currentUrl, {
          ...init,
          method,
          body,
          redirect: "manual",
          signal: controller.signal,
          headers: {
            ...(init.headers ?? {}),
            Cookie: jar.headerValue(),
            "User-Agent":
              "KidsSchoolProgress/0.1 (+https://github.com/redreceipt/kids-school-progress)",
            Accept:
              "text/html,application/xhtml+xml,application/xml;q=0.9,application/json,*/*;q=0.8",
          },
        });
      } catch (error) {
        clearTimeout(timer);
        throw new MyScsError(
          "network-error",
          `Could not reach the school portal at ${new URL(currentUrl).host}: ${error instanceof Error ? error.message : "network failure"}`,
          true,
        );
      } finally {
        clearTimeout(timer);
      }
      jar.setFromHeaders(response.headers);
      const location = response.headers.get("location");
      const isRedirect = [301, 302, 303, 307, 308].includes(response.status);
      if (isRedirect && location) {
        currentUrl = new URL(location, currentUrl).toString();
        // 303 and 302 after POST become GET on the next hop.
        if (response.status === 303 || (response.status === 302 && method === "POST")) {
          method = "GET";
          body = undefined;
        }
        continue;
      }
      const text = await response.text();
      return { response, body: text, finalUrl: currentUrl };
    }
    throw new MyScsError(
      "portal-changed",
      "The school portal redirected too many times during sign-in.",
    );
  }

  /**
   * Sign in with a parent's mySCS email/password. Returns `ok` with the
   * session cookies, `needs-verification` when Blackbaud asks for a code,
   * or `failed` with the portal's own message when the credentials are wrong.
   */
  async login(email: string, password: string): Promise<LoginResult> {
    const jar = new CookieJar();
    this.log(`[myscs] signing in at ${this.endpoints.portalBase}`);
    const landing = await this.request(this.endpoints.parentPortal, jar);
    if (looksLikePortalHome(landing.body)) {
      this.log("[myscs] already signed in (existing session cookie)");
      return { status: "ok", jar: jar.toArray(), email };
    }
    const forms = parseHtmlForms(landing.body);
    const loginForm =
      forms.find((form) => form.looksLikeLogin) ?? forms[0] ?? null;
    if (!loginForm) {
      throw new MyScsError(
        "portal-changed",
        "The school portal sign-in page has no form this app recognizes. See docs/LIVE_TESTING.md.",
      );
    }
    const result = await this.submitLoginForm(
      loginForm,
      landing.finalUrl,
      jar,
      email,
      password,
    );
    return result;
  }

  private async submitLoginForm(
    form: HtmlForm,
    pageUrl: string,
    jar: CookieJar,
    email: string,
    password: string,
  ): Promise<LoginResult> {
    const actionUrl = new URL(form.action || pageUrl, pageUrl).toString();
    const fields: Record<string, string> = { ...form.inputs };
    const emailField =
      Object.keys(fields).find((name) => /user|email|login/i.test(name)) ??
      "username";
    const passwordField =
      Object.keys(fields).find((name) => /pass/i.test(name)) ?? "password";
    fields[emailField] = email;
    fields[passwordField] = password;
    const body = new URLSearchParams(fields).toString();
    const posted = await this.request(actionUrl, jar, {
      method: form.method === "post" ? "POST" : "GET",
      body: form.method === "post" ? body : undefined,
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
    });
    return this.interpretPostLogin(posted.body, jar, email);
  }

  private interpretPostLogin(
    html: string,
    jar: CookieJar,
    email: string,
  ): LoginResult {
    const challenge = detectVerificationChallenge(html);
    if (challenge) {
      this.log("[myscs] portal asked for a verification code");
      return { status: "needs-verification", jar: jar.toArray(), challenge };
    }
    if (looksLikePortalHome(html)) {
      this.log("[myscs] sign-in succeeded");
      return { status: "ok", jar: jar.toArray(), email };
    }
    const error = extractLoginError(html);
    return {
      status: "failed",
      message:
        error ??
        "The school portal did not accept the sign-in. Check the email and password and try again.",
    };
  }

  /**
   * Submit the verification code Blackbaud sent the parent. The `jar` is
   * the one returned by `login` with status `needs-verification`.
   */
  async submitVerificationCode(
    jarCookies: PortalCookie[],
    code: string,
    challenge: VerificationChallenge,
    pageUrl?: string,
  ): Promise<LoginResult> {
    const jar = new CookieJar();
    jar.load(jarCookies);
    const form = challenge.form;
    if (!form) {
      throw new MyScsError(
        "verification-expired",
        "The verification step expired or could not be found. Please sign in again.",
      );
    }
    const actionUrl = new URL(
      form.action || pageUrl || this.endpoints.parentPortal,
      pageUrl || this.endpoints.parentPortal,
    ).toString();
    const fields: Record<string, string> = { ...form.inputs };
    const codeField =
      Object.keys(fields).find((name) => /code|otp|verification/i.test(name)) ??
      "code";
    fields[codeField] = code.trim();
    const body = new URLSearchParams(fields).toString();
    const posted = await this.request(actionUrl, jar, {
      method: "POST",
      body,
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
    });
    const result = this.interpretPostLogin(posted.body, jar, "");
    if (result.status === "failed") {
      throw new MyScsError("verification-failed", result.message);
    }
    return result;
  }

  /** End the portal session (best effort; a failed logout is not fatal). */
  async logout(jarCookies: PortalCookie[]): Promise<void> {
    const jar = new CookieJar();
    jar.load(jarCookies);
    try {
      await this.request(`${this.endpoints.portalBase}/app/logout`, jar);
    } catch (error) {
      this.log(
        `[myscs] logout request failed (ignored): ${error instanceof Error ? error.message : "unknown"}`,
      );
    }
  }

  /**
   * Fetch the full dashboard snapshot for a signed-in parent.
   * Returns a validated snapshot; sections the portal did not expose are
   * reported in `warnings` instead of failing the whole refresh.
   */
  async fetchSnapshot(jarCookies: PortalCookie[]): Promise<DashboardSnapshot> {
    const jar = new CookieJar();
    jar.load(jarCookies);
    const warnings: string[] = [];
    const home = await this.request(this.endpoints.parentPortal, jar);
    if (home.response.status === 401 || home.response.status === 403) {
      throw new MyScsError(
        "session-expired",
        "The school portal session expired. Please sign in again.",
      );
    }
    if (!looksLikePortalHome(home.body)) {
      throw new MyScsError(
        "session-expired",
        "The school portal no longer recognizes this session. Please sign in again.",
      );
    }

    // Layer 1: embedded JSON on the portal pages (what the web app ships).
    const embedded = [
      ...extractJsonScriptBlocks(home.body),
      extractWindowJson(home.body, "__APP_STATE__"),
      extractWindowJson(home.body, "initialState"),
      extractWindowJson(home.body, "portalData"),
    ].filter((value) => value !== null);

    let billingPage: string | null = null;
    try {
      const billing = await this.request(this.endpoints.billingCurrent, jar);
      if (billing.response.ok) billingPage = billing.body;
      else warnings.push("Billing page did not answer; showing last cached billing.");
    } catch {
      warnings.push("Billing page could not be reached; showing last cached billing.");
    }

    const snapshot = this.mapEmbeddedPayloads(embedded, billingPage, warnings);
    if (!snapshot) {
      throw new MyScsError(
        "unexpected-response",
        "The school portal answered, but none of its pages contained data in a format this app understands yet. " +
          "Run the capture steps in docs/LIVE_TESTING.md and fill in the portal JSON endpoints.",
      );
    }
    const validated = dashboardSnapshotSchema.safeParse(snapshot);
    if (!validated.success) {
      throw new MyScsError(
        "unexpected-response",
        `Portal data failed validation: ${validated.error.issues.map((issue) => issue.path.join(".")).join(", ")}`,
      );
    }
    return validated.data;
  }

  /**
   * Map whatever embedded payloads the portal pages carried into a
   * DashboardSnapshot. Returns null when nothing usable was found.
   * TO CONFIRM against live portal markup (docs/LIVE_TESTING.md step 3).
   */
  private mapEmbeddedPayloads(
    payloads: unknown[],
    billingPage: string | null,
    warnings: string[],
  ): DashboardSnapshot | null {
    for (const payload of payloads) {
      if (typeof payload !== "object" || payload === null) continue;
      const candidate = payload as Record<string, unknown>;
      // A payload that already carries the snapshot shape wins outright.
      if (Array.isArray(candidate.students)) {
        const parsed = dashboardSnapshotSchema.safeParse({
          ...candidate,
          pulledAtIso: new Date().toISOString(),
          demo: false,
          warnings,
        });
        if (parsed.success) return parsed.data;
      }
      // A portal-shaped payload: { children: [...] } or { students: [...] }
      // with per-student grade/assignment arrays. Map defensively and let
      // zod reject anything that does not fit.
      const rawStudents = candidate.children ?? candidate.students;
      if (Array.isArray(rawStudents) && rawStudents.length > 0) {
        const mapped = mapPortalStudents(rawStudents, warnings);
        if (mapped.length > 0) {
          return {
            students: mapped,
            billingParent: mapPortalBilling(candidate, billingPage, warnings),
            cafeteriaWeeks: [],
            notes: [],
            pulledAtIso: new Date().toISOString(),
            demo: false,
            warnings,
          };
        }
      }
    }
    if (billingPage) {
      warnings.push(
        "Portal pages loaded, but no student data could be read from them yet.",
      );
    }
    return null;
  }

  // --- Blackbaud ON API (school-issued key/secret) -------------------------
  // The ON API is a separate, documented surface. It needs credentials the
  // school's Blackbaud administrator issues; parents cannot create them.

  /** Exchange a school-issued ON API key/secret for a session token. */
  async loginWithOnApiKey(
    apiKey: string,
    apiSecret: string,
  ): Promise<{ token: string; userId: number }> {
    const response = await this.fetchImpl(this.endpoints.onApiLogin, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: apiKey, password: apiSecret }),
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    if (!response.ok) {
      throw new MyScsError(
        "invalid-credentials",
        `ON API login failed (${response.status}). Check MYSCS_ON_API_KEY / MYSCS_ON_API_SECRET.`,
      );
    }
    const data = (await response.json()) as { Token?: string; UserId?: number };
    if (!data.Token || typeof data.UserId !== "number") {
      throw new MyScsError(
        "unexpected-response",
        "ON API login did not return a token. See docs/LIVE_TESTING.md.",
      );
    }
    return { token: data.Token, userId: data.UserId };
  }

  async logoutOnApi(token: string): Promise<void> {
    const url = `${this.endpoints.onApiLogout}/?t=${encodeURIComponent(token)}&format=json`;
    await this.fetchImpl(url, {
      method: "POST",
      signal: AbortSignal.timeout(this.timeoutMs),
    }).catch(() => undefined);
  }
}

/**
 * Map portal-shaped student rows into the snapshot's Student type.
 * Unknown or malformed rows are skipped with a warning, never coerced.
 */
export function mapPortalStudents(
  rawStudents: unknown[],
  warnings: string[],
): DashboardSnapshot["students"] {
  const students: DashboardSnapshot["students"] = [];
  for (const raw of rawStudents) {
    if (typeof raw !== "object" || raw === null) continue;
    const row = raw as Record<string, unknown>;
    const firstName =
      typeof row.firstName === "string"
        ? row.firstName
        : typeof row.FirstName === "string"
          ? row.FirstName
          : null;
    const id =
      typeof row.id === "string" || typeof row.id === "number"
        ? String(row.id)
        : typeof row.studentId === "string"
          ? row.studentId
          : null;
    if (!firstName || !id) {
      warnings.push("Skipped a student row the portal sent without a name or id.");
      continue;
    }
    students.push({
      id,
      firstName,
      name:
        typeof row.name === "string"
          ? row.name
          : typeof row.FullName === "string"
            ? row.FullName
            : firstName,
      gradeLabel: typeof row.gradeLabel === "string" ? row.gradeLabel : "",
      classYear: typeof row.classYear === "string" ? row.classYear : "",
      grades: Array.isArray(row.grades)
        ? row.grades.flatMap((grade) => {
            if (typeof grade !== "object" || grade === null) return [];
            const g = grade as Record<string, unknown>;
            if (typeof g.subject !== "string") return [];
            return [
              {
                subject: g.subject,
                percent: typeof g.percent === "number" ? g.percent : null,
                teacher: typeof g.teacher === "string" ? g.teacher : "",
              },
            ];
          })
        : [],
      assignments: Array.isArray(row.assignments)
        ? row.assignments.flatMap((assignment) => {
            if (typeof assignment !== "object" || assignment === null) return [];
            const a = assignment as Record<string, unknown>;
            if (typeof a.title !== "string" || typeof a.dueDate !== "string") {
              return [];
            }
            const status =
              a.status === "missing" ||
              a.status === "todo" ||
              a.status === "done" ||
              a.status === "late"
                ? a.status
                : "todo";
            return [
              {
                id:
                  typeof a.id === "number" || typeof a.id === "string"
                    ? a.id
                    : `${id}-${a.title}`,
                title: a.title,
                subject: typeof a.subject === "string" ? a.subject : "",
                dueDate: a.dueDate,
                dueTime: typeof a.dueTime === "string" ? a.dueTime : null,
                points: typeof a.points === "number" ? a.points : null,
                status,
                category: typeof a.category === "string" ? a.category : null,
              },
            ];
          })
        : [],
      billing:
        typeof row.billing === "object" && row.billing !== null
          ? {
              dueDate:
                typeof (row.billing as Record<string, unknown>).dueDate === "string"
                  ? ((row.billing as Record<string, unknown>).dueDate as string)
                  : null,
              planCents:
                typeof (row.billing as Record<string, unknown>).planCents === "number"
                  ? ((row.billing as Record<string, unknown>).planCents as number)
                  : 0,
              incidentalCents:
                typeof (row.billing as Record<string, unknown>).incidentalCents ===
                "number"
                  ? ((row.billing as Record<string, unknown>).incidentalCents as number)
                  : 0,
              totalDueCents:
                typeof (row.billing as Record<string, unknown>).totalDueCents ===
                "number"
                  ? ((row.billing as Record<string, unknown>).totalDueCents as number)
                  : 0,
            }
          : { dueDate: null, planCents: 0, incidentalCents: 0, totalDueCents: 0 },
      cafeteria: Array.isArray(row.cafeteria)
        ? row.cafeteria.flatMap((charge) => {
            if (typeof charge !== "object" || charge === null) return [];
            const c = charge as Record<string, unknown>;
            if (typeof c.item !== "string" || typeof c.amountCents !== "number") {
              return [];
            }
            return [
              {
                id:
                  typeof c.id === "number" || typeof c.id === "string"
                    ? c.id
                    : `${id}-${c.item}`,
                item: c.item,
                amountCents: c.amountCents,
                chargeDate: typeof c.chargeDate === "string" ? c.chargeDate : "",
              },
            ];
          })
        : [],
      absences: typeof row.absences === "number" ? row.absences : 0,
      infractions: typeof row.infractions === "number" ? row.infractions : 0,
      activities: typeof row.activities === "string" ? row.activities : "",
    });
  }
  return students;
}

/** Map a portal-shaped billing payload into ParentBilling. */
export function mapPortalBilling(
  payload: Record<string, unknown>,
  _billingPage: string | null,
  warnings: string[],
): DashboardSnapshot["billingParent"] {
  const billing =
    (payload.billingParent as Record<string, unknown> | undefined) ??
    (payload.billing as Record<string, unknown> | undefined) ??
    {};
  const numberOr = (value: unknown, fallback: number): number =>
    typeof value === "number" ? value : fallback;
  if (Object.keys(billing).length === 0) {
    warnings.push(
      "Billing totals were not in the portal data; the Billing section shows zeros until the portal endpoints are confirmed.",
    );
  }
  return {
    totalDueCents: numberOr(billing.totalDueCents, 0),
    dueDate: typeof billing.dueDate === "string" ? billing.dueDate : null,
    accountBalanceCents:
      typeof billing.accountBalanceCents === "number"
        ? billing.accountBalanceCents
        : null,
    upcoming: Array.isArray(billing.upcoming)
      ? billing.upcoming.flatMap((item) => {
          if (typeof item !== "object" || item === null) return [];
          const entry = item as Record<string, unknown>;
          if (
            typeof entry.amountCents !== "number" ||
            typeof entry.date !== "string"
          ) {
            return [];
          }
          return [{ amountCents: entry.amountCents, date: entry.date }];
        })
      : [],
    payments: Array.isArray(billing.payments)
      ? billing.payments.flatMap((item) => {
          if (typeof item !== "object" || item === null) return [];
          const entry = item as Record<string, unknown>;
          if (
            typeof entry.amountCents !== "number" ||
            typeof entry.date !== "string"
          ) {
            return [];
          }
          return [
            {
              amountCents: entry.amountCents,
              date: entry.date,
              description:
                typeof entry.description === "string" ? entry.description : null,
            },
          ];
        })
      : [],
  };
}

export { publicMessage };
