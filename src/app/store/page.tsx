"use client";

/** App Store: browse the teaching apps, install the free ones, order the paid ones. Open to every signed-in student and teacher. */
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AppShell } from "@/components/AppShell";
import { LoadingScreen } from "@/components/LoadStatus";
import { AppIcon } from "@/components/store/AppIcon";
import { howText, installApp, loadStore, myOrders, orderApp, priceText, uninstallApp, type StoreApp, type StoreOrder, type StoreView } from "@/lib/app-store";
import { canTeach, getCurrentUser, type CurrentUser } from "@/lib/workspace";

const btn = "min-h-9 rounded-lg border border-line px-3 py-1.5 text-sm font-semibold hover:bg-mist disabled:opacity-50 dark:hover:bg-dark-bg";
const primary = "min-h-9 rounded-lg bg-slate px-3 py-1.5 text-sm font-bold text-white disabled:opacity-50";
type Filter = "all" | "free" | "paid" | "mine";

export default function StorePage() {
  const router = useRouter();
  const [user, setUser] = useState<CurrentUser | null>(null);
  const [view, setView] = useState<StoreView | null | undefined>(undefined);
  const [orders, setOrders] = useState<StoreOrder[]>([]);
  const [filter, setFilter] = useState<Filter>("all");
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState("");
  const load = useCallback(async () => { setView(await loadStore()); setOrders(await myOrders()); }, []);
  useEffect(() => { void (async () => { const u = await getCurrentUser(); if (!u) return router.push("/login/"); setUser(u); await load(); })(); }, [router, load]);
  if (!user || view === undefined) return <LoadingScreen />;

  const run = async (key: string, fn: () => Promise<void>, ok: string) => {
    setBusy(key); setMsg("");
    try { await fn(); setMsg(ok); await load(); } catch (e) { setMsg(e instanceof Error ? e.message : String(e)); }
    setBusy("");
  };
  const apps = (view?.apps ?? []).filter((a) => filter === "all" || (filter === "free" ? a.price === 0 : filter === "paid" ? a.price > 0 : a.how !== null));
  return (
    <AppShell title="App Store" userName={user.fullName || user.email} student={!canTeach(user)}>
      <div className="mx-auto max-w-5xl space-y-4">
        <div>
          <h1 className="text-2xl font-black">App Store</h1>
          <p className="text-sm text-muted">Teaching apps for you{canTeach(user) ? " and your classes" : ""}. Free apps install in one tap. Paid apps are ordered here; the institute administrator confirms your payment and then the app opens for you.</p>
        </div>
        <div role="tablist" aria-label="Show" className="flex flex-wrap gap-2">
          {([["all", "All apps"], ["free", "Free"], ["paid", "Paid"], ["mine", "Mine"]] as [Filter, string][]).map(([id, label]) => (
            <button key={id} role="tab" aria-selected={filter === id} type="button" onClick={() => setFilter(id)} className={`min-h-9 rounded-xl px-4 py-1.5 text-sm font-bold ${filter === id ? "bg-slate text-white" : "border border-line"}`}>{label}</button>
          ))}
        </div>
        {msg && <p role="status" className="rounded-xl bg-mist px-4 py-2 text-sm dark:bg-dark-bg">{msg}</p>}
        {!view ? (
          <p className="rounded-xl border border-line bg-white p-4 text-sm text-muted dark:bg-dark-card">The store needs the online system. Sign in on the live site to see the apps.</p>
        ) : apps.length === 0 ? (
          <p className="rounded-xl border border-line bg-white p-4 text-sm text-muted dark:bg-dark-card">No apps here yet.</p>
        ) : (
          <ul className="grid gap-4 sm:grid-cols-2">
            {apps.map((a) => <AppCard key={a.code} a={a} view={view} busy={busy} run={run} />)}
          </ul>
        )}
        {orders.length > 0 && (
          <section aria-label="My orders" className="rounded-xl border border-line bg-white p-4 text-sm dark:bg-dark-card">
            <h2 className="font-black">My orders</h2>
            <ul className="mt-2 divide-y divide-line">
              {orders.map((o) => (
                <li key={o.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                  <span><b>{o.app}</b>{o.scope === "institute" ? " (whole institute)" : ""} · {priceText(o.price)} · {new Date(o.at).toLocaleDateString("en-IN")}</span>
                  <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${o.status === "paid" ? "bg-sage-tint text-deep-sage" : o.status === "pending" ? "bg-sand/50 text-clay" : "bg-mist text-muted"}`}>{o.status === "pending" ? "Waiting for the institute admin to confirm payment" : o.status === "paid" ? "Paid" : "Cancelled"}</span>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
    </AppShell>
  );
}

function AppCard({ a, view, busy, run }: { a: StoreApp; view: StoreView; busy: string; run: (key: string, fn: () => Promise<void>, ok: string) => Promise<void> }) {
  const owned = a.how !== null && a.how !== "course";
  return (
    <li className="flex flex-col rounded-2xl border border-line bg-white p-4 dark:bg-dark-card" data-testid={`app-${a.code}`}>
      <div className="flex items-start gap-3">
        <span className="rounded-xl bg-mist p-2.5 text-slate dark:bg-dark-bg dark:text-sky"><AppIcon name={a.icon} className="h-7 w-7" /></span>
        <div className="min-w-0 flex-1">
          <h2 className="font-black">{a.name}</h2>
          <p className="text-sm text-muted">{a.tagline}</p>
        </div>
        <span className={`shrink-0 rounded-full px-2.5 py-0.5 text-xs font-bold ${a.price === 0 ? "bg-sage-tint text-deep-sage" : "bg-sand/50 text-clay"}`}>{priceText(a.price)}</span>
      </div>
      <p className="mt-3 flex-1 text-sm">{a.description}</p>
      {a.how && <p className="mt-2 text-xs font-semibold text-deep-sage dark:text-sky">{howText(a.how)}</p>}
      <div className="mt-3 flex flex-wrap items-center gap-2">
        {a.how && a.how !== "course" && <Link href={a.route} className={primary}>Open</Link>}
        {a.how && a.how !== "course" && (a.installed
          ? <button type="button" className={btn} disabled={!!busy} onClick={() => void run(`u${a.code}`, () => uninstallApp(a.code), `${a.name} removed from My apps.`)}>Remove from My apps</button>
          : <button type="button" className={btn} disabled={!!busy} onClick={() => void run(`i${a.code}`, () => installApp(a.code), `${a.name} added to My apps.`)}>Install</button>)}
        {!owned && a.price > 0 && !a.pending && <button type="button" className={primary} disabled={!!busy} onClick={() => { if (confirm(`Order ${a.name} for ${priceText(a.price)}? The institute administrator will confirm your payment, then it opens for you.`)) void run(`b${a.code}`, () => orderApp(a.code, "self"), "Order placed. It opens once the institute administrator confirms your payment."); }}>Buy for {priceText(a.price)}</button>}
        {a.pending && <span className="text-sm font-semibold text-clay">Order waiting for confirmation</span>}
        {view.instituteAdmin && a.price > 0 && a.institutePrice !== null && a.how !== "institute" && (
          <button type="button" className={btn} disabled={!!busy} onClick={() => { if (confirm(`Order ${a.name} for the whole institute for ${priceText(a.institutePrice!)}?`)) void run(`n${a.code}`, () => orderApp(a.code, "institute"), "Institute order placed. Confirm it under App Store orders in Administration."); }}>Buy for the whole institute ({priceText(a.institutePrice)})</button>
        )}
      </div>
      {a.how === null && a.price > 0 && view.role === "staff" && <p className="mt-2 text-xs text-muted">After you buy it, you can switch it on for each of your courses so your students can use it there.</p>}
    </li>
  );
}
