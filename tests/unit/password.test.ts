import { describe, expect, it } from "vitest";
import { methodOf, passwordErrorMessage, promptDecision, validateNewPassword } from "../../src/lib/password";

describe("set a password after a one-time-code sign-in", () => {
  it("asks only after an OTP sign-in, when no password is set and the user has not said Not now", () => {
    expect(promptDecision({ lastMethod: "otp", passwordSet: false, dismissed: false })).toBe("ask");
    expect(promptDecision({ lastMethod: "otp", passwordSet: false, dismissed: true })).toBe("none");
    expect(promptDecision({ lastMethod: "otp", passwordSet: true, dismissed: false })).toBe("none");
    expect(promptDecision({ lastMethod: "oauth", passwordSet: false, dismissed: false })).toBe("none");
  });

  it("a password sign-in proves a password exists: record it without asking", () => {
    expect(promptDecision({ lastMethod: "password", passwordSet: false, dismissed: false })).toBe("mark");
  });

  it("maps Supabase method names", () => {
    expect(methodOf("otp")).toBe("otp");
    expect(methodOf("magiclink")).toBe("otp");
    expect(methodOf("password")).toBe("password");
    expect(methodOf("oauth")).toBe("oauth");
    expect(methodOf(undefined)).toBe("other");
  });

  it("checks the new password", () => {
    expect(validateNewPassword("short1", "short1")).toMatch(/8 characters/);
    expect(validateNewPassword("longenough", "longenough")).toMatch(/letter and one number/);
    expect(validateNewPassword("susovan2026", "susovan2026", "susovan.mandal@heritageit.edu")).toBeNull();
    expect(validateNewPassword("mandal2026x", "mandal2026x", "mandal@heritageit.edu")).toMatch(/email name/);
    expect(validateNewPassword("Filters#2026", "Filters#2025")).toMatch(/do not match/);
    expect(validateNewPassword("Filters#2026", "Filters#2026")).toBeNull();
  });

  it("turns Supabase errors into plain words", () => {
    expect(passwordErrorMessage({ code: "same_password" })).toMatch(/different/);
    expect(passwordErrorMessage({ code: "weak_password", message: "Password is known to be weak" })).toMatch(/too easy/);
    expect(passwordErrorMessage({ code: "reauthentication_needed" })).toMatch(/sign in again/);
    expect(passwordErrorMessage({ message: "boom" })).toMatch(/could not be saved/);
  });
});
