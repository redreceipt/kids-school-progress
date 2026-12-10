/**
 * Cache abstraction: cache-first reads, per-user keys, background
 * revalidation.
 *
 * Three backends implement the same `CacheBackend` interface:
 * - `FileCache` (default): one JSON file per key under `CACHE_DIR`
 *   (default `.data/cache/`). It is the default because Next.js runs
 *   pages and route handlers in separate module realms, so a
 *   process-local Map is NOT shared between a login route that creates a
 *   session and the dashboard page that reads it. Files are shared by
 *   every realm in the same server process, so the default actually
 *   works end to end on one server. Fine for local development and a
 *   single `next start` instance.
 * - `RedisCache` (drop-in): activated by setting `REDIS_URL`. Uses
 *   ioredis and stores the same keys with the same TTLs, so switching
 *   backends changes nothing else in the app. Use this on Vercel or any
 *   multi-instance deployment, where neither files nor process memory
 *   are shared between requests.
 * - `MemoryCache`: a process-local Map with TTLs. Kept for unit tests
 *   and for callers that explicitly pass a backend. Do not rely on it
 *   as the app-wide backend: see the realm note above.
 *
 * ---------------------------------------------------------------------------
 * REDIS SEAM: to change how Redis is wired up, edit only `createRedisCache`
 * below and the `REDIS_URL` handling in `getCache`. Everything else in the
 * app talks to the `CacheBackend` interface and never imports ioredis.
 * ---------------------------------------------------------------------------
 *
 * Key layout (all keys are namespaced and per-user):
 * - `snapshot:{userKey}` — the parent's latest dashboard snapshot (JSON)
 * - `session:{sessionId}` — a signed-in session record (JSON, encrypted
 *   portal cookies inside; see `src/lib/session.ts`)
 * - `refreshing:{userKey}` — short-lived lock flag while a refresh runs,
 *   so two refreshes for the same parent never run at once.
 * - `credentials:{userKey}` — ONLY when the opt-in credential store is
 *   enabled (see `src/lib/credentials.ts`); empty otherwise.
 */
