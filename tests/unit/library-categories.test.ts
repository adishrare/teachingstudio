import { describe, expect, it } from "vitest";
import { categoryName, allCategories, categoryNameProblems, classify, defaultName, hiddenCategories, parseKeywords, prefsToRows, rowsToPrefs, setCategoryPrefs, setCustomNames, categoryFor, forgetTopics, isTopicId, majorOf, paperTerms, pickTopic, termFrequency, topicId } from "../../src/lib/library-categories";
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

describe("adding and deleting categories", () => {
  const mine = { id: "c-abcd1234", name: "Lecture notes", keywords: ["lecture", "notes"] };
  it("lists suggested categories, the person's own, then Other; deleted ones are put away", () => {
    setCategoryPrefs({ hidden: ["chemistry"], custom: [mine] });
    const ids = allCategories().map((c) => c.id);
    expect(ids).not.toContain("chemistry");
    expect(ids.slice(-2)).toEqual(["c-abcd1234", "other"]);
    expect(hiddenCategories().map((c) => c.id)).toEqual(["chemistry"]);
    expect(categoryName("c-abcd1234")).toBe("Lecture notes");
    setCategoryPrefs({});
  });
  it("sorts into the person's own category by their words, and never into a deleted one", () => {
    setCategoryPrefs({ custom: [mine] });
    expect(classify({ title: "Lecture notes on waves" }).id).toBe("c-abcd1234");
    setCategoryPrefs({ hidden: ["chemistry"] });
    expect(classify({ title: "Organic chemistry" }).id).toBe("other");
    setCategoryPrefs({});
    expect(classify({ title: "Organic chemistry" }).id).toBe("chemistry");
  });
  it("turns choices into database rows and back", () => {
    const p = { names: { physics: "My physics", other: "Misc" }, hidden: ["chemistry"], custom: [mine] };
    const rows = prefsToRows(p);
    expect(rows.map((r) => r.category).sort()).toEqual(["c-abcd1234", "chemistry", "other", "physics"]);
    expect(rows.find((r) => r.category === "chemistry")).toMatchObject({ hidden: true, name: defaultName("chemistry") });
    expect(rowsToPrefs(rows)).toMatchObject({ hidden: ["chemistry"], names: { physics: "My physics", other: "Misc" }, custom: [mine] });
    expect(prefsToRows({ names: { physics: "Physics" }, hidden: [], custom: [] })).toEqual([]);
  });
  it("cleans typed words and catches a blank or repeated name in a list", () => {
    expect(parseKeywords(" Lecture, notes;LECTURE\n ")).toEqual(["lecture", "notes"]);
    expect(categoryNameProblems([{ id: "c-abcd1234", name: " " }])[0]).toContain("needs a name");
    expect(categoryNameProblems([{ id: "a", name: "X" }, { id: "b", name: "x" }])[0]).toContain("both called");
  });
});

describe("Books and Journals", () => {
  const paper = (subjects: string[], kind = "paper") => ({ title: "A study", kind, subjects });
  it("reads papers, journals and theses as journals, the rest as books", () => {
    expect(["paper", "journal", "thesis"].map(majorOf)).toEqual(["journals", "journals", "journals"]);
    expect(["book", "standard", "other"].map(majorOf)).toEqual(["books", "books", "books"]);
  });
  it("cleans a paper's keywords", () => {
    expect(paperTerms({ subjects: ["  Photonic   crystals ", "photonic crystals", "x", "12345", "Condensed Matter Physics"], tags: ["Waveguides"] })).toEqual(["Photonic crystals", "Condensed Matter Physics", "Waveguides"]);
    expect(isTopicId(topicId("Condensed Matter Physics"))).toBe(true);
    expect(topicId("Condensed Matter Physics")).toBe("k-condensed-matter-physics");
  });
  it("takes the keyword most papers share, then the most widely used field name", () => {
    forgetTopics(); setCategoryPrefs({});
    const a = paper(["Photonic crystals", "Electrical and Electronic Engineering"]);
    const b = paper(["Photonic crystals", "Waveguides"]);
    const c = paper(["Waveguides", "Photonic crystals"]);
    expect(pickTopic(a, termFrequency([a, b, c]))?.name).toBe("Photonic crystals");
    const alone = paper(["Some rare idea", "Electrical and Electronic Engineering"]);
    expect(pickTopic(alone, termFrequency([alone]))?.name).toBe("Electrical and Electronic Engineering");
    expect(pickTopic(paper([]))).toBeNull();
  });
  it("sorts a book by subject and a paper by its keywords, and skips a topic that was put away", () => {
    forgetTopics(); setCategoryPrefs({});
    expect(categoryFor({ title: "Organic chemistry", kind: "book" }).id).toBe("chemistry");
    expect(categoryFor({ title: "Organic chemistry", kind: "paper", subjects: ["Catalysis"] }).id).toBe("k-catalysis");
    expect(categoryFor({ title: "Organic chemistry", kind: "paper" }).id).toBe("chemistry");
    setCategoryPrefs({ hidden: ["k-catalysis"] });
    expect(categoryFor({ title: "Plain paper", kind: "paper", subjects: ["Catalysis", "Polymers"] }).id).toBe("k-polymers");
    setCategoryPrefs({});
  });
  it("lists and renames topic categories like the suggested ones", () => {
    forgetTopics(); setCategoryPrefs({});
    pickTopic(paper(["Metamaterials"]));
    expect(allCategories().map((c) => c.id)).toContain("k-metamaterials");
    setCategoryPrefs({ names: { "k-metamaterials": "Artificial media" } });
    expect(categoryName("k-metamaterials")).toBe("Artificial media");
    expect(prefsToRows({ names: { "k-metamaterials": "Artificial media" }, hidden: [], custom: [] })).toEqual([{ category: "k-metamaterials", name: "Artificial media", hidden: false, keywords: [] }]);
    setCategoryPrefs({ hidden: ["k-metamaterials"] });
    expect(hiddenCategories().map((c) => c.id)).toContain("k-metamaterials");
    setCategoryPrefs({}); forgetTopics();
  });
});
