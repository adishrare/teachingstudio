"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { type ReactNode, useState } from "react";
import { Coins } from "lucide-react";
import { api } from "@/lib/api";
import { useLoad } from "@/lib/hooks";
import { BarChart3, ClipboardList, CreditCard, LogOut, Menu, Settings, ShieldCheck, Users, Layers, Sparkles, Star, UserCog, LayoutGrid, FlaskConical } from "lucide-react";
import type { Me } from "./AuthGate";

const NAV = [
  { href: "/dashboard/", label: "Dashboard", icon: BarChart3 },
  { href: "/customers/", label: "Customers", icon: Users },
  { href: "/plans/", label: "Plans", icon: Layers },
  { href: "/promoted/", label: "Promoted users", icon: Star },
  { href: "/credits/", label: "Credits", icon: Coins },
  { href: "/ai/", label: "AI and costs", icon: Sparkles },
  { href: "/payments/", label: "Payments", icon: CreditCard },
  { href: "/admins/", label: "Edu administrators", icon: UserCog },
  { href: "/store/", label: "App Store", icon: LayoutGrid },
  { href: "/research/", label: "Research data", icon: FlaskConical },
  { href: "/staff/", label: "Staff", icon: ShieldCheck },
  { href: "/audit/", label: "Audit log", icon: ClipboardList },
  { href: "/settings/", label: "Settings", icon: Settings },
];

/** Top right: credits used of credits offered, across all kinds of users. Opens the usage page. */
function CreditsChip() {
  const { data } = useLoad(api.creditOverview, []);
  const offered = data?.groups.reduce((a, g) => a + g.offered, 0);
  const used = data?.groups.reduce((a, g) => a + g.used, 0);
  return (
    <Link href="/credits/" data-testid="credits-chip" title="Credits used and offered. Open the usage list."
      className="inline-flex items-center gap-1.5 rounded-full border border-stone bg-white px-3 py-1.5 text-xs font-bold text-cocoa hover:bg-stone/40">
      <Coins className="h-4 w-4" aria-hidden />
      <span>Credits {data ? `${used?.toLocaleString("en-IN")} used of ${offered?.toLocaleString("en-IN")}` : "…"}</span>
    </Link>
  );
}

export function AppShell({ me, onSignOut, children }: { me: Me; onSignOut: () => void; children: ReactNode }) {
  const path = usePathname() ?? "";
  const [open, setOpen] = useState(false);
  const nav = (
    <nav aria-label="Main" className="flex flex-col gap-1">
      {NAV.map(({ href, label, icon: Icon }) => {
        const on = path.startsWith(href.slice(0, -1));
        return (
          <Link key={href} href={href} onClick={() => setOpen(false)} aria-current={on ? "page" : undefined}
            className={`flex items-center gap-2 rounded-lg px-3 py-2 text-sm font-bold ${on ? "bg-cocoa text-white" : "text-cocoa hover:bg-stone/50"}`}>
            <Icon className="h-4 w-4" aria-hidden /> {label}
          </Link>
        );
      })}
    </nav>
  );
  return (
    <div className="min-h-screen lg:grid lg:grid-cols-[220px_1fr]">
      <aside className="hidden border-r border-stone bg-card p-4 lg:block">
        <p className="mb-4 text-lg font-black">Wingfold Control</p>
        {nav}
        <div className="mt-6 border-t border-stone pt-4 text-xs text-muted">
          <p className="break-all font-bold">{me.email}</p>
          <p className="capitalize">{me.role}</p>
          <button onClick={onSignOut} className="mt-2 inline-flex items-center gap-1 font-bold text-cocoa underline"><LogOut className="h-3.5 w-3.5" /> Sign out</button>
        </div>
      </aside>
      <div className="min-w-0">
        <header className="flex items-center justify-between border-b border-stone bg-card px-3 py-2 lg:hidden">
          <p className="font-black">Wingfold Control</p>
          <CreditsChip />
          <button onClick={() => setOpen((o) => !o)} aria-expanded={open} aria-label="Menu" className="rounded-lg border border-stone p-2"><Menu className="h-5 w-5" /></button>
        </header>
        {open && (
          <div className="border-b border-stone bg-card p-3 lg:hidden">
            {nav}
            <p className="mt-3 break-all text-xs text-muted">{me.email} · {me.role}</p>
            <button onClick={onSignOut} className="mt-1 text-xs font-bold text-cocoa underline">Sign out</button>
          </div>
        )}
        <div className="hidden justify-end border-b border-stone bg-card px-6 py-2 lg:flex"><CreditsChip /></div>
        <main className="mx-auto w-full max-w-6xl space-y-4 p-3 sm:p-6">{children}</main>
      </div>
    </div>
  );
}
