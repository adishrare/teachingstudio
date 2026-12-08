"use client";

import Link from "next/link";
import { Menu, Moon, Sun, X } from "lucide-react";
import { useState } from "react";
import { useTheme } from "./ThemeProvider";

export function PublicHeader() {
  const { dark, toggleDark } = useTheme();
  const [menuOpen, setMenuOpen] = useState(false);

  return (
    <header className="sticky top-0 z-40 border-b border-ink/10 bg-white/95 backdrop-blur dark:border-dark-card dark:bg-dark-bg/95">
      <div className="mx-auto flex max-w-6xl items-center justify-between px-4 py-3 sm:px-6">
        <Link href="/" className="flex items-center gap-2.5 focus:outline-none focus-visible:ring-2 focus-visible:ring-slate rounded-lg">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-cocoa text-linen font-bold text-sm">
            TS
          </div>
          <div className="leading-tight">
            <span className="block text-sm font-bold text-ink dark:text-dark-text sm:text-base">
              The Teaching Studio
            </span>
            <span className="block text-[11px] font-medium text-muted dark:text-sky">
              HITK Pilot
            </span>
          </div>
        </Link>

        <nav aria-label="Primary" className="hidden items-center gap-6 text-sm font-medium text-ink dark:text-dark-text md:flex">
          <a href="/#features" className="hover:text-slate transition-colors">Features</a>
          <a href="/#alignment" className="hover:text-slate transition-colors">NEP · NBA · NAAC</a>
          <a href="/#students" className="hover:text-slate transition-colors">Students</a>
          <a href="/#faq" className="hover:text-slate transition-colors">FAQ</a>
        </nav>

        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={toggleDark}
            aria-label={dark ? "Switch to light mode" : "Switch to dark mode"}
            className="rounded-lg p-2 text-muted hover:bg-mist dark:text-dark-text dark:hover:bg-dark-card"
          >
            {dark ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
          </button>

          <Link
            href="/help/"
            className="hidden text-sm font-medium text-slate hover:underline dark:text-sky sm:inline-block"
          >
            Help
          </Link>

          <Link
            href="/login/"
            className="rounded-xl bg-slate px-4 py-2 text-sm font-bold text-white shadow-xs transition hover:opacity-95 focus-visible:ring-2 focus-visible:ring-sky"
          >
            Log in
          </Link>

          <button
            type="button"
            onClick={() => setMenuOpen((o) => !o)}
            aria-label="Toggle navigation menu"
            className="rounded-lg p-2 text-ink dark:text-dark-text md:hidden"
          >
            {menuOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
          </button>
        </div>
      </div>

      {menuOpen && (
        <nav className="border-t border-mist bg-white px-4 py-3 dark:border-dark-card dark:bg-dark-bg md:hidden">
          <div className="flex flex-col gap-3 text-sm font-medium">
            <a href="/#features" onClick={() => setMenuOpen(false)}>Features</a>
            <a href="/#alignment" onClick={() => setMenuOpen(false)}>NEP · NBA · NAAC</a>
            <a href="/#students" onClick={() => setMenuOpen(false)}>Students</a>
            <a href="/#faq" onClick={() => setMenuOpen(false)}>FAQ</a>
            <Link href="/help/" onClick={() => setMenuOpen(false)}>Help &amp; User Guide</Link>
          </div>
        </nav>
      )}
    </header>
  );
}
