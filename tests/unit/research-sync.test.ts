import { describe, expect, it } from "vitest";
import { parseRequest } from "../../supabase/functions/research-sync/index";

describe("research-sync", () => {
  it("accepts only the known actions and categories", () => {
    expect(parseRequest({ action: "status" })).toEqual({ ok: true, action: "status" });
    expect(parseRequest({ action: "export", category: "test", after: "", limit: 9999 })).toEqual({ ok: true, action: "export", category: "test", after: "", limit: 1000 });
    expect(parseRequest({ action: "export", category: "students" }).ok).toBe(false);
    expect(parseRequest({ action: "export", category: "lab", after: "../x" }).ok).toBe(false);
    expect(parseRequest({ action: "drop" }).ok).toBe(false);
  });
  it("never allows a group smaller than 5", () => {
    expect(parseRequest({ action: "set", enabled: true })).toEqual({ ok: true, action: "set", enabled: true, minGroup: null });
    expect(parseRequest({ action: "set", enabled: true, minGroup: 4 }).ok).toBe(false);
    expect(parseRequest({ action: "set", enabled: "yes" }).ok).toBe(false);
    expect(parseRequest({ action: "set", enabled: false, minGroup: 10 })).toMatchObject({ ok: true, minGroup: 10 });
  });
});
