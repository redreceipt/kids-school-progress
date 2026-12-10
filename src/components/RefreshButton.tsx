"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

/**
 * The one Refresh button. It does a full refresh every time: the server
 * re-fetches everything from the portal (grades, assignments, attendance,
 * billing, cafeteria) and replaces the cache. There is no separate
 * quick/full choice.
 *
 * Behavior: POST /api/dashboard/refresh, then poll the snapshot endpoint
 * until the background refresh finishes and the page data is new.
 */
export default function RefreshButton({ disabled }: { disabled?: boolean }) {
  const router = useRouter();
  const [state, setState] = useState<"idle" | "refreshing" | "error">("idle");
  const [message, setMessage] = useState<string | null>(null);

  async function refresh() {
    setState("refreshing");
    setMessage(null);
    try {
      const started = await fetch("/api/dashboard/refresh", { method: "POST" });
      const startedJson = (await started.json()) as {
        status?: string;
        message?: string;
      };
      if (!started.ok) {
        setState("error");
        setMessage(startedJson.message ?? "Refresh failed to start.");
        return;
      }
      if (startedJson.status === "already-refreshing") {
        setMessage("A refresh is already running.");
      }
      // Poll until the refresh clears (max ~60s).
      const before = Date.now();
      for (let attempt = 0; attempt < 30; attempt += 1) {
        await new Promise((resolve) => setTimeout(resolve, 2000));
        const snapshotResponse = await fetch("/api/dashboard/snapshot");
        const snapshotJson = (await snapshotResponse.json()) as {
          refreshing?: boolean;
          pulledAtIso?: string | null;
        };
        if (!snapshotJson.refreshing) {
          router.refresh();
          setState("idle");
          setMessage(
            snapshotJson.pulledAtIso
              ? "Refreshed just now."
              : "Refresh finished.",
          );
          return;
        }
        if (Date.now() - before > 60_000) break;
      }
      router.refresh();
      setState("idle");
      setMessage("Refresh is still running in the background.");
    } catch {
      setState("error");
      setMessage("Refresh failed. Your last good data is still shown.");
    }
  }

  return (
    <span>
      <button
        type="button"
        className="button"
        onClick={refresh}
        disabled={disabled || state === "refreshing"}
      >
        {state === "refreshing" ? "Refreshing…" : "Refresh"}
      </button>
      {message ? (
        <span className="meta" role="status" style={{ marginLeft: 8 }}>
          {message}
        </span>
      ) : null}
    </span>
  );
}