import { createHash } from "node:crypto";
import { mkdir, open, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import type { Redis } from "ioredis";

export interface CacheEntry<T> {
  value: T;
  /** Epoch ms when this entry stops being fresh (stale reads still serve). */
  freshUntilMs: number;
}

export interface CacheBackend {
  get<T>(key: string): Promise<CacheEntry<T> | null>;
  set<T>(key: string, value: T, ttlSeconds: number): Promise<void>;
  del(key: string): Promise<void>;
  /** True when the key exists, regardless of freshness. */
  has(key: string): Promise<boolean>;
  /** Best-effort lock: true when this caller won the lock. */
  acquireLock(key: string, ttlSeconds: number): Promise<boolean>;
  releaseLock(key: string): Promise<void>;
}

const SEPARATOR = "\u0000";

/** In-memory backend: the default. No setup, no external service. */
export class MemoryCache implements CacheBackend {
  private readonly store = new Map<
    string,
    { raw: string; freshUntilMs: number }
  >();

  private readonly locks = new Map<string, number>();

  async get<T>(key: string): Promise<CacheEntry<T> | null> {
    const entry = this.store.get(key);
    if (!entry) return null;
    return { value: JSON.parse(entry.raw) as T, freshUntilMs: entry.freshUntilMs };
  }

  async set<T>(key: string, value: T, ttlSeconds: number): Promise<void> {
    this.store.set(key, {
      raw: JSON.stringify(value),
      freshUntilMs: Date.now() + ttlSeconds * 1000,
    });
  }

  async del(key: string): Promise<void> {
    this.store.delete(key);
  }

  async has(key: string): Promise<boolean> {
    return this.store.has(key);
  }

  async acquireLock(key: string, ttlSeconds: number): Promise<boolean> {
    const now = Date.now();
    const heldUntil = this.locks.get(key);
    if (heldUntil !== undefined && heldUntil > now) return false;
    this.locks.set(key, now + ttlSeconds * 1000);
    return true;
  }

  async releaseLock(key: string): Promise<void> {
    this.locks.delete(key);
  }
}

/** Default cache directory; override with CACHE_DIR. */
export function defaultCacheDir(): string {
  return process.env.CACHE_DIR ?? path.join(process.cwd(), ".data", "cache");
}

/**
 * File-backed backend: the default. One JSON file per key, so every
 * module realm in the server process (pages, route handlers, proxy)
 * reads and writes the same store. Entries are stored as
 * `{ k, v, f }` (key, value, fresh-until epoch ms); stale files keep
 * serving until a refresh replaces them, exactly like the Redis backend.
 * Locks are separate files created atomically (`wx` flag), so two
 * processes racing for the same lock cannot both win.
 *
 * When the directory is not writable (e.g. a read-only serverless
 * filesystem), methods fall back to a process-local memory map and warn
 * once, so the app keeps running degraded instead of crashing. On such
 * a deployment, set `CACHE_DIR` to a writable path (e.g. `/tmp/ksp-cache`
 * on Vercel) or, better, `REDIS_URL` for truly shared caching.
 */
export class FileCache implements CacheBackend {
  private readonly dir: string;
  private readonly memory = new MemoryCache();
  private fsFailed = false;

  constructor(dir?: string) {
    this.dir = dir ?? defaultCacheDir();
  }

  private fileFor(key: string): string {
    const hash = createHash("sha256").update(key).digest("hex");
    return path.join(this.dir, `${hash}.json`);
  }

  private lockFileFor(key: string): string {
    const hash = createHash("sha256").update(`lock:${key}`).digest("hex");
    return path.join(this.dir, `lock-${hash}.json`);
  }

  private noteFsFailure(): void {
    if (this.fsFailed) return;
    this.fsFailed = true;
    console.warn(
      "[cache] file cache directory is not writable; using in-memory fallback for this process. Set CACHE_DIR to a writable path, or REDIS_URL for shared caching.",
    );
  }

  private async ensureDir(): Promise<boolean> {
    try {
      await mkdir(this.dir, { recursive: true });
      return true;
    } catch {
      this.noteFsFailure();
      return false;
    }
  }

  async get<T>(key: string): Promise<CacheEntry<T> | null> {
    try {
      const raw = await readFile(this.fileFor(key), "utf8");
      const parsed = JSON.parse(raw) as { v: T; f: number };
      return { value: parsed.v, freshUntilMs: parsed.f };
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code !== "ENOENT") this.noteFsFailure();
      if (this.fsFailed) return this.memory.get<T>(key);
      return null;
    }
  }

  async set<T>(key: string, value: T, ttlSeconds: number): Promise<void> {
    if (!(await this.ensureDir())) {
      await this.memory.set(key, value, ttlSeconds);
      return;
    }
    const payload = JSON.stringify({
      k: key,
      v: value,
      f: Date.now() + ttlSeconds * 1000,
    });
    const file = this.fileFor(key);
    const tmp = `${file}.tmp-${process.pid}-${Math.random().toString(36).slice(2)}`;
    try {
      await writeFile(tmp, payload, "utf8");
      await rename(tmp, file);
    } catch {
      this.noteFsFailure();
      await rm(tmp, { force: true }).catch(() => undefined);
      await this.memory.set(key, value, ttlSeconds);
    }
  }

  async del(key: string): Promise<void> {
    await rm(this.fileFor(key), { force: true }).catch(() => undefined);
    await this.memory.del(key);
  }

  async has(key: string): Promise<boolean> {
    try {
      await stat(this.fileFor(key));
      return true;
    } catch {
      return this.memory.has(key);
    }
  }

  async acquireLock(key: string, ttlSeconds: number): Promise<boolean> {
    if (!(await this.ensureDir())) {
      return this.memory.acquireLock(key, ttlSeconds);
    }
    const lockFile = this.lockFileFor(key);
    const until = Date.now() + ttlSeconds * 1000;
    try {
      const handle = await open(lockFile, "wx");
      try {
        await handle.writeFile(JSON.stringify({ until }), "utf8");
      } finally {
        await handle.close();
      }
      return true;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") {
        this.noteFsFailure();
        return this.memory.acquireLock(key, ttlSeconds);
      }
      // A lock file exists: take it over only if it has expired.
      try {
        const raw = await readFile(lockFile, "utf8");
        const held = JSON.parse(raw) as { until: number };
        if (held.until <= Date.now()) {
          await rm(lockFile, { force: true });
          return this.acquireLock(key, ttlSeconds);
        }
      } catch {
        // Unreadable lock file: treat it as held rather than breaking it.
      }
      return false;
    }
  }

  async releaseLock(key: string): Promise<void> {
    await rm(this.lockFileFor(key), { force: true }).catch(() => undefined);
    await this.memory.releaseLock(key);
  }
}

