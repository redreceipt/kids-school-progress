/**
 * Pure mappers from the portal's JSON (as captured from a live parent
 * session, December 2026) to the dashboard snapshot types.
 */
import type {
  Assignment,
  AssignmentStatus,
  CafeteriaCharge,
  Grade,
  ParentBilling,
  Score,
  StudentBilling,
  TeacherNote,
} from "../types";

export interface PortalChild {
  Id: number;
  FirstName: string;
  LastName: string;
  NickName?: string | null;
  GradYear?: string | null;
}

export interface PortalClass {
  sectionid: number;
  sectionidentifier: string;
  groupownername: string;
  /** A number, or a numeric string outside the browser. */
  cumgrade: number | string | null;
}

export interface PortalAssignment {
  AssignmentIndexId: number;
  ShortDescription: string;
  GroupName: string;
  DateDue: string;
  MaxPoints: number | null;
  AssignmentType: string | null;
  AssignmentStatusType: number;
  MissingInd: number;
  LateInd: number;
}

export interface TmsAccounts {
  total_payer_amount_due: number;
  payment_due_date: string | null;
  accounts: {
    student_id: number;
    tuition_amount: number;
    incidental_amount: number;
    total_amount_due: number;
  }[];
}

export interface TmsUpcoming {
  total_account_balance: number;
  due_dates: { due_date: string; total_amount_due: number }[];
}

export interface TmsActivity {
  date: string;
  billing_account_names: string[];
  amount: number;
  description: string;
  activity_type: string;
}

/** The portal lists each child once per role; keep one entry per child. */
export function uniqueChildren(children: PortalChild[]): PortalChild[] {
  return [...new Map(children.map((child) => [child.Id, child])).values()];
}

/** "ES Math 5 - Instructional Groups - Example B" -> "Math" */
export function subjectName(sectionIdentifier: string): string {
  return sectionIdentifier
    .split(" - ")[0]
    .replace(/^[A-Z]{2}\s+/, "")
    .replace(/\s+\d+$/, "")
    .trim();
}

export function mapGrades(classes: PortalClass[]): Grade[] {
  return classes.flatMap((section) => {
    const percent = section.cumgrade === null || section.cumgrade === "" ? NaN : Number(section.cumgrade);
    if (!Number.isFinite(percent)) return [];
    return [
      {
        subject: subjectName(section.sectionidentifier),
        percent,
        teacher: section.groupownername.trim().split(/\s+/).pop() ?? "",
      },
    ];
  });
}

export interface PortalScore {
  AssignmentIndexId: number;
  AssignmentShortDescription: string;
  DateDue: string;
  Points: number | null;
  MaxPoints: number | null;
  Missing: boolean;
  Exempt: boolean;
}

/** Graded rows from AssignmentPerformanceStudent for one class. */
export function mapScores(rows: PortalScore[], subject: string): Score[] {
  return rows.flatMap((row) => {
    const due = parsePortalDateTime(row.DateDue);
    const graded = typeof row.Points === "number" && Boolean(row.MaxPoints);
    if (!due || row.Exempt || (!graded && !row.Missing)) return [];
    return [
      {
        id: row.AssignmentIndexId,
        title: stripHtml(row.AssignmentShortDescription),
        subject,
        date: due.date,
        points: graded ? row.Points : null,
        maxPoints: row.MaxPoints || null,
        percent: graded ? Math.round(((row.Points as number) / (row.MaxPoints as number)) * 1000) / 10 : null,
        missing: Boolean(row.Missing),
      },
    ];
  });
}

/** Scores due in the last `days` days, newest first. */
export function recentScores(scores: Score[], now: Date, days = 14): Score[] {
  const since = new Date(now.getTime() - days * 86_400_000).toISOString().slice(0, 10);
  return scores.filter((score) => score.date >= since).sort((a, b) => b.date.localeCompare(a.date));
}

const ASSIGNMENT_BUCKETS = [
  "Missing",
  "Overdue",
  "DueToday",
  "DueTomorrow",
  "DueThisWeek",
  "DueNextWeek",
  "DueAfterNextWeek",
] as const;

