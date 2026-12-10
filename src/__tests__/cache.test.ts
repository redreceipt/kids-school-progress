import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
  FileCache,
  MemoryCache,
  RedisCache,
  getCache,
  snapshotKey,
} from "@/lib/cache";
import { readCachedSnapshot, writeSnapshot } from "@/lib/snapshot";
import { sampleSnapshot } from "@/lib/fixtures";

async function tempDir(): Promise<string> {
  return mkdtemp(path.join(tmpdir(), "ksp-cache-test-"));
}

describe("MemoryCache", () => {
  it("stores and returns values", async () => {
    const cache = new MemoryCache();
    await cache.set("k", { a: 1 }, 60);
    const entry = await cache.get<{ a: number }>("k");
    expect(entry?.value).toEqual({ a: 1 });
    expect(entry?.freshUntilMs).toBeGreaterThan(Date.now());
  });

  it("reports missing keys as null", async () => {
    const cache = new MemoryCache();
    expect(await cache.get("nope")).toBeNull();
    expect(await cache.has("nope")).toBe(false);
  });

  it("marks entries stale after their TTL", async () => {
    const cache = new MemoryCache();
    await cache.set("k", "v", 1);
    expect((await cache.get("k"))?.freshUntilMs).toBeGreaterThan(Date.now());
    // A TTL of 0 means "fresh until now", i.e. already stale on next read.
    await cache.set("k2", "v", 0);
    const entry = await cache.get("k2");
    expect(entry?.freshUntilMs).toBeLessThanOrEqual(Date.now());
  });

  it("deletes keys", async () => {
    const cache = new MemoryCache();
    await cache.set("k", "v", 60);
    await cache.del("k");
    expect(await cache.get("k")).toBeNull();
  });

  it("grants a lock once, then refuses it until released", async () => {
    const cache = new MemoryCache();
    expect(await cache.acquireLock("refresh", 60)).toBe(true);
    expect(await cache.acquireLock("refresh", 60)).toBe(false);
    await cache.releaseLock("refresh");
    expect(await cache.acquireLock("refresh", 60)).toBe(true);
  });

  it("expires locks after their TTL", async () => {
    const cache = new MemoryCache();
    expect(await cache.acquireLock("refresh", 0)).toBe(true);
    // TTL 0: the lock is already expired, so it can be won again.
    expect(await cache.acquireLock("refresh", 60)).toBe(true);
  });
});

describe("cache key namespacing", () => {
  it("keeps per-user snapshots separate", async () => {
    const cache = new MemoryCache();
    const one = sampleSnapshot();
    const two = { ...sampleSnapshot(), demo: false };
    await cache.set(snapshotKey("user-a"), one, 60);
    await cache.set(snapshotKey("user-b"), two, 60);
    expect((await cache.get(snapshotKey("user-a")))?.value).toEqual(one);
    expect((await cache.get(snapshotKey("user-b")))?.value).toEqual(two);
  });
});

describe("readCachedSnapshot / writeSnapshot", () => {
  it("round-trips a snapshot and reports it fresh", async () => {
    const cache = new MemoryCache();
    const snapshot = sampleSnapshot();
    await writeSnapshot("user-a", snapshot, cache);
    const read = await readCachedSnapshot("user-a", cache);
    expect(read.snapshot?.students).toHaveLength(2);
    expect(read.stale).toBe(false);
    expect(read.refreshing).toBe(false);
    expect(read.pulledAtIso).toBe(snapshot.pulledAtIso);
  });

  it("reports a missing snapshot as stale with no data", async () => {
    const cache = new MemoryCache();
    const read = await readCachedSnapshot("nobody", cache);
    expect(read.snapshot).toBeNull();
    expect(read.stale).toBe(true);
    expect(read.pulledAtIso).toBeNull();
  });
});

describe("RedisCache (with a fake client)", () => {
  it("serializes values and honors the same interface as MemoryCache", async () => {
    const store = new Map<string, { value: string; expiresAt: number }>();
    const fakeRedis = {
      get: vi.fn(async (key: string) => {
        const entry = store.get(key);
        if (!entry || entry.expiresAt < Date.now()) return null;
        return entry.value;
      }),
      set: vi.fn(
        async (
          key: string,
          value: string,
          _mode: string,
          seconds: number,
        ) => {
          store.set(key, {
            value,
            expiresAt: Date.now() + seconds * 1000,
          });
          return "OK";
        },
      ),
      del: vi.fn(async (key: string) => {
        store.delete(key);
        return 1;
      }),
      exists: vi.fn(async (key: string) => (store.has(key) ? 1 : 0)),
    };
    // The fake implements the subset of ioredis RedisCache uses.
    const cache = new RedisCache(
      fakeRedis as unknown as ConstructorParameters<typeof RedisCache>[0],
    );
    await cache.set("k", { n: 42 }, 60);
    expect((await cache.get<{ n: number }>("k"))?.value).toEqual({ n: 42 });
    expect(await cache.has("k")).toBe(true);
    await cache.del("k");
    expect(await cache.has("k")).toBe(false);
  });
});

describe("FileCache", () => {
  it("stores and returns values", async () => {
    const dir = await tempDir();
    try {
      const cache = new FileCache(dir);
      await cache.set("k", { a: 1 }, 60);
      const entry = await cache.get<{ a: number }>("k");
      expect(entry?.value).toEqual({ a: 1 });
      expect(entry?.freshUntilMs).toBeGreaterThan(Date.now());
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("shares data between two instances over the same directory", async () => {
    // Regression test: Next.js runs pages and route handlers in separate
    // module realms, so a process-local Map is not shared between a login
    // route and the dashboard page. Two FileCache instances over one
    // directory must see each other's writes, or login is broken.
    const dir = await tempDir();
    try {
      const writer = new FileCache(dir);
      const reader = new FileCache(dir);
      await writer.set("session:abc", { userKey: "u1" }, 60);
      expect((await reader.get<{ userKey: string }>("session:abc"))?.value).toEqual({
        userKey: "u1",
      });
      await reader.del("session:abc");
      expect(await writer.get("session:abc")).toBeNull();
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("marks entries stale after their TTL", async () => {
    const dir = await tempDir();
    try {
      const cache = new FileCache(dir);
      await cache.set("k", "v", 0);
      const entry = await cache.get("k");
      expect(entry?.freshUntilMs).toBeLessThanOrEqual(Date.now());
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("grants a lock once, then refuses it until released or expired", async () => {
    const dir = await tempDir();
    try {
      const a = new FileCache(dir);
      const b = new FileCache(dir);
      expect(await a.acquireLock("refresh", 60)).toBe(true);
      expect(await b.acquireLock("refresh", 60)).toBe(false);
      await a.releaseLock("refresh");
      expect(await b.acquireLock("refresh", 60)).toBe(true);
      await b.releaseLock("refresh");
      expect(await a.acquireLock("refresh", 0)).toBe(true);
      // TTL 0: the lock is already expired, so it can be won again.
      expect(await b.acquireLock("refresh", 60)).toBe(true);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe("getCache", () => {
  it("returns the file backend when REDIS_URL is unset", async () => {
    delete process.env.REDIS_URL;
    const dir = await tempDir();
    process.env.CACHE_DIR = dir;
    try {
      const cache = await getCache();
      expect(cache).toBeInstanceOf(FileCache);
    } finally {
      delete process.env.CACHE_DIR;
      await rm(dir, { recursive: true, force: true });
    }
  });
});
