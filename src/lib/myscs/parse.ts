/**
 * Zod schema for validating a dashboard snapshot before it is cached.
 */
import { z } from "zod";

/** Zod schemas for validating portal data before it is cached. */
const gradeSchema = z.object({
  subject: z.string(),
  percent: z.number().nullable(),
  teacher: z.string(),
});

const assignmentSchema = z.object({
  id: z.union([z.number(), z.string()]),
  title: z.string(),
  subject: z.string(),
  dueDate: z.string(),
  dueTime: z.string().nullable(),
  points: z.number().nullable(),
  status: z.enum(["missing", "todo", "done", "late"]),
  category: z.string().nullable(),
});

const scoreSchema = z.object({
  id: z.union([z.number(), z.string()]),
  title: z.string(),
  subject: z.string(),
  date: z.string(),
  points: z.number().nullable(),
  maxPoints: z.number().nullable(),
  percent: z.number().nullable(),
  missing: z.boolean(),
});

const studentBillingSchema = z.object({
  dueDate: z.string().nullable(),
  planCents: z.number().int().nonnegative(),
  incidentalCents: z.number().int().nonnegative(),
  totalDueCents: z.number().int().nonnegative(),
});

const cafeteriaChargeSchema = z.object({
  id: z.union([z.number(), z.string()]),
  item: z.string(),
  amountCents: z.number().int(),
  chargeDate: z.string(),
});

const studentSchema = z.object({
  id: z.string(),
  firstName: z.string(),
  name: z.string(),
  gradeLabel: z.string(),
  classYear: z.string(),
  grades: z.array(gradeSchema),
  assignments: z.array(assignmentSchema),
  recentScores: z.array(scoreSchema),
  billing: studentBillingSchema,
  cafeteria: z.array(cafeteriaChargeSchema),
  absences: z.number().int().nonnegative(),
  infractions: z.number().int().nonnegative(),
  activities: z.string(),
});

export const dashboardSnapshotSchema = z.object({
  students: z.array(studentSchema),
  billingParent: z.object({
    totalDueCents: z.number().int().nonnegative(),
    dueDate: z.string().nullable(),
    accountBalanceCents: z.number().int().nonnegative().nullable(),
    upcoming: z.array(
      z.object({ amountCents: z.number().int(), date: z.string() }),
    ),
    payments: z.array(
      z.object({
        amountCents: z.number().int(),
        date: z.string(),
        description: z.string().nullable(),
      }),
    ),
  }),
  cafeteriaWeeks: z.array(
    z.object({
      weekStart: z.string(),
      weekEnd: z.string(),
      latestChargeDate: z.string().nullable(),
    }),
  ),
  notes: z.array(
    z.object({
      id: z.union([z.number(), z.string()]),
      studentId: z.string(),
      studentFirstName: z.string(),
      title: z.string(),
      body: z.string(),
      author: z.string(),
      noteDate: z.string(),
    }),
  ),
  events: z.array(
    z.object({
      id: z.string(),
      title: z.string(),
      date: z.string(),
      time: z.string().nullable(),
      location: z.string().nullable(),
      kids: z.array(z.string()),
      game: z.string().nullable(),
      cancelled: z.boolean(),
    }),
  ),
  pulledAtIso: z.string(),
  demo: z.boolean(),
  warnings: z.array(z.string()),
});

export type ValidatedSnapshot = z.infer<typeof dashboardSnapshotSchema>;
