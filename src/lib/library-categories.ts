/** Automatic categories of the Library: from the title, the subjects found online and the abstract. Pure and tested. */
export interface LibraryCategory {
  id: string;
  name: string;
  keywords: string[];
}

export const CATEGORIES: LibraryCategory[] = [
  { id: "electronics", name: "Electronics and communication", keywords: ["electronics", "analog", "analogue", "digital circuit", "vlsi", "semiconductor", "amplifier", "transistor", "signal processing", "communication", "antenna", "microwave", "wireless", "telecommunication", "embedded", "microcontroller", "radar", "cmos", "op-amp", "control system", "instrumentation", "iot"] },
  { id: "electromagnetics", name: "Electromagnetics and photonics", keywords: ["electromagnetic", "maxwell", "photonic", "optics", "optical", "laser", "fibre", "fiber", "metamaterial", "waveguide", "plasmon", "electrodynamics", "photonic crystal"] },
  { id: "computing", name: "Computer science and AI", keywords: ["computer", "software", "programming", "algorithm", "data structure", "machine learning", "artificial intelligence", "neural network", "deep learning", "database", "operating system", "computer network", "python", "java", "cybersecurity", "cloud", "web development"] },
  { id: "electrical", name: "Electrical and power", keywords: ["power system", "electrical machine", "transformer", "motor", "power electronics", "renewable", "solar", "grid", "high voltage", "circuit theory", "network analysis", "electric drive", "electrical engineering"] },
  { id: "mechanical-civil", name: "Mechanical, civil and materials", keywords: ["thermodynamics", "fluid mechanics", "manufacturing", "machine design", "structural", "concrete", "geotechnical", "materials science", "heat transfer", "robotics", "mechanical engineering", "civil engineering"] },
  { id: "mathematics", name: "Mathematics and statistics", keywords: ["mathematics", "calculus", "algebra", "geometry", "probability", "statistics", "differential equation", "numerical method", "linear algebra", "discrete mathematics", "topology", "real analysis"] },
  { id: "physics", name: "Physics", keywords: ["physics", "quantum", "relativity", "classical mechanics", "thermal physics", "solid state", "condensed matter", "nuclear", "astrophysics", "particle physics"] },
  { id: "chemistry", name: "Chemistry", keywords: ["chemistry", "organic", "inorganic", "polymer", "spectroscopy", "chemical reaction", "electrochemistry", "analytical chemistry"] },
  { id: "life-sciences", name: "Biology and medicine", keywords: ["biology", "biochemistry", "genetics", "medicine", "botany", "zoology", "ecology", "neuroscience", "microbiology", "physiology", "anatomy", "biotechnology"] },
  { id: "school", name: "School textbooks", keywords: ["ncert", "class 6", "class 7", "class 8", "class 9", "class 10", "class 11", "class 12", "grade", "school", "cbse", "icse", "secondary", "higher secondary"] },
  { id: "education", name: "Education and teaching", keywords: ["education", "pedagogy", "teaching", "learning", "curriculum", "assessment", "outcome-based", "outcome based", "academic", "instruction"] },
  { id: "management", name: "Management and economics", keywords: ["management", "economics", "finance", "marketing", "entrepreneurship", "business", "accounting", "leadership", "startup"] },
  { id: "humanities", name: "Literature, history and society", keywords: ["literature", "history", "philosophy", "language", "poetry", "novel", "fiction", "sociology", "political", "art", "culture", "biography"] },
  { id: "reference", name: "Reference and standards", keywords: ["dictionary", "encyclopedia", "encyclopaedia", "handbook", "manual", "standard", "atlas", "reference"] },
];

