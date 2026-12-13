"use client";

import { NotificationBell } from "@/components/student/NotificationBell";
import { BrandMark } from "./BrandMark";
import Link from "next/link";
import { AiJobsNotice } from "./AiJobsNotice";
import { rememberTrashOrigin } from "@/lib/trash";
import { usePathname, useRouter } from "next/navigation";
import { BackButton } from "./BackButton";
import { useEffect, useState } from "react";
import { myAdminAccess } from "@/lib/admin";
import { AlertTriangle, CheckCircle2, Loader2, LogOut, Moon, Sun, User, Trash2 } from "lucide-react";
import { useTheme } from "./ThemeProvider";
import { PasswordButton, PasswordPrompt } from "./PasswordPrompt";
import { SecurityButton, SecurityPanel } from "./security/SecurityPanel";
import { AppLock } from "./security/AppLock";
import { MfaGuard } from "./security/MfaGuard";
import { clearSessionAndCache } from "@/lib/store";
import { retrySave, signOut, useSaveStatus, useUnsavedChangesGuard } from "@/lib/workspace";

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
  const { dark, toggleDark } = useTheme();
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
          <div className="flex items-center gap-3">
            <Link href={homeHref ?? (guest ? "/collaborator/" : student ? "/student/" : "/dashboard/")} aria-label="Wingfold Edu: back to the dashboard" className="rounded-xl">
              <BrandMark size={40} />
            </Link>
            <div>
              <p className="text-sm font-black leading-tight">{title}</p>
              <p className="text-[11px] text-muted dark:text-sky">Wingfold Edu · Teach · Learn · Grow</p>
            </div>
          </div>

          <div className="flex items-center gap-2 sm:gap-3">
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

      <div className="mx-auto w-full max-w-7xl flex-1 px-4 py-6 sm:px-6">
        {!isHome && <div className="mb-4"><BackButton fallback={home} /></div>}
        <MfaGuard onSignOut={handleSignOut}>{children}</MfaGuard>
      </div>
      <PasswordPrompt />
      <SecurityPanel onSignedOutEverywhere={() => { clearSessionAndCache(); router.push("/login/"); }} />
      <AppLock onSignOut={handleSignOut} />
      <AiJobsNotice />
    </div>
  );
}
