/**
 * Clearly-fake sample data for the demo and for development.
 *
 * Every name, grade, amount, and date here is invented. Nothing in this
 * file came from a real portal, a real student, or a real bill. The demo
 * dashboard labels itself as sample data on every screen.
 */
import type { DashboardSnapshot } from "./types";

/** One clearly-fake student, for the demo dashboard. */
export function sampleSnapshot(): DashboardSnapshot {
  return {
    students: [
      {
        id: "sample-student-1",
        firstName: "Sample",
        name: "Sample Student",
        gradeLabel: "Grade 5",
        classYear: "'34",
        grades: [
          { subject: "Bible", percent: 95.25, teacher: "Example" },
          { subject: "ELA Reading", percent: 91.4, teacher: "Example" },
          { subject: "ELA Writing", percent: 88.75, teacher: "Sample" },
          { subject: "Math", percent: 93.1, teacher: "Sample" },
          { subject: "Thematic Studies", percent: 96.0, teacher: "Sample" },
        ],
        assignments: [
          {
            id: 1,
            title: "Sample spelling homework",
            subject: "ELA Writing",
            dueDate: "2026-12-09",
            dueTime: "11:59 PM",
            points: 10,
            status: "missing",
            category: null,
          },
          {
            id: 2,
            title: "Sample math review",
            subject: "Math",
            dueDate: "2026-12-10",
            dueTime: "11:59 PM",
            points: 15,
            status: "todo",
            category: null,
          },
          {
            id: 3,
            title: "Sample unit test",
            subject: "Thematic Studies",
            dueDate: "2026-12-16",
            dueTime: "2:00 PM",
            points: 25,
            status: "todo",
            category: "Assessments",
          },
        ],
        billing: {
          dueDate: "2027-01-01",
          planCents: 20000,
          incidentalCents: 5000,
          totalDueCents: 25000,
        },
        cafeteria: [
          { id: 1, item: "Sample Lunch Entree", amountCents: 450, chargeDate: "2026-12-04" },
          { id: 2, item: "Sample Fruit Cup", amountCents: 300, chargeDate: "2026-12-04" },
        ],
        absences: 1,
        infractions: 0,
        activities: "Sample Club (Sample Teacher)",
      },
      {
        id: "sample-student-2",
        firstName: "Demo",
        name: "Demo Child",
        gradeLabel: "Grade 3",
        classYear: "'36",
        grades: [
          { subject: "Bible", percent: 92.5, teacher: "Example" },
          { subject: "ELA Reading", percent: 94.0, teacher: "Example" },
          { subject: "Math", percent: 89.25, teacher: "Sample" },
        ],
        assignments: [
          {
            id: 4,
            title: "Sample reading log",
            subject: "ELA Reading",
            dueDate: "2026-12-11",
            dueTime: "11:59 PM",
            points: 13,
            status: "todo",
            category: null,
          },
        ],
        billing: {
          dueDate: "2027-01-01",
          planCents: 18000,
          incidentalCents: 2500,
          totalDueCents: 20500,
        },
        cafeteria: [
          { id: 3, item: "Sample Chicken Nuggets", amountCents: 450, chargeDate: "2026-12-04" },
        ],
        absences: 0,
        infractions: 0,
        activities: "Sample Singers (Sample Teacher)",
      },
    ],
    billingParent: {
      totalDueCents: 45500,
      dueDate: "2027-01-01",
      accountBalanceCents: 300000,
      upcoming: [
        { amountCents: 45500, date: "2027-01-01" },
        { amountCents: 45500, date: "2027-02-01" },
        { amountCents: 45500, date: "2027-03-01" },
      ],
      payments: [
        { amountCents: 45500, date: "2026-12-01", description: "Sample online payment" },
        { amountCents: 45500, date: "2026-11-01", description: "Sample online payment" },
      ],
    },
    cafeteriaWeeks: [
      { weekStart: "2026-12-07", weekEnd: "2026-12-11", latestChargeDate: "2026-12-04" },
      { weekStart: "2026-11-30", weekEnd: "2026-12-04", latestChargeDate: "2026-12-04" },
    ],
    notes: [
      {
        id: 1,
        studentId: "sample-student-2",
        studentFirstName: "Demo",
        title: "Sample Teacher Communication",
        body: "This is a sample teacher note. It shows how notes from the portal appear here.",
        author: "Sample Teacher",
        noteDate: "2026-11-19",
      },
    ],
    pulledAtIso: new Date().toISOString(),
    demo: true,
    warnings: [],
  };
}
