/** Real-browser test of the Library reader: PDF and EPUB, highlights with comments, bookmarks, resume, full screen. */
import { spawn } from "node:child_process";
import assert from "node:assert/strict";
import { writeFileSync, mkdirSync } from "node:fs";
import JSZip from "jszip";
import { chromium } from "playwright-core";
const PORT = 4197;
const BASE = `http://localhost:${PORT}`;
mkdirSync("/tmp/lib-e2e", { recursive: true });

function pdf3() {
  const pages = ["Wave equation first page", "Second page about fields", "Third page ends here"];
  const objs = ["<< /Type /Catalog /Pages 2 0 R /Outlines 11 0 R >>", `<< /Type /Pages /Kids [${pages.map((_, i) => `${3 + i * 2} 0 R`).join(" ")}] /Count 3 >>`];
  pages.forEach((t, i) => {
    const text = `BT /F1 24 Tf 60 700 Td (${t}) Tj ET`;
    objs.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents ${4 + i * 2} 0 R /Resources << /Font << /F1 9 0 R >> >>${i === 0 ? " /Annots [14 0 R]" : ""} >>`);
    objs.push(`<< /Length ${text.length} >>\nstream\n${text}\nendstream`);
  });
  objs.push("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>");
  objs.push("<< /Title (Reader Test Book) /Author (Test Author) >>");
  objs.push("<< /Type /Outlines /First 12 0 R /Last 13 0 R /Count 2 >>");
  objs.push("<< /Title (Chapter A) /Parent 11 0 R /Next 13 0 R /Dest [3 0 R /Fit] >>");
  objs.push("<< /Title (Chapter B) /Parent 11 0 R /Prev 12 0 R /Dest [7 0 R /Fit] >>");
  objs.push("<< /Type /Annot /Subtype /Link /Rect [60 690 300 730] /Border [0 0 0] /Dest [7 0 R /Fit] >>");
  let out = "%PDF-1.4\n";
  const offs = [];
  objs.forEach((o, i) => { offs.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const x = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offs.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<< /Size ${objs.length + 1} /Root 1 0 R /Info 10 0 R >>\nstartxref\n${x}\n%%EOF`;
  return Buffer.from(out, "latin1");
}
async function epub() {
  const z = new JSZip();
  z.file("mimetype", "application/epub+zip");
  z.file("META-INF/container.xml", `<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>`);
  z.file("OEBPS/content.opf", `<?xml version="1.0"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="id">urn:uuid:1</dc:identifier><dc:title>Reader Test Epub</dc:title><dc:creator>Epub Author</dc:creator><dc:language>en</dc:language></metadata><manifest><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/><item id="c1" href="c1.xhtml" media-type="application/xhtml+xml"/><item id="c2" href="c2.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="c1"/><itemref idref="c2"/></spine></package>`);
  z.file("OEBPS/nav.xhtml", `<?xml version="1.0"?><html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><head><title>Nav</title></head><body><nav epub:type="toc"><ol><li><a href="c1.xhtml">Chapter One</a></li><li><a href="c2.xhtml">Chapter Two</a></li></ol></nav></body></html>`);
  const ch = (t, body) => `<?xml version="1.0"?><html xmlns="http://www.w3.org/1999/xhtml"><head><title>${t}</title></head><body><h1>${t}</h1><p id="p">${body}</p></body></html>`;
  z.file("OEBPS/c1.xhtml", ch("Chapter One", "Light travels as an electromagnetic wave through empty space."));
  z.file("OEBPS/c2.xhtml", ch("Chapter Two", "Second chapter text about interference."));
  return z.generateAsync({ type: "nodebuffer" });
}
writeFileSync("/tmp/lib-e2e/reader-test.pdf", pdf3());
writeFileSync("/tmp/lib-e2e/reader-test.epub", await epub());

const server = spawn(process.execPath, ["tests/e2e/serve-static.mjs", String(PORT)], { stdio: "ignore" });
await new Promise((r) => setTimeout(r, 800));
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH ?? "/usr/bin/google-chrome", headless: true });
const page = await browser.newPage({ viewport: { width: 1360, height: 1000 } });
const problems = [];
page.on("pageerror", (e) => problems.push(`pageerror: ${e.message}`));
page.on("console", (m) => /Content Security Policy|Refused to/i.test(m.text()) && problems.push(m.text()));
let failed = 0;
async function step(name, fn) { try { await fn(); console.log(`  ✓ ${name}`); } catch (e) { failed++; console.log(`  ✗ ${name}\n    ${e.message.split("\n")[0]}`); } }

