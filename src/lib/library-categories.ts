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
/** Names this person has given the categories, by category id. Set once the library loads. */
let custom: Record<string, string> = {};
export const setCustomNames = (names: Record<string, string>) => { custom = { ...names }; };
export const defaultName = (id: string) => CATEGORIES.find((c) => c.id === id)?.name ?? OTHER_CATEGORY.name;
/** The name to show: the person's own if they renamed it, else the suggested one. */
export const categoryName = (id: string) => custom[id]?.trim() || defaultName(id);
/** Every category with the name to show, "Other" last. */
export const allCategories = (): { id: string; name: string }[] => [...CATEGORIES.map((c) => c.id), OTHER_CATEGORY.id].map((id) => ({ id, name: categoryName(id) }));

/** What is wrong with a set of names (empty when fine): blank, too long, or two categories with the same name. */
export function categoryNameProblems(names: Record<string, string>): string[] {
  const out: string[] = [];
  const seen = new Map<string, string>();
  for (const { id } of allCategories()) {
    const n = (names[id] ?? defaultName(id)).trim();
    if (!n) out.push(`“${defaultName(id)}” needs a name.`);
    else if (n.length > 60) out.push(`“${n.slice(0, 20)}…” is too long (60 letters at most).`);
    else if (seen.has(n.toLowerCase())) out.push(`Two categories are both called “${n}”.`);
    seen.set(n.toLowerCase(), id);
  }
  return out;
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
  for (const c of CATEGORIES) {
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
