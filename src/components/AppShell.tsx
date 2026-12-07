"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { LogOut, Moon, Sun, User } from "lucide-react";
import { useTheme } from "./ThemeProvider";
import { clearSessionAndCache } from "@/lib/store";
import { getSupabaseClient } from "@/lib/supabase";

export function AppShell({
  title,
  userName = "Faculty",
  children,
}: {
  title: string;
  userName?: string;
  children: React.ReactNode;
}) {
  const { dark, toggleDark } = useTheme();
  const router = useRouter();

  async function handleSignOut() {
    const supabase = getSupabaseClient();
    if (supabase) {
      await supabase.auth.signOut();
    }
    clearSessionAndCache();
    router.push("/login/");
  }

  return (
    <div className="min-h-screen flex flex-col bg-mist/40 text-ink dark:bg-dark-bg dark:text-dark-text">
      <header className="sticky top-0 z-30 border-b border-mist bg-white px-4 py-3 dark:border-dark-card dark:bg-dark-card sm:px-6">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <Link
              href="/dashboard/"
              className="flex h-9 w-9 items-center justify-center rounded-xl bg-slate text-xs font-black text-white"
            >
              TS
            </Link>
            <div>
              <p className="text-sm font-black leading-tight">{title}</p>
              <p className="text-[11px] text-muted dark:text-sky">The Teaching Studio · HITK</p>
            </div>
          </div>

          <div className="flex items-center gap-2 sm:gap-3">
            <button
              type="button"
              onClick={toggleDark}
              aria-label={dark ? "Switch to light mode" : "Switch to dark mode"}
              className="rounded-lg p-2 text-muted hover:bg-mist dark:text-dark-text dark:hover:bg-dark-bg"
            >
              {dark ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </button>

            <Link
              href="/profile/"
              className="inline-flex items-center gap-2 rounded-xl bg-mist px-3 py-1.5 text-xs font-bold text-ink hover:bg-sky-tint dark:bg-dark-bg dark:text-dark-text"
            >
              <User className="h-3.5 w-3.5 text-slate dark:text-sky" />
              <span className="hidden sm:inline">{userName}</span>
              <span className="sm:hidden">Profile</span>
            </Link>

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

      <div className="mx-auto w-full max-w-7xl flex-1 px-4 py-6 sm:px-6">{children}</div>
    </div>
  );
}
