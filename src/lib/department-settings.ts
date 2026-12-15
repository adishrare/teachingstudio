/**
 * What the teacher's own department has set (DPR 3.23): the verb bank and band norms of the assessment framework (IA-5) and
 * whether course teachers see the speed and accuracy profiles (DA-18). Teachers can only read these; the department admin sets them.
 */
import { useSyncExternalStore } from "react";
import { applyDepartmentFramework } from "./assessment-framework";
import { getSupabaseClient } from "./supabase";

export interface CoverPage { title: string; text: string }
export interface InstituteInfo { name: string; short_name: string; address: string; logo_data: string | null; university_name: string; university_short: string; university_address: string; regulation_codes: string[]; autonomous: boolean }
export interface DepartmentSettings { speedProfilesVisible: boolean; verbBank: unknown; bandNorms: unknown; courseFileOrder: string[] | null; courseFileCovers: CoverPage[] | null; institute: InstituteInfo | null }
const DEFAULTS: DepartmentSettings = { speedProfilesVisible: true, verbBank: null, bandNorms: null, courseFileOrder: null, courseFileCovers: null, institute: null };

let current: DepartmentSettings = DEFAULTS;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

export function setDepartmentSettings(raw: unknown): void {
  const r = (raw ?? {}) as Partial<DepartmentSettings>;
  current = { speedProfilesVisible: r.speedProfilesVisible !== false, verbBank: r.verbBank ?? null, bandNorms: r.bandNorms ?? null, courseFileOrder: Array.isArray(r.courseFileOrder) ? r.courseFileOrder : null, courseFileCovers: Array.isArray(r.courseFileCovers) ? r.courseFileCovers : null, institute: r.institute && typeof r.institute === "object" ? (r.institute as InstituteInfo) : current.institute };
  applyDepartmentFramework(current);
  emit();
}

/** Loads the settings once the person is signed in. A failure leaves the defaults, which are what everything used before. */
export async function loadDepartmentSettings(): Promise<void> {
  const sb = getSupabaseClient();
  if (!sb) return;
  try {
    const { data, error } = await sb.rpc("dept_settings_me");
    if (error) return;
    const inst = await sb.rpc("institute_get");
    setDepartmentSettings({ ...(data as object), institute: inst.error ? null : inst.data });
  } catch {
    /* keep the defaults */
  }
}

export function useDepartmentSettings(): DepartmentSettings {
  return useSyncExternalStore((cb) => { listeners.add(cb); return () => { listeners.delete(cb); }; }, () => current, () => DEFAULTS);
}