/** Redis backend: activated when `REDIS_URL` is set. */
export class RedisCache implements CacheBackend {
  private readonly redis: Redis;
  private readonly prefix: string;

  constructor(redis: Redis, prefix = "ksp") {
    this.redis = redis;
    this.prefix = prefix;
  }

  private namespaced(key: string): string {
    return `${this.prefix}:${key}`;
  }

  async get<T>(key: string): Promise<CacheEntry<T> | null> {
    const raw = await this.redis.get(this.namespaced(key));
    if (raw === null) return null;
    const parsed = JSON.parse(raw) as { v: T; f: number };
    return { value: parsed.v, freshUntilMs: parsed.f };
  }

  async set<T>(key: string, value: T, ttlSeconds: number): Promise<void> {
    const payload = JSON.stringify({
      v: value,
      f: Date.now() + ttlSeconds * 1000,
    });
    // Store for twice the freshness TTL so stale reads can still serve
    // while a background refresh runs.
    await this.redis.set(
      this.namespaced(key),
      payload,
      "EX",
      Math.max(ttlSeconds * 2, 60),
    );
  }

  async del(key: string): Promise<void> {
    await this.redis.del(this.namespaced(key));
  }

  async has(key: string): Promise<boolean> {
    return (await this.redis.exists(this.namespaced(key))) === 1;
  }

  async acquireLock(key: string, ttlSeconds: number): Promise<boolean> {
    // SET NX is the atomic "claim this lock" primitive in Redis.
    const result = await this.redis.set(
      this.namespaced(`lock:${key}`),
      String(Date.now()),
      "EX",
      ttlSeconds,
      "NX",
    );
    return result === "OK";
  }

  async releaseLock(key: string): Promise<void> {
    await this.redis.del(this.namespaced(`lock:${key}`));
  }
}

/** Create the Redis backend. Separated so the wiring stays in one place. */
async function createRedisCache(redisUrl: string): Promise<RedisCache> {
  // Dynamic import: `ioredis` is only loaded when Redis is actually used,
  // so installs without a Redis server never touch the client.
  const { default: Redis } = await import("ioredis");
  const redis = new Redis(redisUrl, {
    maxRetriesPerRequest: 2,
    enableReadyCheck: true,
    // Fail fast on a dead Redis instead of hanging requests.
    connectTimeout: 5000,
  });
  redis.on("error", (error: Error) => {
    // Log and continue: cache misses degrade to live portal fetches.
    console.error("[cache] redis error:", error.message);
  });
  return new RedisCache(redis);
}

let cachedBackend: CacheBackend | null = null;
let cachedBackendKind: "memory" | "file" | "redis" | null = null;

/**
 * The app-wide cache. First call wins for the process lifetime; the choice
 * is driven entirely by `REDIS_URL` (Redis) or else the file backend.
 * `CACHE_DIR` overrides the file backend's directory.
 *
 * Test hook: pass an explicit backend to bypass the singleton.
 */
export async function getCache(
  backendOverride?: CacheBackend,
): Promise<CacheBackend> {
  if (backendOverride) return backendOverride;
  if (cachedBackend) return cachedBackend;
  const redisUrl = process.env.REDIS_URL;
  if (redisUrl) {
    cachedBackend = await createRedisCache(redisUrl);
    cachedBackendKind = "redis";
  } else {
    cachedBackend = new FileCache();
    cachedBackendKind = "file";
  }
  return cachedBackend;
}

export function getCacheKind(): "memory" | "file" | "redis" | null {
  return cachedBackendKind;
}

/** Snapshot cache key for one parent. `userKey` is a hash, never an email. */
export function snapshotKey(userKey: string): string {
  return `snapshot:${userKey}`;
}

export function sessionKey(sessionId: string): string {
  return `session:${sessionId}`;
}

export function refreshingKey(userKey: string): string {
  return `refreshing:${userKey}`;
}

export function credentialsKey(userKey: string): string {
  return `credentials:${userKey}`;
}

export { SEPARATOR };
