/** Library: the names a person has given to categories, kept per person (database) or in this browser when offline. */
import { getSupabaseClient } from "./supabase";

export interface CategoryNameStore {
  load(): Promise<Record<string, string>>;
  /** Save the given names; a category missing from `names` (or equal to its suggested name) goes back to the suggested name. */
  save(names: Record<string, string>, suggested: (id: string) => string, ids: string[]): Promise<void>;
}

const KEY = "ts_library_category_names";

export function getCategoryNameStore(): CategoryNameStore {
  const sb = getSupabaseClient();
  if (!sb) {
    return {
      async load() { try { return JSON.parse(localStorage.getItem(KEY) ?? "{}") as Record<string, string>; } catch { return {}; } },
      async save(names, suggested, ids) {
        const keep: Record<string, string> = {};
        for (const id of ids) { const n = (names[id] ?? "").trim(); if (n && n !== suggested(id)) keep[id] = n; }
        localStorage.setItem(KEY, JSON.stringify(keep));
      },
    };
  }
  const fail = (e: { message: string }) => new Error(e.message.includes("library_category_names") ? "Renaming is not set up yet. Ask the administrator to run migration 095." : e.message);
  return {
    async load() {
      const { data, error } = await sb.from("library_category_names").select("category,name");
      if (error) throw fail(error);
      return Object.fromEntries((data ?? []).map((r) => [String((r as { category: string }).category), String((r as { name: string }).name)]));
    },
    async save(names, suggested, ids) {
      const set: { category: string; name: string }[] = [];
      const reset: string[] = [];
      for (const id of ids) {
        const n = (names[id] ?? "").trim();
        if (n && n !== suggested(id)) set.push({ category: id, name: n }); else reset.push(id);
      }
      if (set.length) { const { error } = await sb.from("library_category_names").upsert(set, { onConflict: "owner_id,category" }); if (error) throw fail(error); }
      if (reset.length) { const { error } = await sb.from("library_category_names").delete().in("category", reset); if (error) throw fail(error); }
    },
  };
}
