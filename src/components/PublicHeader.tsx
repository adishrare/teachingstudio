"use client";

import Link from "next/link";
import { Menu, Moon, Palette, Sun, X } from "lucide-react";
import { useState } from "react";
import { usePathname } from "next/navigation";
import { BackButton } from "./BackButton";
import { BrandLockup } from "./BrandMark";
import { useTheme } from "./ThemeProvider";

export function PublicHeader() {
  const { dark, toggleDark, simple, toggleSimple } = useTheme();
  const [menuOpen, setMenuOpen] = useState(false);
  // Every public page except the front page carries a Back button.
  const onFrontPage = (usePathname() ?? "").replace(/\/+$/, "") === "";

  return (
    <header className="sticky top-0 z-40 border-b border-stone/70 bg-linen/90 backdrop-blur dark:border-dark-card dark:bg-dark-bg/95">
      <div className="mx-auto flex max-w-6xl items-center justify-between px-4 py-3 sm:px-6">
        <div className="flex items-center gap-3">
          {!onFrontPage && <BackButton fallback="/" compactOnPhone className="px-2.5" />}
          <Link href="/" className="flex items-center gap-2.5 focus:outline-none focus-visible:ring-2 focus-visible:ring-slate rounded-lg">
            <BrandLockup />
          </Link>
        </div>

        <nav aria-label="Primary" className="hidden items-center gap-6 text-sm font-medium text-ink dark:text-dark-text md:flex">
          <a href="/#strengths" className="hover:text-clay transition-colors">Strengths</a>
          <a href="/#accreditation" className="hover:text-clay transition-colors">Accreditation</a>
          <Link href="/store/" className="hover:text-clay transition-colors">App Store</Link>
        </nav>

        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={toggleSimple}
            aria-pressed={simple}
            aria-label={simple ? "Switch to classic colours" : "Switch to simple colours"}
            title={simple ? "Classic colours" : "Simple colours"}
            className={`rounded-lg p-2 hover:bg-mist dark:text-dark-text dark:hover:bg-dark-card ${simple ? "text-ink" : "text-muted"} ${onFrontPage ? "" : "hidden sm:inline-flex"}`}
          >
            <Palette className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={toggleDark}
            aria-label={dark ? "Switch to light mode" : "Switch to dark mode"}
            className={`rounded-lg p-2 text-muted hover:bg-mist dark:text-dark-text dark:hover:bg-dark-card ${onFrontPage ? "" : "hidden sm:inline-flex"}`}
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
            className="whitespace-nowrap rounded-xl bg-slate px-4 py-2 text-sm font-bold text-white shadow-xs transition hover:opacity-95 focus-visible:ring-2 focus-visible:ring-sky"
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
            <a href="/#strengths" onClick={() => setMenuOpen(false)}>Strengths</a>
            <a href="/#accreditation" onClick={() => setMenuOpen(false)}>Accreditation</a>
            <Link href="/store/" onClick={() => setMenuOpen(false)}>App Store</Link>
            <Link href="/help/" onClick={() => setMenuOpen(false)}>Help &amp; User Guide</Link>
          </div>
        </nav>
      )}
    </header>
  );
}
