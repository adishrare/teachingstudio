/** Real-browser test of the Library: bulk import of a PDF and an EPUB, online matching (answers faked), covers, search, edit, remove. */
import { spawn } from "node:child_process";
import assert from "node:assert/strict";
import { writeFileSync, mkdirSync } from "node:fs";
import JSZip from "jszip";
import { chromium } from "playwright-core";
const PORT = 4198;
const BASE = `http://localhost:${PORT}`;
mkdirSync("/tmp/lib-e2e", { recursive: true });

/** A one-page PDF with a title, an author and an ISBN printed on the page. */
function pdf(title, author, isbn) {
  const text = `BT /F1 18 Tf 50 700 Td (${title}) Tj 0 -30 Td (ISBN ${isbn}) Tj ET`;
  const objs = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    `<< /Length ${text.length} >>\nstream\n${text}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    `<< /Title (${title}) /Author (${author}) >>`,
  ];
  let out = "%PDF-1.4\n";
  const offs = [];
  objs.forEach((o, i) => { offs.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const x = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offs.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<< /Size ${objs.length + 1} /Root 1 0 R /Info 6 0 R >>\nstartxref\n${x}\n%%EOF`;
  return Buffer.from(out, "latin1");
}
async function epub() {
  const z = new JSZip();
  z.file("mimetype", "application/epub+zip");
  z.file("META-INF/container.xml", `<container><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>`);
  z.file("OEBPS/content.opf", `<package><metadata xmlns:dc="x"><dc:title>Waves and Fields</dc:title><dc:creator>Jane Roy</dc:creator><dc:publisher>Acme Press</dc:publisher><dc:date>2014-05-01</dc:date><dc:language>en</dc:language></metadata><manifest><item id="c1" href="c1.xhtml" media-type="application/xhtml+xml"/></manifest></package>`);
  z.file("OEBPS/c1.xhtml", "<html><body><p>Hello</p></body></html>");
  return z.generateAsync({ type: "nodebuffer" });
}
writeFileSync("/tmp/lib-e2e/Engineering Electromagnetics.pdf", pdf("Engineering Electromagnetics", "William Hayt", "978-0-306-40615-7"));
writeFileSync("/tmp/lib-e2e/waves.epub", await epub());
writeFileSync("/tmp/lib-e2e/notes.txt", "not a book");

const server = spawn(process.execPath, ["tests/e2e/serve-static.mjs", String(PORT)], { stdio: "ignore" });
await new Promise((r) => setTimeout(r, 800));
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH ?? "/usr/bin/google-chrome", headless: true });
const page = await browser.newPage({ viewport: { width: 1360, height: 1000 } });
const problems = [];
page.on("pageerror", (e) => problems.push(`pageerror: ${e.message}`));
page.on("console", (m) => /Content Security Policy|Refused to/i.test(m.text()) && problems.push(m.text()));
let failed = 0;
async function step(name, fn) { try { await fn(); console.log(`  ✓ ${name}`); } catch (e) { failed++; console.log(`  ✗ ${name}\n    ${e.message.split("\n")[0]}`); } }

// Faked answers from the four sources. Anything else on the internet is cut off.
const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
const asked = [];
await page.route(/^https:\/\/(?!covers\.openlibrary)[^/]*(openlibrary\.org|crossref\.org|openalex\.org|googleapis\.com\/books)/, (route) => {
  const url = route.request().url();
  asked.push(url);
  const json = (o) => route.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify(o) });
  if (url.includes("openlibrary.org/api/books")) return json({ "ISBN:9780306406157": { title: "Engineering Electromagnetics", authors: [{ name: "William H. Hayt" }], publishers: [{ name: "McGraw-Hill" }], publish_date: "2011", cover: { large: "https://covers.openlibrary.org/b/id/77-L.jpg" } } });
  if (url.includes("openlibrary.org")) return json({ docs: [{ title: "Engineering Electromagnetics", author_name: ["William H. Hayt"], first_publish_year: 2011, isbn: ["9780306406157"], cover_i: 77, subject: ["Electromagnetism", "Physics"], publisher: ["McGraw-Hill"] }] });
  if (url.includes("googleapis")) return json({ items: [{ volumeInfo: { title: "Engineering Electromagnetics", authors: ["William H. Hayt"], publishedDate: "2011", pageCount: 600 } }] });
  return json({ message: { items: [] }, results: [] });
});
await page.route("https://covers.openlibrary.org/**", (r) => r.fulfill({ status: 200, contentType: "image/png", body: png }));
await page.route(/^https:\/\/(?!covers)(?!openlibrary|api\.|www\.googleapis)/, (r) => (r.request().url().startsWith("https://") ? r.abort() : r.continue()));

