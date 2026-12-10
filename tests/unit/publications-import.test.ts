import { describe, expect, it } from "vitest";
import { authorsFromOrcidBulk, cleanDoi, fromCrossref, joinAuthors, normaliseOrcid, parseOrcidWorks } from "../../supabase/functions/publications/index";
import { addWorks, alreadyListed, titleKey } from "../../src/lib/publications-import";

const orcidWorks = {
  group: [
    {
      "external-ids": { "external-id": [{ "external-id-type": "doi", "external-id-value": "https://doi.org/10.1364/OE.27.000001" }] },
      "work-summary": [
        {
          "put-code": 11,
          title: { title: { value: "Valley Hall edge states in photonic crystals" } },
          type: "journal-article",
          "publication-date": { year: { value: "2019" } },
          "journal-title": { value: "Optics Express" },
        },
        { "put-code": 12, title: { title: { value: "duplicate from another source" } } },
      ],
    },
    {
      "external-ids": { "external-id": [] },
      "work-summary": [
        { "put-code": 21, title: { title: { value: "Sharp bends in PhC waveguides" } }, type: "conference-paper", "publication-date": { year: { value: "2023" } } },
      ],
    },
    { "work-summary": [{ "put-code": 31, title: { title: { value: "" } } }] },
  ],
};

describe("ORCID iD", () => {
  it("accepts the iD with or without dashes, or as a link, and checks the checksum", () => {
    expect(normaliseOrcid("0000-0002-1825-0097")).toBe("0000-0002-1825-0097");
    expect(normaliseOrcid("https://orcid.org/0000-0002-1825-0097")).toBe("0000-0002-1825-0097");
    expect(normaliseOrcid("0000000218250097")).toBe("0000-0002-1825-0097");
    expect(normaliseOrcid("0000-0002-9079-593x")).toBe("0000-0002-9079-593X");
    expect(normaliseOrcid("0000-0002-1825-0098")).toBe("");
    expect(normaliseOrcid("Scopus 12345")).toBe("");
  });
});

describe("parsing ORCID and Crossref", () => {
  it("takes one work per group, with DOI, year, journal and type; skips untitled works", () => {
    expect(parseOrcidWorks(orcidWorks)).toEqual([
      { title: "Valley Hall edge states in photonic crystals", year: 2019, venue: "Optics Express", doi: "10.1364/oe.27.000001", type: "Journal article", putCode: 11 },
      { title: "Sharp bends in PhC waveguides", year: 2023, type: "Conference paper", putCode: 21 },
    ]);
    expect(parseOrcidWorks(null)).toEqual([]);
  });

  it("reads authors, journal, year and type from Crossref", () => {
    const c = {
      message: {
        author: [{ given: "Susovan", family: "Mandal" }, { given: "A.", family: "Sen" }, { name: "Photonics Consortium" }],
        "container-title": ["Optics Express"],
        issued: { "date-parts": [[2019, 3]] },
        type: "journal-article",
      },
    };
    expect(fromCrossref(c)).toEqual({ authors: "Susovan Mandal, A. Sen, Photonics Consortium", venue: "Optics Express", year: 2019, type: "Journal article" });
    expect(fromCrossref({})).toEqual({});
  });

  it("reads authors from ORCID's full records and shortens long author lists", () => {
    const bulk = { bulk: [{ work: { "put-code": 21, contributors: { contributor: [{ "credit-name": { value: "S. Mandal" } }, { "credit-name": { value: "B. Roy" } }] } } }, { error: {} }] };
    expect(authorsFromOrcidBulk(bulk).get(21)).toBe("S. Mandal, B. Roy");
    expect(joinAuthors(Array.from({ length: 12 }, (_, i) => `A${i}`))).toBe("A0, A1, A2, A3, A4, A5, A6, A7, A8, A9, et al.");
  });

  it("cleans DOIs", () => {
    expect(cleanDoi("doi: 10.1103/PhysRevB.1.2")).toBe("10.1103/physrevb.1.2");
    expect(cleanDoi("not a doi")).toBe("");
  });
});

describe("adding found works to the list", () => {
  const existing = [{ title: "Valley-Hall  edge states in photonic crystals.", year: 2019 }, { title: "Old paper", year: 2010, doi: "10.1/abc" }];
  it("marks works already listed by DOI or by title", () => {
    expect(alreadyListed({ title: "Valley Hall edge states in photonic crystals", year: 2019 }, existing)).toBe(true);
    expect(alreadyListed({ title: "Renamed", year: 2010, doi: "https://doi.org/10.1/ABC" }, existing)).toBe(true);
    expect(alreadyListed({ title: "New one", year: 2024 }, existing)).toBe(false);
    expect(titleKey("<i>Ab</i> c-d")).toBe("abcd");
  });
  it("adds only new works, keeps the existing ones unchanged, newest first", () => {
    const out = addWorks(existing, [
      { title: "New one", year: 2024, authors: "S. Mandal", venue: "JOSA B", doi: "10.2/x", type: "Journal article" },
      { title: "Old paper again", year: 2010, doi: "10.1/abc" },
      { title: "New one", year: 2024 },
    ]);
    expect(out).toEqual([
      { title: "New one", year: 2024, authors: "S. Mandal", venue: "JOSA B", doi: "10.2/x", type: "Journal article" },
      existing[0],
      existing[1],
    ]);
  });
});

describe("the function's ORCID fetch", () => {
  it("fetches the works, completes DOI works from Crossref and the rest from ORCID, newest first", async () => {
    const { worksForOrcid } = await import("../../supabase/functions/publications/index");
    const calls: string[] = [];
    const real = globalThis.fetch;
    globalThis.fetch = (async (url: string) => {
      calls.push(url);
      const ok = (b: unknown) => new Response(JSON.stringify(b), { status: 200 });
      if (url.endsWith("/0000-0002-1825-0097/works")) return ok(orcidWorks);
      if (url.startsWith("https://api.crossref.org/works/")) return ok({ message: { author: [{ given: "S.", family: "Mandal" }], "container-title": ["Optics Express"], issued: { "date-parts": [[2019]] } } });
      if (url.endsWith("/works/21")) return ok({ bulk: [{ work: { "put-code": 21, contributors: { contributor: [{ "credit-name": { value: "S. Mandal" } }] } } }] });
      return new Response("", { status: 404 });
    }) as typeof fetch;
    try {
      const r = await worksForOrcid("0000-0002-1825-0097");
      expect(r).toEqual({
        ok: true,
        works: [
          { title: "Sharp bends in PhC waveguides", year: 2023, type: "Conference paper", authors: "S. Mandal" },
          { title: "Valley Hall edge states in photonic crystals", year: 2019, venue: "Optics Express", doi: "10.1364/oe.27.000001", type: "Journal article", authors: "S. Mandal" },
        ],
      });
      expect(calls).toContain("https://api.crossref.org/works/10.1364/oe.27.000001");
      globalThis.fetch = (async () => new Response("", { status: 404 })) as typeof fetch;
      expect(await worksForOrcid("0000-0002-1825-0097")).toMatchObject({ ok: false, error: "not_found" });
    } finally {
      globalThis.fetch = real;
    }
  });
});
