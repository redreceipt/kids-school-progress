import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = {
  title: "Kids School Progress — mySCS Parent Dashboard",
  description:
    "One at-a-glance dashboard for parents at Blackbaud mySchoolApp schools: grades, assignments, missing work, attendance, cafeteria charges, and billing for all your kids.",
  alternates: { canonical: "/" },
};

/**
 * Public landing page. This and /login are the only indexable pages;
 * the dashboard itself is no-index (see src/app/dashboard/page.tsx).
 */
export default function Home() {
  const demoEnabled = process.env.DEMO_MODE !== "false";
  return (
    <div className="container">
      <header className="site-header">
        <div>
          <h1>Kids School Progress</h1>
          <p>Your kids&apos; school day, at a glance.</p>
        </div>
        <Link className="button" href="/login">
          Sign in
        </Link>
      </header>

      <main>
        <section className="section" aria-label="What this is">
          <h2>What this is</h2>
          <p>
            Kids School Progress is a parent dashboard for schools that use
            Blackbaud mySchoolApp (mySCS). Sign in with the same email and
            password you use on the school portal, and see all your kids in
            one place:
          </p>
          <ul>
            <li>Grades by subject, with the teacher for each one</li>
            <li>Assignments, with missing work listed first</li>
            <li>Attendance: absences and infractions</li>
            <li>Cafeteria charges</li>
            <li>
              Billing: current bill, total remaining for the year, and what
              you last paid
            </li>
          </ul>
          <p>
            It works for any parent at a mySCS school. Your login only ever
            shows your own kids, and your password is used once to sign in
            to the portal, then discarded. Nothing about your family is
            shared with other parents.
          </p>
        </section>

        <section className="section" aria-label="How it works">
          <h2>How it works</h2>
          <ol>
            <li>Sign in with your mySCS parent email and password.</li>
            <li>
              The app opens a session with the school portal and pulls your
              kids&apos; data.
            </li>
            <li>
              Hit Refresh any time for a fresh pull. The dashboard shows
              your last good data while a refresh runs in the background.
            </li>
          </ol>
          <p>
            If the portal asks for a verification code, you will be prompted
            for it. There is no Sign in with Apple: the mySCS portal
            sign-in does not offer it.
          </p>
        </section>

        <section className="section" aria-label="Try it">
          <h2>Try it</h2>
          <p>
            <Link className="button" href="/login">
              Sign in with mySCS
            </Link>
          </p>
          {demoEnabled ? (
            <p style={{ marginTop: 12 }}>
              Just looking?{" "}
              <Link href="/api/auth/demo">View the demo</Link> with clearly
              fake sample data. No sign-in needed.
            </p>
          ) : null}
        </section>
      </main>

      <footer className="footer">
        <p>
          Kids School Progress is an independent parent project. It is not
          affiliated with, endorsed by, or supported by Blackbaud or your
          school. Your school portal credentials stay between you and the
          portal; see the README for the full security notes.
        </p>
      </footer>
    </div>
  );
}
