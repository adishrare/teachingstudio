import { describe, expect, it } from "vitest";
import { decideAccess, needsCheck } from "../../supabase/functions/access-check/index";

describe("access-check", () => {
  it("lets in an entitled customer and passes the credits on", () => {
    expect(decideAccess({ known: true, entitled: true, status: "active", credits: { total: 100 } })).toMatchObject({ allowed: true, reason: "ok", credits: { total: 100 } });
  });
  it("blocks a suspended customer with a plain message", () => {
    const a = decideAccess({ known: true, entitled: false, status: "suspended" });
    expect(a.allowed).toBe(false);
    expect(a.reason).toBe("suspended");
    expect(a.message).toMatch(/suspended/i);
  });
  it("blocks closed, ended and plan-less customers", () => {
    expect(decideAccess({ known: true, entitled: false, status: "closed" }).reason).toBe("closed");
    expect(decideAccess({ known: true, entitled: false, status: "expired" }).reason).toBe("expired");
    expect(decideAccess({ known: true, entitled: false, status: "none" }).reason).toBe("none");
  });
  it("lets in when Control has no answer or does not know the person", () => {
    expect(decideAccess(null).allowed).toBe(true);
    expect(decideAccess({ known: false }).allowed).toBe(true);
  });
  it("checks teachers and administrators only", () => {
    expect(needsCheck("teacher")).toBe(true);
    expect(needsCheck("institute_admin")).toBe(true);
    expect(needsCheck("student")).toBe(false);
    expect(needsCheck(null)).toBe(false);
  });
});
