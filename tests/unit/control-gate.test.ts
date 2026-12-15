import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { busyText, cleanRoute, nextPacificMidnight } from "../../supabase/functions/_shared/control-gate";

const root = path.resolve(__dirname, "../../supabase/functions");
const block = (t: string) => t.slice(t.indexOf("// ==== BEGIN control-gate ===="), t.indexOf("// ==== END control-gate ====") + "// ==== END control-gate ====".length);
const source = block(fs.readFileSync(path.join(root, "_shared/control-gate.ts"), "utf8"));

describe("the Control gate shared by the AI functions", () => {
  for (const f of ["assignment-ai", "ca-questions", "class-notes"]) {
    it(`${f} holds an identical copy of the shared block`, () => {
      const t = fs.readFileSync(path.join(root, f, "index.ts"), "utf8");
      expect(t.includes("// ==== BEGIN control-gate ====")).toBe(true);
      expect(block(t)).toBe(source);
    });
  }
  it("keeps only well-formed route steps", () => {
    expect(cleanRoute([{ provider: "claude", model: "claude-haiku-5-5" }, { provider: "x" }, { provider: "groq", model: "bad model!" }, null])).toEqual([{ provider: "claude", model: "claude-haiku-5-5" }, { provider: "groq" }]);
    expect(cleanRoute("nope")).toEqual([]);
  });
  it("finds the next Pacific midnight (13:30 India time in winter, 12:30 in summer)", () => {
    expect(nextPacificMidnight(new Date("2026-12-15T10:00:00Z")).toISOString()).toBe("2026-12-16T08:00:00.000Z");
    expect(nextPacificMidnight(new Date("2026-07-15T10:00:00Z")).toISOString()).toBe("2026-07-16T07:00:00.000Z");
  });
  it("tells a person when the free allowance comes back", () => {
    expect(busyText(undefined, true, new Date("2026-12-15T10:00:00Z"))).toMatch(/1:30 pm \(India time\)/i);
    expect(busyText(40, false)).toMatch(/in about 1 minute\./);
    expect(busyText(190, false)).toMatch(/in about 4 minutes\./);
    expect(busyText(5000, false, new Date("2026-12-15T10:00:00Z"))).toMatch(/after that/);
  });
});