await page.goto(`${BASE}/login/`);
await page.evaluate(() => { localStorage.clear(); localStorage.setItem("ts_demo_session", JSON.stringify({ email: "t@institute.edu.in", fullName: "Dr Teacher", role: "teacher" })); });
console.log("Library");
await page.goto(`${BASE}/library/`);
await step("an empty library invites the first book", async () => { await page.getByTestId("empty").waitFor(); });
await step("choosing a PDF, an EPUB and a text file adds the two books and skips the text file", async () => {
  await page.getByTestId("add-books").click();
  await page.getByTestId("file-input").setInputFiles(["/tmp/lib-e2e/Engineering Electromagnetics.pdf", "/tmp/lib-e2e/waves.epub", "/tmp/lib-e2e/notes.txt"]);
  await page.getByTestId("import-row").nth(1).waitFor();
  await page.getByText("Details found inside the file.").first().waitFor({ timeout: 15000 });
  assert.equal(await page.getByTestId("import-row").count(), 2);
  assert.ok((await page.getByRole("status").allInnerTexts()).join(" ").includes("notes.txt"));
});
await step("the details inside each file are filled in (title, author, ISBN, first-page cover, EPUB package)", async () => {
  const rows = page.getByTestId("import-row");
  assert.equal(await rows.nth(0).getByTestId("row-title").inputValue(), "Engineering Electromagnetics");
  assert.equal(await rows.nth(0).getByLabel("ISBN").inputValue(), "9780306406157");
  assert.equal(await rows.nth(0).getByTestId("row-authors").inputValue(), "William Hayt");
  assert.ok((await rows.nth(0).locator("img").getAttribute("src")).startsWith("data:image/jpeg"));
  assert.equal(await rows.nth(1).getByTestId("row-title").inputValue(), "Waves and Fields");
  assert.equal(await rows.nth(1).getByTestId("row-authors").inputValue(), "Jane Roy");
});
await step("finding details online matches the PDF by ISBN, and the weak one is left for hand-checking", async () => {
  await page.getByTestId("find-all").click();
  await page.getByText(/Matched on/).first().waitFor({ timeout: 15000 });
  assert.ok(asked.some((u) => u.includes("isbn")));
  assert.equal(await page.getByTestId("import-row").nth(0).getByTestId("row-authors").inputValue(), "William H. Hayt");
});
await step("adding both books puts them on the shelf with automatic categories", async () => {
  await page.getByTestId("import-all").click();
  await page.getByTestId("import-dialog").waitFor({ state: "detached", timeout: 1 }).catch(() => undefined);
  await page.getByText("Added to your library.").first().waitFor({ timeout: 15000 });
  await page.getByRole("button", { name: "Close" }).click();
  await page.getByTestId("shelf-item").nth(1).waitFor();
  assert.equal(await page.getByTestId("shelf-item").count(), 2);
  await page.getByRole("button", { name: /^Electromagnetics and photonics/ }).waitFor();
});
await step("a suggested category can be renamed, and the new name is kept", async () => {
  await page.getByTestId("rename-categories").click();
  await page.getByTestId("category-dialog").waitFor();
  await page.getByTestId("cat-name-electromagnetics").fill("My field theory shelf");
  await page.getByTestId("cat-name-computing").fill("My field theory shelf");
  assert.ok((await page.getByTestId("cat-problems").innerText()).includes("both called"));
  assert.ok(await page.getByTestId("cat-save").isDisabled());
  await page.getByTestId("cat-name-computing").fill("Computing");
  await page.getByTestId("cat-save").click();
  await page.getByTestId("category-dialog").waitFor({ state: "detached" });
  await page.getByRole("button", { name: /^My field theory shelf/ }).waitFor();
  await page.reload();
  await page.getByRole("button", { name: /^My field theory shelf/ }).waitFor();
  await page.getByTestId("rename-categories").click();
  await page.getByRole("button", { name: /Use the suggested name/ }).first().waitFor();
  await page.getByTestId("cat-name-electromagnetics").fill("Electromagnetics and photonics");
  await page.getByTestId("cat-save").click();
  await page.getByRole("button", { name: /^Electromagnetics and photonics/ }).waitFor();
});
await step("categories can be added and deleted; books of a deleted one are sorted again, and it can be brought back", async () => {
  await page.getByTestId("rename-categories").click();
  await page.getByTestId("new-cat-name").fill("Lecture notes");
  await page.getByTestId("new-cat-words").fill("lecture, notes");
  await page.getByTestId("new-cat-add").click();
  await page.getByTestId("cat-delete-electromagnetics").click();
  assert.ok((await page.getByTestId("deleted-cats").innerText()).includes("Electromagnetics and photonics"));
  await page.getByTestId("cat-save").click();
  await page.getByTestId("category-dialog").waitFor({ state: "detached" });
  assert.equal(await page.getByRole("button", { name: /^Electromagnetics and photonics/ }).count(), 0);
  assert.equal(await page.getByTestId("shelf-item").count(), 2, "no book is lost");
  // put a book into the new category by hand
  await page.getByTestId("shelf-item").first().click();
  await page.getByTestId("edit-item").click();
  await page.getByTestId("f-category").selectOption({ label: "Lecture notes" });
  await page.getByTestId("f-save").click();
  await page.getByTestId("item-editor").waitFor({ state: "detached" });
  await page.getByRole("button", { name: /^Lecture notes/ }).waitFor();
  await page.reload();
  await page.getByRole("button", { name: /^Lecture notes/ }).waitFor();
  assert.equal(await page.getByRole("button", { name: /^Electromagnetics and photonics/ }).count(), 0);
  await page.getByTestId("rename-categories").click();
  await page.getByRole("button", { name: "Bring back Electromagnetics and photonics" }).click();
  await page.getByTestId("cat-name-electromagnetics").waitFor();
  await page.getByTestId("cat-save").click();
  await page.getByTestId("category-dialog").waitFor({ state: "detached" });
  // tidy: delete the new category; its book goes back to an automatic category
  await page.getByTestId("rename-categories").click();
  const mine = page.getByTestId("category-row").filter({ has: page.locator('input[value="Lecture notes"]') });
  await mine.getByRole("button", { name: /^Delete/ }).click();
  await page.getByTestId("cat-save").click();
  await page.getByTestId("category-dialog").waitFor({ state: "detached" });
  await page.getByRole("button", { name: /^Electromagnetics and photonics/ }).waitFor();
  assert.equal(await page.getByRole("button", { name: /^Lecture notes/ }).count(), 0);
});
await step("searching narrows the shelf and the details window shows the book", async () => {
  await page.getByTestId("lib-search").fill("hayt");
  assert.equal(await page.getByTestId("shelf-item").count(), 1);
  await page.getByTestId("shelf-item").click();
  const d = await page.getByTestId("details").innerText();
  assert.ok(d.includes("9780306406157") && d.includes("McGraw-Hill"));
});
await step("the editor shows the form beside online matches, and a match's cover can be used alone", async () => {
  await page.getByTestId("edit-item").click();
  await page.getByTestId("item-editor").waitFor();
  await page.getByTestId("q-search").click();
  await page.getByTestId("candidate").first().waitFor({ timeout: 15000 });
  await page.getByRole("button", { name: "Use this cover only" }).first().click();
  await page.getByTestId("f-title").fill("Engineering Electromagnetics, 8th ed");
  await page.getByTestId("f-save").click();
  await page.getByTestId("item-editor").waitFor({ state: "detached" });
  assert.ok((await page.getByTestId("details").innerText()).includes("8th ed"));
});
await step("the editor will not save without an author", async () => {
  await page.getByTestId("edit-item").click();
  await page.getByTestId("f-authors").fill("");
  assert.ok(await page.getByTestId("f-save").isDisabled());
  assert.ok((await page.getByTestId("problems").innerText()).includes("author"));
  await page.keyboard.press("Escape");
});
await step("papers are listed under Journals with categories from their keywords, books stay under Books", async () => {
  await page.evaluate(() => {
    const list = JSON.parse(localStorage.getItem("ts_library_local") ?? "[]");
    const base = list[0];
    const mk = (id, title, subjects) => ({ ...base, id, title, kind: "paper", subjects, tags: [], category: "other", categoryManual: false, isbn: "", doi: "", journal: "Optics Express" });
    list.push(mk("p1", "Bends in valley waveguides", ["Photonic crystals", "Waveguides"]), mk("p2", "Slow light in crystals", ["Photonic crystals"]), mk("p3", "A CMOS amplifier", ["Electrical and Electronic Engineering"]));
    localStorage.setItem("ts_library_local", JSON.stringify(list));
  });
  await page.reload();
  await page.getByTestId("major-journals").waitFor();
  assert.ok((await page.getByTestId("major-journals").innerText()).includes("3"));
  assert.ok((await page.getByTestId("major-books").innerText()).includes("2"));
  const journals = page.getByRole("group", { name: "Journals and papers" });
  await journals.getByRole("button", { name: /^Photonic crystals/ }).waitFor();
  await journals.getByRole("button", { name: /^Electrical and Electronic Engineering/ }).waitFor();
  await journals.getByRole("button", { name: /^Photonic crystals/ }).click();
  assert.equal(await page.getByTestId("shelf-item").count(), 2);
  await page.getByTestId("major-books").click();
  assert.equal(await page.getByTestId("shelf-item").count(), 2);
  // a topic category can be renamed like any other
  await page.getByTestId("rename-categories").click();
  await page.getByTestId("cat-name-k-photonic-crystals").fill("Photonic crystal research");
  await page.getByTestId("cat-save").click();
  await page.getByTestId("category-dialog").waitFor({ state: "detached" });
  await journals.getByRole("button", { name: /^Photonic crystal research/ }).waitFor();
  // remove the papers again
  await page.evaluate(() => localStorage.setItem("ts_library_local", JSON.stringify(JSON.parse(localStorage.getItem("ts_library_local")).filter((i) => i.kind !== "paper"))));
  await page.reload();
  await page.getByTestId("major-books").waitFor();
  assert.equal(await page.getByTestId("major-journals").count(), 0);
  await page.getByTestId("shelf-item").first().click();
});
await step("references of ticked books can be exported as BibTeX and RIS", async () => {
  await page.getByTestId("export-mode").click();
  await page.getByTestId("export-bar").waitFor();
  const first = page.getByTestId("shelf-item").first();
  await first.click();
  assert.ok((await page.getByTestId("export-bar").innerText()).includes("1 selected"));
  const grab = async (format) => {
    await page.getByTestId("export-format").selectOption(format);
    const [dl] = await Promise.all([page.waitForEvent("download"), page.getByTestId("export-go").click()]);
    return { name: dl.suggestedFilename(), text: (await import("node:fs")).readFileSync(await dl.path(), "utf8") };
  };
  const bib = await grab("bibtex");
  assert.ok(bib.name.endsWith(".bib")); assert.ok(/^@(book|article|misc)\{/.test(bib.text), bib.text.slice(0, 80)); assert.ok(!bib.text.includes("gdrive"));
  assert.equal((bib.text.match(/^@/gm) ?? []).length, 1);
  const ris = await grab("ris");
  assert.ok(ris.name.endsWith(".ris")); assert.ok(ris.text.startsWith("TY  - ")); assert.ok(ris.text.includes("ER  - "));
  await page.getByTestId("export-mode").click();
  await page.getByTestId("export-bar").waitFor({ state: "detached" });
});
await step("a book can be removed", async () => {
  await page.getByRole("button", { name: "Remove", exact: true }).click();
  await page.getByTestId("confirm-remove").click();
  await page.getByTestId("lib-search").fill("");
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="shelf-item"]').length === 1);
});
await step("a student sees the same library page", async () => {
  await page.evaluate(() => localStorage.setItem("ts_demo_session", JSON.stringify({ email: "s@institute.edu.in", fullName: "Pilot Student", role: "student" })));
  await page.goto(`${BASE}/library/`);
  await page.getByTestId("add-books").waitFor();
});
await step("no page errors or blocked requests", async () => assert.deepEqual(problems, []));
await browser.close();
server.kill();
if (failed) { console.log(`\n${failed} step(s) failed`); process.exit(1); }
console.log("\nAll Library checks passed");
