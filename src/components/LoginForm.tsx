"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

/**
 * Sign-in form. Posts the parent's mySCS email/password to
 * /api/auth/login. The password is used once to establish the portal
 * session and is never stored (unless the deployment opted into the
 * credential vault — see docs/SECURITY.md).
 *
 * If the portal asks for a verification code, the form switches to the
 * code step and posts to /api/auth/verify.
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
      if (!response.ok) {
        setError(data.message ?? "That code was not accepted.");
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
          <strong>Verification code required.</strong>{" "}
          {challengeMessage ?? "The school portal sent you a code."}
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
          <span className="hint">
            Enter the code the school portal sent you, then continue.
          </span>
        </label>
        {error ? (
          <p className="notice notice-error" role="alert">
            {error}
          </p>
        ) : null}
        <div>
          <button type="submit" className="button" disabled={busy}>
            {busy ? "Checking…" : "Verify and continue"}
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
      <p className="hint">
        No Sign in with Apple here: the mySCS portal sign-in does not offer
        it. If the portal asks for a verification code, you will be prompted
        for it on the next step.
      </p>
    </form>
  );
}