/** Missing and upcoming work from ParentStudentAssignmentCenterGet. */
export function mapAssignments(center: Record<string, unknown>): Assignment[] {
  const byId = new Map<number, Assignment>();
  for (const bucket of ASSIGNMENT_BUCKETS) {
    const items = center[bucket];
    if (!Array.isArray(items)) continue;
    for (const item of items as PortalAssignment[]) {
      if (byId.has(item.AssignmentIndexId)) continue;
      const due = parsePortalDateTime(item.DateDue);
      if (!due) continue;
      byId.set(item.AssignmentIndexId, {
        id: item.AssignmentIndexId,
        title: stripHtml(item.ShortDescription),
        subject: subjectName(item.GroupName),
        dueDate: due.date,
        dueTime: due.time,
        points: item.MaxPoints ? item.MaxPoints : null,
        status: assignmentStatus(bucket, item),
        category: item.AssignmentType || null,
      });
    }
  }
  return [...byId.values()];
}

function assignmentStatus(bucket: string, item: PortalAssignment): AssignmentStatus {
  if (bucket === "Missing" || item.MissingInd) return "missing";
  // 1 = completed, 4 = graded; -1 = to do.
  if (item.AssignmentStatusType === 1 || item.AssignmentStatusType === 4) return "done";
  if (bucket === "Overdue" || item.LateInd) return "late";
  return "todo";
}

/** "12/10/2026 2:00 PM" -> { date: "2026-12-10", time: "2:00 PM" } */
export function parsePortalDateTime(value: string): { date: string; time: string | null } | null {
  const match = /^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s+(.+))?$/.exec(value.trim());
  if (!match) return null;
  const [, month, day, year, time] = match;
  return {
    date: `${year}-${month.padStart(2, "0")}-${day.padStart(2, "0")}`,
    time: time ?? null,
  };
}

export interface PortalNote {
  CommentId: string;
  StudentUserId: number;
  CommentType: string;
  SubjectLine: string;
  Comment: string;
  AuthorName: string;
  CreatedDate: string;
}

/** Official notes (teacher notes) from officialnote/InboxExternal, newest first. */
export function mapNotes(rows: PortalNote[], children: PortalChild[]): TeacherNote[] {
  return rows
    .flatMap((row) => {
      const created = parsePortalDateTime(row.CreatedDate);
      if (!created) return [];
      const child = children.find((c) => c.Id === row.StudentUserId);
      return [
        {
          id: row.CommentId,
          studentId: String(row.StudentUserId),
          studentFirstName: child ? child.NickName || child.FirstName : "",
          title: stripHtml(row.SubjectLine) || row.CommentType.replace(/^\[[^\]]*\]\s*/, ""),
          body: htmlToText(row.Comment),
          author: row.AuthorName,
          noteDate: created.date,
        },
      ];
    })
    .sort((a, b) => b.noteDate.localeCompare(a.noteDate));
}

const NAMED_ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };

