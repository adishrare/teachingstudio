"use client";
/**
 * Single entry point for pages: who is signed in, load the workspace, save changes.
 *
 * Production (Supabase configured): real sign-in only; data in Supabase.
 * Local development (no Supabase keys): a local preview session and browser storage.
 */
import { useEffect, useRef, useState } from "react";
import { getSupabaseClient, isSupabaseConfigured } from "./supabase";
import { getDemoSession, loadWorkspaceState, saveWorkspaceState, type WorkspaceState } from "./store";
import { WorkspaceSyncer, loadWorkspaceFromSupabase, type SaveStatus } from "./sync/workspace-sync";
import { removeFiles } from "./material-storage";
import { purgeExpired } from "./trash";

export type AppRole = "teacher" | "student" | "dept_admin" | "nba_coordinator" | "institute_admin" | "collaborator";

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
      // The Profile's name; else the name given at sign-up (or by Google).
      fullName: profile?.full_name || String(user.user_metadata?.full_name ?? user.user_metadata?.name ?? ""),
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
  if (!state.profile.fullName && user.fullName) state.profile.fullName = user.fullName;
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

/** Wait until every change is saved to the database. False if saving failed (or took over 30 s). */
export async function flushWorkspace(): Promise<boolean> {
  if (!syncer) return true;
  const s = syncer;
  for (let i = 0; i < 300 && s.hasUnsavedChanges(); i++) {
    await s.flush();
    if (s.hasUnsavedChanges()) await new Promise((r) => setTimeout(r, 100));
    if (s.status.kind === "error" && !s.hasPending()) break;
  }
  return !s.hasUnsavedChanges();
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

// ---------------------------------------------------------------------------
// Changes from background work (AI class notes)
// ---------------------------------------------------------------------------

/**
 * The page that holds the workspace in memory registers here, so background work changes that copy
 * (and saves it) instead of loading and saving a second copy that the page would later overwrite.
 */
export interface WorkspaceHolder {
  get: () => WorkspaceState | null;
  apply: (fn: (prev: WorkspaceState) => WorkspaceState) => void;
}
const holders: WorkspaceHolder[] = [];

export function registerWorkspaceHolder(h: WorkspaceHolder): () => void {
  holders.push(h);
  return () => {
    const i = holders.indexOf(h);
    if (i >= 0) holders.splice(i, 1);
  };
}

/** The workspace as the open page sees it, or freshly loaded when no page holds it. */
export async function currentWorkspace(): Promise<WorkspaceState | null> {
  const held = holders.at(-1)?.get();
  if (held) return held;
  const user = await getCurrentUser();
  return user ? loadWorkspace(user) : null;
}

/** Apply a change from background work: through the open page if there is one, else load and save. */
export async function applyToWorkspace(fn: (prev: WorkspaceState) => WorkspaceState): Promise<void> {
  const h = holders.at(-1);
  if (h?.get()) {
    h.apply(fn);
    return;
  }
  const user = await getCurrentUser();
  if (!user) return;
  persistWorkspace(fn(await loadWorkspace(user)));
}

/**
 * Register the page's workspace for background work. `save` stores and persists a new workspace;
 * changes are applied to the newest copy (held in a ref), never to a stale one.
 */
export function useWorkspaceHolder(state: WorkspaceState | null, save: (next: WorkspaceState) => void): void {
  const ref = useRef(state);
  const saveRef = useRef(save);
  ref.current = state;
  saveRef.current = save;
  useEffect(
    () =>
      registerWorkspaceHolder({
        get: () => ref.current,
        apply: (fn) => {
          const cur = ref.current;
          if (!cur) return;
          const next = fn(cur);
          ref.current = next;
          saveRef.current(next);
        },
      }),
    []
  );
}
