import fs from "node:fs";
import { PDFDocument } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { frameAt, parseAnimateScript, scanAnimations } from "../../src/lib/pdf-animations";

const base = "var a0_fps;a0_fps=12;a0_gotoNext=function(){if(a0_seekFrame(a0_idx+1)<0){if(a0_playing){a0_seekFrame(0);a0_setFps(12);}else{a0_stopLast();}}};";
const play = "if(a0_playsRight){a0_playFwd();}else{a0_playBwd();}";

describe("parseAnimateScript", () => {
  it("reads speed, looping and autoplay from the script", () => {
    expect(parseAnimateScript(base + play, "0")).toEqual({ fps: 12, loop: true, palindrome: false, autoplay: true });
  });
  it("a plain animation neither loops nor starts by itself", () => {
    const js = "a0_fps=24;a0_gotoNext=function(){if(a0_seekFrame(a0_idx+1)<0){a0_stopLast();}};";
    expect(parseAnimateScript(js, "0")).toEqual({ fps: 24, loop: false, palindrome: false, autoplay: false });
  });
  it("sees back-and-forth play, and ignores another animation's script", () => {
    const js = "a0_fps=10;a0_gotoNext=function(){if(a0_seekFrame(a0_idx+1)<0){if(a0_playing){a0_seekFrame(a0_idx-1);a0_playLeft();}}};";
    expect(parseAnimateScript(js, "0")?.palindrome).toBe(true);
    expect(parseAnimateScript(js, "1")).toBeNull();
  });
});

describe("frameAt", () => {
  it("plays forward and stops, or loops", () => {
    expect([0, 0.2, 0.4, 5].map((t) => frameAt({ fps: 5, loop: false, palindrome: false }, 4, t))).toEqual([0, 1, 2, 3]);
    expect([0, 0.8, 1.0].map((t) => frameAt({ fps: 5, loop: true, palindrome: false }, 4, t))).toEqual([0, 0, 1]);
  });
  it("goes there and back", () => {
    const seq = [0, 1, 2, 3, 4, 5, 6, 7].map((i) => frameAt({ fps: 1, loop: true, palindrome: true }, 4, i));
    expect(seq).toEqual([0, 1, 2, 3, 2, 1, 0, 1]);
  });
});

describe("scanAnimations on a PDF made with the animate package", () => {
  const bytes = new Uint8Array(fs.readFileSync(new URL("../fixtures/animated-slides.pdf", import.meta.url)));
  it("finds the animation, its page, speed and frames", async () => {
    const scan = await scanAnimations(bytes);
    expect(scan.animations).toHaveLength(1);
    const a = scan.animations[0]!;
    expect(a).toMatchObject({ id: "anm0", page: 2, fps: 6, loop: true, palindrome: false, autoplay: true });
    expect(a.framePages).toHaveLength(6);
    expect(a.rect[2]).toBeGreaterThan(a.rect[0]);
    expect(a.rect[3]).toBeGreaterThan(a.rect[1]);
  });
  it("puts each frame on its own page of the copy", async () => {
    const scan = await scanAnimations(bytes);
    const original = (await PDFDocument.load(bytes)).getPageCount();
    const copy = await PDFDocument.load(scan.frameFile!);
    expect(copy.getPageCount()).toBe(original + 6);
    expect(scan.animations[0]!.framePages).toEqual([1, 2, 3, 4, 5, 6].map((i) => original + i));
  });
  it("finds nothing in an ordinary PDF or in bytes that are not a PDF", async () => {
    const plain = new Uint8Array(fs.readFileSync(new URL("../fixtures/syllabus-text.pdf", import.meta.url)));
    expect((await scanAnimations(plain)).animations).toEqual([]);
    expect(await scanAnimations(new Uint8Array([1, 2, 3]))).toEqual({ animations: [], frameFile: null });
  });
});
