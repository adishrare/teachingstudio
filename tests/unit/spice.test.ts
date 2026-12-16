import { describe, expect, it } from "vitest";
import { checkNetlist, formatEng, parseSpiceNumber, toCurves, MAX_POINTS } from "../../src/lib/spice";

const RC = `RC low-pass
V1 in 0 DC 0 AC 1
R1 in out 1k
C1 out 0 159n
.ac dec 10 10 100k
.end`;

describe("parseSpiceNumber", () => {
  it("reads SPICE suffixes and trailing units", () => {
    expect(parseSpiceNumber("4.7k")).toBeCloseTo(4700);
    expect(parseSpiceNumber("100n")).toBeCloseTo(1e-7, 12);
    expect(parseSpiceNumber("1meg")).toBe(1e6);
    expect(parseSpiceNumber("2m")).toBeCloseTo(0.002);
    expect(parseSpiceNumber("10uF")).toBeCloseTo(1e-5);
    expect(parseSpiceNumber("5V")).toBe(5);
    expect(parseSpiceNumber("1e-3")).toBe(0.001);
    expect(parseSpiceNumber("abc")).toBeNull();
  });
});

describe("checkNetlist", () => {
  it("accepts a plain circuit and adds .end", () => {
    const c = checkNetlist(RC);
    expect(c.ok).toBe(true);
    if (c.ok) {
      expect(c.analysis).toBe("ac");
      expect(c.points).toBe(41);
      expect(c.netlist.endsWith(".end")).toBe(true);
    }
  });
  it("refuses the scripting language and file commands", () => {
    for (const bad of [".control\nshell rm -rf /\n.endc", ".include /etc/passwd", ".lib x.lib", ".load foo.so", ".osdi a.osdi"]) {
      const c = checkNetlist(RC.replace(".end", bad + "\n.end"));
      expect(c.ok, bad).toBe(false);
    }
  });
  it("refuses lines that are not circuit elements", () => {
    expect(checkNetlist(RC.replace("R1 in out 1k", "print all")).ok).toBe(false);
    expect(checkNetlist(RC.replace("R1 in out 1k", "R1 in out 1k ; rm")).ok).toBe(false);
  });
  it("needs exactly one analysis, a source and two parts", () => {
    expect(checkNetlist(RC.replace(".ac dec 10 10 100k", "")).ok).toBe(false);
    expect(checkNetlist(RC.replace(".ac dec 10 10 100k", ".op\n.tran 1u 1m")).ok).toBe(false);
    expect(checkNetlist("t\nR1 a 0 1k\nR2 a b 1k\n.op").ok).toBe(false);
    expect(checkNetlist("t\nV1 a 0 1\n.op").ok).toBe(false);
  });
  it("caps the number of points and the size", () => {
    const big = checkNetlist(RC.replace(".ac dec 10 10 100k", ".tran 1n 1"));
    expect(big.ok).toBe(false);
    expect(checkNetlist(RC.replace(".ac dec 10 10 100k", `.tran 1u ${MAX_POINTS - 2}u`)).ok).toBe(true);
    expect(checkNetlist("x".repeat(30000)).ok).toBe(false);
  });
  it("joins continuation lines and reads the plot request", () => {
    const c = checkNetlist(`t\nV1 in 0 PULSE(0 5\n+ 0 1n 1n 5m 10m)\nR1 in out 1k\nC1 out 0 1u\n* plot: v(out) v(in)\n.tran 50u 5m`);
    expect(c.ok).toBe(true);
    if (c.ok) {
      expect(c.plot).toEqual(["v(out)", "v(in)"]);
      expect(c.netlist).toContain("PULSE(0 5 0 1n 1n 5m 10m)");
    }
  });
  it("treats a file with no title line as a circuit", () => {
    const c = checkNetlist("* RC\nV1 in 0 1\nR1 in 0 1k\n.op");
    expect(c.ok).toBe(true);
  });
});

describe("toCurves", () => {
  it("turns AC output into gain and phase", () => {
    const c = toCurves(
      {
        dataType: "complex",
        data: [
          { name: "frequency", type: "frequency", values: [{ real: 10, img: 0 }, { real: 1000, img: 0 }] },
          { name: "v(out)", type: "voltage", values: [{ real: 1, img: 0 }, { real: 0, img: -1 }] },
        ],
      },
      "ac"
    );
    expect(c.x).toEqual([10, 1000]);
    const [mag, ph] = c.traces;
    expect(mag!.unit).toBe("dB");
    expect(mag!.y[0]).toBeCloseTo(0);
    expect(ph!.y[1]).toBeCloseTo(-90);
  });
  it("gives operating-point values without an x column", () => {
    const c = toCurves({ dataType: "real", data: [{ name: "v(in)", type: "voltage", values: [5] }, { name: "v(out)", type: "voltage", values: [2.5] }, { name: "i(v1)", type: "current", values: [-0.0025] }] }, "op");
    expect(c.xName).toBe("");
    expect(c.traces.map((t) => t.name)).toEqual(["v(in)", "v(out)"]);
  });
});

describe("formatEng", () => {
  it("uses engineering prefixes", () => {
    expect(formatEng(0.0025, "A")).toBe("2.5 mA");
    expect(formatEng(4700, "Hz")).toBe("4.7 kHz");
    expect(formatEng(0, "V")).toBe("0 V");
  });
});