await page.goto(`${BASE}/login/`);
await page.evaluate(() => { localStorage.clear(); localStorage.setItem("ts_demo_session", JSON.stringify({ email: "s@institute.edu.in", fullName: "Pilot Student", role: "student" })); });
console.log("Library reader");
await page.goto(`${BASE}/library/`);
await step("two books are added", async () => {
  await page.getByTestId("add-books").click();
  await page.getByTestId("file-input").setInputFiles(["/tmp/lib-e2e/reader-test.pdf", "/tmp/lib-e2e/reader-test.epub"]);
  await page.getByText("Details found inside the file.").nth(1).waitFor({ timeout: 20000 });
  await page.getByTestId("import-all").click();
  await page.getByText("Added to your library.").nth(1).waitFor({ timeout: 15000 });
  await page.getByRole("button", { name: "Close" }).click();
  await page.getByTestId("shelf-item").nth(1).waitFor();
});
await step("adding the same book again is noticed and skipped", async () => {
  await page.getByTestId("add-books").click();
  await page.getByTestId("file-input").setInputFiles(["/tmp/lib-e2e/reader-test.pdf"]);
  await page.getByTestId("dup-note").waitFor({ timeout: 20000 });
  assert.ok((await page.getByTestId("dup-note").innerText()).includes("already in your library"));
  await page.waitForFunction(() => document.querySelector('[data-testid="import-all"]').disabled, null, { timeout: 5000 });
  await page.getByRole("checkbox", { name: "Add it anyway" }).check();
  await page.waitForFunction(() => !document.querySelector('[data-testid="import-all"]').disabled, null, { timeout: 5000 });
  await page.getByRole("button", { name: "Close" }).click();
  assert.equal(await page.getByTestId("shelf-item").count(), 2);
});
const openBook = async (title) => {
  await page.getByTestId("shelf-item").filter({ hasText: title }).click();
  await page.getByTestId("open-item").click();
  await page.getByTestId("reader").waitFor();
};

