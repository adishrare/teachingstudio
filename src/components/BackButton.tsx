"use client";

import { ArrowLeft } from "lucide-react";
import { useRouter } from "next/navigation";

/**
 * A visible Back control for every page below a home screen. It returns to the page the person came from;
 * when there is no earlier page (the page was opened from a link or a restored tab) it goes to `fallback`.
 * A phone's system Back also works, but not every phone shows one, so the page carries its own.
 */
export function BackButton({ fallback, label = "Back", className = "", compactOnPhone = false }: { fallback: string; label?: string; className?: string; compactOnPhone?: boolean }) {
  const router = useRouter();
  function goBack() {
    if (typeof window !== "undefined" && window.history.length > 1) router.back();
    else router.push(fallback);
  }
  return (
    <button
      type="button"
      onClick={goBack}
      aria-label={`${label}, return to the previous page`}
      className={`inline-flex items-center gap-1.5 rounded-xl border border-line bg-white px-3 py-2 text-sm font-bold text-slate shadow-xs hover:bg-mist focus-visible:ring-2 focus-visible:ring-sky print:hidden dark:border-dark-card dark:bg-dark-card dark:text-sky dark:hover:bg-dark-bg ${className}`}
    >
      <ArrowLeft className="h-4 w-4" aria-hidden />
      <span className={compactOnPhone ? "hidden sm:inline" : ""}>{label}</span>
    </button>
  );
}
