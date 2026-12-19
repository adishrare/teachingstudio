"use client";

/**
 * Wingfold Edu administration console (DPR 4.4). A web page for institutions with an Wingfold Edu contract: admin accounts are
 * created by Wingfold Edu or appointed by the institute admin or the head of department, never self-registered, and the
 * console is not part of any app-store package. It needs two-step verification and signs out after 30 minutes idle.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { LayoutGrid, BookOpen, Building2, Upload, ClipboardList, GraduationCap, Grid3x3, History, Table2, MessageSquareText, Target, LayoutDashboard, Settings, ShieldCheck, Users } from "lucide-react";
import { StudentShell } from "@/components/student/StudentShell";
import { LoadingScreen } from "@/components/LoadStatus";
import { TwoStepGate } from "@/components/admin/TwoStepGate";
import { StudentsSection } from "@/components/admin/StudentsSection";
import { TeachersSection } from "@/components/admin/TeachersSection";
import { AllocationSection } from "@/components/admin/AllocationSection";
import { StructureSection } from "@/components/admin/StructureSection";
import { OfferingsSection } from "@/components/admin/OfferingsSection";
import { MatrixSection } from "@/components/admin/MatrixSection";
import { GapsSection } from "@/components/admin/GapsSection";
import { InstituteOpsSection } from "@/components/admin/InstituteOpsSection";
import { ExportsSection } from "@/components/admin/ExportsSection";
import { DashboardSection } from "@/components/admin/DashboardSection";
import { AttentionSection } from "@/components/admin/AttentionSection";
import { SurveysSection } from "@/components/admin/SurveysSection";
import { ImportSection } from "@/components/admin/ImportSection";
import { AdminsSection } from "@/components/admin/AdminsSection";
import { CalendarSection } from "@/components/admin/CalendarSection";
import { StoreOrdersSection } from "@/components/admin/StoreOrdersSection";
import { AuditSection, SettingsSection } from "@/components/admin/SettingsAuditSections";
import { Empty, Stat, card, input } from "@/components/admin/ui";
import { ADMIN_IDLE_MS, ROLE_LABEL, adminOverview, adminYears, isNativeShell, myAdminAccess, type AdminAccess, type Overview } from "@/lib/admin";
import { getCurrentUser, signOut, type CurrentUser } from "@/lib/workspace";
import { clearSessionAndCache } from "@/lib/store";

type Section = "overview" | "students" | "learners" | "teachers" | "allocation" | "offerings" | "dashboard" | "exports" | "ops" | "matrix" | "attention" | "gaps" | "surveys" | "import" | "admins" | "calendar" | "store" | "structure" | "settings" | "audit";
const NAV: { id: Section; label: string; icon: typeof Users; group: string }[] = [
  { id: "overview", label: "Overview", icon: LayoutDashboard, group: "Department" },
  { id: "students", label: "Students", icon: GraduationCap, group: "Department" },
  { id: "learners", label: "Slow and fast learners", icon: ClipboardList, group: "Department" },
  { id: "teachers", label: "Teachers", icon: Users, group: "Department" },
  { id: "allocation", label: "Allocation", icon: Grid3x3, group: "Department" },
  { id: "offerings", label: "Academic setup", icon: BookOpen, group: "Department" },
  { id: "dashboard", label: "Dashboards", icon: LayoutDashboard, group: "Department" },
  { id: "exports", label: "Exports", icon: Table2, group: "Department" },
  { id: "matrix", label: "Articulation matrix", icon: Table2, group: "Department" },
  { id: "attention", label: "Students needing attention", icon: Target, group: "Department" },
  { id: "gaps", label: "Gaps and actions", icon: Target, group: "Department" },
  { id: "surveys", label: "Surveys and feedback", icon: MessageSquareText, group: "Department" },
  { id: "import", label: "People and import", icon: Upload, group: "Administration" },
  { id: "admins", label: "Administrators", icon: ShieldCheck, group: "Administration" },
  { id: "calendar", label: "Academic calendar", icon: BookOpen, group: "Administration" },
  { id: "store", label: "App Store orders", icon: Table2, group: "Administration" },
  { id: "structure", label: "Institute and structure", icon: Building2, group: "Administration" },
  { id: "settings", label: "Department settings", icon: Settings, group: "Administration" },
  { id: "ops", label: "AI, limits and faculty forum", icon: ShieldCheck, group: "Administration" },
  { id: "audit", label: "Audit log", icon: History, group: "Administration" },
];

export default function AdminConsole() {
  const router = useRouter();
  const [user, setUser] = useState<CurrentUser | null>(null);
  const [access, setAccess] = useState<AdminAccess | null>(null);
  const [native, setNative] = useState(false);
  const [dept, setDept] = useState("");
  const [years, setYears] = useState<string[]>([]);
  const [year, setYear] = useState<string | null>(null);
  const [section, setSection] = useState<Section>("overview");
  const [overview, setOverview] = useState<Overview | null>(null);
  const [error, setError] = useState("");
  const [tick, setTick] = useState(0);

  const refreshAccess = useCallback(async () => {
    try {
      setAccess(await myAdminAccess());
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, []);

  useEffect(() => {
    if (isNativeShell()) return setNative(true);
    void (async () => {
      const u = await getCurrentUser();
      if (!u) return router.push("/login/");
      setUser(u);
      await refreshAccess();
    })();
  }, [router, refreshAccess]);

  // DA-3: sign out after 30 minutes without activity.
  const last = useRef(Date.now());
  useEffect(() => {
    if (!access?.twoStep) return;
    const bump = () => { last.current = Date.now(); };
    const events = ["pointerdown", "keydown", "scroll"] as const;
    events.forEach((e) => window.addEventListener(e, bump, { passive: true }));
    const timer = window.setInterval(async () => {
      if (Date.now() - last.current > ADMIN_IDLE_MS) {
        await signOut();
        clearSessionAndCache();
        router.push("/login/");
      }
    }, 30_000);
    return () => { events.forEach((e) => window.removeEventListener(e, bump)); window.clearInterval(timer); };
  }, [access?.twoStep, router]);

  useEffect(() => {
    if (access?.departments.length && !dept) setDept(access.departments[0]!);
  }, [access, dept]);

  useEffect(() => {
    if (!dept || !access?.twoStep) return;
    setOverview(null);
    adminYears(dept).then((ys) => { setYears(ys); setYear((cur) => (cur && ys.includes(cur) ? cur : (ys[0] ?? null))); }).catch((e) => setError(e instanceof Error ? e.message : String(e)));
  }, [dept, access?.twoStep]);

  useEffect(() => {
    if (!dept || !access?.twoStep) return;
    adminOverview(dept, year).then(setOverview).catch((e) => setError(e instanceof Error ? e.message : String(e)));
  }, [dept, year, access?.twoStep, tick]);

  if (native) {
    return (
      <main className="mx-auto flex min-h-screen max-w-md flex-col justify-center px-6 text-center">
        <h1 className="text-xl font-black">Open this in a web browser</h1>
        <p className="mt-2 text-sm text-muted">The Wingfold Edu administration console is not available inside an app. Open Wingfold Edu in a browser on a computer or phone to use it.</p>
      </main>
    );
  }
  if (!user || !access) return error ? <main className="mx-auto max-w-md px-6 py-24 text-center text-sm text-rose" role="alert">{error}</main> : <LoadingScreen label="Opening the console…" />;

  const shellName = user.fullName || user.email;
  if (access.assignments.length === 0) {
    return (
      <StudentShell title="Administration" userName={shellName} guest homeHref="/dashboard/">
        <div className="mx-auto max-w-lg py-10 text-center">
          <h1 className="text-xl font-black">No administrator access</h1>
          <p className="mt-2 text-sm text-muted">This account is not an administrator of any department, or the access has ended. Administrator access is arranged through your institute&apos;s Wingfold Edu contract, or by your head of department.</p>
          <Link href="/dashboard/" className="mt-5 inline-block rounded-lg bg-slate px-4 py-2 text-sm font-semibold text-white">Go to my courses</Link>
        </div>
      </StudentShell>
    );
  }
  if (!access.twoStep) {
    return (
      <StudentShell title="Administration" userName={shellName} guest homeHref="/dashboard/">
        <div className="py-8"><TwoStepGate onDone={() => void refreshAccess()} /></div>
      </StudentShell>
    );
  }

  const nav = NAV.filter((n) => (n.id !== "structure" && n.id !== "ops") || access.instituteAdmin);
  const canEditSettings = access.instituteAdmin || access.assignments.some((a) => a.role === "dept_admin" && a.department?.toLowerCase() === dept.toLowerCase());
  const mine = access.assignments.filter((a) => !a.department || a.department.toLowerCase() === dept.toLowerCase());

  return (
    <StudentShell title="Administration" userName={shellName} guest homeHref="/dashboard/">
      <div className="mb-5 flex flex-wrap items-end gap-4">
        <div className="min-w-0 flex-1">
          <h1 className="text-2xl font-extrabold">{dept || "Department"}</h1>
          <p className="text-sm text-muted">{mine.map((a) => `${ROLE_LABEL[a.role]}${a.validTo ? ` until ${new Date(a.validTo).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })}` : ""}`).join(" · ")}</p>
        </div>
        {access.departments.length > 1 && (
          <label className="text-xs font-bold">Department
            <select value={dept} onChange={(e) => setDept(e.target.value)} className={`${input} ml-2 font-normal`}>{access.departments.map((d) => <option key={d}>{d}</option>)}</select>
          </label>
        )}
        <label className="text-xs font-bold">Academic year
          <select value={year ?? ""} onChange={(e) => setYear(e.target.value || null)} className={`${input} ml-2 font-normal`} disabled={years.length === 0}>
            {years.length === 0 ? <option value="">None yet</option> : years.map((y) => <option key={y}>{y}</option>)}
          </select>
        </label>
      </div>
      {error && <p role="alert" className="mb-4 rounded-lg bg-peach-tint p-3 text-sm text-rose">{error}</p>}
      <div className="grid gap-6 lg:grid-cols-12">
        <nav aria-label="Administration sections" className="lg:col-span-3 lg:sticky lg:top-24 lg:self-start">
          {/* Phones: one row of sections that scrolls sideways, so the work area starts at once. */}
          <ul className="-mx-3 flex gap-2 overflow-x-auto px-3 pb-1 lg:hidden">
            {nav.map((n) => (
              <li key={n.id} className="shrink-0">
                <button type="button" onClick={() => setSection(n.id)} aria-current={section === n.id ? "page" : undefined} className={`inline-flex min-h-11 items-center gap-2 whitespace-nowrap rounded-full border px-4 text-sm font-bold ${section === n.id ? "border-slate bg-slate text-white" : "border-line bg-white text-ink dark:bg-dark-card dark:text-dark-text"}`}>
                  <n.icon className="h-4 w-4 shrink-0" aria-hidden /> {n.label}
                </button>
              </li>
            ))}
          </ul>
          <div className="side-panel-admin hidden space-y-4 p-3 lg:block" data-testid="admin-side-panel">
            {["Department", "Administration"].map((g) => (
              <div key={g}>
                <p className="px-2 pb-1 text-[11px] font-bold uppercase tracking-wide text-muted">{g}</p>
                <ul className="space-y-0.5">
                  {nav.filter((n) => n.group === g).map((n) => (
                    <li key={n.id}>
                      <button type="button" onClick={() => setSection(n.id)} aria-current={section === n.id ? "page" : undefined} className={`flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-sm font-semibold ${section === n.id ? "bg-slate text-white" : "hover:bg-mist"}`}>
                        <n.icon className="h-4 w-4 shrink-0" aria-hidden /> {n.label}
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
            <div className="side-special"  data-testid="side-special"><Link href="/store/" className="flex min-h-10 w-full items-center gap-2 rounded-lg px-2 py-2 text-sm font-semibold hover:bg-mist dark:hover:bg-dark-bg" data-testid="side-app-store"><LayoutGrid aria-hidden className="h-4 w-4 shrink-0" /> App Store</Link></div>
          </div>
        </nav>
        <div className="min-w-0 lg:col-span-9">
          {!dept ? <Empty>No department is assigned to this account.</Empty> : (
            <>
              {section === "overview" && <OverviewSection o={overview} onOpen={setSection} />}
              {section === "students" && <StudentsSection key={`s${dept}${year}`} dept={dept} year={year} />}
              {section === "learners" && <StudentsSection key={`l${dept}${year}`} dept={dept} year={year} start="slow" />}
              {section === "teachers" && <TeachersSection key={`t${dept}${year}`} dept={dept} year={year} />}
              {section === "allocation" && <AllocationSection key={`a${dept}${year}`} dept={dept} year={year} />}
              {section === "offerings" && <OfferingsSection key={`o${dept}`} dept={dept} canEdit={canEditSettings} />}
              {section === "matrix" && <MatrixSection key={`m${dept}${year}`} dept={dept} year={year} canEdit={canEditSettings} />}
              {section === "dashboard" && <DashboardSection key={`d${dept}${year}`} dept={dept} year={year} />}
              {section === "exports" && <ExportsSection key={`x${dept}${year}`} dept={dept} year={year} />}
              {section === "ops" && <InstituteOpsSection key="ops" />}
              {section === "attention" && <AttentionSection key={`a${dept}${year}`} dept={dept} year={year} />}
              {section === "gaps" && <GapsSection key={`g${dept}${year}`} dept={dept} year={year} canEdit={canEditSettings} />}
              {section === "surveys" && <SurveysSection key={`v${dept}`} dept={dept} canEdit={canEditSettings} />}
              {section === "import" && <ImportSection key={`i${dept}`} dept={dept} institute={access.instituteAdmin} canEdit={canEditSettings} />}
              {section === "admins" && <AdminsSection key={`d${dept}`} dept={dept} institute={access.instituteAdmin} />}
              {section === "calendar" && <CalendarSection key="cal" institute={access.instituteAdmin} />}
              {section === "store" && <StoreOrdersSection key="store" institute={access.instituteAdmin} />}
              {section === "structure" && <StructureSection departments={access.departments} />}
              {section === "settings" && (canEditSettings && overview ? <SettingsSection dept={dept} settings={overview.settings} onSaved={() => setTick((t) => t + 1)} /> : <Empty>Only the head of the department or the institute admin can change these settings.</Empty>)}
              {section === "audit" && <AuditSection key={`u${dept}`} dept={dept} />}
            </>
          )}
        </div>
      </div>
    </StudentShell>
  );
}

function OverviewSection({ o, onOpen }: { o: Overview | null; onOpen: (s: Section) => void }) {
  if (!o) return <p className="text-sm text-muted">Loading…</p>;
  return (
    <section className="space-y-5">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="Students" value={o.students} note="one record per roll number" />
        <Stat label="Teachers teaching" value={o.teachers} note={`of ${o.teachersInDepartment} faculty`} />
        <Stat label="Courses" value={o.courses} />
        <Stat label="Low attendance" value={o.lowAttendance} note="students below 65% on average" tone={o.lowAttendance ? "warn" : undefined} />
      </div>
      <div className="grid gap-3 sm:grid-cols-3">
        <button type="button" onClick={() => onOpen("learners")} className="text-left"><Stat label="Slow learners" value={o.slow} note="below the department limit" tone={o.slow ? "warn" : undefined} /></button>
        <button type="button" onClick={() => onOpen("learners")} className="text-left"><Stat label="Fast learners" value={o.fast} tone={o.fast ? "good" : undefined} /></button>
        <Stat label="Not yet classified" value={o.unclassified} note={`fewer than ${o.settings.min_subjects} subjects with a percentile`} />
      </div>
      {o.emptyCourses > 0 && (
        <button type="button" onClick={() => onOpen("allocation")} className="w-full rounded-xl border border-clay/40 bg-sand/40 p-4 text-left text-sm">
          <strong>{o.emptyCourses} course{o.emptyCourses === 1 ? " has" : "s have"} no students enrolled.</strong> Open the allocation to see which.
        </button>
      )}
      <p className="max-w-3xl text-xs text-muted">
        A student&apos;s percentile in a subject comes from the mean of their test percentages and is given only for classes with at least 5 scored students. The labels on this console are for administrators only: students and teachers do not see them, and Wingfold Edu does not rank teachers.
      </p>
    </section>
  );
}