export const OTHER_CATEGORY = { id: "other", name: "Other" } as const;
/** A category the person made up. Books go in by hand, or by the words given here. */
export interface CustomCategory { id: string; name: string; keywords: string[] }
/** The person's changes to the suggested categories: new names, suggested ones put away, and their own categories. */
export interface CategoryPrefs { names: Record<string, string>; hidden: string[]; custom: CustomCategory[] }
export const MAX_CUSTOM = 30;
const EMPTY: CategoryPrefs = { names: {}, hidden: [], custom: [] };
let prefs: CategoryPrefs = EMPTY;
export const setCategoryPrefs = (p: Partial<CategoryPrefs>) => { prefs = { names: { ...(p.names ?? {}) }, hidden: [...(p.hidden ?? [])], custom: (p.custom ?? []).map((c) => ({ ...c, keywords: [...c.keywords] })) }; };
/** Only the names (older callers and tests). */
export const setCustomNames = (names: Record<string, string>) => setCategoryPrefs({ names });
export const getCategoryPrefs = (): CategoryPrefs => prefs;
export const isCustomId = (id: string) => /^c-[a-z0-9]{4,}$/.test(id);
export const newCustomId = () => `c-${Math.random().toString(36).slice(2, 10).padEnd(8, "0")}`;

export const defaultName = (id: string) => CATEGORIES.find((c) => c.id === id)?.name ?? topicNames.get(id) ?? (isTopicId(id) ? prettySlug(id) : OTHER_CATEGORY.name);
/** The name to show: the person's own category or new name, else the suggested one. */
export const categoryName = (id: string) => prefs.custom.find((c) => c.id === id)?.name.trim() || prefs.names[id]?.trim() || defaultName(id);
/** Every category in use with the name to show: suggested ones not put away, the person's own, and "Other" last. */
export const allCategories = (): { id: string; name: string }[] =>
  [...CATEGORIES.map((c) => c.id).filter((id) => !prefs.hidden.includes(id)), ...[...topicNames.keys()].filter((id) => !prefs.hidden.includes(id)), ...prefs.custom.map((c) => c.id), OTHER_CATEGORY.id].map((id) => ({ id, name: categoryName(id) }));
/** Suggested categories the person has put away, which can be brought back. */
export const hiddenCategories = (): { id: string; name: string }[] => [...CATEGORIES.map((c) => c.id), ...topicNames.keys(), ...prefs.hidden.filter(isTopicId)].filter((id, i, a) => a.indexOf(id) === i && prefs.hidden.includes(id)).map((id) => ({ id, name: defaultName(id) }));
export const isCategoryInUse = (id: string) => allCategories().some((c) => c.id === id);

/** What is wrong with a list of category names (empty when fine): blank, too long, or two the same. */
export function categoryNameProblems(list: { id: string; name: string }[] | Record<string, string>): string[] {
  const rows = Array.isArray(list) ? list : allCategories().map(({ id }) => ({ id, name: list[id] ?? defaultName(id) }));
  const out: string[] = [];
  const seen = new Set<string>();
  for (const { id, name } of rows) {
    const n = name.trim();
    if (!n) out.push(isCustomId(id) ? "A new category needs a name." : `“${defaultName(id)}” needs a name.`);
    else if (n.length > 60) out.push(`“${n.slice(0, 20)}…” is too long (60 letters at most).`);
    else if (seen.has(n.toLowerCase())) out.push(`Two categories are both called “${n}”.`);
    seen.add(n.toLowerCase());
  }
  return out;
}

/** Words typed as "a, b; c" to a clean list of at most 20 short words. */
export const parseKeywords = (text: string): string[] => Array.from(new Set(text.split(/[,;\n]+/).map((w) => w.trim().toLowerCase().slice(0, 40)).filter(Boolean))).slice(0, 20);

