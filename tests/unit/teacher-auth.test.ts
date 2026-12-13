import { describe, expect, it } from "vitest";
import { checkNewPassword, checkRegistration, isCommonPassword, needsCode, passwordStrength, waitAfterFailures } from "../../src/lib/teacher-auth";
import { lockDue, LOCK_AFTER_MS } from "../../src/lib/app-lock";
import { captchaOption, isCaptchaError } from "../../src/lib/captcha";

describe("password rules for teachers", () => {
  it("keeps the shared rules", () => {
    expect(checkNewPassword("short1", "short1")).toMatch(/at least 8/);
    expect(checkNewPassword("onlyletters", "onlyletters")).toMatch(/letter and one number/);
    expect(checkNewPassword("Valid-pass9", "Different9")).toMatch(/do not match/);
    expect(checkNewPassword("sarah-otieno9", "sarah-otieno9", "sarah.otieno@uni.ac.ke")).toBeNull();
    expect(checkNewPassword("sarah.otieno9", "sarah.otieno9", "sarah.otieno@uni.ac.ke")).toMatch(/email name/);
  });
  it("refuses very common passwords, also with digits added", () => {
    expect(isCommonPassword("Password")).toBe(true);
    expect(isCommonPassword("password123")).toBe(true);
    expect(isCommonPassword("Eduloom2026")).toBe(true);
    expect(isCommonPassword("Wingfold2026")).toBe(true);
    expect(checkNewPassword("Password123", "Password123")).toMatch(/most common/);
    expect(isCommonPassword("violet-lantern-47")).toBe(false);
  });
  it("rates strength by length and variety", () => {
    expect(passwordStrength("abc1").label).toBe("Too short");
    expect(passwordStrength("password1").label).toBe("Weak");
    expect(passwordStrength("violet47x").score).toBeLessThan(passwordStrength("Violet-lantern-47!").score);
    expect(passwordStrength("Violet-lantern-47!").label).toBe("Strong");
  });
});

describe("wrong-password backoff", () => {
  it("is free for four tries, then doubles up to ten minutes", () => {
    expect([0, 1, 4].map(waitAfterFailures)).toEqual([0, 0, 0]);
    expect(waitAfterFailures(5)).toBe(15);
    expect(waitAfterFailures(6)).toBe(30);
    expect(waitAfterFailures(7)).toBe(60);
    expect(waitAfterFailures(30)).toBe(600);
  });
});

describe("registration form", () => {
  const ok = { name: "Dr Sara", email: "sara@uni.ac.ke", institution: "University of Nairobi", country: "Kenya", designation: "" };
  it("accepts a complete form", () => expect(checkRegistration(ok)).toBeNull());
  it("names the first missing piece", () => {
    expect(checkRegistration({ ...ok, name: " " })).toMatch(/name/);
    expect(checkRegistration({ ...ok, email: "sara@" })).toMatch(/email/);
    expect(checkRegistration({ ...ok, institution: "" })).toMatch(/institution/);
    expect(checkRegistration({ ...ok, country: "" })).toMatch(/country/);
  });
});

describe("two-step gate", () => {
  it("asks for the code only when the account has the app and this session has not used it", () => {
    expect(needsCode({ currentLevel: "aal1", nextLevel: "aal2" })).toBe(true);
    expect(needsCode({ currentLevel: "aal2", nextLevel: "aal2" })).toBe(false);
    expect(needsCode({ currentLevel: "aal1", nextLevel: "aal1" })).toBe(false);
    expect(needsCode(null)).toBe(false);
  });
});

describe("phone lock timing", () => {
  const base = { enabled: true, now: 1_000_000 };
  it("never shows when switched off", () => expect(lockDue({ ...base, enabled: false, unlockedAt: null, hiddenAt: null })).toBe(false));
  it("shows when the app starts", () => expect(lockDue({ ...base, unlockedAt: null, hiddenAt: null })).toBe(true));
  it("stays open for a short break and shows after a long one", () => {
    expect(lockDue({ ...base, unlockedAt: 1, hiddenAt: base.now - (LOCK_AFTER_MS - 1000) })).toBe(false);
    expect(lockDue({ ...base, unlockedAt: 1, hiddenAt: base.now - LOCK_AFTER_MS })).toBe(true);
  });
  it("stays open while the app is in use", () => expect(lockDue({ ...base, unlockedAt: 1, hiddenAt: null })).toBe(false));
});

describe("bot check helpers", () => {
  it("sends the token only when there is one", () => {
    expect(captchaOption("abc")).toEqual({ captchaToken: "abc" });
    expect(captchaOption(null)).toEqual({});
  });
  it("recognises a failed check", () => {
    expect(isCaptchaError({ message: "captcha verification process failed" })).toBe(true);
    expect(isCaptchaError({ code: "captcha_failed" })).toBe(true);
    expect(isCaptchaError({ message: "Invalid login credentials" })).toBe(false);
  });
});
