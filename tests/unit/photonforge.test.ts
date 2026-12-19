import { describe, expect, it } from "vitest";
import { emptyProject, problems, newId } from "../../src/lib/photonforge/model";
import { meepScript, mpbScript } from "../../src/lib/photonforge/script";
import { writeFileSync } from "node:fs";

describe("PhotonForge model and scripts", () => {
  it("the starting project is ready to run", () => expect(problems(emptyProject())).toEqual([]));
  it("explains what is wrong", () => {
    const p = emptyProject();
    p.sources = []; p.cell.sx = -1; p.shapes[0] = { ...p.shapes[0]!, material: "gone" };
    const msgs = problems(p).join("|");
    expect(msgs).toContain("cell size"); expect(msgs).toContain("at least one source"); expect(msgs).toContain("no longer exists");
  });
  it("writes the geometry in order, the later shape last", () => {
    const p = emptyProject();
    p.shapes.push({ id: newId("s"), kind: "cylinder", name: "Hole", material: "air", cx: 1, cy: 0, r: 0.2 });
    const s = meepScript(p);
    expect(s.indexOf("mp.Block")).toBeLessThan(s.indexOf("mp.Cylinder"));
    expect(s).toContain("mp.PML(1.0, direction=mp.X)");
    expect(s).toContain("mp.GaussianSource(0.15, fwidth=0.1)");
  });
  it("Bloch edges set the k point and walls add no PML", () => {
    const p = emptyProject(); p.edgeX = "bloch"; p.kx = 0.3; p.edgeY = "metal";
    const s = meepScript(p);
    expect(s).toContain("k_point=mp.Vector3(0.3, 0.0)");
    expect(s).not.toContain("direction=mp.Y");
  });
  it("cannot inject code through names", () => {
    const p = emptyProject(); p.shapes[0]!.name = 'x"\nimport os\n#'; p.name = "a\nimport os";
    const s = meepScript(p);
    expect(s).not.toMatch(/^import os/m);
  });
  it("MPB script has the unit cell and both polarisations", () => {
    const s = mpbScript(emptyProject());
    expect(s).toContain("ms.run_te()"); expect(s).toContain("ms.run_tm()");
  });
  it.skipIf(!process.env.PF_DUMP)("dumps scripts for a real solver run", () => {
    const p = emptyProject(); p.runTime = 20; p.resolution = 10;
    writeFileSync("/tmp/pf-meep.py", meepScript(p));
    const q = emptyProject(); q.cell = { sx: 1, sy: 1 }; q.shapes = [{ id: "c", kind: "cylinder", name: "Rod", material: "si", cx: 0, cy: 0, r: 0.2 }]; q.mpb.resolution = 16; q.mpb.kpoints = 3;
    writeFileSync("/tmp/pf-mpb.py", mpbScript(q));
  });
});