await step("the PDF opens on page 1 with selectable text", async () => {
  await openBook("Reader Test Book");
  await page.getByTestId("pdf-page").locator(".lib-text span").first().waitFor({ timeout: 20000 });
  assert.equal(await page.getByTestId("page-input").inputValue(), "1");
  assert.ok((await page.locator(".lib-text").innerText()).includes("Wave equation"));
});
await step("selecting words offers colours; choosing one saves a highlight and opens the comment box", async () => {
  await page.evaluate(() => {
    const span = document.querySelector(".lib-text span");
    const r = document.createRange();
    r.selectNodeContents(span);
    const s = window.getSelection();
    s.removeAllRanges();
    s.addRange(r);
    document.querySelector('[data-testid="pdf-page"]').dispatchEvent(new PointerEvent("pointerup", { bubbles: true, clientX: 5, clientY: 5 }));
  });
  await page.getByTestId("selection-bar").waitFor();
  await page.getByTestId("hl-green").click();
  await page.getByTestId("comment-editor").waitFor();
  await page.getByTestId("comment-text").fill("Check this against Maxwell");
  await page.getByTestId("comment-save").click();
  await page.getByTestId("highlight-row").waitFor();
  assert.ok((await page.getByTestId("highlight-row").innerText()).includes("Check this against Maxwell"));
  assert.ok((await page.getByTestId("pdf-highlight").count()) >= 1);
});
await step("next page, bookmark it, and the bookmark is listed", async () => {
  await page.getByTestId("next").click();
  await page.waitForFunction(() => document.querySelector('[data-testid="page-input"]').value === "2");
  await page.getByTestId("bookmark").click();
  await page.getByRole("tab", { name: /Bookmarks 1/ }).click();
  assert.ok((await page.getByTestId("bookmark-row").innerText()).includes("Page 2"));
  assert.equal(await page.getByTestId("pdf-highlight").count(), 0, "page 2 has no highlights");
});
await step("full screen turns on and off; there a left click turns to the next page and a right click to the previous", async () => {
  const pageNo = () => page.evaluate(() => document.querySelector('[data-testid="page-input"]').value);
  const area = page.getByTestId("page-area");
  // Not in full screen: a click on the page does nothing.
  await area.click({ position: { x: 20, y: 200 } });
  await area.click({ button: "right", position: { x: 20, y: 200 } }).catch(() => undefined);
  assert.equal(await pageNo(), "2", "clicks do not turn pages outside full screen");
  await page.getByTestId("fullscreen").click();
  await page.waitForFunction(() => Boolean(document.fullscreenElement), null, { timeout: 4000 });
  await area.click({ position: { x: 20, y: 200 } });
  await page.waitForFunction(() => document.querySelector('[data-testid="page-input"]').value === "3");
  await area.click({ button: "right", position: { x: 20, y: 200 } });
  await page.waitForFunction(() => document.querySelector('[data-testid="page-input"]').value === "2");
  await area.click({ button: "right", position: { x: 20, y: 200 } });
  await page.waitForFunction(() => document.querySelector('[data-testid="page-input"]').value === "1");
  await area.click({ position: { x: 20, y: 200 } });
  await page.waitForFunction(() => document.querySelector('[data-testid="page-input"]').value === "2");
  // A drawing tool keeps its own clicks.
  await page.getByTestId("tool-pen").click();
  await page.getByTestId("ink").click({ position: { x: 30, y: 30 } });
  assert.equal(await pageNo(), "2", "a pen tap does not turn the page");
  await page.getByTestId("clear-page").click();
  await page.getByRole("button", { name: "Done" }).click();
  await page.getByTestId("fullscreen").click();
  await page.waitForFunction(() => !document.fullscreenElement, null, { timeout: 4000 });
});
await step("reading resumes on the page where it stopped", async () => {
  await page.waitForTimeout(1500);
  await page.getByRole("link", { name: "Back to library" }).click();
  await page.getByTestId("shelf-item").filter({ hasText: "Reader Test Book" }).click();
  await page.getByTestId("open-item").click();
  await page.getByTestId("reader").waitFor();
  await page.waitForFunction(() => document.querySelector('[data-testid="page-input"]')?.value === "2");
  await page.getByTestId("contents").waitFor({ timeout: 10000 }); // a book with a contents list opens on it
  await page.getByRole("tab", { name: /Highlights/ }).click();
  assert.equal(await page.getByTestId("highlight-row").count(), 1, "the highlight is still there");
});
await step("deleting the highlight removes it from the page", async () => {
  await page.getByTestId("page-input").fill("1");
  await page.getByTestId("pdf-highlight").first().waitFor();
  await page.getByRole("tab", { name: /Highlights/ }).click();
  await page.getByRole("button", { name: "Edit comment" }).click();
  await page.getByRole("button", { name: "Delete" }).click();
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="pdf-highlight"]').length === 0);
  assert.equal(await page.getByTestId("highlight-row").count(), 0);
});

