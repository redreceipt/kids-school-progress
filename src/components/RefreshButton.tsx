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
    setMessage(
      "Could not pull new data from the school portal. Try Refresh, or sign out and sign in again.",
    );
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
      setMessage(data?.message ?? "Refresh failed to start. Your last good data is still shown.");
      return;
    }
    await follow();
  }

  return (
    <span>
      <button type="button" className="button" onClick={refresh} disabled={busy}>
        {busy ? "Refreshing…" : "Refresh"}
      </button>
      {message ? (
        <span className="meta" role="status" style={{ marginLeft: 8 }}>
          {message}
        </span>
      ) : null}
    </span>
  );
}
