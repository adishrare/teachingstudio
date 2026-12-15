import { describe, expect, it } from "vitest";
import { describe as say, parseEmails } from "../../supabase/functions/promoted-sync/index";

describe("promoted-sync", () => {
  it("reads addresses from pasted text, any separator, and drops repeats and bad ones", () => {
    const r = parseEmails("Anna.Roy@Inst.edu.in, bob@inst.edu.in;\n  nope  anna.roy@inst.edu.in\n<carol@inst.edu.in>");
    expect(r.valid).toEqual(["anna.roy@inst.edu.in", "bob@inst.edu.in", "carol@inst.edu.in"]);
    expect(r.invalid).toEqual(["nope"]);
  });
  it("takes a list too, and at most 500", () => {
    expect(parseEmails(["a@b.co", "A@B.CO", 5]).valid).toEqual(["a@b.co"]);
    expect(parseEmails(Array.from({ length: 600 }, (_, i) => `u${i}@x.in`)).valid.length).toBe(500);
    expect(parseEmails(null)).toEqual({ valid: [], invalid: [] });
  });
  it("describes each outcome in plain words", () => {
    expect(say("created")).toMatch(/e-mailed code/);
    expect(say("student")).toMatch(/not changed/);
  });
});
