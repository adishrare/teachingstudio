"use client";

import { NotificationBell } from "@/components/student/NotificationBell";
import { BrandMark } from "./BrandMark";
import Link from "next/link";
import { AiJobsNotice } from "./AiJobsNotice";
import { rememberTrashOrigin } from "@/lib/trash";
import { usePathname, useRouter } from "next/navigation";
import { BackButton } from "./BackButton";
import { useEffect, useRef, useState } from "react";
import { myAdminAccess } from "@/lib/admin";
import { AlertTriangle, CheckCircle2, KeyRound, Loader2, LogOut, MoreVertical, Moon, ShieldCheck, Sun, User, Trash2, Shield, Library, LayoutGrid, Palette, BookOpen } from "lucide-react";
import { getSupabaseClient } from "@/lib/supabase";
import { useTheme } from "./ThemeProvider";
import { nextTextSize, readTextSize, saveTextSize, TEXT_SIZES, type TextSizeId } from "@/lib/text-size";
import { OPEN_EVENT as OPEN_PASSWORD, PasswordButton, PasswordPrompt } from "./PasswordPrompt";
import { OPEN_EVENT as OPEN_SECURITY, SecurityButton, SecurityPanel } from "./security/SecurityPanel";
import { AppLock } from "./security/AppLock";
import { MfaGuard } from "./security/MfaGuard";
import { AccessGuard } from "./AccessGuard";
import { clearSessionAndCache } from "@/lib/store";
import { CreditsChip } from "@/components/CreditsChip";
import { loadDepartmentSettings } from "@/lib/department-settings";
import { retrySave, signOut, useSaveStatus, useUnsavedChangesGuard } from "@/lib/workspace";

/** Gives each cell of a list table (class "rt") its column name, so phones can show the table as cards. */
function useResponsiveTables() {
  useEffect(() => {
    let frame = 0;
    const label = () => {
      frame = 0;
      document.querySelectorAll<HTMLTableElement>("table.rt").forEach((t) => {
        const heads = Array.from(t.querySelectorAll("thead th")).map((h) => (h.textContent ?? "").trim());
        t.querySelectorAll("tbody tr").forEach((row) => {
          Array.from(row.children).forEach((cell, i) => {
            const text = heads[i] ?? "";
            if (cell.getAttribute("data-label") !== text) cell.setAttribute("data-label", text);
          });
        });
      });
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(label);
    };
    schedule();
    const watch = new MutationObserver(schedule);
    watch.observe(document.body, { childList: true, subtree: true });
    return () => {
      watch.disconnect();
      if (frame) cancelAnimationFrame(frame);
    };
  }, []);
}

