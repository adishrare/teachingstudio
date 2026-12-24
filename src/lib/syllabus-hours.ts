/**
 * The hours of a module are a budget the syllabus fixes. Topics usually outnumber them, so topics are combined (names joined with "; ")
 * until they fit, or the hours are shared out when there are fewer topics than hours. Topics that already carry their own stated hours are left alone.
 * Same logic as fitModuleHours in supabase/functions/syllabus-structure/index.ts (that file must stay self-contained); a test keeps them equal.
 */
export function fitModuleHours<T extends { title: string; hours: number | null }>(moduleHours: number | null, input: T[]): { title: string; hours: number | null }[] {
  const H = moduleHours !== null && Number.isFinite(moduleHours) ? Math.round(moduleHours) : 0;
  let topics = input;
  if (H <= 0 || topics.length === 0) return topics;
  const stated = topics.reduce((n, t) => n + (t.hours ?? 0), 0);
  if (topics.every((t) => t.hours !== null) && stated === H) return topics;
  topics = topics.map((t) => ({ ...t, hours: null }));
  const N = topics.length;
  if (N > H) {
    const out: { title: string; hours: number | null }[] = [];
    const base = Math.floor(N / H);
    let extra = N % H;
    let i = 0;
    for (let g = 0; g < H; g++) {
      const size = base + (extra-- > 0 ? 1 : 0);
      out.push({ title: topics.slice(i, i + size).map((t) => t.title).join("; "), hours: 1 });
      i += size;
    }
    return out;
  }
  const base = Math.floor(H / N);
  let extra = H % N;
  return topics.map((t) => ({ title: t.title, hours: base + (extra-- > 0 ? 1 : 0) }));
}
