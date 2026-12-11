import { describe, expect, it } from "vitest";
import {
  countAbsences,
  mapAssignments,
  mapCafeteria,
  eventFilters,
  mapEvents,
  mapGrades,
  mapNotes,
  mapParentBilling,
  mapScores,
  mapStudentBilling,
  recentScores,
  parsePortalDateTime,
  stripHtml,
  subjectName,
  uniqueChildren,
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

  it("requests event calendars only and maps groups to kids", () => {
    const { filterString, kidIdsByGroup } = eventFilters([
      { CalendarId: "9_1_-1_1", PresetTypeId: 1, Filters: [{ CalendarId: "9_1_500_1", FilterLeadPk: 500 }] },
      { CalendarId: "101_4_-1_4", PresetTypeId: 4, ChildName: "Sam", Filters: [{ CalendarId: "101_4_7_4", FilterLeadPk: 7 }] },
      { CalendarId: "101_6_-1_6", PresetTypeId: 6, ChildName: "Sam", Filters: [{ CalendarId: "101_6_42_6", FilterLeadPk: 42 }] },
      { CalendarId: "9_9_-1_9", PresetTypeId: 9, Filters: [{ CalendarId: "metafilter_1", FilterLeadPk: 1 }] },
    ]);
    expect(filterString).toBe("9_1_500_1,101_6_42_6");
    expect([...(kidIdsByGroup.get(42) ?? [])]).toEqual([101]);
    expect(kidIdsByGroup.has(500)).toBe(false);
  });

  it("maps the week's events: deduped, kid-tagged, all-day without a time, soonest first", () => {
    const base = { AllDay: false, Location: "", Opponent: "", HomeAway: "", EventType: "", Cancelled: false, GroupId: 500 };
    const events = mapEvents(
      [
        { ...base, EventId: 1, Title: "Game", StartDate: "12/11/2026 6:00 PM", EventType: "Game", Opponent: "Riverside", HomeAway: "Away", GroupId: 42 },
        { ...base, EventId: 2, Title: "Late Start Friday", StartDate: "12/11/2026 12:00 AM" },
        { ...base, EventId: 3, Title: "Late Start Friday", StartDate: "12/11/2026 12:00 AM", GroupId: 42 },
        { ...base, EventId: 4, Title: "Program", StartDate: "12/10/2026 9:00 AM", Location: " FAC ", Cancelled: true },
        { ...base, EventId: 5, Title: "Too late", StartDate: "12/30/2026 9:00 AM" },
      ],
      new Map([[42, new Set([101])]]),
      [child],
      "2026-12-10",
      "2026-12-17",
    );
    expect(events).toEqual([
      { id: "4-2026-12-10", title: "Program", date: "2026-12-10", time: "9:00 AM", location: "FAC", kids: [], game: null, cancelled: true },
      { id: "2-2026-12-11", title: "Late Start Friday", date: "2026-12-11", time: null, location: null, kids: ["Sam"], game: null, cancelled: false },
      { id: "1-2026-12-11", title: "Game", date: "2026-12-11", time: "6:00 PM", location: null, kids: ["Sam"], game: "at Riverside", cancelled: false },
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
});