export function AppShell({
  title,
  userName = "Faculty",
  student = false,
  guest = false,
  homeHref,
  children,
}: {
  title: string;
  userName?: string;
  /** A student's view: no Trash, the brand goes to the student home, Profile to the student profile. */
  student?: boolean;
  /** A guest collaborator's view: no Trash, no notifications, the brand goes to the collaborator home. */
  guest?: boolean;
  /** Where the brand mark leads, when not the default for the view. */
  homeHref?: string;
  children: React.ReactNode;
}) {
  const { dark, toggleDark, simple, toggleSimple } = useTheme();
  const [textSize, setTextSize] = useState<TextSizeId>("normal");
  useEffect(() => setTextSize(readTextSize()), []);
  const cycleText = () => { const n = nextTextSize(textSize); saveTextSize(n); setTextSize(n); };
  const router = useRouter();
  const pathname = (usePathname() ?? "").replace(/\/+$/, "");
  const home = homeHref ?? (guest ? "/collaborator/" : student ? "/student/" : "/dashboard/");
  // Every page below a home screen carries a Back button; the home screens themselves do not.
  const isHome = pathname === "" || pathname === "/dashboard" || pathname === "/student" || pathname === "/collaborator";
  // Anyone with an administrator appointment gets a link to the console (a web page; never shown to guests).
  const [isAdmin, setIsAdmin] = useState(false);
  useEffect(() => {
    // Students' accounts are checked too: an administrator whose account began as a student still needs the link.
    if (guest) return;
    void myAdminAccess().then((a) => setIsAdmin(a.assignments.length > 0)).catch(() => undefined);
  }, [student, guest]);

  // The department's own verb bank, band norms and speed-profile setting (teachers read them; the department admin sets them).
  useEffect(() => {
    if (!student && !guest) void loadDepartmentSettings();
  }, [student, guest]);

  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!menuOpen) return;
    const close = (e: Event) => !menuRef.current?.contains(e.target as Node) && setMenuOpen(false);
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setMenuOpen(false);
    document.addEventListener("pointerdown", close);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("pointerdown", close);
      document.removeEventListener("keydown", esc);
    };
  }, [menuOpen]);
  const live = typeof window !== "undefined" && !!getSupabaseClient();

  useResponsiveTables();
  const saveStatus = useSaveStatus();
  useUnsavedChangesGuard();

  async function handleSignOut() {
    await signOut();
    clearSessionAndCache();
    router.push("/login/");
  }

  return (
    <div className="min-h-screen flex flex-col bg-mist text-ink dark:bg-dark-bg dark:text-dark-text">
      <header className="sticky top-0 z-30 print:hidden border-b border-line bg-white px-4 py-3 dark:bg-dark-card sm:px-6">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-4">
          <div className="flex min-w-0 items-center gap-3">
            <Link href={homeHref ?? (guest ? "/collaborator/" : student ? "/student/" : "/dashboard/")} aria-label="Wingfold Edu: back to the dashboard" className="rounded-xl">
              <BrandMark size={40} />
            </Link>
            <div className="min-w-0">
              <p className="truncate text-sm font-black leading-tight">{title}</p>
              <p className="hidden text-[11px] text-muted dark:text-sky sm:block">Wingfold Edu · Teach · Learn · Grow</p>
            </div>
          </div>

          {/* Phones: the bell and one menu; everything else is inside it. */}
          <div className="flex shrink-0 items-center gap-1 sm:hidden">
            {!guest && !student && <CreditsChip compact />}
            {student && !guest && <NotificationBell />}
            <div ref={menuRef} className="relative">
              <button
                type="button"
                onClick={() => setMenuOpen((o) => !o)}
                aria-label="Menu"
                aria-expanded={menuOpen}
                aria-haspopup="menu"
                className="relative rounded-lg p-2.5 text-ink hover:bg-mist dark:text-dark-text dark:hover:bg-dark-bg"
              >
                <MoreVertical className="h-5 w-5" aria-hidden />
                {saveStatus.kind === "error" && <span className="absolute right-1.5 top-1.5 h-2.5 w-2.5 rounded-full bg-clay" aria-hidden />}
              </button>
              {menuOpen && (
                <div role="menu" className="absolute right-0 z-50 mt-2 w-64 rounded-2xl border border-line bg-white p-1.5 text-sm font-bold shadow-lg dark:border-dark-bg dark:bg-dark-card">
                  {!guest && (
                    <Link role="menuitem" href={student ? "/student/profile/" : "/profile/"} onClick={() => setMenuOpen(false)} className="flex min-h-11 items-center gap-3 rounded-xl px-3 hover:bg-mist dark:hover:bg-dark-bg">
                      <User className="h-4 w-4 text-slate dark:text-sky" aria-hidden /> {userName || "Profile"}
                    </Link>
                  )}
                  {!guest && (
                    <Link role="menuitem" href="/store/" onClick={() => setMenuOpen(false)} className="flex min-h-11 items-center gap-3 rounded-xl px-3 hover:bg-mist dark:hover:bg-dark-bg">
                      <LayoutGrid className="h-4 w-4 text-slate dark:text-sky" aria-hidden /> App Store
                    </Link>
                  )}
                  {!guest && (
                    <Link role="menuitem" href="/library/" onClick={() => setMenuOpen(false)} className="flex min-h-11 items-center gap-3 rounded-xl px-3 hover:bg-mist dark:hover:bg-dark-bg">
                      <BookOpen className="h-4 w-4 text-slate dark:text-sky" aria-hidden /> My library
                    </Link>
                  )}
                  {!student && !guest && (
                    <Link role="menuitem" href="/question-bank/" onClick={() => setMenuOpen(false)} className="flex min-h-11 items-center gap-3 rounded-xl px-3 hover:bg-mist dark:hover:bg-dark-bg">
                      <Library className="h-4 w-4 text-slate dark:text-sky" aria-hidden /> Shared question banks
                    </Link>
                  )}
                  {!student && !guest && (
                    <Link role="menuitem" href="/trash/" onClick={() => { rememberTrashOrigin(); setMenuOpen(false); }} className="flex min-h-11 items-center gap-3 rounded-xl px-3 hover:bg-mist dark:hover:bg-dark-bg">
                      <Trash2 className="h-4 w-4 text-slate dark:text-sky" aria-hidden /> Trash
                    </Link>
                  )}
                  {isAdmin && (
                    <Link role="menuitem" href="/admin/" onClick={() => setMenuOpen(false)} className="flex min-h-11 items-center gap-3 rounded-xl px-3 hover:bg-mist dark:hover:bg-dark-bg">
                      <Shield className="h-4 w-4 text-slate dark:text-sky" aria-hidden /> Administration
                    </Link>
                  )}
                  <button role="menuitem" type="button" onClick={() => { toggleDark(); setMenuOpen(false); }} className="flex min-h-11 w-full items-center gap-3 rounded-xl px-3 text-left hover:bg-mist dark:hover:bg-dark-bg">
                    {dark ? <Sun className="h-4 w-4 text-slate dark:text-sky" aria-hidden /> : <Moon className="h-4 w-4 text-slate dark:text-sky" aria-hidden />} {dark ? "Light mode" : "Dark mode"}
                  </button>
                  <button role="menuitem" type="button" aria-pressed={simple} onClick={() => { toggleSimple(); setMenuOpen(false); }} className="flex min-h-11 w-full items-center gap-3 rounded-xl px-3 text-left hover:bg-mist dark:hover:bg-dark-bg">
                    <Palette className="h-4 w-4 text-slate dark:text-sky" aria-hidden /> {simple ? "Classic colours" : "Simple colours"}
                  </button>
                  {live && (
                    <>
                      <button role="menuitem" type="button" onClick={() => { setMenuOpen(false); window.dispatchEvent(new Event(OPEN_PASSWORD)); }} className="flex min-h-11 w-full items-center gap-3 rounded-xl px-3 text-left hover:bg-mist dark:hover:bg-dark-bg">
                        <KeyRound className="h-4 w-4 text-slate dark:text-sky" aria-hidden /> Password
                      </button>
                      {!guest && (
                        <button role="menuitem" type="button" onClick={() => { setMenuOpen(false); window.dispatchEvent(new Event(OPEN_SECURITY)); }} className="flex min-h-11 w-full items-center gap-3 rounded-xl px-3 text-left hover:bg-mist dark:hover:bg-dark-bg">
                          <ShieldCheck className="h-4 w-4 text-slate dark:text-sky" aria-hidden /> Account security
                        </button>
                      )}
                    </>
                  )}
                  <button role="menuitem" type="button" onClick={() => { setMenuOpen(false); void handleSignOut(); }} className="flex min-h-11 w-full items-center gap-3 rounded-xl px-3 text-left text-rose hover:bg-peach-tint">
                    <LogOut className="h-4 w-4" aria-hidden /> Sign out
                  </button>
                </div>
              )}
            </div>
          </div>

          <div className="hidden items-center gap-2 sm:flex sm:gap-3">
            <span role="status" aria-live="polite" className="text-[11px] font-bold">
              {saveStatus.kind === "saving" && (
                <span className="inline-flex items-center gap-1 text-muted dark:text-dark-text/80">
                  <Loader2 className="h-3.5 w-3.5 animate-spin" /> Saving…
                </span>
              )}
              {saveStatus.kind === "saved" && (
                <span className="inline-flex items-center gap-1 text-deep-sage dark:text-sage">
                  <CheckCircle2 className="h-3.5 w-3.5" /> Saved
                </span>
              )}
              {saveStatus.kind === "error" && (
                <button
                  type="button"
                  onClick={retrySave}
                  title={saveStatus.message}
                  className="inline-flex items-center gap-1 rounded-lg bg-peach-tint px-2 py-1 text-rose"
                >
                  <AlertTriangle className="h-3.5 w-3.5" /> Not saved — retry
                </button>
              )}
            </span>
            {!guest && !student && <CreditsChip />}
            <button
              type="button"
              onClick={cycleText}
              aria-label={`Text size: ${TEXT_SIZES.find((t) => t.id === textSize)?.label}. Tap for the next size.`}
              title={`Text size: ${TEXT_SIZES.find((t) => t.id === textSize)?.label}`}
              className="rounded-lg px-2 py-2 text-xs font-black text-muted hover:bg-mist dark:text-dark-text dark:hover:bg-dark-bg"
            >
              A<span className="text-base">A</span>
            </button>
            <button
              type="button"
              onClick={toggleSimple}
              aria-pressed={simple}
              aria-label={simple ? "Switch to classic colours" : "Switch to simple colours"}
              title={simple ? "Classic colours" : "Simple colours"}
              className={`rounded-lg p-2 hover:bg-mist dark:text-dark-text dark:hover:bg-dark-bg ${simple ? "text-ink" : "text-muted"}`}
            >
              <Palette className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={toggleDark}
              aria-label={dark ? "Switch to light mode" : "Switch to dark mode"}
              className="rounded-lg p-2 text-muted hover:bg-mist dark:text-dark-text dark:hover:bg-dark-bg"
            >
              {dark ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </button>

            {isAdmin && (
              <Link href="/admin/" className="hidden rounded-xl border border-line px-3 py-1.5 text-xs font-bold text-slate hover:bg-mist sm:inline-block dark:text-sky">
                Administration
              </Link>
            )}
            {student && !guest && <NotificationBell />}
            {!student && !guest && (
              <Link
                href="/trash/"
                onClick={rememberTrashOrigin}
                aria-label="Trash"
                title="Trash: deleted items, kept for 7 days"
                className="rounded-lg p-2 text-muted hover:bg-mist hover:text-ink dark:text-dark-text dark:hover:bg-dark-bg"
              >
                <Trash2 className="h-4 w-4" />
              </Link>
            )}

            {guest ? (
              <span className="inline-flex items-center gap-2 rounded-xl bg-mist px-3 py-1.5 text-xs font-bold text-ink dark:bg-dark-bg dark:text-dark-text">
                <User className="h-3.5 w-3.5 text-slate dark:text-sky" />
                <span>{userName}</span>
              </span>
            ) : (
            <Link
              href={student ? "/student/profile/" : "/profile/"}
              className="inline-flex items-center gap-2 rounded-xl bg-mist px-3 py-1.5 text-xs font-bold text-ink hover:bg-sky-tint dark:bg-dark-bg dark:text-dark-text"
            >
              <User className="h-3.5 w-3.5 text-slate dark:text-sky" />
              <span className="hidden sm:inline">{userName}</span>
              <span className="sm:hidden">Profile</span>
            </Link>
            )}

            <PasswordButton />
            {!guest && <SecurityButton />}

            <button
              type="button"
              onClick={handleSignOut}
              className="inline-flex items-center gap-1.5 rounded-xl border border-mist px-3 py-1.5 text-xs font-bold text-rose hover:bg-peach-tint dark:border-dark-bg"
            >
              <LogOut className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Sign out</span>
            </button>
          </div>
        </div>
      </header>

      {saveStatus.kind === "error" && (
        <button type="button" onClick={retrySave} className="flex w-full items-center justify-center gap-2 bg-peach-tint px-4 py-2 text-xs font-bold text-rose sm:hidden print:hidden">
          <AlertTriangle className="h-3.5 w-3.5" aria-hidden /> Not saved. Tap to retry
        </button>
      )}
      <div className="mx-auto w-full max-w-7xl flex-1 px-3 py-4 sm:px-6 sm:py-6">
        {!isHome && <div className="mb-4"><BackButton fallback={home} /></div>}
        {student || guest ? (
          <MfaGuard onSignOut={handleSignOut}>{children}</MfaGuard>
        ) : (
          <AccessGuard onSignOut={handleSignOut}>
            <MfaGuard onSignOut={handleSignOut}>{children}</MfaGuard>
          </AccessGuard>
        )}
      </div>
      <PasswordPrompt />
      <SecurityPanel onSignedOutEverywhere={() => { clearSessionAndCache(); router.push("/login/"); }} />
      <AppLock onSignOut={handleSignOut} />
      <AiJobsNotice />
    </div>
  );
}
