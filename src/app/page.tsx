import type { Metadata } from "next";
import LoginForm from "@/components/LoginForm";

export const metadata: Metadata = {
  title: { absolute: "Kids School Progress" },
  description:
    "Grades, assignments, attendance, cafeteria charges, and billing for all your kids, in one place. Sign in with your mySCS parent account.",
  alternates: { canonical: "/" },
};

/** Sign-in is the landing page. The dashboard itself is no-index. */
export default function Home() {
  const demoEnabled = process.env.DEMO_MODE !== "false";
  return (
    <main className="auth">
      <div className="auth-brand">
        <svg viewBox="0 0 64 64" width="48" height="48" aria-hidden="true">
          <rect width="64" height="64" rx="14" fill="#1d4ed8" />
          <path d="M32 14 L54 24 L32 34 L10 24 Z" fill="#ffffff" />
          <path d="M20 29 v10 c0 4 5 8 12 8 s12 -4 12 -8 v-10 l-12 6 Z" fill="#bfdbfe" />
          <rect x="50" y="26" width="3" height="16" rx="1.5" fill="#ffffff" />
        </svg>
        <h1>Kids School Progress</h1>
      </div>
      <div className="auth-card">
        <LoginForm />
      </div>
      {demoEnabled ? (
        <a className="auth-demo" href="/api/auth/demo">
          View demo
        </a>
      ) : null}
    </main>
  );
}
