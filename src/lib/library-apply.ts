import type { LibraryItem } from "./library";
import type { MetaCandidate } from "./library-metadata";

/** Put an online match's details on the item. Typed values stay unless the match has something for the field. */
export function applyCandidate(item: LibraryItem, c: MetaCandidate & { sources?: string[] }, o: { coverOnly?: boolean } = {}): LibraryItem {
  // The cover stays a web address (the page may show pictures from any https site, but may only fetch from the listed ones).
  const coverUrl = c.coverUrl || item.coverUrl;
  if (o.coverOnly) return { ...item, coverUrl };
  return {
    ...item,
    title: c.title || item.title,
    authors: c.authors.length ? c.authors : item.authors,
    year: c.year ?? item.year,
    publisher: c.publisher ?? item.publisher,
    journal: c.journal ?? item.journal,
    isbn: c.isbn ?? item.isbn,
    doi: c.doi ?? item.doi,
    pages: c.pages ?? item.pages,
    language: c.language ?? item.language,
    kind: c.kind ?? item.kind,
    abstract: c.abstract ?? item.abstract,
    subjects: c.subjects.length ? c.subjects : item.subjects,
    source: (c.sources ?? [c.source]).join(", "),
    coverUrl,
  };
}
