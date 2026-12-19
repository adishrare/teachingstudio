import { describe, expect, it } from "vitest";
import { canRemove, isBlockedAccount, parseSet, planChange, type Assignment } from "../../supabase/functions/admin-sync/index";

const a = (id: string, user_id: string, role: string, department: string | null = null): Assignment => ({ id, user_id, role, department });
describe("admin-sync", () => {
  it("checks the request", () => {
    expect(parseSet({ email: " Dean@Inst.in ", role: "institute_admin", department: "ignored" })).toEqual({ ok: true, req: { email: "dean@inst.in", role: "institute_admin", department: null } });
    expect(parseSet({ email: "hod@inst.in", role: "dept_admin", department: "  ECE " })).toEqual({ ok: true, req: { email: "hod@inst.in", role: "dept_admin", department: "ECE" } });
    expect(parseSet({ email: "hod@inst.in", role: "dept_admin", department: "" }).ok).toBe(false);
    expect(parseSet({ email: "nope", role: "dept_admin", department: "ECE" }).ok).toBe(false);
    expect(parseSet({ email: "x@y.in", role: "authorised_admin", department: "ECE" }).ok).toBe(false);
  });
  it("does nothing when the person already holds the role", () => {
    expect(planChange([a("1", "u", "dept_admin", "ece")], "u", { email: "x", role: "dept_admin", department: "ECE" }).noop).toBe(true);
  });
  it("moves an institute admin to department admin and ends the old appointment", () => {
    const active = [a("1", "u", "institute_admin"), a("2", "v", "institute_admin")];
    expect(planChange(active, "u", { email: "x", role: "dept_admin", department: "ECE" })).toEqual({ noop: false, revoke: ["1"], insert: true });
  });
  it("will not remove the last institute admin, by a change or by removal", () => {
    const active = [a("1", "u", "institute_admin")];
    expect(planChange(active, "u", { email: "x", role: "dept_admin", department: "ECE" }).error).toMatch(/no institute admin/);
    expect(canRemove(active, active[0]!)).toMatch(/only institute admin/);
    expect(canRemove([...active, a("2", "v", "institute_admin")], active[0]!)).toBeNull();
    expect(canRemove(active, a("3", "w", "dept_admin", "ECE"))).toBeNull();
  });
  it("moves a department admin up to institute admin, and a new person is simply added", () => {
    expect(planChange([a("1", "u", "dept_admin", "ECE")], "u", { email: "x", role: "institute_admin", department: null })).toEqual({ noop: false, revoke: ["1"], insert: true });
    expect(planChange([a("1", "u", "institute_admin")], null, { email: "n", role: "dept_admin", department: "CSE" })).toEqual({ noop: false, revoke: [], insert: true });
  });
  it("keeps a department admin of another department when adding a second", () => {
    expect(planChange([a("1", "u", "dept_admin", "ECE")], "u", { email: "x", role: "dept_admin", department: "CSE" })).toEqual({ noop: false, revoke: [], insert: true });
  });
});

describe("isBlockedAccount", () => {
  it("blocks students and collaborators", () => {
    expect(isBlockedAccount(true, "teacher", false)).toBe(true);
    expect(isBlockedAccount(false, "student", false)).toBe(true);
    expect(isBlockedAccount(false, "collaborator", false)).toBe(true);
    expect(isBlockedAccount(false, "teacher", false)).toBe(false);
  });
  it("lets someone who already holds an admin appointment be moved between roles", () => {
    expect(isBlockedAccount(true, "student", true)).toBe(false);
  });
});
