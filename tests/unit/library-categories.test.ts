import { describe, expect, it } from "vitest";
import { categoryName, categoryNameProblems, classify, defaultName, setCustomNames } from "../../src/lib/library-categories";
import { authorsText, filterItems, libraryProblems, normaliseItem, parseAuthors, emptyItem, type LibraryItem } from "../../src/lib/library";
import { parseOpf } from "../../src/lib/library-files";

describe("categories", () => {
  it("puts books in a field from the title", () => {
    expect(classify({ title: "Engineering Electromagnetics" }).id).toBe("electromagnetics");
    expect(classify({ title: "Design of Analog CMOS Integrated Circuits" }).id).toBe("electronics");
    expect(classify({ title: "Introduction to Linear Algebra" }).id).toBe("mathematics");
  });
  it("uses subjects found online", () => {
    expect(classify({ title: "Principles", subjects: ["Machine learning", "Neural networks"] }).id).toBe("computing");
  });
  it("falls back to Other", () => {
    expect(classify({ title: "Untitled scan 4" }).id).toBe("other");
    expect(categoryName("zzz")).toBe("Other");
  });
});

describe("authors and checks", () => {
  it("splits author lists", () => {
    expect(parseAuthors("A. Kumar; B. Rao")).toEqual(["A. Kumar", "B. Rao"]);
    expect(parseAuthors("Hayt, W.")).toEqual(["W. Hayt"]);
    expect(parseAuthors("Ann Lee, Bob Roy")).toEqual(["Ann Lee", "Bob Roy"]);
    expect(authorsText(["A", "B"])).toBe("A; B");
  });
  const base = emptyItem({ name: "my_book.pdf", size: 10, type: "pdf", path: "local:1" });
  it("needs a title and an author", () => {
    expect(libraryProblems(base)).toContain("Add at least one author.");
    expect(libraryProblems({ ...base, authors: ["A"] })).toEqual([]);
    expect(base.title).toBe("my book");
  });
  it("rejects a bad ISBN, DOI, year and cover", () => {
    const p = libraryProblems({ ...base, authors: ["A"], isbn: "123", doi: "x", year: 12, coverUrl: "javascript:alert(1)" });
    expect(p.length).toBe(4);
  });
  it("normalises and categorises automatically unless chosen by hand", () => {
    const n = normaliseItem({ ...base, title: "  Engineering   Electromagnetics ", authors: ["A"], isbn: "0-306-40615-2", doi: "https://doi.org/10.1000/ABC" });
    expect(n.title).toBe("Engineering Electromagnetics");
    expect(n.isbn).toBe("9780306406157");
    expect(n.doi).toBe("10.1000/abc");
    expect(n.category).toBe("electromagnetics");
    expect(normaliseItem({ ...n, categoryManual: true, category: "humanities" }).category).toBe("humanities");
  });
});

describe("searching the shelf", () => {
  const mk = (title: string, authors: string[], year: number, category: string, createdAt: string): LibraryItem => ({ ...emptyItem({ name: "a.pdf", size: 1, type: "pdf", path: title }), title, authors, year, category, createdAt });
  const items = [mk("Optics", ["Hecht"], 2016, "electromagnetics", "2026-01-01"), mk("Algorithms", ["Cormen"], 2009, "computing", "2026-02-01")];
  it("finds by any field, filters and sorts", () => {
    expect(filterItems(items, { query: "hecht 2016", kind: "all", category: "all", sort: "title" }).map((i) => i.title)).toEqual(["Optics"]);
    expect(filterItems(items, { query: "", kind: "all", category: "computing", sort: "title" }).map((i) => i.title)).toEqual(["Algorithms"]);
    expect(filterItems(items, { query: "", kind: "all", category: "all", sort: "added" }).map((i) => i.title)).toEqual(["Algorithms", "Optics"]);
    expect(filterItems(items, { query: "", kind: "paper", category: "all", sort: "added" })).toEqual([]);
  });
});

describe("EPUB package file", () => {
  const opf = `<?xml version="1.0"?><package xmlns="http://www.idpf.org/2007/opf"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:opf="http://www.idpf.org/2007/opf">
    <dc:title>Waves &amp; Fields</dc:title><dc:creator opf:role="aut">Jane Roy</dc:creator><dc:creator>Sam Das</dc:creator>
    <dc:identifier opf:scheme="ISBN">urn:isbn:9780306406157</dc:identifier><dc:publisher>Acme Press</dc:publisher><dc:date>2014-05-01</dc:date><dc:language>en</dc:language><dc:subject>Physics</dc:subject>
    <meta name="cover" content="cvr"/></metadata><manifest><item id="cvr" href="images/cover.jpg" media-type="image/jpeg"/><item id="c1" href="c1.xhtml" media-type="application/xhtml+xml"/></manifest></package>`;
  it("reads title, authors, identifiers and the cover file", () => {
    const o = parseOpf(opf);
    expect(o).toMatchObject({ title: "Waves & Fields", authors: ["Jane Roy", "Sam Das"], publisher: "Acme Press", language: "en", subjects: ["Physics"], coverHref: "images/cover.jpg" });
    expect(o.identifiers.join(" ")).toContain("9780306406157");
  });
});

describe("renaming categories", () => {
  it("shows a person's own name, and the suggested one after a reset", () => {
    setCustomNames({ electromagnetics: "Field theory" });
    expect(categoryName("electromagnetics")).toBe("Field theory");
    expect(categoryName("computing")).toBe(defaultName("computing"));
    setCustomNames({});
    expect(categoryName("electromagnetics")).toBe(defaultName("electromagnetics"));
  });
  it("catches blank, long and repeated names", () => {
    setCustomNames({});
    expect(categoryNameProblems({})).toEqual([]);
    expect(categoryNameProblems({ computing: "  " })[0]).toContain("needs a name");
    expect(categoryNameProblems({ computing: "x".repeat(61) })[0]).toContain("too long");
    expect(categoryNameProblems({ computing: "Physics" })[0]).toContain("both called");
    expect(categoryNameProblems({ computing: "physics" })[0]).toContain("both called");
  });
});
