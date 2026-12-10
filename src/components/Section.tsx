import type { ReactNode } from "react";

/**
 * The one section style every dashboard area shares, including Billing.
 * Keep sections visually identical on purpose: the same border, padding,
 * heading size, and description treatment.
 */
export default function Section({
  title,
  description,
  children,
}: {
  title: string;
  description?: string;
  children: ReactNode;
}) {
  return (
    <section className="section" aria-label={title}>
      <h2>{title}</h2>
      {description ? <p className="section-desc">{description}</p> : null}
      {children}
    </section>
  );
}
