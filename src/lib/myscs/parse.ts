/**
 * Pure parsing helpers for the mySCS client. No network access here, so
 * these are unit-testable with synthetic portal HTML/JSON
 * (`src/__tests__/myscs-parse.test.ts`).
 *
 * The portal's markup is not a published API and Blackbaud changes it
 * without notice. Every parser here is defensive: it returns null or an
 * empty list when it cannot find what it needs, and the client turns that
 * into a clear warning instead of crashing the refresh.
 */
import { z } from "zod";

/** One HTML form found on a portal page. */
export interface HtmlForm {
  action: string;
  method: string;
  /** All inputs by name, including hidden fields. */
  inputs: Record<string, string>;
  /** True when the form looks like a sign-in form. */
  looksLikeLogin: boolean;
}

const FORM_RE =
  /<form\b([^>]*)>([\s\S]*?)<\/form\s*>/gi;
const ATTR_RE = /(\w[\w:-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
const INPUT_RE = /<input\b([^>]*?)\/?>/gi;

function parseAttributes(tag: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  for (const match of tag.matchAll(ATTR_RE)) {
    attrs[match[1].toLowerCase()] = match[2] ?? match[3] ?? "";
  }
  return attrs;
}

/** Extract every form on the page, with its action and inputs. */
export function parseHtmlForms(html: string): HtmlForm[] {
  const forms: HtmlForm[] = [];
  for (const match of html.matchAll(FORM_RE)) {
    const [, attrText, body] = match;
    const formAttrs = parseAttributes(attrText);
    const inputs: Record<string, string> = {};
    for (const inputMatch of body.matchAll(INPUT_RE)) {
      const attrs = parseAttributes(inputMatch[1]);
      const name = attrs.name;
      if (name) inputs[name] = attrs.value ?? "";
    }
    const action = formAttrs.action ?? "";
    const method = (formAttrs.method ?? "get").toLowerCase();
    const haystack = `${action} ${Object.keys(inputs).join(" ")}`.toLowerCase();
    const looksLikeLogin =
      /password/.test(haystack) ||
      /user(name|id)|email/.test(haystack) ||
      /login|sign.?in/.test(action);
    forms.push({ action, method, inputs, looksLikeLogin });
  }
  return forms;
}

export interface VerificationChallenge {
  /** e.g. "email", "sms", or null when the page does not say. */
  channel: string | null;
  /** The exact text the portal shows the parent. */
  message: string;
  /** The form to post the code to, if one was found. */
  form: HtmlForm | null;
}

/**
 * Detect a Blackbaud verification-code challenge on a page. Returns null
 * when the page does not ask for a code.
 */
export function detectVerificationChallenge(
  html: string,
): VerificationChallenge | null {
  const text = html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ");
  const codeMentioned = /verification code|enter the code|6-digit code/i.test(
    text,
  );
  if (!codeMentioned) return null;
  const channel = /sent\b.{0,60}?\bto (?:your )?email/i.test(text)
    ? "email"
    : /text message|sms/i.test(text)
      ? "sms"
      : null;
  const messageMatch = text.match(
    /[^.]{0,120}verification code[^.]{0,160}/i,
  );
  const forms = parseHtmlForms(html);
  const form =
    forms.find((f) => /code|otp|verification/i.test(JSON.stringify(f.inputs))) ??
    forms[0] ??
    null;
  return {
    channel,
    message: (messageMatch?.[0] ?? "Enter the verification code.").trim(),
    form,
  };
}

/** Extract a sign-in error message from a page, if one is shown. */
export function extractLoginError(html: string): string | null {
  const text = html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ");
  const match = text.match(
    /(incorrect|invalid|wrong|did not match|not recognized|failed)[^.]{0,140}/i,
  );
  return match ? match[0].trim() : null;
}

/** True when the HTML looks like the signed-in parent portal home. */
export function looksLikePortalHome(html: string): boolean {
  return (
    /myschoolapp|mySCS|Blackbaud/i.test(html) &&
    (/sign out|log ?out|my students|children/i.test(html) ||
      /app\/parent/i.test(html))
  );
}

/** Parse every `<script type="application/json">` block on a page. */
export function extractJsonScriptBlocks(html: string): unknown[] {
  const blocks: unknown[] = [];
  const re =
    /<script[^>]*type=["']application\/json["'][^>]*>([\s\S]*?)<\/script>/gi;
  for (const match of html.matchAll(re)) {
    try {
      blocks.push(JSON.parse(match[1]));
    } catch {
      // A malformed block is skipped; other blocks still parse.
    }
  }
  return blocks;
}

/**
 * Extract a JSON object assigned to `window.NAME` (or `var NAME`) in a page.
 * Uses balanced-brace scanning so nested objects survive. Returns null when
 * the variable is absent or the JSON is malformed.
 */
export function extractWindowJson(
  html: string,
  variableName: string,
): unknown | null {
  const pattern = new RegExp(
    `(?:window\\.${variableName}|var ${variableName})\\s*=\\s*\\{`,
  );
  const match = pattern.exec(html);
  if (!match) return null;
  const start = match.index + match[0].length - 1;
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < html.length; i += 1) {
    const char = html[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (char === "\\") escaped = true;
      else if (char === '"') inString = false;
      continue;
    }
    if (char === '"') inString = true;
    else if (char === "{") depth += 1;
    else if (char === "}") {
      depth -= 1;
      if (depth === 0) {
        try {
          return JSON.parse(html.slice(start, i + 1));
        } catch {
          return null;
        }
      }
    }
  }
  return null;
}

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
  pulledAtIso: z.string(),
  demo: z.boolean(),
  warnings: z.array(z.string()),
});

export type ValidatedSnapshot = z.infer<typeof dashboardSnapshotSchema>;
