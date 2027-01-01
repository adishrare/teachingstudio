/** Library: the person's own category choices (new names, own categories, suggested ones put away), kept per person in the database or in this browser when offline. */
import { getSupabaseClient } from "./supabase";
import { prefsToRows, rowsToPrefs, type CategoryPrefs, type CategoryRow } from "./library-categories";

export interface CategoryNameStore {
  load(): Promise<CategoryPrefs>;
  save(prefs: CategoryPrefs): Promise<void>;
}

const KEY = "ts_library_category_prefs";

export function getCategoryNameStore(): CategoryNameStore {
  const sb = getSupabaseClient();
  if (!sb) {
    return {
      async load() { try { return rowsToPrefs(JSON.parse(localStorage.getItem(KEY) ?? "[]") as CategoryRow[]); } catch { return rowsToPrefs([]); } },
      async save(p) { localStorage.setItem(KEY, JSON.stringify(prefsToRows(p))); },
    };
  }
  const fail = (e: { message: string }) => new Error(/library_category_names|hidden|keywords/.test(e.message) ? "Editing categories is not set up yet. Ask the administrator to run migrations 095 and 096." : e.message);
  return {
    async load() {
      const { data, error } = await sb.from("library_category_names").select("category,name,hidden,keywords");
      if (error) {
        // Before migration 096 only the names exist: still show them.
        const old = await sb.from("library_category_names").select("category,name");
        if (old.error) throw fail(old.error);
        return rowsToPrefs((old.data ?? []).map((r) => ({ category: String((r as { category: string }).category), name: String((r as { name: string }).name), hidden: false, keywords: [] })));
      }
      return rowsToPrefs((data ?? []).map((r) => {
        const x = r as { category: string; name: string; hidden: boolean | null; keywords: string[] | null };
        return { category: x.category, name: x.name, hidden: x.hidden === true, keywords: x.keywords ?? [] };
      }));
    },
    async save(p) {
      const rows = prefsToRows(p);
      const { data, error } = await sb.from("library_category_names").select("category");
      if (error) throw fail(error);
      const keep = new Set(rows.map((r) => r.category));
      const gone = (data ?? []).map((r) => String((r as { category: string }).category)).filter((c) => !keep.has(c));
      if (rows.length) { const { error: e } = await sb.from("library_category_names").upsert(rows, { onConflict: "owner_id,category" }); if (e) throw fail(e); }
      if (gone.length) { const { error: e } = await sb.from("library_category_names").delete().in("category", gone); if (e) throw fail(e); }
    },
  };
}
