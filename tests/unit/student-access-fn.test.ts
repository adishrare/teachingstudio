import { describe, expect, it } from "vitest";
import { buildMail, decideStart, maskEmail, normalizeEmail, normalizeRoll } from "../../supabase/functions/student-access/index";

describe("student access: pure parts", () => {
  it("accepts ordinary roll numbers and refuses wildcards and odd characters", () => {
    expect(normalizeRoll(" HIT21/ECE-0412 ")).toBe("HIT21/ECE-0412");
    expect(normalizeRoll("211234567890")).toBe("211234567890");
    for (const bad of ["", "a", "ab%", "a_b", "x*y", "a;drop", "a".repeat(40)]) expect(normalizeRoll(bad)).toBeNull();
  });
  it("normalises and masks emails", () => {
    expect(normalizeEmail(" Riya@Institute.edu.in ")).toBe("riya@institute.edu.in");
    expect(normalizeEmail("nope")).toBeNull();
    expect(maskEmail("riya.sen@institute.edu.in")).toBe("r***@institute.edu.in");
  });
  const rec = (o: Partial<{ email: string; user_id: string | null }> = {}) => ({ id: "1", name: "Riya Sen", email: "riya@institute.edu.in", user_id: null, ...o });
  it("decides who may get a link", () => {
    const base = { email: "riya@institute.edu.in", profileRole: null, allowedDomains: [] as string[] };
    expect(decideStart({ ...base, records: [] })).toMatchObject({ ok: false, reason: "not_found" });
    expect(decideStart({ ...base, records: [rec()] })).toMatchObject({ ok: true, studentIds: ["1"] });
    expect(decideStart({ ...base, email: "x@gmail.com", records: [rec()] })).toMatchObject({ ok: false, reason: "email_mismatch" });
    expect(decideStart({ ...base, records: [rec({ user_id: "u" })] })).toMatchObject({ ok: false, reason: "already_registered" });
    expect(decideStart({ ...base, profileRole: "teacher", records: [rec()] })).toMatchObject({ ok: false, reason: "not_student" });
    expect(decideStart({ ...base, allowedDomains: ["college.edu.in"], records: [rec()] })).toMatchObject({ ok: false, reason: "domain" });
  });
  it("the mail names the institute, has the link and no raw HTML from names", () => {
    const m = buildMail({ link: "https://x.example/student-verify/?token=abc", institute: "Heritage <b>", fromName: "EduLoom", name: "Riya Sen" });
    expect(m.text).toContain("https://x.example/student-verify/?token=abc");
    expect(m.html).toContain("Heritage &lt;b&gt;");
    expect(m.subject).toContain("Heritage");
  });
});
