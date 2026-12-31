import { describe, expect, it } from "vitest";
import { canonicalIsbn, cleanDoi, findIdentifiers, fromCrossref, fromGoogleBooks, fromOpenAlex, fromOpenLibrarySearch, isConfident, isValidDoi, isValidIsbn, isbn10to13, mergeCandidates } from "../../src/lib/library-metadata";

describe("identifiers", () => {
  it("checks ISBN-10 and ISBN-13", () => {
    expect(isValidIsbn("0-306-40615-2")).toBe(true);
    expect(isValidIsbn("978-0-306-40615-7")).toBe(true);
    expect(isValidIsbn("978-0-306-40615-8")).toBe(false);
    expect(isValidIsbn("12345")).toBe(false);
  });
  it("turns ISBN-10 into ISBN-13", () => {
    expect(isbn10to13("0306406152")).toBe("9780306406157");
    expect(canonicalIsbn("0-306-40615-2")).toBe("9780306406157");
  });
  it("cleans and checks DOIs", () => {
    expect(cleanDoi("https://doi.org/10.1000/ABC.123")).toBe("10.1000/abc.123");
    expect(isValidDoi("10.1000/abc.123")).toBe(true);
    expect(isValidDoi("11.1/abc")).toBe(false);
  });
  it("finds an ISBN and a DOI in page text", () => {
    const f = findIdentifiers("Copyright 2019. ISBN 978-0-306-40615-7. Printed in India. doi:10.1038/nature12373.");
    expect(f.isbn).toBe("9780306406157");
    expect(f.doi).toBe("10.1038/nature12373");
  });
  it("does not take a random number as an ISBN", () => {
    expect(findIdentifiers("Phone 9876543210 and 1234567890123").isbn).toBeUndefined();
  });
});

describe("provider answers", () => {
  it("reads Open Library search", () => {
    const [c] = fromOpenLibrarySearch({ docs: [{ title: "Engineering Electromagnetics", author_name: ["William Hayt"], first_publish_year: 1958, isbn: ["9780073380667"], cover_i: 123, subject: ["Electromagnetism"] }] });
    expect(c).toMatchObject({ title: "Engineering Electromagnetics", authors: ["William Hayt"], year: 1958, isbn: "9780073380667", source: "Open Library" });
    expect(c!.coverUrl).toBe("https://covers.openlibrary.org/b/id/123-L.jpg");
  });
  it("reads Crossref", () => {
    const [c] = fromCrossref({ message: { items: [{ title: ["Photonic crystals"], author: [{ given: "S", family: "Mandal" }], DOI: "10.1000/xyz1", issued: { "date-parts": [[2018]] }, "container-title": ["Optics Letters"], type: "journal-article" }] } });
    expect(c).toMatchObject({ title: "Photonic crystals", doi: "10.1000/xyz1", year: 2018, journal: "Optics Letters", kind: "paper" });
    expect(c!.authors).toEqual(["S Mandal"]);
  });
  it("reads Google Books and upgrades the cover to https", () => {
    const [c] = fromGoogleBooks({ items: [{ volumeInfo: { title: "Optics", authors: ["Hecht"], publishedDate: "2016-01-01", industryIdentifiers: [{ type: "ISBN_13", identifier: "9780133977226" }], imageLinks: { thumbnail: "http://books.google.com/x.jpg" } } }] });
    expect(c).toMatchObject({ title: "Optics", year: 2016, isbn: "9780133977226" });
    expect(c!.coverUrl?.startsWith("https://")).toBe(true);
  });
  it("reads OpenAlex", () => {
    const [c] = fromOpenAlex({ results: [{ title: "Valley photonic crystals", publication_year: 2020, doi: "https://doi.org/10.1000/vp1", authorships: [{ author: { display_name: "A B" } }] }] });
    expect(c).toMatchObject({ title: "Valley photonic crystals", year: 2020, doi: "10.1000/vp1" });
  });
  it("survives nonsense", () => {
    expect(fromCrossref(null)).toEqual([]);
    expect(fromGoogleBooks({ items: "x" })).toEqual([]);
    expect(fromOpenAlex(42)).toEqual([]);
  });
});

describe("merging", () => {
  const q = { title: "Engineering Electromagnetics", authors: ["Hayt"] };
  it("joins the same book from two sources and fills gaps", () => {
    const m = mergeCandidates([
      { source: "Open Library", title: "Engineering Electromagnetics", authors: ["William Hayt"], year: 2011, isbn: "9780073380667", subjects: ["Physics"] },
      { source: "Google Books", title: "Engineering Electromagnetics", authors: ["William H. Hayt"], year: 2011, publisher: "McGraw-Hill", coverUrl: "https://x/c.jpg", subjects: [] },
    ], q);
    expect(m).toHaveLength(1);
    expect(m[0]!.sources).toEqual(["Open Library", "Google Books"]);
    expect(m[0]).toMatchObject({ publisher: "McGraw-Hill", isbn: "9780073380667", coverUrl: "https://x/c.jpg" });
    expect(isConfident(m[0]!)).toBe(true);
  });
  it("ranks the closer title first and does not trust a poor match", () => {
    const m = mergeCandidates([
      { source: "Crossref", title: "Cooking with fire", authors: ["Z"], subjects: [] },
      { source: "Crossref", title: "Engineering Electromagnetics", authors: ["Hayt"], subjects: [] },
    ], q);
    expect(m[0]!.title).toBe("Engineering Electromagnetics");
    expect(isConfident(m[1]!)).toBe(false);
  });
});
