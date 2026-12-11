/**
 * Server-side mySCS (Blackbaud mySchoolApp) data client.
 *
 * Sign-in happens in `browser-login.ts`; this client takes the resulting
 * portal session cookies and reads the same JSON endpoints the parent web
 * app calls (confirmed against a live parent session, December 2026).
 * Tuition billing and Odin lunch charges come from Blackbaud TMS using a
 * token the portal issues. Only the session cookies are kept, encrypted,
 * in the session record; the password is never stored by default.
 */
import { chromium, type Browser } from "playwright";
import { MyScsError, publicMessage } from "./errors";
import { buildEndpoints, type EndpointMap } from "./endpoints";
import { dashboardSnapshotSchema } from "./parse";
import {
  countAbsences,
  dedupeBillingItems,
  extractItemsFromJsonPayloads,
  mapAssignments,
  mapCafeteria,
  mapGrades,
  mapNotes,
  mapParentBilling,
  mapScores,
  mapStudentBilling,
  parseBillingActivityRows,
  recentScores,
  subjectName,
  uniqueChildren,
  type BillingActivityItem,
  type PortalChild,
  type PortalClass,
  type PortalNote,
  type PortalScore,
  type TmsAccounts,
  type TmsActivity,
  type TmsUpcoming,
} from "./portal";
import type { PortalCookie } from "../session";
import type { DashboardSnapshot, Student } from "../types";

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

/**
 * Runs inside the billing page in the browser. Returns one entry per row
 * mentioning Odin, as the row's cell texts. The billing page is the TMS
 * single-page app, so its Recent activity table only exists after it
 * renders; table rows come first, and any Odin mention with a dollar
 * amount is the fallback when the activity is not a table.
 */
