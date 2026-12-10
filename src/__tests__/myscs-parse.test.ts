import { describe, expect, it } from "vitest";
import {
  detectVerificationChallenge,
  extractLoginError,
  extractWindowJson,
  looksLikePortalHome,
  parseHtmlForms,
} from "@/lib/myscs/parse";

const LOGIN_PAGE = `
<html><body>
  <form action="/app/login" method="post">
    <input type="hidden" name="__RequestVerificationToken" value="abc123" />
    <input type="text" name="username" value="" />
    <input type="password" name="password" value="" />
    <button type="submit">Sign in</button>
  </form>
</body></html>
`;

const CHALLENGE_PAGE = `
<html><body>
  <h1>Verify it is you</h1>
  <p>We sent a verification code to your email. Enter the code below.</p>
  <form action="/app/verify" method="post">
    <input type="hidden" name="token" value="xyz" />
    <input type="text" name="verificationCode" value="" />
    <button type="submit">Verify</button>
  </form>
</body></html>
`;

const HOME_PAGE = `
<html><body>
  <a href="/app/logout">Sign out</a>
  <h1>My Students</h1>
  <p>Welcome back to mySCS.</p>
</body></html>
`;

describe("parseHtmlForms", () => {
  it("extracts a login form with hidden fields", () => {
    const forms = parseHtmlForms(LOGIN_PAGE);
    expect(forms).toHaveLength(1);
    expect(forms[0].action).toBe("/app/login");
    expect(forms[0].method).toBe("post");
    expect(forms[0].inputs).toEqual({
      __RequestVerificationToken: "abc123",
      username: "",
      password: "",
    });
    expect(forms[0].looksLikeLogin).toBe(true);
  });

  it("returns an empty list when the page has no forms", () => {
    expect(parseHtmlForms("<html><body>No forms here.</body></html>")).toEqual(
      [],
    );
  });
});

describe("detectVerificationChallenge", () => {
  it("finds the challenge and its form", () => {
    const challenge = detectVerificationChallenge(CHALLENGE_PAGE);
    expect(challenge).not.toBeNull();
    expect(challenge?.channel).toBe("email");
    expect(challenge?.form?.action).toBe("/app/verify");
  });

  it("returns null for an ordinary page", () => {
    expect(detectVerificationChallenge(HOME_PAGE)).toBeNull();
    expect(detectVerificationChallenge(LOGIN_PAGE)).toBeNull();
  });
});

describe("extractLoginError", () => {
  it("pulls the portal's error text", () => {
    const html =
      "<html><body><div>The username or password you entered is incorrect. Please try again.</div></body></html>";
    expect(extractLoginError(html)).toMatch(/incorrect/i);
  });

  it("returns null when there is no error", () => {
    expect(extractLoginError(HOME_PAGE)).toBeNull();
  });
});

describe("looksLikePortalHome", () => {
  it("recognizes the signed-in parent home", () => {
    expect(looksLikePortalHome(HOME_PAGE)).toBe(true);
  });

  it("does not mistake the login page for home", () => {
    expect(looksLikePortalHome(LOGIN_PAGE)).toBe(false);
  });
});

describe("extractWindowJson", () => {
  it("extracts a nested JSON object assigned to window", () => {
    const html = `<html><head><script>
      window.__APP_STATE__ = {"students": [{"id": "a", "grades": [{"subject": "Math", "percent": 91.5}]}]};
    </script></head><body></body></html>`;
    const parsed = extractWindowJson(html, "__APP_STATE__") as {
      students: { id: string }[];
    };
    expect(parsed.students[0].id).toBe("a");
  });

  it("returns null when the variable is absent", () => {
    expect(extractWindowJson(HOME_PAGE, "__APP_STATE__")).toBeNull();
  });

  it("returns null for malformed JSON", () => {
    const html = `<script>window.__APP_STATE__ = {not json;</script>`;
    expect(extractWindowJson(html, "__APP_STATE__")).toBeNull();
  });
});
