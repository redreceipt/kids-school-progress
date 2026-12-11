import { describe, expect, it } from "vitest";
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
  parsePortalDateTime,
  stripHtml,
  subjectName,
  uniqueChildren,
  type BillingActivityItem,
  type PortalAssignment,
  type TmsAccounts,
  type TmsActivity,
} from "@/lib/myscs/portal";

// Fake data shaped like the live portal responses.
const child = { Id: 101, FirstName: "Samuel", NickName: "Sam", LastName: "Sample", GradYear: "2034" };

const assignment = (overrides: Partial<PortalAssignment>): PortalAssignment => ({
  AssignmentIndexId: 1,
  ShortDescription: "Sample worksheet",
  GroupName: "ES Math 5 - Instructional Groups - Example B",
  DateDue: "12/10/2026 11:59 PM",
  MaxPoints: 10,
  AssignmentType: "Homework",
  AssignmentStatusType: -1,
  MissingInd: 0,
  LateInd: 0,
  ...overrides,
});

const accounts: TmsAccounts = {
  total_payer_amount_due: 250.5,
  payment_due_date: "0001-01-01T00:00:00",
  accounts: [
    { student_id: 101, tuition_amount: 200, incidental_amount: 50.5, total_amount_due: 250.5 },
    { student_id: 102, tuition_amount: 0, incidental_amount: 0, total_amount_due: -10 },
  ],
};

const activity: TmsActivity[] = [
  { date: "2026-12-09", billing_account_names: ["Samuel Sample"], amount: 100, description: "Payment", activity_type: "Payment" },
  { date: "2026-12-09", billing_account_names: ["Demo Sample"], amount: 50, description: "Payment", activity_type: "Payment" },
  { date: "2026-11-01", billing_account_names: ["Samuel Sample"], amount: 75, description: "Payment", activity_type: "Payment" },
  { date: "2026-12-08", billing_account_names: ["Samuel Sample"], amount: 4.5, description: "Charge - Odin - Lunch", activity_type: "Charge" },
  { date: "2026-12-07", billing_account_names: ["Demo Sample"], amount: 4.5, description: "Charge - Odin - Lunch", activity_type: "Charge" },
  { date: "2026-10-01", billing_account_names: ["Samuel Sample"], amount: 4.5, description: "Charge - Odin - Lunch", activity_type: "Charge" },
  { date: "2026-12-01", billing_account_names: ["Samuel Sample"], amount: 900, description: "Payment Plan Installment", activity_type: "Installment" },
];

