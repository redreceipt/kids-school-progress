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
  SchoolEvent,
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

export interface PortalCalendar {
  CalendarId: string;
  PresetTypeId: number;
  ChildName?: string | null;
  Filters?: { CalendarId: string; FilterLeadPk: number }[] | null;
}

export interface PortalEvent {
  EventId: number;
  Title: string;
  StartDate: string;
  AllDay: boolean;
  Location: string | null;
  Opponent: string | null;
  HomeAway: string | null;
  EventType: string | null;
  Cancelled: boolean;
  GroupId: number;
}

// Assignments (4) and class schedules (5) are covered elsewhere; school-wide
// athletics (9) lists every team's games, which is noise for most families.
const SKIPPED_CALENDAR_TYPES = new Set([4, 5, 9]);

/** Calendar filters to request, and which kids each group belongs to. */
export function eventFilters(calendars: PortalCalendar[]): {
  filterString: string;
  kidIdsByGroup: Map<number, Set<number>>;
} {
  const ids: string[] = [];
  const kidIdsByGroup = new Map<number, Set<number>>();
  for (const calendar of calendars) {
    if (SKIPPED_CALENDAR_TYPES.has(calendar.PresetTypeId)) continue;
    const kidId = calendar.ChildName ? Number(calendar.CalendarId.split("_")[0]) : null;
    for (const filter of calendar.Filters ?? []) {
      ids.push(filter.CalendarId);
      if (kidId) {
        const kids = kidIdsByGroup.get(filter.FilterLeadPk) ?? new Set<number>();
        kidIdsByGroup.set(filter.FilterLeadPk, kids.add(kidId));
      }
    }
  }
  return { filterString: [...new Set(ids)].join(","), kidIdsByGroup };
}

function minutes(time: string | null): number {
  const match = time ? /^(\d{1,2}):(\d{2})\s*([AP]M)$/i.exec(time) : null;
  if (!match) return -1;
  return ((Number(match[1]) % 12) + (match[3].toUpperCase() === "PM" ? 12 : 0)) * 60 + Number(match[2]);
}

/** Calendar events between `from` and `to` (ISO dates), deduped, soonest first. */
export function mapEvents(
  events: PortalEvent[],
  kidIdsByGroup: Map<number, Set<number>>,
  children: PortalChild[],
  from: string,
  to: string,
): SchoolEvent[] {
  const byKey = new Map<string, SchoolEvent>();
  for (const event of events) {
    const start = parsePortalDateTime(event.StartDate);
    if (!start || start.date < from || start.date > to) continue;
    const title = stripHtml(event.Title);
    const key = `${title.toLowerCase()}|${start.date}`;
    const kids = [...(kidIdsByGroup.get(event.GroupId) ?? [])]
      .map((id) => children.find((child) => child.Id === id))
      .filter((child): child is PortalChild => Boolean(child))
      .map((child) => child.NickName || child.FirstName);
    const existing = byKey.get(key);
    if (existing) {
      existing.kids = [...new Set([...existing.kids, ...kids])];
      continue;
    }
    const time = event.AllDay || !start.time || /^12:00\s*AM$/i.test(start.time) ? null : start.time;
    byKey.set(key, {
      id: `${event.EventId}-${start.date}`,
      title,
      date: start.date,
      time,
      location: event.Location?.trim() || null,
      kids,
      game:
        event.EventType === "Game" && event.Opponent
          ? `${event.HomeAway === "Away" ? "at" : "vs"} ${event.Opponent}`
          : null,
      cancelled: Boolean(event.Cancelled),
    });
  }
  return [...byKey.values()].sort((a, b) => a.date.localeCompare(b.date) || minutes(a.time) - minutes(b.time));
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

/** Odin lunch charges for one child from the last `days` days, newest first. */
export function mapCafeteria(
  activity: TmsActivity[],
  child: PortalChild,
  now: Date,
  days = 30,
): CafeteriaCharge[] {
  const names = new Set(
    [child.FirstName, child.NickName]
      .filter(Boolean)
      .map((first) => `${first} ${child.LastName}`.toLowerCase()),
  );
  const since = new Date(now.getTime() - days * 86_400_000).toISOString().slice(0, 10);
  return activity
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
}
