import { billingSummary } from "@/lib/billing";
import {
  daysUntil,
  formatMoney,
  formatPercent,
  gradeTone,
  relativeDay,
  relativeDayInline,
  shortDate,
  todayIso,
} from "@/lib/format";
import type { Assignment, DashboardSnapshot, Student } from "@/lib/types";
import KidTabs from "./KidTabs";

const LOW_PERCENT = 80;
const SCHEDULE_CHANGE = /late start|early (release|dismissal)|no school|closed|holiday|break|delay/i;

interface AttentionItem {
  key: string;
  who: string | null;
  text: string;
  detail: string;
  tone: "bad" | "low" | "info";
}

/** What a parent should act on, across all kids. */
function attentionItems(snapshot: DashboardSnapshot, today: string): AttentionItem[] {
  const items: AttentionItem[] = [];
  for (const student of snapshot.students) {
    for (const work of student.assignments) {
      if (work.status === "missing" || work.status === "late") {
        items.push({
          key: `w-${student.id}-${work.id}`,
          who: student.firstName,
          text: `${work.status === "missing" ? "Missing" : "Late"}: ${work.title}`,
          detail: `${work.subject} · was due ${relativeDayInline(work.dueDate, today)}`,
          tone: "bad",
        });
      }
    }
    for (const score of student.recentScores ?? []) {
      if (score.percent !== null && score.percent < LOW_PERCENT && daysUntil(score.date, today) >= -7) {
        items.push({
          key: `s-${student.id}-${score.id}`,
          who: student.firstName,
          text: `${score.title}: ${score.points}/${score.maxPoints} (${formatPercent(score.percent)})`,
          detail: `${score.subject} · ${shortDate(score.date)}`,
          tone: "low",
        });
      }
    }
    for (const grade of student.grades) {
      if (grade.percent !== null && grade.percent < LOW_PERCENT) {
        items.push({
          key: `g-${student.id}-${grade.subject}`,
          who: student.firstName,
          text: `${grade.subject} is at ${formatPercent(grade.percent)}`,
          detail: grade.teacher ? `Class grade · ${grade.teacher}` : "Class grade",
          tone: "low",
        });
      }
    }
  }
  for (const note of snapshot.notes) {
    if (daysUntil(note.noteDate, today) >= -7) {
      items.push({
        key: `n-${note.id}`,
        who: note.studentFirstName,
        text: note.title,
        detail: `Note from ${note.author}`,
        tone: "info",
      });
    }
  }
  for (const event of snapshot.events ?? []) {
    if (SCHEDULE_CHANGE.test(event.title) && daysUntil(event.date, today) <= 3) {
      items.push({
        key: `e-${event.id}`,
        who: null,
        text: event.title,
        detail: [relativeDay(event.date, today), event.time].filter(Boolean).join(" · "),
        tone: "info",
      });
    }
  }
  const next = snapshot.billingParent.upcoming.find((payment) => payment.date >= today);
  if (next && daysUntil(next.date, today) <= 7) {
    items.push({
      key: "bill",
      who: null,
      text: `${formatMoney(next.amountCents)} payment due ${relativeDayInline(next.date, today)}`,
      detail: shortDate(next.date),
      tone: "info",
    });
  }
  return items;
}

function dueGroups(assignments: Assignment[], today: string): { label: string; items: Assignment[]; overdue: boolean }[] {
  const open = assignments
    .filter((work) => work.status !== "done")
    .sort((a, b) => a.dueDate.localeCompare(b.dueDate));
  const overdue = open.filter((work) => work.status === "missing" || work.status === "late" || work.dueDate < today);
  const groups: { label: string; items: Assignment[]; overdue: boolean }[] = [];
  if (overdue.length > 0) groups.push({ label: "Overdue", items: overdue, overdue: true });
  for (const work of open) {
    if (overdue.includes(work) || daysUntil(work.dueDate, today) > 14) continue;
    const label = relativeDay(work.dueDate, today);
    const group = groups.find((g) => g.label === label);
    if (group) group.items.push(work);
    else groups.push({ label, items: [work], overdue: false });
  }
  return groups;
}