await step("the book's own contents list opens first, and clicking an entry goes to its page", async () => {
  await page.getByRole("tab", { name: "Contents" }).click();
  await page.getByTestId("contents").waitFor();
  assert.ok((await page.getByTestId("contents").innerText()).includes("Chapter B"));
  await page.getByTestId("contents").getByRole("button", { name: /Chapter B/ }).click();
  await page.waitForFunction(() => document.querySelector('[data-testid="page-input"]').value === "3");
  assert.equal(await page.getByTestId("contents").getByRole("button", { name: /Chapter B/ }).getAttribute("aria-current"), "true");
  await page.getByTestId("contents").getByRole("button", { name: /Chapter A/ }).click();
  await page.waitForFunction(() => document.querySelector('[data-testid="page-input"]').value === "1");
});
await step("a link inside the page jumps to its page", async () => {
  await page.getByTestId("pdf-link").first().waitFor({ timeout: 10000 });
  await page.getByTestId("pdf-link").first().click();
  await page.waitForFunction(() => document.querySelector('[data-testid="page-input"]').value === "3");
  await page.getByTestId("page-input").fill("1");
});
await step("up and down arrows scroll the page; Page Down and Page Up turn it", async () => {
  for (let i = 0; i < 3; i++) await page.getByRole("button", { name: "Zoom in" }).click();
  await page.waitForTimeout(600);
  await page.locator("body").click({ position: { x: 5, y: 5 } });
  await page.keyboard.press("ArrowDown");
  await page.waitForFunction(() => document.querySelector('[data-testid="pdf-view"]').scrollTop > 20, null, { timeout: 4000 });
  await page.keyboard.press("ArrowUp");
  await page.waitForFunction(() => document.querySelector('[data-testid="pdf-view"]').scrollTop < 5, null, { timeout: 4000 });
  await page.keyboard.press("PageDown");
  await page.waitForFunction(() => document.querySelector('[data-testid="page-input"]').value === "2");
  await page.keyboard.press("PageUp");
  await page.waitForFunction(() => document.querySelector('[data-testid="page-input"]').value === "1");
  for (let i = 0; i < 3; i++) await page.getByRole("button", { name: "Zoom out" }).click();
  await page.waitForTimeout(600);
});
await step("undo and redo bring a stroke back and forth, and the part eraser cuts a stroke in two", async () => {
  await page.getByTestId("tool-pen").click();
  const b = await page.getByTestId("ink").boundingBox();
  await page.mouse.move(b.x + 100, b.y + 300);
  await page.mouse.down();
  await page.mouse.move(b.x + 300, b.y + 300, { steps: 3 });
  await page.mouse.up();
  const saved = () => page.evaluate(() => JSON.parse(localStorage.getItem("ts_library_notes") || "[]").filter((n) => n.kind === "drawing").map((n) => n.strokes.length));
  await page.waitForFunction(() => JSON.parse(localStorage.getItem("ts_library_notes") || "[]").some((n) => n.kind === "drawing"));
  await page.getByTestId("undo").click();
  await page.waitForFunction(() => !JSON.parse(localStorage.getItem("ts_library_notes") || "[]").some((n) => n.kind === "drawing"));
  await page.getByTestId("redo").click();
  await page.waitForFunction(() => JSON.parse(localStorage.getItem("ts_library_notes") || "[]").some((n) => n.kind === "drawing" && n.strokes.length === 1));
  await page.keyboard.press("Control+z");
  await page.waitForFunction(() => !JSON.parse(localStorage.getItem("ts_library_notes") || "[]").some((n) => n.kind === "drawing"));
  await page.keyboard.press("Control+y");
  await page.waitForFunction(() => JSON.parse(localStorage.getItem("ts_library_notes") || "[]").some((n) => n.kind === "drawing" && n.strokes.length === 1));
  await page.getByTestId("tool-rub").click();
  await page.mouse.move(b.x + 200, b.y + 280);
  await page.mouse.down();
  await page.mouse.move(b.x + 200, b.y + 320, { steps: 4 });
  await page.mouse.up();
  await page.waitForFunction(() => JSON.parse(localStorage.getItem("ts_library_notes") || "[]").some((n) => n.kind === "drawing" && n.strokes.length === 2));
  await page.getByTestId("undo").click();
  await page.waitForFunction(() => JSON.parse(localStorage.getItem("ts_library_notes") || "[]").some((n) => n.kind === "drawing" && n.strokes.length === 1));
  await page.getByTestId("clear-page").click();
  await page.waitForFunction(() => !JSON.parse(localStorage.getItem("ts_library_notes") || "[]").some((n) => n.kind === "drawing"));
  await page.getByRole("button", { name: "Done" }).click();
});
await step("drawing with the pen is kept on the page, and the eraser removes it", async () => {
  await page.getByTestId("tool-pen").click();
  const b = await page.getByTestId("ink").boundingBox();
  await page.mouse.move(b.x + 100, b.y + 200);
  await page.mouse.down();
  await page.mouse.move(b.x + 200, b.y + 260, { steps: 8 });
  await page.mouse.move(b.x + 300, b.y + 220, { steps: 8 });
  await page.mouse.up();
  await page.waitForFunction(() => JSON.parse(localStorage.getItem("ts_library_notes") || "[]").some((n) => n.kind === "drawing" && n.strokes.length === 1));
  const inked = await page.getByTestId("ink").evaluate((c) => c.getContext("2d").getImageData(0, 0, c.width, c.height).data.some((v, i) => i % 4 === 3 && v > 0));
  assert.ok(inked, "the stroke is painted");
  await page.getByTestId("tool-eraser").click();
  await page.mouse.move(b.x + 200, b.y + 260);
  await page.mouse.down();
  await page.mouse.move(b.x + 205, b.y + 262, { steps: 3 });
  await page.mouse.up();
  await page.waitForFunction(() => !JSON.parse(localStorage.getItem("ts_library_notes") || "[]").some((n) => n.kind === "drawing"));
  await page.getByRole("button", { name: "Done" }).click();
});
await step("a captured figure goes into a side note with text, and the note lists it", async () => {
  await page.getByTestId("tool-capture").click();
  const b = await page.getByTestId("ink").boundingBox();
  await page.mouse.move(b.x + 40, b.y + 60);
  await page.mouse.down();
  await page.mouse.move(b.x + 300, b.y + 140, { steps: 6 });
  await page.mouse.up();
  await page.getByTestId("note-editor").waitFor();
  assert.ok((await page.getByTestId("note-image").getAttribute("src")).startsWith("data:image/jpeg"));
  await page.getByTestId("note-title").fill("Wave figure");
  await page.getByTestId("note-text").fill("Redraw this for the lecture");
  await page.getByTestId("note-save").click();
  await page.getByTestId("note-row").waitFor();
  const t = await page.getByTestId("note-row").innerText();
  assert.ok(t.includes("Wave figure") && t.includes("Redraw this") && t.includes("Page 1"), t);
  assert.equal(await page.getByTestId("note-row").locator("img").count(), 1);
});
await step("a plain text note can be added and edited", async () => {
  await page.getByTestId("add-note").click();
  await page.getByTestId("note-text").fill("Second note");
  await page.getByTestId("note-save").click();
  await page.getByTestId("note-row").nth(1).waitFor();
  await page.getByTestId("note-row").nth(1).getByRole("button", { name: "Edit" }).click();
  await page.getByTestId("note-text").fill("Second note, edited");
  await page.getByTestId("note-save").click();
  await page.getByText("Second note, edited").waitFor();
});

