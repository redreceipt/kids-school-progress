/**
 * Per-user sessions.
 *
 * A parent's mySCS session is kept server-side, never in the browser:
 * - The browser holds one opaque cookie (`ksp_session`) containing only a
 *   random session id. It is httpOnly, SameSite=Lax, and Secure in
 *   production.
 * - The session record lives in the cache backend (`session:{id}`) under the
 *   parent's user key, so sessions and cached snapshots are both keyed
 *   per user and both move to Redis automatically when `REDIS_URL` is set.
 * - The record holds the portal's session cookies encrypted with
 *   AES-256-GCM under `SESSION_SECRET`. The parent's email/password are
 *   never in the record (see `src/lib/credentials.ts` for the opt-in
 *   auto-refresh vault, which is off by default).
 */
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import {
  getCache,
  sessionKey,
  type CacheBackend,
} from "./cache";

export const SESSION_COOKIE_NAME = "ksp_session";
/** Sessions live 12 hours; the parent signs in again after that. */
export const SESSION_TTL_SECONDS = 12 * 60 * 60;

export interface PortalCookie {
  name: string;
  value: string;
  domain?: string;
  path?: string;
  expiresAt?: number;
}

export interface PendingVerification {
  /** Where the portal asked for the code, e.g. "email" */
  channel: string | null;
  message: string;
  /** The challenge form, so the code can be posted back to the portal. */
  formAction: string | null;
  formMethod: string;
  formInputs: Record<string, string>;
  /** Epoch ms after which the challenge expires and login must restart. */
  expiresAt: number;
}

export interface SessionRecord {
  /** sha256(email + school), never the raw email. */
  userKey: string;
  schoolSubdomain: string;
  /** True for the sample-data demo session; it never touches mySCS. */
  demo: boolean;
  /** AES-256-GCM sealed portal cookie jar, or null when signed out. */
  sealedJar: string | null;
  pendingVerification: PendingVerification | null;
  createdAt: number;
  expiresAt: number;
}

/** Stable per-parent key. Two parents never share a key, even at one school. */
export function userKeyFor(email: string, schoolSubdomain: string): string {
  return createHash("sha256")
    .update(`${schoolSubdomain.toLowerCase()}:${email.trim().toLowerCase()}`)
    .digest("hex");
}

function getSessionSecret(): string {
  const secret = process.env.SESSION_SECRET;
  if (!secret || secret.length < 32) {
    if (process.env.NODE_ENV === "production") {
      throw new Error(
        "SESSION_SECRET must be set to a random string of at least 32 characters. See .env.example.",
      );
    }
    console.warn(
      "[session] SESSION_SECRET is missing or short; using an insecure development default. Do not deploy like this.",
    );
    return "dev-only-insecure-default-secret-change-me-0123456789";
  }
  return secret;
}

/** AES-256-GCM seal. Output format: base64(iv):base64(ciphertext+tag). */
export function sealJar(cookies: PortalCookie[], secret?: string): string {
  const key = createHash("sha256")
    .update(secret ?? getSessionSecret())
    .digest();
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const plaintext = JSON.stringify(cookies);
  const ciphertext = Buffer.concat([
    cipher.update(plaintext, "utf8"),
    cipher.final(),
  ]);
  const tag = cipher.getAuthTag();
  return [
    iv.toString("base64"),
    Buffer.concat([ciphertext, tag]).toString("base64"),
  ].join(":");
}

export function unsealJar(sealed: string, secret?: string): PortalCookie[] {
  const key = createHash("sha256")
    .update(secret ?? getSessionSecret())
    .digest();
  const [ivB64, dataB64] = sealed.split(":");
  if (!ivB64 || !dataB64) throw new Error("Malformed sealed session data.");
  const iv = Buffer.from(ivB64, "base64");
  const data = Buffer.from(dataB64, "base64");
  const tag = data.subarray(data.length - 16);
  const ciphertext = data.subarray(0, data.length - 16);
  const decipher = createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAuthTag(tag);
  const plaintext = Buffer.concat([
    decipher.update(ciphertext),
    decipher.final(),
  ]).toString("utf8");
  return JSON.parse(plaintext) as PortalCookie[];
}

export function newSessionId(): string {
  return randomBytes(32).toString("hex");
}

export async function createSession(
  record: Omit<SessionRecord, "createdAt" | "expiresAt">,
  cache?: CacheBackend,
): Promise<string> {
  const backend = cache ?? (await getCache());
  const sessionId = newSessionId();
  const now = Date.now();
  const full: SessionRecord = {
    ...record,
    createdAt: now,
    expiresAt: now + SESSION_TTL_SECONDS * 1000,
  };
  await backend.set(sessionKey(sessionId), full, SESSION_TTL_SECONDS);
  return sessionId;
}

export async function getSession(
  sessionId: string | null | undefined,
  cache?: CacheBackend,
): Promise<SessionRecord | null> {
  if (!sessionId) return null;
  const backend = cache ?? (await getCache());
  const entry = await backend.get<SessionRecord>(sessionKey(sessionId));
  if (!entry) return null;
  if (entry.value.expiresAt < Date.now()) {
    await backend.del(sessionKey(sessionId));
    return null;
  }
  return entry.value;
}

export async function updateSession(
  sessionId: string,
  patch: Partial<SessionRecord>,
  cache?: CacheBackend,
): Promise<void> {
  const backend = cache ?? (await getCache());
  const current = await getSession(sessionId, backend);
  if (!current) return;
  const remainingSeconds = Math.max(
    60,
    Math.floor((current.expiresAt - Date.now()) / 1000),
  );
  await backend.set(
    sessionKey(sessionId),
    { ...current, ...patch },
    remainingSeconds,
  );
}

export async function destroySession(
  sessionId: string | null | undefined,
  cache?: CacheBackend,
): Promise<void> {
  if (!sessionId) return;
  const backend = cache ?? (await getCache());
  await backend.del(sessionKey(sessionId));
}

/** Cookie header value for the session id cookie. */
export function sessionCookieHeader(sessionId: string): string {
  const secure = process.env.NODE_ENV === "production" ? "Secure" : "";
  return [
    `${SESSION_COOKIE_NAME}=${sessionId}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    `Max-Age=${SESSION_TTL_SECONDS}`,
    secure,
  ]
    .filter(Boolean)
    .join("; ");
}

/** Cookie header value that clears the session cookie. */
export function clearSessionCookieHeader(): string {
  const secure = process.env.NODE_ENV === "production" ? "Secure" : "";
  return [
    `${SESSION_COOKIE_NAME}=`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    "Max-Age=0",
    secure,
  ]
    .filter(Boolean)
    .join("; ");
}
