/** Display helpers. Dates are ISO `YYYY-MM-DD` in the server's local time. */

export function formatMoney(cents: number): string {
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(cents / 100);
}

export function formatPercent(percent: number | null): string {
  if (percent === null || Number.isNaN(percent)) return "—";
  return `${Math.round(percent * 10) / 10}%`;
}

/** Today's ISO date in local time. */
export function todayIso(now = new Date()): string {
  return now.toLocaleDateString("en-CA");
}

export function daysUntil(isoDate: string, today = todayIso()): number {
  return Math.round((Date.parse(isoDate) - Date.parse(today)) / 86_400_000);
}

/** "Dec 18" */
export function shortDate(isoDate: string): string {
  return new Date(`${isoDate}T00:00:00`).toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

/** "Thu, Dec 10" */
export function weekdayDate(isoDate: string): string {
  return new Date(`${isoDate}T00:00:00`).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" });
}

/** "Today", "Tomorrow", "Yesterday", a weekday within the week, else "Dec 18". */
export function relativeDay(isoDate: string, today = todayIso()): string {
  const days = daysUntil(isoDate, today);
  if (days === 0) return "Today";
  if (days === 1) return "Tomorrow";
  if (days === -1) return "Yesterday";
  if (days > 1 && days < 7) {
    return new Date(`${isoDate}T00:00:00`).toLocaleDateString("en-US", { weekday: "long" });
  }
  return shortDate(isoDate);
}

/** relativeDay for mid-sentence use: "was due today", "due Monday". */
export function relativeDayInline(isoDate: string, today = todayIso()): string {
  const label = relativeDay(isoDate, today);
  return ["Today", "Tomorrow", "Yesterday"].includes(label) ? label.toLowerCase() : label;
}

/** "6:32 PM" today, otherwise "Dec 9, 6:32 PM". */
export function updatedAt(isoTimestamp: string, now = new Date()): string {
  const date = new Date(isoTimestamp);
  const sameDay = todayIso(date) === todayIso(now);
  return date.toLocaleString("en-US", {
    ...(sameDay ? {} : { month: "short", day: "numeric" }),
    hour: "numeric",
    minute: "2-digit",
  });
}

/** "good" ≥ 90, "ok" ≥ 80, "low" ≥ 70, else "bad". */
export function gradeTone(percent: number | null): "good" | "ok" | "low" | "bad" {
  if (percent === null) return "ok";
  if (percent >= 90) return "good";
  if (percent >= 80) return "ok";
  if (percent >= 70) return "low";
  return "bad";
}
