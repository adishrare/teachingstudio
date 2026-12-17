import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const css = readFileSync("src/app/globals.css", "utf8");
const block = css.slice(css.indexOf("html.theme-simple {"), css.indexOf("}", css.indexOf("html.theme-simple {")));
const v = (name: string) => block.match(new RegExp(`--color-${name}:\\s*(#[0-9A-Fa-f]{6})`))![1]!;
const lum = (hex: string) => {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((x) => (x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0]! + 0.7152 * c[1]! + 0.0722 * c[2]!;
};
const ratio = (a: string, b: string) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x! + 0.05) / (y! + 0.05); };

describe("Simple theme colours", () => {
  it("text on every surface is at least 4.5 : 1", () => {
    for (const bg of ["white", "mist", "sage-tint", "sky-tint", "peach-tint", "lavender-tint", "butter-tint", "butter", "peach"]) {
      expect(ratio(v("ink"), v(bg)), `ink on ${bg}`).toBeGreaterThanOrEqual(4.5);
      expect(ratio(v("muted"), v(bg)), `muted on ${bg}`).toBeGreaterThanOrEqual(4.5);
    }
  });
  it("buttons, links and statuses read on white", () => {
    for (const fg of ["slate", "sage", "sky", "rose", "lavender"]) expect(ratio(v(fg), v("white")), fg).toBeGreaterThanOrEqual(4.5);
    expect(ratio(v("deep-sage"), v("sage-tint"))).toBeGreaterThanOrEqual(4.5);
  });
  it("is opt-in: it only applies under the theme-simple class", () => {
    expect(css).toContain("html.theme-simple {");
    expect(css).not.toMatch(/^\s*:root\s*\{[^}]*--color-ink:\s*#111827/m);
  });
});