await step("the EPUB opens with its chapter and contents", async () => {
  await page.getByRole("link", { name: "Back to library" }).click();
  await openBook("Reader Test Epub");
  const frame = async () => { for (let i = 0; i < 100; i++) { const f = page.frames().find((x) => x !== page.mainFrame() && x.url() !== "about:blank" || false); if (f) return f; await page.waitForTimeout(150); } };
  await page.waitForFunction(() => document.querySelector('[data-testid="epub-view"] iframe'), null, { timeout: 20000 });
  await page.getByTestId("chapter").waitFor();
  await page.getByRole("tab", { name: "Contents" }).click();
  await page.getByRole("button", { name: "Chapter Two" }).waitFor();
  await frame();
});
await step("selecting words in the EPUB makes a highlight with a comment", async () => {
  await page.getByRole("tab", { name: /Highlights/ }).click();
  const handle = await page.locator('[data-testid="epub-view"] iframe').first().elementHandle();
  const fr = await handle.contentFrame();
  await fr.waitForSelector("#p", { timeout: 15000 });
  await fr.evaluate(() => {
    const p = document.getElementById("p");
    const r = document.createRange();
    r.setStart(p.firstChild, 0);
    r.setEnd(p.firstChild, 24);
    const s = window.getSelection();
    s.removeAllRanges();
    s.addRange(r);
    document.dispatchEvent(new Event("selectionchange"));
  });
  await page.getByTestId("selection-bar").waitFor({ timeout: 8000 });
  await page.getByTestId("hl-blue").click();
  await page.getByTestId("comment-text").fill("Key idea");
  await page.getByTestId("comment-save").click();
  const row = page.getByTestId("highlight-row");
  await row.waitFor();
  const t = await row.innerText();
  assert.ok(t.includes("Light travels") && t.includes("Key idea"), t);
});
await step("a chapter from the contents opens, and the page buttons move on", async () => {
  await page.getByRole("tab", { name: "Contents" }).click();
  await page.getByRole("button", { name: "Chapter Two" }).click();
  await page.waitForFunction(() => document.querySelector('[data-testid="chapter"]')?.textContent?.includes("Chapter Two"), null, { timeout: 8000 });
  await page.getByTestId("bookmark").click();
  await page.getByRole("tab", { name: /Bookmarks 1/ }).click();
  assert.ok((await page.getByTestId("bookmark-row").innerText()).includes("Chapter Two"));
});
await step("no page errors or blocked requests", async () => assert.deepEqual(problems, []));
await browser.close();
server.kill();
if (failed) { console.log(`\n${failed} step(s) failed`); process.exit(1); }
console.log("\nAll reader checks passed");
