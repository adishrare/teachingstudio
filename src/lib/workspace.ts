"use client";
/**
 * Single entry point for pages: who is signed in, load the workspace, save changes.
 *
 * Production (Supabase configured): real sign-in only; data in Supabase.
 * Local development (no Supabase keys): a local preview session and browser storage.
 */
import { useEffect, useState } from "react";
import { getSupabaseClient, isSupabaseConfigured } from "./supabase";
import { getDemoSession, loadWorkspaceState, saveWorkspaceState, type WorkspaceState } from "./store";
import { WorkspaceSyncer, loadWorkspaceFromSupabase, type SaveStatus } from "./sync/workspace-sync";
import { removeFiles } from "./material-storage";
import { purgeExpired } from "./trash";

export type AppRole = "teacher" | "student" | "dept_admin" | "nba_coordinator" | "institute_admin";

export interface CurrentUser {
  id: string;
  email: string;
  fullName: string;
  role: AppRole;
  local: boolean;
}

const TEACHING_ROLES: AppRole[] = ["teacher", "dept_admin", "nba_coordinator", "institute_admin"];
export const canTeach = (u: CurrentUser | null) => Boolean(u && TEACHING_ROLES.includes(u.role));

let syncer: WorkspaceSyncer | null = null;
let syncerUser: string | null = null;

/** The signed-in user, or null (caller should send the user to /login/). */
export async function getCurrentUser(): Promise<CurrentUser | null> {
  if (isSupabaseConfigured) {
    const supabase = getSupabaseClient()!;
    const { data } = await supabase.auth.getSession();
    const user = data.session?.user;
    if (!user) return null;
    const { data: profile } = await supabase
      .from("profiles")
      .select("email, full_name, role")
      .eq("id", user.id)
      .maybeSingle();
    return {
      id: user.id,
      email: profile?.email ?? user.email ?? "",
      fullName: profile?.full_name ?? "",
      role: (profile?.role as AppRole) ?? "student",
      local: false,
    };
  }
  const demo = getDemoSession();
  if (!demo) return null;
  return { id: "local-preview", email: demo.email, fullName: demo.fullName, role: demo.role as AppRole, local: true };
}

/** Load the signed-in teacher's workspace. Trash items older than 7 days are removed for good here. */
export async function loadWorkspace(user: CurrentUser): Promise<WorkspaceState> {
  if (user.local) return emptyExpiredTrash(loadWorkspaceState());
  const client = getSupabaseClient()!;
  const state = await loadWorkspaceFromSupabase(client, user.id);
  if (!state.profile.email) state.profile.email = user.email;
  if (!syncer || syncerUser !== user.id) {
    syncer = new WorkspaceSyncer(client, { userId: user.id }, state);
    syncerUser = user.id;
  } else {
    syncer.resetBaseline(state);
  }
  return emptyExpiredTrash(state);
}

function emptyExpiredTrash(state: WorkspaceState): WorkspaceState {
  const purged = purgeExpired(state);
  if (!purged) return state;
  persistWorkspace(purged.state);
  if (purged.files.length) void removeFiles(purged.files).catch(() => undefined);
  return purged.state;
}

/** Save the whole workspace; only the differences reach the database. */
export function persistWorkspace(next: WorkspaceState): void {
  if (syncer) syncer.persist(next);
  else saveWorkspaceState(next);
}

/** Apply live server data (e.g. students' answers) to the saver's baseline so it is not written back. */
export function mergeRemoteWorkspace(update: (prev: WorkspaceState) => WorkspaceState): void {
  syncer?.mergeRemote(update);
}

export function retrySave(): void {
  syncer?.retry();
}

export async function signOut(): Promise<void> {
  if (syncer?.hasUnsavedChanges()) await syncer.flush();
  syncer = null;
  syncerUser = null;
  const supabase = getSupabaseClient();
  if (supabase) await supabase.auth.signOut();
  if (typeof window !== "undefined") window.localStorage.removeItem("ts_demo_session");
}

/** Save status for the "Saving… / Saved / Not saved" indicator. */
export function useSaveStatus(): SaveStatus {
  const [status, setStatus] = useState<SaveStatus>({ kind: "idle" });
  useEffect(() => {
    if (!syncer) return;
    return syncer.subscribe(setStatus);
  });
  return status;
}

/** Warn before closing the tab while changes are still being saved. */
export function useUnsavedChangesGuard(): void {
  useEffect(() => {
    const handler = (e: BeforeUnloadEvent) => {
      if (syncer?.hasUnsavedChanges()) {
        e.preventDefault();
        e.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, []);
}

// ---------------------------------------------------------------------------
// Return to the page that asked for sign-in (e.g. a scanned CA question link).
// Only same-site paths are accepted, to avoid open redirects.
// ---------------------------------------------------------------------------
const NEXT_KEY = "ts_next";

export function safeNextPath(raw: string | null | undefined): string | null {
  if (!raw) return null;
  if (!raw.startsWith("/") || raw.startsWith("//") || raw.includes("\\")) return null;
  return raw;
}

export function rememberNextFromUrl(): void {
  if (typeof window === "undefined") return;
  const next = safeNextPath(new URLSearchParams(window.location.search).get("next"));
  if (next) window.sessionStorage.setItem(NEXT_KEY, next);
}

export function takeNextPath(): string | null {
  if (typeof window === "undefined") return null;
  const next = safeNextPath(window.sessionStorage.getItem(NEXT_KEY));
  window.sessionStorage.removeItem(NEXT_KEY);
  return next;
}