function decodeEntities(text: string): string {
  // Two passes: the portal sometimes double-encodes.
  for (let pass = 0; pass < 2; pass += 1) {
    text = text.replace(/&(#x[\da-f]+|#\d+|[a-z]+);/gi, (entity, code: string) =>
      code[0] !== "#"
        ? (NAMED_ENTITIES[code.toLowerCase()] ?? entity)
        : String.fromCodePoint(Number.parseInt(code.slice(code[1] === "x" ? 2 : 1), code[1] === "x" ? 16 : 10)),
    );
  }
  return text;
}

/** One line of plain text from portal HTML. */
export function stripHtml(html: string): string {
  return decodeEntities(html.replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ").trim();
}

/** Plain text from portal HTML, keeping paragraph and line breaks. */
export function htmlToText(html: string): string {
  return decodeEntities(html.replace(/<(br|\/p|\/div|\/li)\b[^>]*>/gi, "\n").replace(/<[^>]*>/g, ""))
    .split("\n")
    .map((line) => line.replace(/\s+/g, " ").trim())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function countAbsences(
  attendance: { category_description: string; excuse_count: number }[],
): number {
  return attendance
    .filter((row) => /absen/i.test(row.category_description))
    .reduce((sum, row) => sum + row.excuse_count, 0);
}

const cents = (dollars: number): number => Math.round(dollars * 100);
const isoDate = (value: string | null): string | null =>
  value && !value.startsWith("0001") ? value.slice(0, 10) : null;

export function mapParentBilling(
  accounts: TmsAccounts,
  upcoming: TmsUpcoming,
  activity: TmsActivity[],
): ParentBilling {
  // One payment is split across each child's account; show it as one.
  const paymentsByDate = new Map<string, number>();
  for (const row of activity) {
    if (row.activity_type !== "Payment") continue;
    const date = row.date.slice(0, 10);
    paymentsByDate.set(date, (paymentsByDate.get(date) ?? 0) + cents(row.amount));
  }
  return {
    totalDueCents: cents(accounts.total_payer_amount_due),
    dueDate: isoDate(accounts.payment_due_date),
    accountBalanceCents: cents(upcoming.total_account_balance),
    upcoming: upcoming.due_dates.map((due) => ({
      date: due.due_date.slice(0, 10),
      amountCents: cents(due.total_amount_due),
    })),
    payments: [...paymentsByDate]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([date, amountCents]) => ({ date, amountCents, description: "Payment" })),
  };
}

export function mapStudentBilling(accounts: TmsAccounts, studentId: number): StudentBilling {
  const account = accounts.accounts.find((row) => row.student_id === studentId);
  const nonNegative = (dollars: number | undefined) => Math.max(0, cents(dollars ?? 0));
  return {
    dueDate: isoDate(accounts.payment_due_date),
    planCents: nonNegative(account?.tuition_amount),
    incidentalCents: nonNegative(account?.incidental_amount),
    totalDueCents: nonNegative(account?.total_amount_due),
  };
}

/** One itemized lunch row from the billing page's Recent activity. */
export interface BillingActivityItem {
  /** Billing account name as shown, e.g. "Samuel Sample"; "" when unknown. */
  studentName: string;
  /** ISO date of the charge. */
  chargeDate: string;
  /** Item name exactly as shown, e.g. "Pizza Slice PEPPERONI". */
  item: string;
  amountCents: number;
}

/** A raw billing-page row: the row's cell texts, as read in the browser. */
export interface ScrapedBillingRow {
  cells: string[];
}

const MONTH_INDEX: Record<string, number> = {
  jan: 0, january: 0, feb: 1, february: 1, mar: 2, march: 2, apr: 3, april: 3,
  may: 4, jun: 5, june: 5, jul: 6, july: 6, aug: 7, august: 7,
  sep: 8, sept: 8, september: 8, oct: 9, october: 9, nov: 10, november: 10,
  dec: 11, december: 11,
};

const MONTH_NAMES = Object.keys(MONTH_INDEX).join("|");
const WEEKDAYS = "Mon|Monday|Tue|Tuesday|Wed|Wednesday|Thu|Thursday|Fri|Friday|Sat|Saturday|Sun|Sunday";
const ISO_DATE_RE = /(\d{4})-(\d{2})-(\d{2})/;
const SLASH_DATE_RE = /(\d{1,2})\/(\d{1,2})\/(\d{4})/;
const MONTH_NAME_DATE_RE = new RegExp(
  `(?:(?:${WEEKDAYS}),?\\s+)?(${MONTH_NAMES})[a-z]*\\s+(\\d{1,2})(?:,\\s*(\\d{4}))?`,
  "i",
);
const MONEY_RE = /-?\s*\$?\s*(\d{1,3}(?:,\d{3})*|\d+)\.(\d{2})/g;

function toIsoDate(year: number, month: number, day: number): string | null {
  const date = new Date(year, month, day);
  if (date.getFullYear() !== year || date.getMonth() !== month || date.getDate() !== day) {
    return null;
  }
  return `${year}-${String(month + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

/**
 * First date in a billing-page string, as ISO. Dates without a year
 * ("Tue, Dec 8") take the reference year, or the previous year when that
 * would put the charge in the future. Returns the date plus its span in
 * the input, for removing it from the row text.
 */
export function matchRowDate(
  text: string,
  now: Date,
): { date: string; index: number; length: number } | null {
  const iso = ISO_DATE_RE.exec(text);
  if (iso) {
    const date = toIsoDate(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3]));
    if (date) return { date, index: iso.index, length: iso[0].length };
  }
  const slash = SLASH_DATE_RE.exec(text);
  if (slash) {
    const date = toIsoDate(Number(slash[3]), Number(slash[1]) - 1, Number(slash[2]));
    if (date) return { date, index: slash.index, length: slash[0].length };
  }
  const named = MONTH_NAME_DATE_RE.exec(text);
  if (named) {
    const month = MONTH_INDEX[named[1].toLowerCase()];
    const day = Number(named[2]);
    const explicitYear = named[3] ? Number(named[3]) : null;
    const year = explicitYear ?? now.getFullYear();
    let date = month !== undefined ? toIsoDate(year, month, day) : null;
    // A year-less date in the future belongs to last year: charges post
    // in the evening, never ahead of today.
    if (date && !explicitYear && date > now.toISOString().slice(0, 10)) {
      date = toIsoDate(year - 1, month, day);
    }
    if (date) return { date, index: named.index, length: named[0].length };
  }
  return null;
}

/**
 * Last dollar amount in a billing-page string, in cents (signed).
 * A row usually carries one amount; when several appear, the charge is
 * the last one.
 */
export function matchRowAmount(text: string): { cents: number; index: number; length: number } | null {
  let last: { cents: number; index: number; length: number } | null = null;
  MONEY_RE.lastIndex = 0;
  for (const match of text.matchAll(MONEY_RE)) {
    const dollars = Number(match[1].replace(/,/g, ""));
    const cents = Math.round(dollars * 100) + Number(match[2]);
    const negative = match[0].trimStart().startsWith("-") || match[0].includes("(");
    last = { cents: negative ? -cents : cents, index: match.index ?? 0, length: match[0].length };
  }
  return last;
}

/** "Charge - Odin - Pizza Slice PEPPERONI" -> "Pizza Slice PEPPERONI". */
export function cleanItemName(text: string): string {
  let item = text.replace(/\s+/g, " ").trim();
  for (;;) {
    const stripped = item.replace(/^(?:charge|odin)\s*[-–:]\s*/i, "");
    if (stripped === item) break;
    item = stripped;
  }
  item = item.replace(/^odin\s+/i, "").trim();
  return item;
}

function removeSpans(text: string, spans: { index: number; length: number }[]): string {
  let out = text;
  for (const span of [...spans].sort((a, b) => b.index - a.index)) {
    out = `${out.slice(0, span.index)} ${out.slice(span.index + span.length)}`;
  }
  return out.replace(/\s+/g, " ").trim();
}

/**
 * Itemized Odin rows from billing-page row texts. Each row is the row's
 * cell texts; the date, amount, item, and (when a cell names a child)
 * student are picked out of them. Rows without a date, a positive amount,
 * or a real item name are dropped. Never throws on unexpected shapes.
 */
export function parseBillingActivityRows(
  rows: unknown,
  childNames: string[],
  now: Date,
): BillingActivityItem[] {
  if (!Array.isArray(rows)) return [];
  const names = childNames.map((name) => name.toLowerCase());
  const items: BillingActivityItem[] = [];
  for (const row of rows) {
    const cells = (row as { cells?: unknown } | null)?.cells;
    if (!Array.isArray(cells)) continue;
    const texts = cells.map((cell) => String(cell ?? "").trim()).filter(Boolean);
    if (texts.length === 0) continue;
    const joined = texts.join(" ");
    const date = matchRowDate(joined, now);
    const amount = matchRowAmount(joined);
    if (!date || !amount || amount.cents <= 0) continue;
    const spans: { index: number; length: number }[] = [date, amount];
    let studentName = "";
    for (const name of names) {
      const at = joined.toLowerCase().indexOf(name);
      if (at >= 0) {
        studentName = childNames[names.indexOf(name)];
        spans.push({ index: at, length: name.length });
        break;
      }
    }
    const item = cleanItemName(removeSpans(joined, spans));
    if (!item || /^lunch$/i.test(item)) continue;
    items.push({ studentName, chargeDate: date.date, item, amountCents: amount.cents });
  }
  return items;
}

function jsonObjectToItem(
  record: Record<string, unknown>,
  childNames: string[],
  now: Date,
): BillingActivityItem | null {
  let date: string | null = null;
  let amountCents: number | null = null;
  let description: string | null = null;
  let studentName = "";
  const names = childNames.map((name) => name.toLowerCase());
  for (const [key, value] of Object.entries(record)) {
    const lowerKey = key.toLowerCase();
    if (typeof value === "string") {
      if (!date && /date|posted|transaction/i.test(lowerKey)) {
        date = matchRowDate(value, now)?.date ?? null;
      }
      if (!description && /desc|item|detail|label|title|name/i.test(lowerKey) && /odin/i.test(value)) {
        description = value;
      }
      if (!amountCents && /amount|total|price|charge/i.test(lowerKey)) {
        amountCents = matchRowAmount(value)?.cents ?? null;
      }
      if (!studentName && /student|account|child|payer|name/i.test(lowerKey)) {
        const at = names.findIndex((name) => value.toLowerCase().includes(name));
        if (at >= 0) studentName = childNames[at];
      }
    } else if (typeof value === "number" && !amountCents && /amount|total|price|charge/i.test(lowerKey)) {
      const cents = Math.round(value * 100);
      if (cents > 0 && cents < 10_000_000) amountCents = cents;
    }
  }
  if (!date || !amountCents || !description) return null;
  const item = cleanItemName(description);
  if (!item || /^lunch$/i.test(item)) return null;
  return { studentName, chargeDate: date, item, amountCents };
}

/**
 * Itemized Odin rows hidden in JSON the billing page fetched while it
 * loaded (the page's own recent-activity endpoint, whatever its path).
 * Only rows whose description mentions Odin count; anything else is
 * ignored. Never throws on unexpected shapes.
 */
export function extractItemsFromJsonPayloads(
  payloads: unknown,
  childNames: string[],
  now: Date,
): BillingActivityItem[] {
  const items: BillingActivityItem[] = [];
  const seen = new Set<object>();
  let budget = 5000;
  const walk = (value: unknown, depth: number): void => {
    if (budget <= 0 || depth > 6 || value === null || typeof value !== "object") return;
    budget -= 1;
    if (seen.has(value)) return;
    seen.add(value);
    if (Array.isArray(value)) {
      if (value.length > 500) return;
      for (const entry of value) walk(entry, depth + 1);
      return;
    }
    const row = jsonObjectToItem(value as Record<string, unknown>, childNames, now);
    if (row) items.push(row);
    for (const entry of Object.values(value as Record<string, unknown>)) walk(entry, depth + 1);
  };
  walk(payloads, 0);
  return items;
}

/** First occurrence wins, by student, date, amount, and item. */
export function dedupeBillingItems(items: BillingActivityItem[]): BillingActivityItem[] {
  const seen = new Set<string>();
  return items.filter((item) => {
    const key = `${item.studentName.toLowerCase()}|${item.chargeDate}|${item.amountCents}|${item.item.toLowerCase()}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** Odin lunch charges for one child from the last `days` days, newest first. */
export function mapCafeteria(
  activity: TmsActivity[],
  child: PortalChild,
  now: Date,
  days = 30,
  items: BillingActivityItem[] = [],
): CafeteriaCharge[] {
  const names = new Set(
    [child.FirstName, child.NickName]
      .filter(Boolean)
      .map((first) => `${first} ${child.LastName}`.toLowerCase()),
  );
  const since = new Date(now.getTime() - days * 86_400_000).toISOString().slice(0, 10);
  const charges = activity
    .filter(
      (row) =>
        row.activity_type === "Charge" &&
        /odin|lunch|cafeteria/i.test(row.description) &&
        row.date.slice(0, 10) >= since &&
        row.billing_account_names.some((name) => names.has(name.toLowerCase())),
    )
    .sort((a, b) => b.date.localeCompare(a.date))
    .map((row, index) => ({
      id: `${row.date.slice(0, 10)}-${index}`,
      item: row.description.replace(/^Charge\s*-\s*/i, "").replace(/^Odin\s*-\s*/i, ""),
      amountCents: cents(row.amount),
      chargeDate: row.date.slice(0, 10),
    }));
  // The TMS rows carry no item name ("Charge - Odin - Lunch"), so take
  // the name from the matching itemized billing-page row: same date and
  // amount, and the same child when the row names one. Each itemized row
  // is used once, so two identical charges on one day do not both take
  // the same name. Unmatched charges keep "Lunch".
  const used = new Set<number>();
  for (const charge of charges) {
    const matchIndex = items.findIndex((item, index) => {
      if (used.has(index)) return false;
      if (item.chargeDate !== charge.chargeDate || item.amountCents !== charge.amountCents) return false;
      return !item.studentName || names.has(item.studentName.toLowerCase());
    });
    if (matchIndex >= 0) {
      used.add(matchIndex);
      charge.item = items[matchIndex].item;
    }
  }
  return charges;
}
