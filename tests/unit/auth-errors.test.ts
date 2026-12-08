import { describe, expect, it } from "vitest";
import { authErrorFromUrl, authErrorQuery, friendlyAuthError } from "../../src/lib/auth-errors";

describe("sign-in errors coming back from Supabase", () => {
  it("reads the reason from the query or the hash", () => {
    expect(authErrorFromUrl("https://x.app/dashboard/?error=server_error&error_description=Database+error+saving+new+user")).toBe(
      "Database error saving new user",
    );
    expect(authErrorFromUrl("https://x.app/#error=access_denied&error_description=Email+link+is+invalid+or+has+expired")).toBe(
      "Email link is invalid or has expired",
    );
    expect(authErrorFromUrl("https://x.app/login/?auth_error=Database%20error%20saving%20new%20user")).toBe("Database error saving new user");
    expect(authErrorFromUrl("https://x.app/dashboard/?code=abc")).toBeNull();
  });

  it("explains each reason plainly", () => {
    expect(friendlyAuthError("Database error saving new user")).toMatch(/not allowed to sign in/);
    expect(friendlyAuthError("Email link is invalid or has expired")).toMatch(/expired/);
    expect(friendlyAuthError("Unsupported provider: provider is not enabled")).toMatch(/not switched on/);
    expect(friendlyAuthError("something odd")).toMatch(/did not complete: something odd/);
  });

  it("carries the reason to the login page", () => {
    expect(authErrorQuery("https://x.app/?error_description=Database+error+saving+new+user")).toBe(
      "?auth_error=Database%20error%20saving%20new%20user",
    );
    expect(authErrorQuery("https://x.app/")).toBe("");
  });
});
