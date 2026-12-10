import { billingSummary } from "@/lib/billing";
import {
  daysUntil,
  formatDate,
  formatDateTime,
  formatMoney,
  formatPercent,
} from "@/lib/format";
import type { Assignment, DashboardSnapshot } from "@/lib/types";
import Section from "./Section";

function missingFirst(a: Assignment, b: Assignment): number {
  if (a.status === "missing" && b.status !== "missing") return -1;
  if (a.status !== "missing" && b.status === "missing") return 1;
  return a.dueDate.localeCompare(b.dueDate);
}

function dueLabel(assignment: Assignment): string {
  const days = daysUntil(assignment.dueDate);
  const when =
    days === null
      ? formatDate(assignment.dueDate)
      : days < 0
        ? `${formatDate(assignment.dueDate)} (${Math.abs(days)}d overdue)`
        : days === 0
          ? `${formatDate(assignment.dueDate)} (today)`
          : `${formatDate(assignment.dueDate)} (in ${days}d)`;
  const points =
    assignment.points === null ? "" : ` · ${assignment.points} pts`;
  const time = assignment.dueTime ? ` · due ${assignment.dueTime}` : "";
  return `${when}${points}${time}`;
}

/**
 * The dashboard body. Section order is deliberate: Grades, Assignments,
 * Attendance, Cafeteria, Teacher Notes, and Billing last, styled exactly
 * like the other sections. No billing appears at the top.
 */
