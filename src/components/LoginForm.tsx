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
      if (response.status === 202 && data.status === "needs-verification") {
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
      if (response.status === 202 && data.status === "needs-verification") {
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
      <form className="form" onSubmit={verify}>
        <p>
          <strong>Check your email.</strong>{" "}
          {challengeMessage ?? "Blackbaud emailed you a 6-digit code."}
        </p>
        <label>
          Verification code
          <input
            type="text"
            inputMode="numeric"
            autoComplete="one-time-code"
            value={code}
            onChange={(event) => setCode(event.target.value)}
            required
          />
          <span className="hint">Enter the 6-digit code from the email.</span>
        </label>
        {error ? (
          <p className="notice notice-error" role="alert">
            {error}
          </p>
        ) : null}
        <div>
          <button type="submit" className="button" disabled={busy}>
            {busy ? "Finishing sign-in…" : "Verify and continue"}
          </button>{" "}
          <button
            type="button"
            className="button button-secondary"
            disabled={busy}
            onClick={() => setStep("login")}
          >
            Back to sign-in
          </button>
        </div>
      </form>
    );
  }

  return (
    <form className="form" onSubmit={signIn}>
      <label>
        mySCS email
        <input
          type="email"
          autoComplete="username"
          value={email}
          onChange={(event) => setEmail(event.target.value)}
          required
        />
        <span className="hint">
          The email you use to sign in to the mySCS parent portal.
        </span>
      </label>
      <label>
        mySCS password
        <input
          type="password"
          autoComplete="current-password"
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          required
        />
        <span className="hint">
          Used once to sign in to the school portal. It is not stored.
        </span>
      </label>
      {error ? (
        <p className="notice notice-error" role="alert">
          {error}
        </p>
      ) : null}
      <div>
        <button type="submit" className="button" disabled={busy}>
          {busy ? "Signing in…" : "Sign in"}
        </button>
      </div>
      {busy ? (
        <p className="hint" role="status">
          Signing in to the school portal. This can take up to a minute.
        </p>
      ) : null}
      <p className="hint">
        No Sign in with Apple here: the mySCS portal sign-in does not offer
        it. Blackbaud may email you a 6-digit code to confirm it&apos;s you;
        you&apos;ll enter it on the next step.
      </p>
    </form>
  );
}