function KidPanel({ student, snapshot, today }: { student: Student; snapshot: DashboardSnapshot; today: string }) {
  const groups = dueGroups(student.assignments, today);
  const scores = (student.recentScores ?? []).slice(0, 8);
  const notes = snapshot.notes.filter((note) => note.studentId === student.id).slice(0, 5);
  const lunchCents = student.cafeteria.reduce((sum, charge) => sum + charge.amountCents, 0);
  const facts = [
    student.gradeLabel,
    `${student.absences} ${student.absences === 1 ? "absence" : "absences"}`,
    student.infractions > 0 ? `${student.infractions} ${student.infractions === 1 ? "infraction" : "infractions"}` : null,
    student.cafeteria.length > 0 ? `${formatMoney(lunchCents)} lunch, last 30 days` : null,
  ].filter(Boolean);

  return (
    <div className="kid">
      <p className="kid-facts">{facts.join(" · ")}</p>
      <div className="kid-grid">
        <section className="card" aria-label="Due">
          <h2>Due</h2>
          {groups.length === 0 ? (
            <p className="empty">Nothing due in the next two weeks.</p>
          ) : (
            groups.map((group) => (
              <div key={group.label} className="group">
                <h3 className={group.overdue ? "tone-bad" : undefined}>{group.label}</h3>
                <ul className="rows">
                  {group.items.map((work) => (
                    <li key={work.id}>
                      <div>
                        <span className="row-title">{work.title}</span>
                        <span className="row-detail">
                          {work.subject}
                          {group.overdue ? ` · due ${shortDate(work.dueDate)}` : ""}
                          {work.points ? ` · ${work.points} pts` : ""}
                        </span>
                      </div>
                      {work.status === "missing" ? <span className="tag tag-bad">Missing</span> : null}
                      {work.status === "late" ? <span className="tag tag-bad">Late</span> : null}
                      {work.status === "todo" && work.category === "Assessments" ? <span className="tag">Test</span> : null}
                    </li>
                  ))}
                </ul>
              </div>
            ))
          )}
        </section>

        <div className="stack">
          <section className="card" aria-label="Grades">
            <h2>Grades</h2>
            {student.grades.length === 0 ? (
              <p className="empty">No grades posted yet.</p>
            ) : (
              <ul className="rows">
                {student.grades.map((grade) => (
                  <li key={grade.subject}>
                    <div>
                      <span className="row-title">{grade.subject}</span>
                      <span className="row-detail">{grade.teacher}</span>
                    </div>
                    <span className={`percent tone-${gradeTone(grade.percent)}`}>{formatPercent(grade.percent)}</span>
                  </li>
                ))}
              </ul>
            )}
          </section>

          {scores.length > 0 ? (
            <section className="card" aria-label="Recent scores">
              <h2>Recent scores</h2>
              <ul className="rows">
                {scores.map((score) => (
                  <li key={score.id}>
                    <div>
                      <span className="row-title">{score.title}</span>
                      <span className="row-detail">
                        {score.subject} · {shortDate(score.date)}
                      </span>
                    </div>
                    <span className={`percent tone-${score.missing ? "bad" : gradeTone(score.percent)}`}>
                      {score.missing ? "Missing" : `${score.points}/${score.maxPoints}`}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}

          {notes.length > 0 ? (
            <section className="card" aria-label="Notes">
              <h2>Notes</h2>
              <ul className="rows">
                {notes.map((note) => (
                  <li key={note.id}>
                    <div>
                      <span className="row-title">{note.title}</span>
                      <span className="row-detail">
                        {note.author} · {shortDate(note.noteDate)}
                      </span>
                      <p className="note-body">{note.body}</p>
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
        </div>
      </div>
    </div>
  );
}

function ThisWeek({ snapshot, today }: { snapshot: DashboardSnapshot; today: string }) {
  const events = snapshot.events ?? [];
  if (events.length === 0) return null;
  const days = [...new Set(events.map((event) => event.date))];
  return (
    <section className="card" aria-label="This week">
      <h2>This week</h2>
      {days.map((date) => (
        <div key={date} className="group">
          <h3>{relativeDay(date, today)}</h3>
          <ul className="rows">
            {events
              .filter((event) => event.date === date)
              .map((event) => (
                <li key={event.id} className={event.cancelled ? "cancelled" : undefined}>
                  <div>
                    <span className="row-title">{event.title}</span>
                    <span className="row-detail">
                      {[event.time ?? "All day", event.game, event.location].filter(Boolean).join(" · ")}
                    </span>
                  </div>
                  <span className="event-tags">
                    {event.cancelled ? <span className="tag tag-bad">Canceled</span> : null}
                    {event.kids.map((kid) => (
                      <span key={kid} className="who">
                        {kid}
                      </span>
                    ))}
                  </span>
                </li>
              ))}
          </ul>
        </div>
      ))}
    </section>
  );
}

function Billing({ snapshot, today }: { snapshot: DashboardSnapshot; today: string }) {
  const billing = billingSummary(snapshot);
  const upcoming = snapshot.billingParent.upcoming.filter((payment) => payment.date >= today);
  const next = upcoming[0];
  return (
    <section className="card billing" aria-label="Billing">
      <h2>Billing</h2>
      <div className="figures">
        <div>
          <span className="figure-label">Due now</span>
          <span className="figure">{formatMoney(billing.currentBillCents)}</span>
          {billing.dueDate ? <span className="figure-detail">by {shortDate(billing.dueDate)}</span> : null}
        </div>
        {next ? (
          <div>
            <span className="figure-label">Next payment</span>
            <span className="figure">{formatMoney(next.amountCents)}</span>
            <span className="figure-detail">{relativeDay(next.date, today)}</span>
          </div>
        ) : null}
        <div>
          <span className="figure-label">Left this year</span>
          <span className="figure">{formatMoney(billing.totalRemainingCents)}</span>
          {billing.lastPaid ? (
            <span className="figure-detail">
              Paid {formatMoney(billing.lastPaid.amountCents)} on {shortDate(billing.lastPaid.date)}
            </span>
          ) : null}
        </div>
      </div>
      {upcoming.length > 0 ? (
        <details>
          <summary>Payment schedule</summary>
          <ul className="rows">
            {upcoming.map((payment) => (
              <li key={payment.date}>
                <span>{shortDate(payment.date)}</span>
                <span className="amount">{formatMoney(payment.amountCents)}</span>
              </li>
            ))}
          </ul>
        </details>
      ) : null}
      <details>
        <summary>By child</summary>
        <ul className="rows">
          {billing.students.map((row) => (
            <li key={row.studentId}>
              <div>
                <span className="row-title">{row.firstName}</span>
                <span className="row-detail">
                  Tuition {formatMoney(row.planCents)} · Extras {formatMoney(row.incidentalCents)}
                </span>
              </div>
              <span className="amount">{formatMoney(row.totalDueCents)}</span>
            </li>
          ))}
        </ul>
      </details>
    </section>
  );
}

export default function Dashboard({ snapshot }: { snapshot: DashboardSnapshot }) {
  const today = todayIso();
  const attention = attentionItems(snapshot, today);
  const panels = snapshot.students.map((student) => (
    <KidPanel key={student.id} student={student} snapshot={snapshot} today={today} />
  ));

  return (
    <>
      {snapshot.warnings.length > 0 ? (
        <p className="notice" role="status">
          Some data didn&apos;t load on the last refresh: {snapshot.warnings.join(" ")}
        </p>
      ) : null}

      <section className={`card attention${attention.length === 0 ? " attention-clear" : ""}`} aria-label="Needs attention">
        {attention.length === 0 ? (
          <h2>All caught up</h2>
        ) : (
          <>
            <h2>Needs attention</h2>
            <ul className="rows">
              {attention.map((item) => (
                <li key={item.key} className={`tone-row-${item.tone}`}>
                  <div>
                    <span className="row-title">
                      {item.who ? <span className="who">{item.who}</span> : null}
                      {item.text}
                    </span>
                    <span className="row-detail">{item.detail}</span>
                  </div>
                </li>
              ))}
            </ul>
          </>
        )}
      </section>

      <ThisWeek snapshot={snapshot} today={today} />

      {snapshot.students.length > 1 ? (
        <KidTabs
          tabs={snapshot.students.map((student) => ({
            id: student.id,
            label: student.firstName,
            alert: student.assignments.filter((work) => work.status === "missing" || work.status === "late").length,
          }))}
        >
          {panels}
        </KidTabs>
      ) : (
        panels
      )}

      <Billing snapshot={snapshot} today={today} />
    </>
  );
}
