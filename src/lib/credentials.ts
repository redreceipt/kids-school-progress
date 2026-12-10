/**
 * Opt-in credential vault for automatic refresh.
 *
 * DEFAULT: OFF. Parent passwords are NEVER stored by this app.
 *
 * What happens by default:
 * - A parent signs in with their mySCS email/password.
 * - The password is used once, in memory, to establish a mySCS session.
 * - Only the session cookies are kept (encrypted, see `src/lib/session.ts`).
 * - When the session expires (12 hours), the parent signs in again.
 *
 * Opting in (self-hosters only — think twice):
 * - Set `ALLOW_CREDENTIAL_STORAGE=true` AND `CREDENTIAL_ENCRYPTION_KEY`
 *   (a second random secret, at least 32 characters, different from
 *   `SESSION_SECRET`) in the environment.
 * - The app then stores the parent's email/password sealed with
 *   AES-256-GCM under that key, keyed per user, so a scheduled refresh can
 *   re-establish the mySCS session without the parent present.
 *
 * Warnings, stated plainly:
 * - Anyone who obtains `CREDENTIAL_ENCRYPTION_KEY` and a copy of the
 *   cache can decrypt stored passwords. Treat the key like a master
 *   password: keep it out of git, out of screenshots, and rotate it if it
 *   is ever exposed. Rotating the key invalidates every stored credential.
 * - Stored credentials are a convenience for a family-run deployment, not
 *   a pattern to offer to strangers. Do not enable this on a public
 *   multi-tenant deployment unless you understand the risk and your users
 *   have consented in plain language.
 * - This module refuses to read or write anything unless both env vars are
 *   set correctly. There is no silent fallback.
 */
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { credentialsKey, getCache, type CacheBackend } from "./cache";

export class CredentialStorageDisabledError extends Error {
  constructor() {
    super(
      "Credential storage is disabled. Set ALLOW_CREDENTIAL_STORAGE=true and CREDENTIAL_ENCRYPTION_KEY to enable it. See docs/SECURITY.md.",
    );
    this.name = "CredentialStorageDisabledError";
  }
}

function vaultEnabled(): boolean {
  return process.env.ALLOW_CREDENTIAL_STORAGE === "true";
}

function getVaultKey(): string {
  const key = process.env.CREDENTIAL_ENCRYPTION_KEY;
  if (!vaultEnabled()) throw new CredentialStorageDisabledError();
  if (!key || key.length < 32) {
    throw new Error(
      "CREDENTIAL_ENCRYPTION_KEY must be at least 32 characters when ALLOW_CREDENTIAL_STORAGE=true.",
    );
  }
  return key;
}

interface SealedCredentials {
  /** base64(iv):base64(ciphertext+tag), AES-256-GCM over JSON. */
  sealed: string;
  storedAt: number;
}

function seal(email: string, password: string, keyMaterial: string): string {
  const key = createHash("sha256").update(keyMaterial).digest();
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const plaintext = JSON.stringify({ email, password });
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

function unseal(
  sealed: string,
  keyMaterial: string,
): { email: string; password: string } {
  const key = createHash("sha256").update(keyMaterial).digest();
  const [ivB64, dataB64] = sealed.split(":");
  if (!ivB64 || !dataB64) throw new Error("Malformed sealed credentials.");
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
  return JSON.parse(plaintext) as { email: string; password: string };
}

/** Store a parent's credentials (opt-in only). Overwrites any previous entry. */
export async function storeCredentials(
  userKey: string,
  email: string,
  password: string,
  cache?: CacheBackend,
): Promise<void> {
  const keyMaterial = getVaultKey();
  const backend = cache ?? (await getCache());
  const record: SealedCredentials = {
    sealed: seal(email, password, keyMaterial),
    storedAt: Date.now(),
  };
  // 30 days; a scheduled refresh re-stores them on each successful login.
  await backend.set(credentialsKey(userKey), record, 30 * 24 * 60 * 60);
}

/** Read a parent's stored credentials (opt-in only). Null when none stored. */
export async function readCredentials(
  userKey: string,
  cache?: CacheBackend,
): Promise<{ email: string; password: string } | null> {
  const keyMaterial = getVaultKey();
  const backend = cache ?? (await getCache());
  const entry = await backend.get<SealedCredentials>(credentialsKey(userKey));
  if (!entry) return null;
  return unseal(entry.value.sealed, keyMaterial);
}

/** Delete a parent's stored credentials (opt-in only). */
export async function deleteCredentials(
  userKey: string,
  cache?: CacheBackend,
): Promise<void> {
  if (!vaultEnabled()) throw new CredentialStorageDisabledError();
  const backend = cache ?? (await getCache());
  await backend.del(credentialsKey(userKey));
}

export function isCredentialStorageEnabled(): boolean {
  return vaultEnabled();
}
