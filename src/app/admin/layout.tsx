import type { Metadata } from "next";

// The console is for contracted institutions only: keep it out of search results.
export const metadata: Metadata = { title: "Wingfold Edu administration", robots: { index: false, follow: false, nocache: true } };

export default function AdminLayout({ children }: { children: React.ReactNode }) {
  return children;
}
