import type { Metadata } from "next";
import LoginForm from "@/components/LoginForm";
import Logo from "@/components/Logo";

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
        <Logo size={48} />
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
