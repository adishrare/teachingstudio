"use client";

/** The App Store: a page of its own. Anyone may look around; installing, ordering and opening need a signed-in account. */
import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Moon, Palette, Search, Sun } from "lucide-react";
import { BackButton } from "@/components/BackButton";
import { BrandLockup } from "@/components/BrandMark";
import { LoadingScreen } from "@/components/LoadStatus";
import { PublicFooter } from "@/components/PublicFooter";
import { useTheme } from "@/components/ThemeProvider";
import { AppIcon } from "@/components/store/AppIcon";
import { courseApps, howText, installApp, loadPublicStore, loadStore, myOrders, orderApp, priceText, saveCourseApp, uninstallApp, type CourseApp, type PublicApp, type StoreApp, type StoreOrder, type StoreView } from "@/lib/app-store";
import type { Course } from "@/lib/store";
import { canTeach, getCurrentUser, loadWorkspace, type CurrentUser } from "@/lib/workspace";

const btn = "min-h-9 rounded-lg border border-line px-3 py-1.5 text-sm font-semibold hover:bg-mist disabled:opacity-50 dark:hover:bg-dark-bg";
const primary = "inline-flex min-h-9 items-center rounded-lg bg-slate px-3 py-1.5 text-sm font-bold text-white disabled:opacity-50";
type Filter = "all" | "free" | "paid" | "mine";
const CATEGORIES: [string, string][] = [["", "Every kind"], ["simulator", "Simulators"], ["practice", "Practice"], ["tool", "Tools"], ["reference", "Reference"]];

function StoreHeader({ user }: { user: CurrentUser | null }) {
  const { dark, toggleDark, simple, toggleSimple } = useTheme();
  const home = !user ? "/login/" : user.role === "student" ? "/student/" : "/dashboard/";
  return (
    <header className="sticky top-0 z-40 border-b border-line bg-linen/90 backdrop-blur dark:border-dark-card dark:bg-dark-bg/95">
      <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-4 py-3 sm:px-6">
        <div className="flex items-center gap-3">
          <BackButton fallback={user ? home : "/"} compactOnPhone className="px-2.5" />
          <Link href="/" aria-label="Wingfold Edu home" className="flex items-center gap-2.5 rounded-lg"><BrandLockup /></Link>
          <span className="hidden border-l border-line pl-3 text-sm font-black sm:inline">App Store</span>
        </div>
        <div className="flex items-center gap-2.5">
          <button type="button" onClick={toggleSimple} aria-pressed={simple} aria-label={simple ? "Switch to classic colours" : "Switch to simple colours"} className="hidden rounded-lg p-2 text-muted hover:bg-mist sm:inline-flex dark:text-dark-text dark:hover:bg-dark-card"><Palette className="h-4 w-4" /></button>
          <button type="button" onClick={toggleDark} aria-label={dark ? "Switch to light mode" : "Switch to dark mode"} className="hidden rounded-lg p-2 text-muted hover:bg-mist sm:inline-flex dark:text-dark-text dark:hover:bg-dark-card">{dark ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}</button>
          {user ? <Link href={home} className="whitespace-nowrap rounded-xl border border-line px-4 py-2 text-sm font-bold">My dashboard</Link>
            : <Link href="/login/" className="whitespace-nowrap rounded-xl bg-slate px-4 py-2 text-sm font-bold text-white">Log in</Link>}
        </div>
      </div>
    </header>
  );
}

