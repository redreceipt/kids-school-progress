import { describe, expect, it } from "vitest";
import {
  billingSummary,
  currentBillCents,
  lastPaid,
  totalRemainingCents,
} from "@/lib/billing";
import { sampleSnapshot } from "@/lib/fixtures";
import type { BillingPayment, ParentBilling } from "@/lib/types";

function parentBilling(overrides: Partial<ParentBilling>): ParentBilling {
  return {
    totalDueCents: 0,
    dueDate: null,
    accountBalanceCents: null,
    upcoming: [],
    payments: [],
    ...overrides,
  };
}

describe("currentBillCents", () => {
  it("prefers the portal account-level total", () => {
    const billing = parentBilling({ totalDueCents: 45500 });
    expect(currentBillCents(billing, [])).toBe(45500);
  });

  it("falls back to the sum of per-student totals", () => {
    const snapshot = sampleSnapshot();
    const billing = parentBilling({ totalDueCents: 0 });
    // Sample students owe 25000 + 20500.
    expect(currentBillCents(billing, snapshot.students)).toBe(45500);
  });

  it("is zero when nothing is owed anywhere", () => {
    expect(currentBillCents(parentBilling({}), [])).toBe(0);
  });
});

describe("totalRemainingCents", () => {
  it("prefers the portal account balance", () => {
    const billing = parentBilling({
      totalDueCents: 45500,
      accountBalanceCents: 300000,
      upcoming: [{ amountCents: 45500, date: "2027-01-01" }],
    });
    expect(totalRemainingCents(billing, [])).toBe(300000);
  });

  it("falls back to current bill plus upcoming payments", () => {
    const billing = parentBilling({
      totalDueCents: 45500,
      accountBalanceCents: null,
      upcoming: [
        { amountCents: 45500, date: "2027-01-01" },
        { amountCents: 45500, date: "2027-02-01" },
      ],
    });
    expect(totalRemainingCents(billing, [])).toBe(45500 + 45500 + 45500);
  });

  it("falls back through the per-student sum when the account total is missing", () => {
    const snapshot = sampleSnapshot();
    const billing = parentBilling({
      totalDueCents: 0,
      accountBalanceCents: null,
      upcoming: [{ amountCents: 10000, date: "2027-01-01" }],
    });
    // 25000 + 20500 per-student, plus 10000 upcoming.
    expect(totalRemainingCents(billing, snapshot.students)).toBe(55500);
  });
});

describe("lastPaid", () => {
  const payments: BillingPayment[] = [
    { amountCents: 10000, date: "2026-11-01", description: "Payment" },
    { amountCents: 20000, date: "2026-12-01", description: "Payment" },
    { amountCents: 15000, date: "2026-10-01", description: "Payment" },
  ];

  it("returns the most recent payment", () => {
    expect(lastPaid(payments)).toEqual(payments[1]);
  });

  it("returns null when there is no payment history", () => {
    expect(lastPaid([])).toBeNull();
  });

  it("breaks same-day ties toward the larger payment", () => {
    const tied: BillingPayment[] = [
      { amountCents: 10000, date: "2026-12-01", description: null },
      { amountCents: 25000, date: "2026-12-01", description: null },
    ];
    expect(lastPaid(tied)?.amountCents).toBe(25000);
  });
});

describe("billingSummary", () => {
  it("derives all three headline figures from the sample snapshot", () => {
    const snapshot = sampleSnapshot();
    const summary = billingSummary(snapshot);
    expect(summary.currentBillCents).toBe(45500);
    expect(summary.totalRemainingCents).toBe(300000);
    expect(summary.lastPaid?.amountCents).toBe(45500);
    expect(summary.lastPaid?.date).toBe(snapshot.billingParent.payments[1].date);
    expect(summary.students).toHaveLength(2);
    expect(summary.students[0].firstName).toBe("Ava");
    expect(summary.students[0].totalDueCents).toBe(25000);
  });
});
