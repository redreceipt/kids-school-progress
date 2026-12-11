"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

/**
 * Sign-in form. Posts the parent's mySCS email/password to
 * /api/auth/login. The password is used once to establish the portal
 * session and is never stored (unless the deployment opted into the
 * credential vault — see docs/SECURITY.md).
 *
 * If Blackbaud emails a confirmation code, the form switches to the code
 * step and posts to /api/auth/verify.
 */
export default function LoginForm() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [step, setStep] = useState<"login" | "verify">("login");
  const [challengeMessage, setChallengeMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function signIn(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const response = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password }),
      });
      const data = (await response.json()) as {
        status?: string;
        message?: string;
      };
      if (data.status === "needs-verification") {
        setChallengeMessage(data.message ?? "Enter the verification code.");
        setStep("verify");
        return;
      }
      if (!response.ok) {
        setError(data.message ?? "Sign-in failed.");
        return;
      }
      router.push("/dashboard");
      router.refresh();
    } catch {
      setError("Could not reach the server. Try again.");
    } finally {
      setBusy(false);
    }
  }

  async function verify(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const response = await fetch("/api/auth/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code }),
      });
      const data = (await response.json()) as {
        status?: string;
        message?: string;
      };
      if (data.status === "needs-verification") {
        setChallengeMessage(data.message ?? null);
        setCode("");
        return;
      }
      if (!response.ok) {
        // The sign-in is over; start again from the email and password.
        setStep("login");
        setCode("");
        setError(data.message ?? "That code was not accepted. Please sign in again.");
        return;
      }
      router.push("/dashboard");
      router.refresh();
    } catch {
      setError("Could not reach the server. Try again.");
    } finally {
      setBusy(false);
    }
  }

  if (step === "verify") {
    return (
      <form className="auth-form" onSubmit={verify}>
        <div className="auth-step">
          <h2>Check your email</h2>
          <p>{challengeMessage ?? "Blackbaud emailed you a 6-digit code."}</p>
        </div>
        <input
          className="code-input"
          aria-label="Verification code"
          inputMode="numeric"
          autoComplete="one-time-code"
          maxLength={6}
          placeholder="000000"
          autoFocus
          value={code}
          onChange={(event) => setCode(event.target.value.replace(/\D/g, ""))}
          required
        />
        {error ? (
          <p className="auth-error" role="alert">
            {error}
          </p>
        ) : null}
        <button type="submit" className="button button-block" disabled={busy || code.length < 6}>
          {busy ? <Spinner label="Verifying…" /> : "Continue"}
        </button>
        <button
          type="button"
          className="link-button"
          disabled={busy}
          onClick={() => {
            setStep("login");
            setCode("");
            setError(null);
          }}
        >
          Start over
        </button>
      </form>
    );
  }

  return (
    <form className="auth-form" onSubmit={signIn}>
      <label className="field">
        mySCS email
        <input
          type="email"
          autoComplete="username"
          autoFocus
          value={email}
          onChange={(event) => setEmail(event.target.value)}
          required
        />
      </label>
      <label className="field">
        Password
        <input
          type="password"
          autoComplete="current-password"
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          required
        />
      </label>
      {error ? (
        <p className="auth-error" role="alert">
          {error}
        </p>
      ) : null}
      <button type="submit" className="button button-block" disabled={busy}>
        {busy ? <Spinner label="Signing in…" /> : "Sign in"}
      </button>
    </form>
  );
}

function Spinner({ label }: { label: string }) {
  return (
    <span className="spinner-label" role="status">
      <span className="spinner" aria-hidden="true" />
      {label}
    </span>
  );
}