describe("portal mapping", () => {
  it("keeps one entry per child", () => {
    expect(uniqueChildren([child, { ...child }, { ...child, Id: 102 }]).map((c) => c.Id)).toEqual([101, 102]);
  });

  it("shortens section names to subjects", () => {
    expect(subjectName("ES Math 5 - Instructional Groups - Example B")).toBe("Math");
    expect(subjectName("ES ELA Reading 5 - Example")).toBe("ELA Reading");
    expect(subjectName("Algebra I")).toBe("Algebra I");
  });

  it("maps graded classes only, with the teacher's last name", () => {
    expect(
      mapGrades([
        { sectionid: 1, sectionidentifier: "ES Bible 5 - Example", groupownername: "Ann Example", cumgrade: 94.5 },
        { sectionid: 2, sectionidentifier: "ES Math 5 - Example", groupownername: "Cy Demo", cumgrade: "88.25" },
        { sectionid: 3, sectionidentifier: "RA Art 5 - Example", groupownername: "Bo Sample", cumgrade: null },
      ]),
    ).toEqual([
      { subject: "Bible", percent: 94.5, teacher: "Example" },
      { subject: "Math", percent: 88.25, teacher: "Demo" },
    ]);
  });

  it("parses portal dates", () => {
    expect(parsePortalDateTime("1/5/2027 2:00 PM")).toEqual({ date: "2027-01-05", time: "2:00 PM" });
    expect(parsePortalDateTime("not a date")).toBeNull();
  });

  it("maps missing and upcoming assignments with status", () => {
    const result = mapAssignments({
      Missing: [assignment({ AssignmentIndexId: 1, AssignmentStatusType: 1, MissingInd: 1 })],
      DueToday: [
        assignment({ AssignmentIndexId: 2, ShortDescription: "<p>Read &amp; respond</p>" }),
        assignment({ AssignmentIndexId: 3, AssignmentStatusType: 4, MaxPoints: 0 }),
        assignment({ AssignmentIndexId: 1 }),
      ],
      PastThisWeek: [assignment({ AssignmentIndexId: 9 })],
    });
    expect(result.map((a) => [a.id, a.status])).toEqual([
      [1, "missing"],
      [2, "todo"],
      [3, "done"],
    ]);
    expect(result[1]).toMatchObject({
      title: "Read & respond",
      subject: "Math",
      dueDate: "2026-12-10",
      dueTime: "11:59 PM",
      points: 10,
      category: "Homework",
    });
    expect(result[2].points).toBeNull();
  });

  it("decodes entities in titles", () => {
    expect(stripHtml("Unit 4&#160;Test &amp;&amp;#160;<b>Thursday</b> &#x27;12/10&#39;")).toBe("Unit 4 Test & Thursday '12/10'");
  });

  it("maps graded and missing scores, skipping exempt and ungraded work", () => {
    const row = { AssignmentIndexId: 1, AssignmentShortDescription: "Unit&#160;test", DateDue: "12/4/2026 11:59 PM", Points: 14, MaxPoints: 16, Missing: false, Exempt: false };
    expect(
      mapScores(
        [
          row,
          { ...row, AssignmentIndexId: 2, Points: 0, Missing: true },
          { ...row, AssignmentIndexId: 3, Exempt: true },
          { ...row, AssignmentIndexId: 4, Points: null },
        ],
        "Math",
      ),
    ).toEqual([
      { id: 1, title: "Unit test", subject: "Math", date: "2026-12-04", points: 14, maxPoints: 16, percent: 87.5, missing: false },
      { id: 2, title: "Unit test", subject: "Math", date: "2026-12-04", points: 0, maxPoints: 16, percent: 0, missing: true },
    ]);
  });

  it("keeps the last two weeks of scores, newest first", () => {
    const base = { title: "x", subject: "Math", points: 1, maxPoints: 1, percent: 100, missing: false };
    const result = recentScores(
      [
        { ...base, id: 1, date: "2026-11-01" },
        { ...base, id: 2, date: "2026-12-01" },
        { ...base, id: 3, date: "2026-12-09" },
      ],
      new Date("2026-12-10T12:00:00Z"),
    );
    expect(result.map((s) => s.id)).toEqual([3, 2]);
  });

  it("maps official notes with readable text, newest first", () => {
    const row = {
      CommentId: "a1",
      StudentUserId: 101,
      CommentType: "[No App Req] General Teacher Communication",
      SubjectLine: "",
      Comment: "<p>Great week!</p><p>Please sign the&nbsp;form.<br>Thanks</p>",
      AuthorName: "Ann Example",
      CreatedDate: "11/19/2026 9:15 AM",
    };
    expect(mapNotes([row, { ...row, CommentId: "a2", SubjectLine: "Field trip", CreatedDate: "12/1/2026 8:00 AM" }], [child])).toEqual([
      { id: "a2", studentId: "101", studentFirstName: "Sam", title: "Field trip", body: "Great week!\nPlease sign the form.\nThanks", author: "Ann Example", noteDate: "2026-12-01" },
      { id: "a1", studentId: "101", studentFirstName: "Sam", title: "General Teacher Communication", body: "Great week!\nPlease sign the form.\nThanks", author: "Ann Example", noteDate: "2026-11-19" },
    ]);
  });

  it("counts absence categories only", () => {
    expect(
      countAbsences([
        { category_description: "ES Absent", excuse_count: 2 },
        { category_description: "Tardy", excuse_count: 3 },
      ]),
    ).toBe(2);
  });

  it("maps parent billing, merging split payments", () => {
    const billing = mapParentBilling(
      accounts,
      { total_account_balance: 3000, due_dates: [{ due_date: "2027-01-01T00:00:00", total_amount_due: 455 }] },
      activity,
    );
    expect(billing).toEqual({
      totalDueCents: 25050,
      dueDate: null,
      accountBalanceCents: 300000,
      upcoming: [{ date: "2027-01-01", amountCents: 45500 }],
      payments: [
        { date: "2026-11-01", amountCents: 7500, description: "Payment" },
        { date: "2026-12-09", amountCents: 15000, description: "Payment" },
      ],
    });
  });

  it("maps per-student billing and never goes negative", () => {
    expect(mapStudentBilling(accounts, 101)).toEqual({
      dueDate: null,
      planCents: 20000,
      incidentalCents: 5050,
      totalDueCents: 25050,
    });
    expect(mapStudentBilling(accounts, 102).totalDueCents).toBe(0);
  });

  it("maps a child's recent lunch charges by name", () => {
    expect(mapCafeteria(activity, child, new Date("2026-12-10T12:00:00Z"))).toEqual([
      { id: "2026-12-08-0", item: "Lunch", amountCents: 450, chargeDate: "2026-12-08" },
    ]);
  });

  it("names a lunch charge from the matching itemized billing-page row", () => {
    const items: BillingActivityItem[] = [
      { studentName: "Samuel Sample", chargeDate: "2026-12-08", item: "Premium Ice Cream", amountCents: 450 },
    ];
    expect(mapCafeteria(activity, child, new Date("2026-12-10T12:00:00Z"), 30, items)).toEqual([
      { id: "2026-12-08-0", item: "Premium Ice Cream", amountCents: 450, chargeDate: "2026-12-08" },
    ]);
  });

  it("keeps Lunch when the itemized row does not match date, amount, or child", () => {
    const now = new Date("2026-12-10T12:00:00Z");
    const wrongDate: BillingActivityItem[] = [
      { studentName: "Samuel Sample", chargeDate: "2026-12-07", item: "Water", amountCents: 450 },
    ];
    const wrongAmount: BillingActivityItem[] = [
      { studentName: "Samuel Sample", chargeDate: "2026-12-08", item: "Water", amountCents: 180 },
    ];
    const wrongChild: BillingActivityItem[] = [
      { studentName: "Demo Sample", chargeDate: "2026-12-08", item: "Water", amountCents: 450 },
    ];
    for (const items of [wrongDate, wrongAmount, wrongChild]) {
      expect(mapCafeteria(activity, child, now, 30, items)[0].item).toBe("Lunch");
    }
    // No student on the row: date and amount alone are enough.
    const unnamed: BillingActivityItem[] = [
      { studentName: "", chargeDate: "2026-12-08", item: "Water", amountCents: 450 },
    ];
    expect(mapCafeteria(activity, child, now, 30, unnamed)[0].item).toBe("Water");
  });

  it("uses each itemized row once and never names another child's charge", () => {
    const now = new Date("2026-12-10T12:00:00Z");
    const demoChild = { Id: 102, FirstName: "Demo", LastName: "Sample" };
    const items: BillingActivityItem[] = [
      { studentName: "Samuel Sample", chargeDate: "2026-12-08", item: "Premium Ice Cream", amountCents: 450 },
      { studentName: "Demo Sample", chargeDate: "2026-12-07", item: "Water", amountCents: 450 },
    ];
    expect(mapCafeteria(activity, child, now, 30, items)[0].item).toBe("Premium Ice Cream");
    expect(mapCafeteria(activity, demoChild, now, 30, items)[0].item).toBe("Water");
    // Two identical charges, one itemized row: only the first is named.
    const doubled: TmsActivity[] = [
      { date: "2026-12-08", billing_account_names: ["Samuel Sample"], amount: 4.5, description: "Charge - Odin - Lunch", activity_type: "Charge" },
      { date: "2026-12-08", billing_account_names: ["Samuel Sample"], amount: 4.5, description: "Charge - Odin - Lunch", activity_type: "Charge" },
    ];
    const named = mapCafeteria(doubled, child, now, 30, items.slice(0, 1));
    expect(named.map((charge) => charge.item)).toEqual(["Premium Ice Cream", "Lunch"]);
  });
});

