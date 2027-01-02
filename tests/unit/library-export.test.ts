import { describe, expect, it } from "vitest";
import { EXPORT_FORMATS, bibtexKeys, exportFileName, exportItems, splitName, toBibtex, toCsl, toCsv, toEndnote, toJson, toRis, toText } from "../../src/lib/library-export";
import type { LibraryItem } from "../../src/lib/library";

const base: LibraryItem = {
  id: "1", kind: "paper", title: "Bends in valley photonic crystal waveguides & more", authors: ["Ada Lovelace", "Babbage, Charles"], isbn: "", doi: "10.1234/valley.2022.001", year: 2022,
  publisher: "", journal: "Open Optics Journal", edition: "", language: "en", pages: null, abstract: "We study bends.\nIn detail.", subjects: ["Photonic crystals"], tags: ["valley"], category: "k-photonic-crystals",
  categoryManual: false, coverUrl: "", filePath: "gdrive:SECRET", fileName: "a.pdf", fileType: "pdf", fileSize: 1, source: "", lastLocation: "", createdAt: "2027-01-01", updatedAt: "2027-01-01",
};
const book: LibraryItem = { ...base, id: "2", kind: "book", title: "Electromagnetics", authors: ["R. K. Shevgaonkar"], journal: "", publisher: "Tata McGraw-Hill", year: 2005, doi: "", isbn: "9780070591318", edition: "2nd", subjects: [], tags: [] };

describe("splitName", () => {
  it("handles both name orders and particles", () => {
    expect(splitName("Ada Lovelace")).toEqual({ family: "Lovelace", given: "Ada" });
    expect(splitName("Babbage, Charles")).toEqual({ family: "Babbage", given: "Charles" });
    expect(splitName("Ludwig van Beethoven")).toEqual({ family: "van Beethoven", given: "Ludwig" });
    expect(splitName("Plato")).toEqual({ family: "Plato", given: "" });
  });
});

describe("export formats", () => {
  it("BibTeX: an article and a book with unique keys and escaped characters", () => {
    const out = toBibtex([base, book]);
    expect(out).toContain("@article{lovelace2022bends,");
    expect(out).toContain("author = {Lovelace, Ada and Babbage, Charles}");
    expect(out).toContain("title = {{Bends in valley photonic crystal waveguides \\& more}}");
    expect(out).toContain("journal = {Open Optics Journal}");
    expect(out).toContain("@book{shevgaonkar2005electromagnetics,");
    expect(out).toContain("publisher = {Tata McGraw-Hill}");
    expect(out).toContain("isbn = {9780070591318}");
    expect(out).not.toContain("SECRET");
  });
  it("BibTeX keys stay unique", () => {
    expect(bibtexKeys([base, { ...base, id: "x" }])).toEqual(["lovelace2022bends", "lovelace2022bendsa"]);
  });
  it("RIS has a record per item, ended by ER", () => {
    const out = toRis([base, book]);
    expect(out).toContain("TY  - JOUR");
    expect(out).toContain("AU  - Lovelace, Ada");
    expect(out).toContain("JO  - Open Optics Journal");
    expect(out).toContain("KW  - valley");
    expect(out).toContain("TY  - BOOK");
    expect((out.match(/ER {2}- /g) ?? []).length).toBe(2);
    expect(out).toContain("AB  - We study bends. In detail.");
  });
  it("EndNote tagged format", () => {
    const out = toEndnote([base, book]);
    expect(out).toContain("%0 Journal Article");
    expect(out).toContain("%A Babbage, Charles");
    expect(out).toContain("%J Open Optics Journal");
    expect(out).toContain("%0 Book");
    expect(out).toContain("%@ 9780070591318");
  });
  it("CSV quotes, guards formulas and starts with a byte-order mark", () => {
    const out = toCsv([{ ...base, title: '=HYPERLINK("x"), risky' }, book]);
    expect(out.startsWith("\uFEFFType,Title,Authors")).toBe(true);
    expect(out).toContain(`"'=HYPERLINK(""x""), risky"`);
    expect(out).toContain("Ada Lovelace; Babbage, Charles");
    expect(out).not.toContain("gdrive");
  });
  it("JSON and CSL JSON parse and carry the details, not the file", () => {
    const j = JSON.parse(toJson([base, book], () => "Photonic crystals"));
    expect(j[0]).toMatchObject({ type: "paper", doi: "10.1234/valley.2022.001", category: "Photonic crystals", url: "https://doi.org/10.1234/valley.2022.001" });
    expect(JSON.stringify(j)).not.toContain("gdrive");
    const c = JSON.parse(toCsl([base, book]));
    expect(c[0]).toMatchObject({ type: "article-journal", DOI: "10.1234/valley.2022.001", "container-title": "Open Optics Journal", issued: { "date-parts": [[2022]] } });
    expect(c[0].author[0]).toEqual({ family: "Lovelace", given: "Ada" });
    expect(c[1].type).toBe("book");
  });
  it("plain list is sorted by author and formatted", () => {
    const out = toText([base, book]);
    expect(out.indexOf("Lovelace")).toBeLessThan(out.indexOf("Shevgaonkar"));
    expect(out).toContain("Lovelace, A., & Babbage, C. (2022). Bends in valley photonic crystal waveguides & more. Open Optics Journal. https://doi.org/10.1234/valley.2022.001");
    expect(out).toContain("Shevgaonkar, R. K. (2005). Electromagnetics. (2nd). Tata McGraw-Hill.");
  });
  it("every listed format works and has a file name", () => {
    for (const f of EXPORT_FORMATS) {
      expect(exportItems(f.id, [base, book]).length).toBeGreaterThan(20);
      expect(exportFileName(f.id, new Date("2027-01-02T10:00:00Z"))).toMatch(/^library-references-2027-01-02.*\.\w+$/);
    }
  });
});