/** The database rows for a person's choices, and back. A suggested category has a row only if renamed or put away; their own always have one. */
export interface CategoryRow { category: string; name: string; hidden: boolean; keywords: string[] }
export function prefsToRows(p: CategoryPrefs): CategoryRow[] {
  const rows: CategoryRow[] = [];
  const ids = Array.from(new Set([...CATEGORIES.map((c) => c.id), ...topicNames.keys(), ...Object.keys(p.names).filter(isTopicId), ...p.hidden.filter(isTopicId)]));
  for (const id of ids) {
    const typed = p.names[id]?.trim() ?? "";
    const renamed = typed && typed !== defaultName(id) ? typed : "";
    const hidden = p.hidden.includes(id);
    if (renamed || hidden) rows.push({ category: id, name: renamed || defaultName(id), hidden, keywords: [] });
  }
  if (p.names[OTHER_CATEGORY.id]?.trim() && p.names[OTHER_CATEGORY.id]!.trim() !== OTHER_CATEGORY.name) rows.push({ category: OTHER_CATEGORY.id, name: p.names[OTHER_CATEGORY.id]!.trim(), hidden: false, keywords: [] });
  for (const c of p.custom) rows.push({ category: c.id, name: c.name.trim(), hidden: false, keywords: c.keywords });
  return rows;
}
export function rowsToPrefs(rows: CategoryRow[]): CategoryPrefs {
  const out: CategoryPrefs = { names: {}, hidden: [], custom: [] };
  for (const r of rows) {
    if (isCustomId(r.category)) out.custom.push({ id: r.category, name: r.name, keywords: r.keywords });
    else {
      out.names[r.category] = r.name;
      if (r.hidden) out.hidden.push(r.category);
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Books and Journals: the two major groups of the Library
// ---------------------------------------------------------------------------

export type Major = "books" | "journals";
export const MAJOR_LABEL: Record<Major, string> = { books: "Books", journals: "Journals and papers" };
/** Papers, journal issues and theses are read as journals; everything else is a book. */
export const majorOf = (kind: string): Major => (kind === "paper" || kind === "journal" || kind === "thesis" ? "journals" : "books");

/** Widely used research-field names (the journal databases' own subject headings), most widely used first. A paper's category is taken from its own keywords, preferring these. */
export const WIDE_FIELDS = [
  "Electrical and Electronic Engineering", "Condensed Matter Physics", "Atomic and Molecular Physics, and Optics", "Electronic, Optical and Magnetic Materials",
  "Computer Networks and Communications", "Signal Processing", "Artificial Intelligence", "Computer Science Applications", "Computer Vision and Pattern Recognition",
  "Control and Systems Engineering", "Biomedical Engineering", "Materials Science", "Renewable Energy, Sustainability and the Environment", "Energy Engineering and Power Technology",
  "Mechanical Engineering", "Civil and Structural Engineering", "Applied Mathematics", "Statistics and Probability", "Mathematical Physics", "Nuclear and High Energy Physics",
  "Astronomy and Astrophysics", "Physical and Theoretical Chemistry", "Organic Chemistry", "Biochemistry", "Molecular Biology", "Neuroscience", "Education", "Management Science",
  "Physics and Astronomy", "Engineering", "Computer Science", "Mathematics", "Chemistry", "Medicine",
];
const wideRank = (term: string): number => {
  const t = term.toLowerCase();
  const exact = WIDE_FIELDS.findIndex((f) => f.toLowerCase() === t);
  return exact >= 0 ? exact : WIDE_FIELDS.length + 5;
};

const topicNames = new Map<string, string>();
export const isTopicId = (id: string) => /^k-[a-z0-9][a-z0-9-]{0,37}$/.test(id);
const slug = (t: string) => t.toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 36).replace(/-+$/g, "");
const prettySlug = (id: string) => { const w = id.slice(2).replace(/-/g, " "); return w.charAt(0).toUpperCase() + w.slice(1); };
/** The topic category for a keyword. */
export const topicId = (term: string): string => { const s = slug(term); return s ? `k-${s}` : OTHER_CATEGORY.id; };
/** Remember the readable name of a topic category found in a paper. */
export function rememberTopic(term: string): string {
  const id = topicId(term);
  if (id !== OTHER_CATEGORY.id && !topicNames.has(id)) topicNames.set(id, term.trim().replace(/\s+/g, " ").replace(/^./, (c) => c.toUpperCase()));
  return id;
}
/** Topic categories the papers have, ids with readable names. Cleared by tests. */
export const knownTopics = (): { id: string; name: string }[] => [...topicNames.entries()].map(([id, name]) => ({ id, name }));
export const forgetTopics = () => topicNames.clear();

/** The keywords a paper carries: subjects from the online records first, then tags. Short, clean and without repeats. */
export function paperTerms(m: { subjects?: string[]; tags?: string[] }): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of [...(m.subjects ?? []), ...(m.tags ?? [])]) {
    const t = raw.trim().replace(/\s+/g, " ");
    if (t.length < 3 || t.length > 60 || !/[a-z]/i.test(t)) continue;
    const id = topicId(t);
    if (id === OTHER_CATEGORY.id || seen.has(id)) continue;
    seen.add(id);
    out.push(t);
  }
  return out;
}
/** How many papers carry each keyword (by topic id). */
export function termFrequency(list: { subjects?: string[]; tags?: string[] }[]): Map<string, number> {
  const f = new Map<string, number>();
  for (const m of list) for (const t of paperTerms(m)) f.set(topicId(t), (f.get(topicId(t)) ?? 0) + 1);
  return f;
}
/** The category of a paper: its keyword that most papers in the library share, then the most widely used field name, then the order found. Null when it has no usable keyword. */
export function pickTopic(m: { subjects?: string[]; tags?: string[] }, freq?: Map<string, number>): { id: string; name: string } | null {
  const terms = paperTerms(m).filter((t) => !prefs.hidden.includes(topicId(t)));
  if (!terms.length) return null;
  const ranked = terms.map((t, i) => ({ t, i, n: freq?.get(topicId(t)) ?? 1, w: wideRank(t) })).sort((a, b) => b.n - a.n || a.w - b.w || a.i - b.i);
  const best = ranked[0]!.t;
  return { id: rememberTopic(best), name: best };
}

