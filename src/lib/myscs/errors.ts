/**
 * Typed errors for the mySCS client, so the UI and logs can tell a wrong
 * password from a changed portal layout from a network failure.
 */
export class MyScsError extends Error {
  readonly code: MyScsErrorCode;
  /** True when the parent can fix this themselves (retry, re-enter). */
  readonly retryable: boolean;

  constructor(code: MyScsErrorCode, message: string, retryable = false) {
    super(message);
    this.name = "MyScsError";
    this.code = code;
    this.retryable = retryable;
  }
}

export type MyScsErrorCode =
  | "invalid-credentials"
  | "verification-required"
  | "verification-failed"
  | "verification-expired"
  | "session-expired"
  | "portal-changed"
  | "endpoint-not-found"
  | "network-error"
  | "unexpected-response"
  | "not-configured";

export function isMyScsError(error: unknown): error is MyScsError {
  return error instanceof MyScsError;
}

/** Human-readable message for the login page; never includes portal internals. */
export function publicMessage(error: unknown): string {
  if (!isMyScsError(error)) {
    return "Something went wrong talking to the school portal. Please try again.";
  }
  switch (error.code) {
    case "invalid-credentials":
      return "That email or password did not work on the school portal. Check them and try again.";
    case "verification-required":
      return "The school portal asked for a verification code. Enter the code it sent you.";
    case "verification-failed":
      return "That verification code was not accepted. Try again or request a new code from the portal.";
    case "verification-expired":
      return "The verification step expired. Please sign in again.";
    case "session-expired":
      return "Your school portal session expired. Please sign in again.";
    case "portal-changed":
      return "The school portal changed its sign-in page and this app could not follow it. Please report this (see README) and sign in on the portal directly for now.";
    case "endpoint-not-found":
      return "The school portal did not answer one of the data pages. Your cached data is still shown; try refreshing again shortly.";
    case "network-error":
      return "Could not reach the school portal. Check your connection and try again.";
    case "unexpected-response":
      return "The school portal answered in a format this app did not expect. Your cached data is still shown.";
    case "not-configured":
      return "This deployment is not configured for a school yet. Set MYSCS_SCHOOL_SUBDOMAIN.";
  }
}
