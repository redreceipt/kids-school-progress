"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";

/**
 * The one Refresh button. It does a full refresh every time: the server
 * re-fetches everything from the portal (grades, assignments, attendance,
 * billing, cafeteria) and replaces the cache.
 *
 * It also follows a pull that is already running (first sign-in, stale
 * data): it polls the snapshot endpoint and re-renders the page as soon as
 * new data lands, so nobody has to reload by hand.
 */
export default function RefreshButton({
  pulledAtIso,
  following,
}: {
  /** When the data on screen was pulled; new data has a different value. */
  pulledAtIso: string | null;
  /** True when a pull is already running or about to start. */
  following: boolean;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const followed = useRef(false);

  async function follow() {
    setBusy(true);
    let idlePolls = 0;
    for (let attempt = 0; attempt < 45; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 2000));
      const response = await fetch("/api/dashboard/snapshot").catch(() => null);
      if (!response?.ok) break;
      const data = (await response.json()) as {
        refreshing?: boolean;
        pulledAtIso?: string | null;
      };
      if (data.pulledAtIso && data.pulledAtIso !== pulledAtIso) {
        setBusy(false);
        setMessage(null);
        router.refresh();
        return;
      }
      // Two idle polls with no new data: the pull finished without data.
      idlePolls = data.refreshing ? 0 : idlePolls + 1;
      if (idlePolls >= 2) break;
    }
    setBusy(false);
    setMessage("Couldn't update. Try again, or sign out and back in.");
  }

  useEffect(() => {
    if (following && !followed.current) {
      followed.current = true;
      void follow();
    }
    // Follow once per page load.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [following]);

  async function refresh() {
    setMessage(null);
    const response = await fetch("/api/dashboard/refresh", { method: "POST" }).catch(
      () => null,
    );
    if (!response?.ok) {
      const data = (await response?.json().catch(() => null)) as { message?: string } | null;
      setMessage(data?.message ?? "Couldn't start an update. Try again.");
      return;
    }
    await follow();
  }

  return (
    <>
      {message ? (
        <span className="updated tone-bad" role="status">
          {message}
        </span>
      ) : null}
      <button type="button" className="button-quiet" onClick={refresh} disabled={busy}>
        {busy ? (
          <span className="spinner-label">
            <span className="spinner" aria-hidden="true" />
            Updating…
          </span>
        ) : (
          "Refresh"
        )}
      </button>
    </>
  );
}
