/**
 * Billing math for the dashboard's Billing section.
 *
 * The mySCS portal exposes, per parent account:
 * - a current bill (amount due now, with a due date),
 * - an account balance (what the portal reports as still owed),
 * - scheduled upcoming payments, and
 * - a history of payments received (receipts).
 *
 * This module derives the three headline figures from those inputs, with
 * explicit fallbacks for portals that omit a field. All amounts are integer
 * cents. Pure functions, covered by `src/__tests__/billing.test.ts`.
 */
import type {
  BillingPayment,
  DashboardSnapshot,
  ParentBilling,
  Student,
  StudentBillingRow,
} from "./types";

/** Sum of the per-student `totalDueCents` values in a snapshot. */
export function sumStudentTotals(students: Student[]): number {
  return students.reduce(
    (sum, student) => sum + student.billing.totalDueCents,
    0,
  );
}

/**
 * Amount due right now, in cents.
 * Preferred: the portal's account-level total. Fallback: the sum of the
 * per-student totals, for portals that report no account-level total.
 */
export function currentBillCents(
  billing: ParentBilling,
  students: Student[],
): number {
  if (billing.totalDueCents > 0) return billing.totalDueCents;
  return sumStudentTotals(students);
}

/**
 * Total still owed across the year, in cents.
 * Preferred: the portal's own account balance, which already nets payments
 * received against the year's charges. Fallback: current bill plus every
 * scheduled upcoming payment.
 */
export function totalRemainingCents(
  billing: ParentBilling,
  students: Student[],
): number {
  if (
    billing.accountBalanceCents !== null &&
    billing.accountBalanceCents >= 0
  ) {
    return billing.accountBalanceCents;
  }
  const upcoming = billing.upcoming.reduce(
    (sum, payment) => sum + payment.amountCents,
    0,
  );
  return currentBillCents(billing, students) + upcoming;
}

/**
 * The most recent payment the portal shows as received, or null when the
 * portal exposes no payment history. Ties on the same date resolve to the
 * larger payment, so the result is deterministic.
 */
export function lastPaid(
  paymentHistory: BillingPayment[],
): BillingPayment | null {
  if (paymentHistory.length === 0) return null;
  return paymentHistory.reduce((latest, payment) => {
    if (payment.date > latest.date) return payment;
    if (
      payment.date === latest.date &&
      payment.amountCents > latest.amountCents
    ) {
      return payment;
    }
    return latest;
  });
}

/** Per-student billing rows for the Billing section breakdown. */
export function billingStudentRowsForSnapshot(
  snapshot: DashboardSnapshot,
): StudentBillingRow[] {
  return snapshot.students.map((student) => ({
    studentId: student.id,
    firstName: student.firstName,
    planCents: student.billing.planCents,
    incidentalCents: student.billing.incidentalCents,
    totalDueCents: student.billing.totalDueCents,
    dueDate: student.billing.dueDate,
  }));
}

/** Everything the Billing section renders, derived in one place. */
export interface BillingSummary {
  currentBillCents: number;
  dueDate: string | null;
  totalRemainingCents: number;
  lastPaid: BillingPayment | null;
  upcomingTotalCents: number;
  students: StudentBillingRow[];
}

export function billingSummary(snapshot: DashboardSnapshot): BillingSummary {
  const billing = snapshot.billingParent;
  return {
    currentBillCents: currentBillCents(billing, snapshot.students),
    dueDate: billing.dueDate,
    totalRemainingCents: totalRemainingCents(billing, snapshot.students),
    lastPaid: lastPaid(billing.payments),
    upcomingTotalCents: billing.upcoming.reduce(
      (sum, payment) => sum + payment.amountCents,
      0,
    ),
    students: billingStudentRowsForSnapshot(snapshot),
  };
}