export default function StorePage() {
  const [ready, setReady] = useState(false);
  const [user, setUser] = useState<CurrentUser | null>(null);
  const [view, setView] = useState<StoreView | null>(null);
  const [visitor, setVisitor] = useState<PublicApp[]>([]);
  const [orders, setOrders] = useState<StoreOrder[]>([]);
  const [courses, setCourses] = useState<Course[]>([]);
  const [filter, setFilter] = useState<Filter>("all");
  const [category, setCategory] = useState("");
  const [q, setQ] = useState("");
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState("");
  const load = useCallback(async () => { setView(await loadStore()); setOrders(await myOrders()); }, []);
  useEffect(() => {
    void (async () => {
      const u = await getCurrentUser();
      setUser(u);
      setVisitor(await loadPublicStore());
      if (u) {
        await load();
        if (canTeach(u)) { try { setCourses((await loadWorkspace(u)).courses); } catch { /* the course switches just stay hidden */ } }
      }
      setReady(true);
    })();
  }, [load]);
  const run = async (key: string, fn: () => Promise<void>, ok: string) => {
    setBusy(key); setMsg("");
    try { await fn(); setMsg(ok); await load(); } catch (e) { setMsg(e instanceof Error ? e.message : String(e)); }
    setBusy("");
  };
  // A signed-in person sees their own state of every app; a visitor sees the shop window.
  const signedIn = !!user && !!view;
  const rows: StoreApp[] = useMemo(() => {
    if (view) return view.apps;
    return visitor.map((a) => ({ ...a, route: "", institutePrice: null, how: null, installed: false, pending: false }));
  }, [view, visitor]);
  const needle = q.trim().toLowerCase();
  const apps = rows.filter((a) =>
    (filter === "all" || (filter === "free" ? a.price === 0 : filter === "paid" ? a.price > 0 : a.installed)) &&
    (!category || a.category === category) &&
    (!needle || `${a.name} ${a.tagline} ${a.description}`.toLowerCase().includes(needle)));
  if (!ready) return <LoadingScreen />;

  return (
    <div className="min-h-screen bg-linen text-ink dark:bg-dark-bg dark:text-dark-text">
      <StoreHeader user={user} />
      <main className="mx-auto max-w-6xl space-y-5 px-4 py-8 sm:px-6">
        <div>
          <h1 className="text-3xl font-black">App Store</h1>
          <p className="mt-1 max-w-2xl text-sm text-muted">Teaching apps that work in your browser once you are signed in. Install the free ones on your own profile{user && canTeach(user) ? ", and choose which of them your students can use in each course" : ""}.</p>
        </div>
        {!user && (
          <p className="flex flex-wrap items-center gap-3 rounded-xl border border-line bg-white p-4 text-sm dark:bg-dark-card" data-testid="store-visitor-note">
            <span className="flex-1">You are looking around. To install or order an app you need an account.</span>
            <Link href="/login/" className={primary}>Log in to install</Link>
          </p>
        )}
        <div className="flex flex-wrap items-center gap-3">
          <label className="relative min-w-52 flex-1">
            <span className="sr-only">Search apps</span>
            <Search aria-hidden className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search apps" className="min-h-10 w-full rounded-xl border border-line bg-white py-2 pl-9 pr-3 text-sm dark:bg-dark-card" />
          </label>
          <label className="text-sm"><span className="sr-only">Kind of app</span>
            <select value={category} onChange={(e) => setCategory(e.target.value)} className="min-h-10 rounded-xl border border-line bg-white px-3 text-sm dark:bg-dark-card">
              {CATEGORIES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
          </label>
        </div>
        <div role="tablist" aria-label="Show" className="flex flex-wrap gap-2">
          {([["all", "All apps"], ["free", "Free"], ["paid", "Paid"], ...(signedIn ? [["mine", "My apps"]] : [])] as [Filter, string][]).map(([id, label]) => (
            <button key={id} role="tab" aria-selected={filter === id} type="button" onClick={() => setFilter(id)} className={`min-h-9 rounded-xl px-4 py-1.5 text-sm font-bold ${filter === id ? "bg-slate text-white" : "border border-line"}`}>{label}</button>
          ))}
        </div>
        {msg && <p role="status" className="rounded-xl bg-mist px-4 py-2 text-sm dark:bg-dark-bg">{msg}</p>}
        {user && !view ? (
          <p className="rounded-xl border border-line bg-white p-4 text-sm text-muted dark:bg-dark-card">Installing needs the online system. Sign in on the live site to install apps.</p>
        ) : null}
        {apps.length === 0 ? (
          <p className="rounded-xl border border-line bg-white p-4 text-sm text-muted dark:bg-dark-card">{filter === "mine" ? "You have not installed any app yet." : "No apps match."}</p>
        ) : (
          <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {apps.map((a) => <AppCard key={a.code} a={a} view={view} signedIn={signedIn} busy={busy} run={run} courses={courses} />)}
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
      </main>
      <PublicFooter />
    </div>
  );
}

type Run = (key: string, fn: () => Promise<void>, ok: string) => Promise<void>;

function AppCard({ a, view, signedIn, busy, run, courses }: { a: StoreApp; view: StoreView | null; signedIn: boolean; busy: string; run: Run; courses: Course[] }) {
  const [sharing, setSharing] = useState(false);
  const usable = a.how !== null && a.how !== "course";
  const staff = view?.role === "staff";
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
      {a.installed ? <p className="mt-2 text-xs font-semibold text-deep-sage dark:text-sky">Installed on your profile</p> : a.how && <p className="mt-2 text-xs font-semibold text-deep-sage dark:text-sky">{howText(a.how)}</p>}
      <div className="mt-3 flex flex-wrap items-center gap-2">
        {!signedIn && <Link href="/login/" className={primary}>Log in to install</Link>}
        {signedIn && usable && a.installed && <Link href={a.route} className={primary}>Open</Link>}
        {signedIn && usable && (a.installed
          ? <button type="button" className={btn} disabled={!!busy} onClick={() => void run(`u${a.code}`, () => uninstallApp(a.code), `${a.name} removed from your profile.`)}>Remove</button>
          : <button type="button" className={primary} disabled={!!busy} onClick={() => void run(`i${a.code}`, () => installApp(a.code), `${a.name} installed on your profile.`)}>Install</button>)}
        {signedIn && !usable && a.price > 0 && !a.pending && <button type="button" className={primary} disabled={!!busy} onClick={() => { if (confirm(`Order ${a.name} for ${priceText(a.price)}? The institute administrator will confirm your payment, then you can install it.`)) void run(`b${a.code}`, () => orderApp(a.code, "self"), "Order placed. You can install the app once the institute administrator confirms your payment."); }}>Buy for {priceText(a.price)}</button>}
        {a.pending && <span className="text-sm font-semibold text-clay">Order waiting for confirmation</span>}
        {view?.instituteAdmin && a.price > 0 && a.institutePrice !== null && a.how !== "institute" && (
          <button type="button" className={btn} disabled={!!busy} onClick={() => { if (confirm(`Order ${a.name} for the whole institute for ${priceText(a.institutePrice!)}?`)) void run(`n${a.code}`, () => orderApp(a.code, "institute"), "Institute order placed. Confirm it under App Store orders in Administration."); }}>Buy for the whole institute ({priceText(a.institutePrice)})</button>
        )}
        {signedIn && staff && usable && a.installed && courses.length > 0 && (
          <button type="button" className={btn} aria-expanded={sharing} onClick={() => setSharing((s) => !s)}>Allow for my students</button>
        )}
      </div>
      {sharing && <ShareWithStudents app={a} courses={courses} />}
      {signedIn && !usable && a.price > 0 && staff && <p className="mt-2 text-xs text-muted">After you buy and install it, you can allow it for each of your courses so your students can use it there.</p>}
    </li>
  );
}

/** A teacher's switch, per course, for showing one installed app to that course's students. */
function ShareWithStudents({ app, courses }: { app: StoreApp; courses: Course[] }) {
  const [on, setOn] = useState<Record<string, boolean> | null>(null);
  const [msg, setMsg] = useState("");
  useEffect(() => {
    let live = true;
    void (async () => {
      const out: Record<string, boolean> = {};
      for (const c of courses) { const r = await courseApps(c.id); out[c.id] = !!r?.apps.find((x: CourseApp) => x.code === app.code)?.enabled; }
      if (live) setOn(out);
    })();
    return () => { live = false; };
  }, [courses, app.code]);
  const flip = async (c: Course) => {
    setMsg("");
    try { await saveCourseApp(c.id, app.code, !on?.[c.id]); setOn((o) => ({ ...(o ?? {}), [c.id]: !o?.[c.id] })); } catch (e) { setMsg(e instanceof Error ? e.message : String(e)); }
  };
  return (
    <div className="mt-3 rounded-xl border border-line p-3 text-sm" data-testid={`share-${app.code}`}>
      <p className="text-xs text-muted">Students of a course you switch on will see {app.name} under Apps in that course.</p>
      {msg && <p role="alert" className="mt-1 text-xs">{msg}</p>}
      {!on ? <p className="mt-2 text-xs text-muted">Loading your courses…</p> : (
        <ul className="mt-2 divide-y divide-line">
          {courses.map((c) => (
            <li key={c.id} className="flex items-center gap-3 py-1.5">
              <span className="min-w-0 flex-1 truncate">{c.code} · {c.name}</span>
              <button type="button" role="switch" aria-checked={!!on[c.id]} onClick={() => void flip(c)} className={`min-h-8 rounded-full px-3 text-xs font-bold ${on[c.id] ? "bg-slate text-white" : "border border-line"}`}>{on[c.id] ? "On" : "Off"}</button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