export interface Classifiable {
  title: string;
  subjects?: string[];
  abstract?: string | null;
  journal?: string | null;
  publisher?: string | null;
}

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
function hits(text: string, kw: string): boolean {
  return new RegExp(`(^|[^a-z0-9])${esc(kw)}`, "i").test(text);
}

/** The best category and its score. Title words count most, then subjects, then the abstract, journal and publisher. */
export function classify(m: Classifiable): { id: string; name: string; score: number } {
  const title = m.title.toLowerCase();
  const subjects = (m.subjects ?? []).join(" | ").toLowerCase();
  const rest = `${m.abstract ?? ""} ${m.journal ?? ""} ${m.publisher ?? ""}`.toLowerCase();
  let best: { id: string; name: string; score: number } = { id: OTHER_CATEGORY.id, name: OTHER_CATEGORY.name, score: 0 };
  const pool: LibraryCategory[] = [...CATEGORIES.filter((c) => !prefs.hidden.includes(c.id)), ...prefs.custom.filter((c) => c.keywords.length).map((c) => ({ id: c.id, name: c.name, keywords: c.keywords }))];
  for (const c of pool) {
    let score = 0;
    for (const kw of c.keywords) {
      if (hits(title, kw)) score += 3;
      if (hits(subjects, kw)) score += 2;
      if (hits(rest, kw)) score += 1;
    }
    if (score > best.score) best = { id: c.id, name: c.name, score };
  }
  return best.score >= 2 ? best : { id: OTHER_CATEGORY.id, name: OTHER_CATEGORY.name, score: best.score };
}

/** The automatic category of an item: a journal or paper takes its commonest, most widely used keyword; a book is sorted by subject. */
export function categoryFor(m: Classifiable & { kind?: string; tags?: string[] }, freq?: Map<string, number>): { id: string; name: string } {
  if (m.kind && majorOf(m.kind) === "journals") {
    const t = pickTopic(m, freq);
    if (t) return t;
  }
  const c = classify(m);
  return { id: c.id, name: c.name };
}
