/**
 * Snapshot types for the Kids School Progress dashboard.
 *
 * These types mirror the field names the mySCS parent portal exposes
 * (grades, assignments, billing, cafeteria charges, attendance, teacher
 * notes) as observed in the original single-family dashboard. All money is
 * integer cents. No real student data lives in this repo; see
 * `src/lib/fixtures.ts` for the clearly-fake sample snapshot.
 */

export type AssignmentStatus = "missing" | "todo" | "done" | "late";

export interface Grade {
  /** e.g. "Math" */
  subject: string;
  /** Current percent in the subject, e.g. 94.17 */
  percent: number | null;
  /** Teacher last name, e.g. "Example" */
  teacher: string;
}

export interface Assignment {
  id: number | string;
  title: string;
  subject: string;
  /** ISO date, e.g. "2026-12-09" */
  dueDate: string;
  /** e.g. "11:59 PM" */
  dueTime: string | null;
  /** Max points, null when the portal does not publish one */
  points: number | null;
  status: AssignmentStatus;
  /** e.g. "Assessments", null when uncategorized */
  category: string | null;
}

/** A graded assignment from the gradebook. */
export interface Score {
  id: number | string;
  title: string;
  subject: string;
  /** ISO date the work was due */
  date: string;
  points: number | null;
  maxPoints: number | null;
  /** 0-100, null when ungraded */
  percent: number | null;
  missing: boolean;
}

export interface StudentBilling {
  /** ISO date the current bill is due */
  dueDate: string | null;
  /** Tuition plan portion, cents */
  planCents: number;
  /** Incidental charges portion, cents */
  incidentalCents: number;
  /** Total due for this student right now, cents */
  totalDueCents: number;
}

export interface CafeteriaCharge {
  id: number | string;
  item: string;
  amountCents: number;
  /** ISO date of the charge */
  chargeDate: string;
}

export interface Student {
  id: string;
  firstName: string;
  /** Full display name, e.g. "Sample Student" */
  name: string;
  /** e.g. "Grade 5" (empty when the portal posts no grades yet) */
  gradeLabel: string;
  /** Class year, e.g. "'34" */
  classYear: string;
  grades: Grade[];
  assignments: Assignment[];
  /** Graded work from the last two weeks, newest first. */
  recentScores: Score[];
  billing: StudentBilling;
  cafeteria: CafeteriaCharge[];
  /** Count of absences this term */
  absences: number;
  /** Count of infractions this term */
  infractions: number;
  /** Free-text activities string from the portal, may be empty */
  activities: string;
}

export interface UpcomingPayment {
  amountCents: number;
  /** ISO date */
  date: string;
}

/** One payment the portal shows as received (a receipt). */
export interface BillingPayment {
  amountCents: number;
  /** ISO date the payment was received */
  date: string;
  /** e.g. "Online payment", null when the portal gives no label */
  description: string | null;
}

export interface ParentBilling {
  /** Amount due right now across the whole account, cents */
  totalDueCents: number;
  /** ISO date the current bill is due */
  dueDate: string | null;
  /** Total account balance, cents (what the portal reports as still owed) */
  accountBalanceCents: number | null;
  /** Scheduled future payments the portal lists */
  upcoming: UpcomingPayment[];
  /** Payments the portal shows as received, newest last */
  payments: BillingPayment[];
}

export interface TeacherNote {
  id: number | string;
  studentId: string;
  studentFirstName: string;
  title: string;
  body: string;
  author: string;
  /** ISO date */
  noteDate: string;
}

/** A school calendar event in the coming week. */
export interface SchoolEvent {
  id: string;
  title: string;
  /** ISO date */
  date: string;
  /** e.g. "6:00 PM"; null for all-day events */
  time: string | null;
  location: string | null;
  /** First names of the kids it's for; empty for school-wide events */
  kids: string[];
  /** e.g. "vs Riverside", for games */
  game: string | null;
  cancelled: boolean;
}

export interface CafeteriaWeek {
  weekStart: string;
  weekEnd: string;
  latestChargeDate: string | null;
}

/**
 * The full dashboard snapshot for one signed-in parent. `warnings` lists
 * any section the mySCS client could not load on the last refresh, so the
 * UI can say so instead of silently showing stale or empty data.
 */
export interface DashboardSnapshot {
  students: Student[];
  billingParent: ParentBilling;
  cafeteriaWeeks: CafeteriaWeek[];
  notes: TeacherNote[];
  /** School calendar for the next 7 days, soonest first */
  events: SchoolEvent[];
  /** ISO timestamp of the last successful portal fetch */
  pulledAtIso: string;
  /** True when this snapshot is the built-in sample data, not portal data */
  demo: boolean;
  warnings: string[];
}

/** Per-student billing breakdown used by the Billing section UI. */
export interface StudentBillingRow {
  studentId: string;
  firstName: string;
  planCents: number;
  incidentalCents: number;
  totalDueCents: number;
  dueDate: string | null;
}
