"use client";

import { applyTextSize, readTextSize } from "@/lib/text-size";

import React, { createContext, useContext, useEffect, useState } from "react";

interface ThemeContextValue {
  dark: boolean;
  toggleDark: () => void;
  simple: boolean;
  toggleSimple: () => void;
}

const ThemeContext = createContext<ThemeContextValue>({
  dark: false,
  toggleDark: () => undefined,
  simple: false,
  toggleSimple: () => undefined,
});

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [dark, setDark] = useState(false);
  const [simple, setSimple] = useState(false);

  useEffect(() => {
    const saved = typeof window !== "undefined" ? window.localStorage.getItem("ts_theme") : null;
    if (saved === "dark") {
      setDark(true);
      document.documentElement.classList.add("dark");
    }

    // Simple colours are the default; only someone who chose Classic on this device keeps the old look.
    if (window.localStorage.getItem("ts_palette") !== "classic") {
      setSimple(true);
      document.documentElement.classList.add("theme-simple");
    }

    applyTextSize(readTextSize());

    // FL-2: Register service worker for offline static caching
    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.register("/sw.js").catch(() => undefined);
    }
  }, []);

  const toggleDark = () => {
    setDark((prev) => {
      const next = !prev;
      if (next) {
        document.documentElement.classList.add("dark");
        window.localStorage.setItem("ts_theme", "dark");
      } else {
        document.documentElement.classList.remove("dark");
        window.localStorage.setItem("ts_theme", "light");
      }
      return next;
    });
  };

  /** Simple theme: white page, dark text, colour only for meaning. Stored on this device only; the classic look stays the default. */
  const toggleSimple = () => {
    setSimple((prev) => {
      const next = !prev;
      document.documentElement.classList.toggle("theme-simple", next);
      try { window.localStorage.setItem("ts_palette", next ? "simple" : "classic"); } catch { /* storage may be blocked */ }
      return next;
    });
  };

  return <ThemeContext.Provider value={{ dark, toggleDark, simple, toggleSimple }}>{children}</ThemeContext.Provider>;
}

export function useTheme() {
  return useContext(ThemeContext);
}