function extractBillingRows(): { cells: string[] }[] {
  const textOf = (el: Element): string => (el.textContent ?? "").replace(/\s+/g, " ").trim();
  const rows: { cells: string[] }[] = [];
  for (const row of document.querySelectorAll("tr")) {
    if (!/odin/i.test(textOf(row))) continue;
    const cells = [...row.querySelectorAll("td, th")].map((cell) => textOf(cell)).filter(Boolean);
    if (cells.length >= 2) rows.push({ cells });
  }
  if (rows.length > 0) return rows;
  for (const el of document.querySelectorAll("body *")) {
    if (rows.length >= 200) break;
    const text = textOf(el);
    if (!/odin/i.test(text) || !/\$\s*\d/.test(text)) continue;
    if (
      [...el.children].some(
        (child) => /odin/i.test(textOf(child)) && /\$\s*\d/.test(textOf(child)),
      )
    ) {
      continue;
    }
    rows.push({ cells: [text] });
  }
  return rows;
}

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
            Accept:
              "text/html,application/xhtml+xml,application/xml;q=0.9,application/json,*/*;q=0.8",
            ...(init.headers ?? {}),
            Cookie: jar.headerValue(),
            "User-Agent":
              "KidsSchoolProgress/0.1 (+https://github.com/redreceipt/kids-school-progress)",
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

    /** GET a portal JSON endpoint with the parent's session cookies. */
  private async getJson<T>(path: string, jar: CookieJar): Promise<T> {
    const { response, body } = await this.request(
      `${this.endpoints.portalBase}${path}`,
      jar,
      { headers: { Accept: "application/json" } },
    );
    if (response.status === 401 || response.status === 403) {
      throw new MyScsError("session-expired", "The school portal session expired.");
    }
    if (!response.ok) {
      throw new MyScsError("endpoint-not-found", `${path.split("?")[0]} answered ${response.status}.`);
    }
    try {
      return JSON.parse(body) as T;
    } catch {
      throw new MyScsError("unexpected-response", `${path.split("?")[0]} did not return JSON.`);
    }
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
   * Fetch the full dashboard snapshot for a signed-in parent from the
   * portal's JSON endpoints. Sections that fail are reported in `warnings`
   * instead of failing the whole refresh.
   */
  async fetchSnapshot(jarCookies: PortalCookie[]): Promise<DashboardSnapshot> {
    const jar = new CookieJar();
    jar.load(jarCookies);
    const warnings: string[] = [];
    const status = await this.getJson<{ TokenValid?: boolean }>(
      "/api/webapp/userstatus",
      jar,
    ).catch(() => null);
    if (!status?.TokenValid) {
      throw new MyScsError(
        "session-expired",
        "The school portal no longer recognizes this session. Please sign in again.",
      );
    }
    const context = await this.getJson<{ Children?: PortalChild[] }>("/api/webapp/context", jar);
    const children = uniqueChildren(context.Children ?? []);
    const billing = await this.fetchBilling(jar, children).catch((error: unknown) => {
      this.log(`[myscs] billing failed: ${error instanceof Error ? error.message : error}`);
      warnings.push("Billing could not be loaded from the portal.");
      return null;
    });
    const now = new Date();
    const toDate = encodeURIComponent(now.toLocaleDateString("en-US"));
    const notes = await this.getJson<PortalNote[]>(
      `/api/officialnote/InboxExternal/?format=json&currentInd=1&statusXml=&commentTypeXml=&fromDate=&toDate=${toDate}&searchText=&studentUserId=&categoryId=&fromParentUnread=false&sortBy=1`,
      jar,
    )
      .then((rows) => mapNotes(rows, children))
      .catch((error: unknown) => {
        this.log(`[myscs] notes failed: ${error instanceof Error ? error.message : error}`);
        warnings.push("Teacher notes could not be loaded.");
        return [];
      });
    const students = await Promise.all(
      children.map((child) => this.fetchStudent(child, jar, warnings)),
    );
    // The TMS rows never carry item names, so a refresh that found Odin
    // charges but no itemized billing-page rows leaves every charge as
    // "Lunch": say so once instead of silently showing the gap.
    if (billing && billing.items.length === 0) {
      const since = new Date(now.getTime() - 30 * 86_400_000).toISOString().slice(0, 10);
      const hasRecentOdin = billing.activity.some(
        (row) =>
          row.activity_type === "Charge" &&
          /odin/i.test(row.description) &&
          row.date.slice(0, 10) >= since,
      );
      if (hasRecentOdin) warnings.push("Lunch item names could not be loaded from the billing page.");
    }
    const snapshot: DashboardSnapshot = {
      students: students.map((student, index) => ({
        ...student,
        billing: billing
          ? mapStudentBilling(billing.accounts, children[index].Id)
          : student.billing,
        cafeteria: billing ? mapCafeteria(billing.activity, children[index], now, 30, billing.items) : [],
      })),
      billingParent: billing
        ? mapParentBilling(billing.accounts, billing.upcoming, billing.activity)
        : { totalDueCents: 0, dueDate: null, accountBalanceCents: null, upcoming: [], payments: [] },
      cafeteriaWeeks: [],
      notes,
      pulledAtIso: now.toISOString(),
      demo: false,
      warnings,
    };
    const validated = dashboardSnapshotSchema.safeParse(snapshot);
    if (!validated.success) {
      throw new MyScsError(
        "unexpected-response",
        `Portal data failed validation: ${validated.error.issues.map((issue) => issue.path.join(".")).join(", ")}`,
      );
    }
    return validated.data;
  }

  private async fetchStudent(
    child: PortalChild,
    jar: CookieJar,
    warnings: string[],
  ): Promise<Student> {
    const id = child.Id;
    const firstName = child.NickName || child.FirstName;
    const attempt = async <T>(label: string, load: () => Promise<T>, fallback: T) => {
      try {
        return await load();
      } catch (error) {
        this.log(`[myscs] ${label} failed: ${error instanceof Error ? error.message : error}`);
        warnings.push(`${label} for ${firstName} could not be loaded.`);
        return fallback;
      }
    };
    const levels = await this.getJson<
      { GradeLevel: string; SchoolYearLabel: string; LevelNum: number; CurrentInd: boolean }[]
    >(`/api/datadirect/StudentGradeLevelList/?studentUserId=${id}`, jar);
    const current = levels.find((level) => level.CurrentInd) ?? levels[0];
    const year = encodeURIComponent(current?.SchoolYearLabel ?? "");

    const classes = await attempt("Grades", async () => {
      const terms = await this.getJson<
        { OfferingType: number; DurationId: number; CurrentInd: number }[]
      >(`/api/DataDirect/StudentGroupTermList/?studentUserId=${id}&schoolYearLabel=${year}&personaId=1`, jar);
      const durations = terms
        .filter((term) => term.OfferingType === 1 && term.CurrentInd)
        .map((term) => term.DurationId)
        .join(",");
      const classes = await this.getJson<PortalClass[]>(
        `/api/datadirect/ParentStudentUserClassesGet?userId=${id}&schoolYearLabel=${year}&memberLevel=3&persona=1&durationList=${durations}&markingPeriodId=`,
        jar,
      );
      return classes;
    }, [] as PortalClass[]);
    const grades = mapGrades(classes);
    const graded = classes.filter((section) => mapGrades([section]).length > 0);
    const scores = await attempt("Recent scores", async () => {
      if (graded.length === 0) return [];
      const periods = await this.getJson<{ MarkingPeriodId: number; CurrentPeriod: number }[]>(
        `/api/datadirect/GradeBookMarkingPeriodList?sectionId=${graded[0].sectionid}`,
        jar,
      );
      const period = (periods.find((p) => p.CurrentPeriod) ?? periods[0])?.MarkingPeriodId;
      const perClass = await Promise.all(
        graded.map(async (section) =>
          mapScores(
            await this.getJson<PortalScore[]>(
              `/api/gradebook/AssignmentPerformanceStudent?sectionId=${section.sectionid}&markingPeriodId=${period}&studentId=${id}`,
              jar,
            ),
            subjectName(section.sectionidentifier),
          ),
        ),
      );
      return recentScores(perClass.flat(), new Date());
    }, []);
    const assignments = await attempt("Assignments", async () =>
      mapAssignments(
        await this.getJson<Record<string, unknown>>(
          `/api/assignment2/ParentStudentAssignmentCenterGet?studentUserId=${id}`,
          jar,
        ),
      ), []);
    const absences = await attempt("Attendance", async () =>
      countAbsences(
        await this.getJson<{ category_description: string; excuse_count: number }[]>(
          `/api/datadirect/ParentStudentUserAttendance/?userId=${id}&personaId=1&schoolYearLabel=${year}`,
          jar,
        ),
      ), 0);
    const infractions = await attempt("Conduct", async () =>
      (
        await this.getJson<{ infraction_total: number }[]>(
          `/api/datadirect/ParentStudentUserConduct?studentUserId=${id}&viewerPersonaId=1&schoolYearLabel=${year}&levelNum=${current?.LevelNum ?? ""}`,
          jar,
        )
      ).reduce((sum, row) => sum + row.infraction_total, 0), 0);

    return {
      id: String(id),
      firstName,
      name: `${firstName} ${child.LastName}`,
      gradeLabel: current?.GradeLevel ? `Grade ${current.GradeLevel}` : "",
      classYear: child.GradYear ? `'${child.GradYear.slice(-2)}` : "",
      grades,
      assignments,
      recentScores: scores,
      billing: { dueDate: null, planCents: 0, incidentalCents: 0, totalDueCents: 0 },
      cafeteria: [],
      absences,
      infractions,
      activities: "",
    };
  }

  /** Tuition billing lives in Blackbaud TMS, reached with a portal-issued token. */
  private async fetchBilling(jar: CookieJar, children: PortalChild[]) {
    const [{ Token: scope }, config, access] = await Promise.all([
      this.getJson<{ Token: string }>("/api/security/servicetoken?scs=tms", jar),
      this.getJson<{ base_urls: { tms: string } }>("/api/Financials/TmsTenantConfiguration", jar),
      // Blackbaud ID access token, minted from the portal's auth cookies.
      this.request("https://sts-sso.myschoolapp.com/oauth2/token", jar, {
        method: "POST",
        headers: { Accept: "application/json", "Content-Type": "application/json", "X-CSRF": "token_needed" },
      }).then(({ body }) => (JSON.parse(body) as { access_token: string }).access_token),
    ]);
    const tms = async <T>(path: string): Promise<T> => {
      const response = await this.fetchImpl(`${config.base_urls.tms}/spaui/v1/${path}`, {
        headers: {
          Authorization: `Bearer ${access}`,
          "ON-Scope": scope,
          scs_code: "tms",
          Accept: "application/json",
        },
        signal: AbortSignal.timeout(this.timeoutMs),
      });
      if (!response.ok) {
        throw new MyScsError("endpoint-not-found", `Billing ${path.split("?")[0]} answered ${response.status}.`);
      }
      return (await response.json()) as T;
    };
    const [accounts, upcoming, activity] = await Promise.all([
      tms<TmsAccounts>("payer/accounts/?svcid=edu"),
      tms<TmsUpcoming>("payer/upcomingduedates?svcid=edu"),
      tms<{ activity: TmsActivity[] }>("payer/billingactivity?filter=Last60Days&svcid=edu"),
    ]);
    // The TMS activity rows carry no item name ("Charge - Odin - Lunch"),
    // so read the itemized rows off the billing page's Recent activity
    // in the same signed-in session. Only worth a browser when there is
    // an Odin charge to name; a failed read leaves items empty and the
    // charges keep "Lunch".
    const hasOdin = activity.activity.some(
      (row) => row.activity_type === "Charge" && /odin/i.test(row.description),
    );
    const items = hasOdin ? await this.fetchBillingItems(jar, children) : [];
    return { accounts, upcoming, activity: activity.activity, items };
  }

  /**
   * Itemized Odin rows from the billing page (the TMS single-page app at
   * {portalBase}/tms-billing/current-bill), read in a headless browser
   * seeded with the portal session cookies. The page's own JSON is
   * captured as it loads too: if the app fetches itemized rows, they are
   * taken from the response instead of the rendered table. Best effort
   * only; any failure returns [] and the caller keeps "Lunch".
   */
  private async fetchBillingItems(jar: CookieJar, children: PortalChild[]): Promise<BillingActivityItem[]> {
    let browser: Browser | null = null;
    try {
      browser = await chromium.launch();
      const context = await browser.newContext();
      const portalHost = new URL(this.endpoints.portalBase).host;
      await context.addCookies(
        jar.toArray().map((cookie) => ({
          name: cookie.name,
          value: cookie.value,
          domain: cookie.domain ?? portalHost,
          path: cookie.path ?? "/",
          expires: cookie.expiresAt ? Math.floor(cookie.expiresAt / 1000) : undefined,
        })),
      );
      const page = await context.newPage();
      const jsonPayloads: unknown[] = [];
      page.on("response", (response) => {
        if (jsonPayloads.length >= 20) return;
        const type = response.headers()["content-type"] ?? "";
        if (!type.includes("application/json")) return;
        const length = Number(response.headers()["content-length"] ?? 0);
        if (length > 1_000_000) return;
        void response
          .json()
          .then((body) => {
            jsonPayloads.push(body);
          })
          .catch(() => undefined);
      });
      await page.goto(`${this.endpoints.portalBase}/tms-billing/current-bill`, {
        waitUntil: "domcontentloaded",
        timeout: this.timeoutMs,
      });
      await page.waitForLoadState("networkidle", { timeout: 15000 }).catch(() => undefined);
      await page
        .getByText(/recent activity/i)
        .first()
        .waitFor({ timeout: 10000 })
        .catch(() => undefined);
      // Let any in-flight JSON responses land before reading them.
      await page.waitForTimeout(500);
      const now = new Date();
      const childNames = children.flatMap((child) =>
        [child.FirstName, child.NickName]
          .filter(Boolean)
          .map((first) => `${first} ${child.LastName}`),
      );
      const rows = await page.evaluate(extractBillingRows).catch(() => []);
      const fromDom = parseBillingActivityRows(rows, childNames, now);
      const fromJson = extractItemsFromJsonPayloads(jsonPayloads, childNames, now);
      return dedupeBillingItems([...fromJson, ...fromDom]);
    } catch (error) {
      this.log(`[myscs] billing items failed: ${error instanceof Error ? error.message : error}`);
      return [];
    } finally {
      await browser?.close().catch(() => undefined);
    }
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

export { publicMessage };