describe("billing-page itemized rows", () => {
  const now = new Date("2026-12-10T12:00:00Z");
  const names = ["Samuel Sample", "Demo Sample"];

  it("reads item names out of table rows and single-line rows", () => {
    expect(
      parseBillingActivityRows(
        [
          { cells: ["Tue, Dec 8", "Charge - Odin - Premium Ice Cream", "$2.90"] },
          { cells: ["Samuel Sample", "12/8/2026", "Water", "$1.80"] },
          { cells: ["Tue, Dec 8 Charge - Odin - Pizza Slice PEPPERONI $3.50"] },
          { cells: ["2026-12-04", "Chips", "$1.75"] },
        ],
        names,
        now,
      ),
    ).toEqual([
      { studentName: "", chargeDate: "2026-12-08", item: "Premium Ice Cream", amountCents: 290 },
      { studentName: "Samuel Sample", chargeDate: "2026-12-08", item: "Water", amountCents: 180 },
      { studentName: "", chargeDate: "2026-12-08", item: "Pizza Slice PEPPERONI", amountCents: 350 },
      { studentName: "", chargeDate: "2026-12-04", item: "Chips", amountCents: 175 },
    ]);
  });

  it("drops generic Lunch rows and rows without a date or positive amount", () => {
    expect(
      parseBillingActivityRows(
        [
          { cells: ["Mon, Dec 7", "Charge - Odin - Lunch", "$1.80"] },
          { cells: ["Mon, Dec 7", "Water"] },
          { cells: ["Mon, Dec 7", "Water", "$0.00"] },
          { cells: ["not a row"] },
          { nope: true },
        ],
        names,
        now,
      ),
    ).toEqual([]);
    expect(parseBillingActivityRows(null, names, now)).toEqual([]);
    expect(parseBillingActivityRows([], names, now)).toEqual([]);
  });

  it("puts a year-less December date in the previous year when it would be future", () => {
    expect(
      parseBillingActivityRows(
        [{ cells: ["Dec 8", "Water", "$1.80"] }],
        names,
        new Date("2027-01-05T12:00:00Z"),
      ),
    ).toEqual([{ studentName: "", chargeDate: "2026-12-08", item: "Water", amountCents: 180 }]);
  });

  it("reads itemized rows out of JSON the billing page fetched", () => {
    expect(
      extractItemsFromJsonPayloads(
        [
          {
            data: {
              activity: [
                { date: "2026-12-08", amount: 2.9, description: "Charge - Odin - Water", studentName: "Samuel Sample" },
                { date: "2026-12-08", amount: 100, description: "Payment", studentName: "Samuel Sample" },
              ],
            },
          },
          { activity: [{ transactionDate: "12/7/2026", totalAmount: "$1.80", detail: "Odin - Chips" }] },
          "not json at all",
        ],
        names,
        now,
      ),
    ).toEqual([
      { studentName: "Samuel Sample", chargeDate: "2026-12-08", item: "Water", amountCents: 290 },
      { studentName: "", chargeDate: "2026-12-07", item: "Chips", amountCents: 180 },
    ]);
    expect(extractItemsFromJsonPayloads(null, names, now)).toEqual([]);
    expect(extractItemsFromJsonPayloads({ nothing: "here" }, names, now)).toEqual([]);
  });

  it("dedupes identical itemized rows", () => {
    const row: BillingActivityItem = { studentName: "", chargeDate: "2026-12-08", item: "Water", amountCents: 180 };
    expect(dedupeBillingItems([row, { ...row }, { ...row, item: "Chips" }])).toEqual([
      row,
      { ...row, item: "Chips" },
    ]);
  });
});
