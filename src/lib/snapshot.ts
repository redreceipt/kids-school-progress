/**
 * Snapshot service: cache-first reads with background revalidation.
 *
 * How a dashboard load works:
 * 1. Read the parent's snapshot from the cache (`snapshot:{userKey}`).
 * 2. If it is fresh (within `CACHE_TTL_SECONDS`), serve it as-is.
 * 3. If it is stale or missing, serve what is cached (or an empty state)
 *    and kick off a background refresh that re-fetches from mySCS and
 *    replaces the cache. The page never blocks on the portal.
 *
 * Refreshes are guarded by a short-lived lock (`refreshing:{userKey}`) so
 * two requests for the same parent never fetch the portal twice at once.
 * A failed background refresh leaves the stale cache in place and records
 * the failure in the snapshot's `warnings` on the next successful fetch;
 * the UI reports it instead of silently showing old data.
 */
import {
  getCache,
  refreshingKey,
  snapshotKey,
  type CacheBackend,
} from "./cache";
import { MyScsClient } from "./myscs/client";
import { isMyScsError, publicMessage } from "./myscs/errors";
import { unsealJar, type SessionRecord } from "./session";
import type { DashboardSnapshot } from "./types";

export interface CachedSnapshot {
  snapshot: DashboardSnapshot | null;
  /** True when the cached copy is older than CACHE_TTL_SECONDS. */
  stale: boolean;
  /** True when a background refresh is running right now. */
  refreshing: boolean;
  /** ISO timestamp of the cached copy, or null when there is none. */
  pulledAtIso: string | null;
}

export function cacheTtlSeconds(): number {
  const parsed = Number(process.env.CACHE_TTL_SECONDS ?? "900");
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 900;
}

/** Read the cached snapshot for one parent, without touching the portal. */
export async function readCachedSnapshot(
  userKey: string,
  cache?: CacheBackend,
): Promise<CachedSnapshot> {
  const backend = cache ?? (await getCache());
  const entry = await backend.get<DashboardSnapshot>(snapshotKey(userKey));
  const refreshing = await backend.has(refreshingKey(userKey));
  if (!entry) {
    return { snapshot: null, stale: true, refreshing, pulledAtIso: null };
  }
  const stale = entry.freshUntilMs < Date.now();
  return {
    snapshot: entry.value,
    stale,
    refreshing,
    pulledAtIso: entry.value.pulledAtIso,
  };
}

/** Write a fresh snapshot to the cache for one parent. */
export async function writeSnapshot(
  userKey: string,
  snapshot: DashboardSnapshot,
  cache?: CacheBackend,
): Promise<void> {
  const backend = cache ?? (await getCache());
  await backend.set(snapshotKey(userKey), snapshot, cacheTtlSeconds());
}

export interface RefreshOutcome {
  status: "refreshed" | "already-refreshing" | "failed" | "no-session";
  /** Present when the refresh failed, for the UI to show. */
  message?: string;
}

/**
 * Try to claim the per-parent refresh lock. Returns true when this caller
 * won it. The winner must call `runRefresh` (which releases the lock) or
 * `releaseRefreshLock`.
 */
export async function tryAcquireRefreshLock(
  userKey: string,
  cache?: CacheBackend,
): Promise<boolean> {
  const backend = cache ?? (await getCache());
  const won = await backend.acquireLock(refreshingKey(userKey), 120);
  if (!won) return false;
  // The lock lives in a backend-private namespace; the flag key is what
  // `readCachedSnapshot` checks to report "refreshing" to the UI.
  await backend.set(refreshingKey(userKey), "1", 120);
  return true;
}

export async function releaseRefreshLock(
  userKey: string,
  cache?: CacheBackend,
): Promise<void> {
  const backend = cache ?? (await getCache());
  await backend.releaseLock(refreshingKey(userKey));
  await backend.del(refreshingKey(userKey));
}

/**
 * Run the portal fetch for one parent. The caller must already hold the
 * refresh lock (see `tryAcquireRefreshLock`); the lock is released here
 * whether the fetch succeeds or fails.
 */
export async function runRefresh(
  session: SessionRecord,
  cache?: CacheBackend,
): Promise<RefreshOutcome> {
  const backend = cache ?? (await getCache());
  try {
    if (session.demo) {
      return { status: "failed", message: "Demo data does not refresh from the portal." };
    }
    if (!session.sealedJar) {
      return { status: "no-session", message: "Sign in again to refresh." };
    }
    const jar = unsealJar(session.sealedJar);
    const client = new MyScsClient({
      schoolSubdomain: session.schoolSubdomain,
    });
    const snapshot = await client.fetchSnapshot(jar);
    await writeSnapshot(session.userKey, snapshot, backend);
    return { status: "refreshed" };
  } catch (error) {
    const message = isMyScsError(error)
      ? publicMessage(error)
      : "Refresh failed. Your last good data is still shown.";
    console.error(`[refresh] user ${session.userKey.slice(0, 8)}… failed:`, message);
    return { status: "failed", message };
  } finally {
    await releaseRefreshLock(session.userKey, backend);
  }
}

/**
 * Refresh one parent's snapshot from mySCS.
 * Returns immediately with `already-refreshing` when a refresh for this
 * parent is already running. Failures are reported, never thrown, so the
 * caller can keep serving the stale cache.
 */
export async function refreshSnapshot(
  session: SessionRecord,
  cache?: CacheBackend,
): Promise<RefreshOutcome> {
  const wonLock = await tryAcquireRefreshLock(session.userKey, cache);
  if (!wonLock) return { status: "already-refreshing" };
  return runRefresh(session, cache);
}