export default function Dashboard({ snapshot }: { snapshot: DashboardSnapshot }) {
  const billing = billingSummary(snapshot);
  const missingCount = snapshot.students.reduce(
    (sum, student) =>
      sum + student.assignments.filter((a) => a.status === "missing").length,
    0,
  );

  return (
    <>
      {snapshot.warnings.length > 0 ? (
        <div className="notice" role="status">
          <strong>Some data could not be loaded on the last refresh:</strong>
          <ul>
            {snapshot.warnings.map((warning) => (
              <li key={warning}>{warning}</li>
            ))}
          </ul>
        </div>
      ) : null}

      <Section
        title="Grades"
        description="Current percent by subject for each child."
      >
        {snapshot.students.map((student) => (
          <div className="student-block" key={student.id}>
            <h3>{student.firstName}</h3>
            <p className="student-meta">{student.gradeLabel}</p>
            {student.grades.length === 0 ? (
              <p>No grades posted yet.</p>
            ) : (
              <ul className="grade-grid">
                {student.grades.map((grade) => (
                  <li key={`${student.id}-${grade.subject}`}>
                    <span className="percent">
                      {formatPercent(grade.percent)}
                    </span>
                    <span className="subject">{grade.subject}</span>
                    <span className="teacher">{grade.teacher}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        ))}
      </Section>

      <Section
        title="Assignments"
        description={
          missingCount > 0
            ? `${missingCount} missing assignment${missingCount === 1 ? "" : "s"} across your kids. Missing work is listed first.`
            : "Upcoming work for each child. Nothing is missing."
        }
      >
        {snapshot.students.map((student) => {
          const sorted = [...student.assignments].sort(missingFirst);
          return (
            <div className="student-block" key={student.id}>
              <h3>{student.firstName}</h3>
              {sorted.length === 0 ? (
                <p>No assignments listed.</p>
              ) : (
                <ul className="assignment-list">
                  {sorted.map((assignment) => (
                    <li key={`${student.id}-${assignment.id}`}>
                      <div>
                        <span className="title">{assignment.title}</span>
                        <div className="detail">
                          {assignment.subject}
                          {assignment.category
                            ? ` · ${assignment.category}`
                            : ""}
                          {" — "}
                          {dueLabel(assignment)}
                        </div>
                      </div>
                      <span
                        className={
                          assignment.status === "missing"
                            ? "badge badge-missing"
                            : assignment.status === "done"
                              ? "badge badge-done"
                              : "badge badge-todo"
                        }
                      >
                        {assignment.status === "missing"
                          ? "Missing"
                          : assignment.status === "done"
                            ? "Done"
                            : assignment.status === "late"
                              ? "Late"
                              : "To do"}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          );
        })}
      </Section>

      <Section
        title="Attendance"
        description="Absences and infractions this term."
      >
        {snapshot.students.map((student) => (
          <div className="student-block" key={student.id}>
            <h3>{student.firstName}</h3>
            <div className="kv">
              <span className="label">Absences</span>
              <span className="value">{student.absences}</span>
            </div>
            <div className="kv">
              <span className="label">Infractions</span>
              <span className="value">{student.infractions}</span>
            </div>
            {student.activities ? (
              <p className="student-meta">{student.activities}</p>
            ) : null}
          </div>
        ))}
      </Section>

      <Section
        title="Cafeteria"
        description="Lunch purchases (Odin) for each child."
      >
        {snapshot.students.map((student) => {
          const total = student.cafeteria.reduce(
            (sum, charge) => sum + charge.amountCents,
            0,
          );
          return (
            <div className="student-block" key={student.id}>
              <h3>{student.firstName}</h3>
              {student.cafeteria.length === 0 ? (
                <p>No cafeteria charges in this window.</p>
              ) : (
                <>
                  <ul className="charge-list">
                    {student.cafeteria.map((charge) => (
                      <li key={`${student.id}-${charge.id}`}>
                        <div>
                          <span className="title">{charge.item}</span>
                          <div className="detail">
                            {formatDate(charge.chargeDate)}
                          </div>
                        </div>
                        <span>{formatMoney(charge.amountCents)}</span>
                      </li>
                    ))}
                  </ul>
                  <div className="kv">
                    <span className="label">Charges shown</span>
                    <span className="value">{formatMoney(total)}</span>
                  </div>
                </>
              )}
            </div>
          );
        })}
      </Section>

      {snapshot.notes.length > 0 ? (
        <Section
          title="Teacher Notes"
          description="Notes teachers sent home through the portal."
        >
          <ul className="note-list">
            {snapshot.notes.map((note) => (
              <li key={`${note.studentId}-${note.id}`}>
                <div>
                  <span className="title">{note.title}</span>
                  <div className="detail">
                    {note.studentFirstName} · {note.author} ·{" "}
                    {formatDate(note.noteDate)}
                  </div>
                  <p>{note.body}</p>
                </div>
              </li>
            ))}
          </ul>
        </Section>
      ) : null}

      <Section
        title="Billing"
        description="What you owe now, what is left for the year, and what you last paid."
      >
        <div className="kv total-row">
          <span className="label">Current bill</span>
          <span className="value">{formatMoney(billing.currentBillCents)}</span>
        </div>
        <div className="kv">
          <span className="label">Due date</span>
          <span className="value">
            {billing.dueDate ? formatDate(billing.dueDate) : "—"}
          </span>
        </div>
        <div className="kv total-row">
          <span className="label">Total remaining</span>
          <span className="value">
            {formatMoney(billing.totalRemainingCents)}
          </span>
        </div>
        <div className="kv">
          <span className="label">Last paid</span>
          <span className="value">
            {billing.lastPaid
              ? `${formatMoney(billing.lastPaid.amountCents)} on ${formatDate(billing.lastPaid.date)}`
              : "No payments on record"}
          </span>
        </div>
        {snapshot.billingParent.upcoming.length > 0 ? (
          <>
            <h3 style={{ marginTop: 16 }}>Upcoming payments</h3>
            <ul className="upcoming-list">
              {snapshot.billingParent.upcoming.map((payment) => (
                <li key={`${payment.date}-${payment.amountCents}`}>
                  <span>{formatDate(payment.date)}</span>
                  <span>{formatMoney(payment.amountCents)}</span>
                </li>
              ))}
            </ul>
          </>
        ) : null}
        <h3 style={{ marginTop: 16 }}>Per student</h3>
        {billing.students.map((row) => (
          <div key={row.studentId}>
            <div className="kv">
              <span className="label">{row.firstName} — plan</span>
              <span className="value">{formatMoney(row.planCents)}</span>
            </div>
            <div className="kv">
              <span className="label">{row.firstName} — incidentals</span>
              <span className="value">{formatMoney(row.incidentalCents)}</span>
            </div>
            <div className="kv">
              <span className="label">{row.firstName} — total due</span>
              <span className="value">{formatMoney(row.totalDueCents)}</span>
            </div>
          </div>
        ))}
      </Section>

      <p className="footer">
        Data last pulled from the school portal{" "}
        {formatDateTime(snapshot.pulledAtIso)}.
      </p>
    </>
  );
}
