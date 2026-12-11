/**
 * Clearly-fake sample data for the demo and for development.
 *
 * Every name, grade, amount, and date here is invented. Nothing in this
 * file came from a real portal, a real student, or a real bill. Dates are
 * relative to today so "due today" and "overdue" always read correctly.
 */
import type { Assignment, CafeteriaCharge, DashboardSnapshot, SchoolEvent, Score } from "./types";

/** ISO date `offset` days from today (local time). */
function day(offset: number): string {
  const date = new Date();
  date.setDate(date.getDate() + offset);
  return date.toLocaleDateString("en-CA");
}

function work(
  id: number,
  title: string,
  subject: string,
  dueIn: number,
  points: number | null,
  status: Assignment["status"] = "todo",
  category: string | null = null,
): Assignment {
  return { id, title, subject, dueDate: day(dueIn), dueTime: "11:59 PM", points, status, category };
}

function score(id: number, title: string, subject: string, daysAgo: number, points: number, max: number): Score {
  return {
    id,
    title,
    subject,
    date: day(-daysAgo),
    points,
    maxPoints: max,
    percent: Math.round((points / max) * 1000) / 10,
    missing: false,
  };
}

/** ISO date of the `n`th school day (Mon–Fri) after today. */
function schoolDay(n: number): string {
  const date = new Date();
  for (let count = 0; count < n; ) {
    date.setDate(date.getDate() + 1);
    if (date.getDay() % 6 !== 0) count += 1;
  }
  return date.toLocaleDateString("en-CA");
}

function event(
  id: number,
  title: string,
  inSchoolDays: number,
  time: string | null,
  location: string | null,
  kids: string[] = [],
  game: string | null = null,
): SchoolEvent {
  return { id: String(id), title, date: schoolDay(inSchoolDays), time, location, kids, game, cancelled: false };
}

function lunches(startId: number, amounts: number[]): CafeteriaCharge[] {
  return amounts.map((amountCents, index) => ({
    id: startId + index,
    item: "Lunch",
    amountCents,
    chargeDate: day(-(1 + index * 2)),
  }));
}

/** Two clearly-fake students, for the demo dashboard. */
export function sampleSnapshot(): DashboardSnapshot {
  return {
    students: [
      {
        id: "sample-student-1",
        firstName: "Ava",
        name: "Ava Sample",
        gradeLabel: "Grade 5",
        classYear: "'34",
        grades: [
          { subject: "Bible", percent: 95.2, teacher: "Rivera" },
          { subject: "ELA Reading", percent: 91.4, teacher: "Rivera" },
          { subject: "ELA Writing", percent: 86.8, teacher: "Chen" },
          { subject: "Math", percent: 78.5, teacher: "Brooks" },
          { subject: "Science", percent: 96.0, teacher: "Brooks" },
        ],
        assignments: [
          work(1, "Spelling practice, lesson 8", "ELA Writing", -2, 10, "missing", "Homework"),
          work(2, "Math review 4.3", "Math", 0, 15, "todo", "Homework"),
          work(3, "Reading log", "ELA Reading", 0, null, "todo", "Homework"),
          work(4, "Vocabulary week 3", "ELA Writing", 0, 14, "done", "Classwork"),
          work(5, "Plants quiz", "Science", 1, 20, "todo", "Assessments"),
          work(6, "Unit 4 math test", "Math", 4, 90, "todo", "Assessments"),
          work(7, "Christmas book presentation", "ELA Reading", 6, 100, "todo", "Presentation"),
        ],
        recentScores: [
          score(11, "Bible memory verse", "Bible", 1, 10, 10),
          score(12, "Unit 3 math test", "Math", 3, 34, 45),
          score(13, "Plants lab", "Science", 5, 19, 20),
          score(14, "Narrative draft", "ELA Writing", 6, 41, 50),
        ],
        billing: {
          dueDate: day(5),
          planCents: 20000,
          incidentalCents: 5000,
          totalDueCents: 25000,
        },
        cafeteria: lunches(100, [450, 300, 475, 450, 350, 450, 475, 300]),
        absences: 1,
        infractions: 0,
        activities: "",
      },
      {
        id: "sample-student-2",
        firstName: "Leo",
        name: "Leo Sample",
        gradeLabel: "Grade 3",
        classYear: "'36",
        grades: [
          { subject: "Bible", percent: 92.5, teacher: "Ortiz" },
          { subject: "ELA Reading", percent: 94.0, teacher: "Ortiz" },
          { subject: "Math", percent: 89.3, teacher: "Patel" },
        ],
        assignments: [
          work(21, "Reading log", "ELA Reading", 1, 13, "todo", "Homework"),
          work(22, "Spelling words", "ELA Reading", 3, 20, "todo", "Homework"),
        ],
        recentScores: [
          score(31, "Spelling test", "ELA Reading", 1, 18, 20),
          score(32, "Math facts quiz", "Math", 4, 9, 10),
        ],
        billing: {
          dueDate: day(5),
          planCents: 18000,
          incidentalCents: 2500,
          totalDueCents: 20500,
        },
        cafeteria: lunches(200, [450, 450, 300, 475, 450, 350]),
        absences: 0,
        infractions: 0,
        activities: "",
      },
    ],
    billingParent: {
      totalDueCents: 45500,
      dueDate: day(5),
      accountBalanceCents: 300000,
      upcoming: [
        { amountCents: 45500, date: day(5) },
        { amountCents: 45500, date: day(36) },
        { amountCents: 45500, date: day(64) },
      ],
      payments: [
        { amountCents: 45500, date: day(-40), description: "Payment" },
        { amountCents: 45500, date: day(-9), description: "Payment" },
      ],
    },
    cafeteriaWeeks: [],
    notes: [
      {
        id: 1,
        studentId: "sample-student-2",
        studentFirstName: "Leo",
        title: "Field trip Friday",
        body: "Please send a sack lunch and a signed permission slip.",
        author: "Ms. Ortiz",
        noteDate: day(-2),
      },
    ],
    events: [
      event(1, "Late start, classes begin at 10:00", 1, null, null),
      event(2, "Chapel", 2, "8:05 AM", "Fine Arts Center"),
      event(3, "Grade 3 Christmas program", 3, "9:00 AM", "Fine Arts Center", ["Leo"]),
      event(4, "Basketball game", 4, "4:00 PM", null, ["Ava"], "vs Riverside"),
      event(5, "Book fair", 5, null, "Library"),
    ],
    pulledAtIso: new Date().toISOString(),
    demo: true,
    warnings: [],
  };
}
