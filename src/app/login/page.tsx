import type { Metadata } from "next";
import Link from "next/link";
import LoginForm from "@/components/LoginForm";

export const metadata: Metadata = {
  title: "Sign in",
  description:
    "Sign in to Kids School Progress with your mySCS parent email and password to see your kids' grades, assignments, attendance, cafeteria charges, and billing.",
  alternates: { canonical: "/login" },
  robots: { index: true, follow: true },
};

/** Public sign-in page. The dashboard itself is no-index. */
export default function LoginPage() {
  const demoEnabled = process.env.DEMO_MODE !== "false";
  return (
    <div className="container">
      <header className="site-header">
        <div>
          <h1>Sign in</h1>
          <p>Use your mySCS parent account.</p>
        </div>
        <Link className="nav-link" href="/">
          Back home
        </Link>
      </header>
      <main>
        <section className="section" aria-label="Sign in">
          <LoginForm />
        </section>
        {demoEnabled ? (
          <p>
            Just looking?{" "}
            <Link href="/api/auth/demo">View the demo</Link> with clearly
            fake sample data.
          </p>
        ) : null}
      </main>
    </div>
  );
}
