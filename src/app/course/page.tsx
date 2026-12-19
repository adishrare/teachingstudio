"use client";

import { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  ChevronRight,
  LayoutGrid,
  Lightbulb,
  Download,
  Plus,
  Upload,
  Users,
} from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { LoadErrorScreen, LoadingScreen } from "@/components/LoadStatus";
import { canTeach, getCurrentUser, loadWorkspace, mergeRemoteWorkspace, persistWorkspace, useWorkspaceHolder } from "@/lib/workspace";
import {
  BLOOM_LEVELS,
  computeBlueprint,
  VERB_BANK,
  deriveBand,
  validateAssessableItem,
  type AssessableItemInput,
  type AssessmentComponent,
  type BloomLevel,
} from "@/lib/assessment-framework";
import {
  cleanText,
  createId,
  type WorkspaceState,
  creditTags,
} from "@/lib/store";
import { courseOutcomeSchema, studentSchema } from "@/lib/validation";
import { SyllabusPanel } from "@/components/course/SyllabusPanel";
import { LessonPlanPanel } from "@/components/course/LessonPlanPanel";
import { AttendancePanel } from "@/components/course/AttendancePanel";
import { CollaboratorsPanel } from "@/components/course/CollaboratorsPanel";
import { ContinuousAssessmentPanel } from "@/components/course/ContinuousAssessmentPanel";
import { TestsPanel } from "@/components/course/TestsPanel";
import { AssignmentsPanel } from "@/components/course/AssignmentsPanel";
import { CourseFilePanel } from "@/components/course/CourseFilePanel";
import { QuestionPaperPanel } from "@/components/course/QuestionPaperPanel";
import { RubricsPanel } from "@/components/course/RubricsPanel";
import { AttainmentsPanel } from "@/components/course/AttainmentsPanel";
import { MaterialsPanel } from "@/components/course/MaterialsPanel";
import { PerformancePanel } from "@/components/course/PerformancePanel";
import { LectureNotesPanel } from "@/components/course/LectureNotesPanel";
import { MasteryPanel } from "@/components/course/MasteryPanel";
import { FdpPanel } from "@/components/course/FdpPanel";
import { StudentRoster } from "@/components/course/StudentRoster";
import { CourseOverview } from "@/components/course/CourseOverview";
import { HelpInbox } from "@/components/course/HelpInbox";
import { StudentRequests } from "@/components/course/StudentRequests";
import { ForumView } from "@/components/ForumView";
import { TrashToast } from "@/components/TrashToast";
import { restoreFromTrash } from "@/lib/trash";
import { forumBackend } from "@/lib/forum-backend";

// The course side panel is a tree: a few groups that open and close, so the list stays short.
// Sections still being built are listed under "Coming soon" and cannot be opened.
interface SideSection {
  id: string;
  label: string;
  ready: boolean;
  /** Label on the phone's single row of buttons, where the group heading is not shown. */
  phoneLabel?: string;
}
type SideNode = SideSection | { group: string; label: string; items: SideSection[] };
const SIDE_TREE: SideNode[] = [
  { id: "dashboard", label: "Dashboard", ready: true },
  {
    group: "overview",
    label: "Course Overview",
    items: [
      { id: "framework", label: "COs and assessment framework", ready: true },
      { id: "syllabus", label: "Syllabus", ready: true },
      { id: "lesson-plan", label: "Lesson plan", ready: true },
      { id: "students", label: "Students", ready: true },
    ],
  },
  {
    group: "assessments",
    label: "Tests and Assessments",
    items: [
      { id: "attendance", label: "Attendance", ready: true },
      { id: "ca", label: "Continuous assessment", ready: true },
      { id: "tests", label: "Tests", ready: true },
      { id: "assignments", label: "Assignments", ready: true },
      { id: "question-paper", label: "Question paper", ready: true },
      { id: "mastery", label: "Mastery check", ready: true },
    ],
  },
  {
    group: "attainment",
    label: "Attainment and Performance",
    items: [
      { id: "rubrics", label: "Evaluation rubrics", ready: true },
      { id: "attainments", label: "Attainment", ready: true },
      { id: "performance", label: "Performance tracking", ready: true },
      { id: "course-file", label: "Course file", ready: true },
    ],
  },
  {
    group: "learning",
    label: "Learning Materials",
    items: [
      { id: "materials", label: "Study materials", ready: true },
      { id: "lectures", label: "Lectures and class notes", ready: true },
    ],
  },
  { id: "collaborators", label: "Collaborations", ready: true },
  {
    group: "fdp",
    label: "FDP",
    items: [
      { id: "fdp-participation", label: "Participation", phoneLabel: "FDP: Participation", ready: true },
      { id: "fdp-speaker", label: "Speaker", phoneLabel: "FDP: Speaker", ready: true },
      { id: "fdp-organized", label: "Organized", phoneLabel: "FDP: Organized", ready: true },
    ],
  },
  { id: "forum", label: "Forum discussion", ready: true },
  { id: "help", label: "Help requests", ready: true },
];
const isGroup = (n: SideNode): n is Extract<SideNode, { group: string }> => "group" in n;
/** The group a section belongs to (undefined for top-level items). */
const groupOf = (sectionId: string) => SIDE_TREE.find((n) => isGroup(n) && n.items.some((i) => i.id === sectionId));
const PHONE_TABS = SIDE_TREE.flatMap((n) => (isGroup(n) ? n.items : [n])).filter((x) => x.ready);
const COMING_SOON = SIDE_TREE.flatMap((n) => (isGroup(n) ? n.items : [n])).filter((x) => !x.ready);

function SideButton({ sec, active, onOpen }: { sec: SideSection; active: boolean; onOpen: (id: string) => void }) {
  return (
    <button
      type="button"
      onClick={() => onOpen(sec.id)}
      aria-current={active ? "page" : undefined}
      className={`w-full rounded-lg border-l-2 px-3 py-2 text-left text-sm transition-colors ${
        active ? "border-clay bg-white font-semibold text-ink shadow-xs dark:border-sand" : "border-transparent text-muted hover:bg-white/60 hover:text-ink dark:hover:bg-white"
      }`}
    >
      {sec.label}
    </button>
  );
}

function CourseWorkspaceInner() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const courseId = searchParams.get("id") ?? "";

  const [state, setState] = useState<WorkspaceState | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [activeSection, setActiveSection] = useState<string>(() => searchParams.get("section") ?? "dashboard");
  function openSection(id: string) {
    setActiveSection(id);
    if (typeof window !== "undefined" && window.matchMedia("(max-width: 1023px)").matches) {
      requestAnimationFrame(() => document.getElementById("course-main")?.scrollIntoView({ block: "start" }));
    }
  }
  const sectionParam = searchParams.get("section");
  useEffect(() => {
    if (sectionParam) setActiveSection(sectionParam);
  }, [sectionParam]);
  // Open groups of the side panel: the group of the section being shown opens when the section changes.
  const [openGroups, setOpenGroups] = useState<Set<string>>(() => {
    const g = groupOf(searchParams.get("section") ?? "dashboard");
    return new Set(g && isGroup(g) ? [g.group] : []);
  });
  useEffect(() => {
    const g = groupOf(activeSection);
    if (g && isGroup(g)) setOpenGroups((prev) => (prev.has(g.group) ? prev : new Set(prev).add(g.group)));
  }, [activeSection]);
  const [banner, setBanner] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  // Student form
  const [stuName, setStuName] = useState("");
  const [stuInstRoll, setStuInstRoll] = useState("");
  const [stuUnivRoll, setStuUnivRoll] = useState("");
  const [stuEmail, setStuEmail] = useState("");

  // CO form
  const [coCode, setCoCode] = useState("CO3");
  const [coStatement, setCoStatement] = useState("");
  const [coBloom, setCoBloom] = useState<BloomLevel>(4);

  // Assessment Framework Blueprint Tester
  const [testItems, setTestItems] = useState<AssessableItemInput[]>([]);
  const [itemCoId, setItemCoId] = useState("");
  const [itemBl, setItemBl] = useState<BloomLevel>(3);
  const [itemVerb, setItemVerb] = useState("calculate");
  const [itemVerbReason, setItemVerbReason] = useState("");
  const [itemMarks, setItemMarks] = useState(5);
  const [itemComp, setItemComp] = useState<AssessmentComponent>("test");

  useEffect(() => {
    async function init() {
      const user = await getCurrentUser();
      if (!user) {
        router.push("/login/");
        return;
      }
      if (!canTeach(user)) {
        router.push("/student/");
        return;
      }
      let loaded: WorkspaceState;
      try {
        loaded = await loadWorkspace(user);
      } catch (e) {
        setLoadError(e instanceof Error ? e.message : String(e));
        return;
      }
      setState(loaded);
      const cos = loaded.courseOutcomes.filter((c) => c.courseId === courseId);
      if (cos[0]) setItemCoId(cos[0].id);
    }
    init();
  }, [courseId, router]);

  useWorkspaceHolder(state, (next) => {
    setState(next);
    persistWorkspace(next);
  });

  if (loadError) return <LoadErrorScreen message={loadError} />;
  if (!state) return <LoadingScreen />;

  const course = state.courses.find((c) => c.id === courseId) ?? state.courses[0];
  if (!course) {
    return (
      <AppShell title="Course not found" userName={state.profile.fullName}>
        <p className="text-sm">No course selected.</p>
        <Link href="/dashboard/" className="mt-3 inline-block text-sm font-bold text-slate underline">
          Back to Workspace
        </Link>
      </AppShell>
    );
  }

  const courseStudents = state.students.filter((s) => s.courseId === course.id);
  const courseCos = state.courseOutcomes.filter((co) => co.courseId === course.id);

  function mergeRemote(update: (prev: WorkspaceState) => WorkspaceState) {
    mergeRemoteWorkspace(update);
    setState((prev) => (prev ? update(prev) : prev));
  }

  function updateState(next: WorkspaceState) {
    setState(next);
    persistWorkspace(next);
  }

  /** For changes that finish later (uploads): apply to the latest state, not a stale copy. */
  function applyUpdate(fn: (prev: WorkspaceState) => WorkspaceState) {
    setState((prev) => {
      if (!prev) return prev;
      const next = fn(prev);
      persistWorkspace(next);
      return next;
    });
  }

  function handleAddStudent(e: React.FormEvent) {
    e.preventDefault();
    setBanner(null);
    const parsed = studentSchema.safeParse({
      name: cleanText(stuName),
      instituteRollNo: cleanText(stuInstRoll),
      universityRollNo: cleanText(stuUnivRoll),
      email: cleanText(stuEmail),
    });
    if (!parsed.success) {
      setBanner({ type: "err", text: parsed.error.issues[0]?.message ?? "Invalid student fields." });
      return;
    }
    const next: WorkspaceState = {
      ...state!,
      students: [
        ...state!.students,
        {
          id: createId(),
          courseId: course!.id,
          ...parsed.data,
        },
      ],
    };
    updateState(next);
    setStuName("");
    setStuInstRoll("");
    setStuUnivRoll("");
    setStuEmail("");
    setBanner({ type: "ok", text: "Student added to course roster." });
  }

  function handleDownloadCsvTemplate() {
    const csv = [
      "name,instituteRollNo,universityRollNo,email,contactNumber,parentEmail",
      "Ananya Roy,ECE/24/003,12600324003,ananya.roy@institute.edu.in,,",
    ].join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${course!.code}_students_template.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  async function handleBulkCsvUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    const lines = text.split(/\r?\n/).filter((l) => l.trim().length > 0);
    const added: WorkspaceState["students"] = [];
    for (let i = 1; i < lines.length; i++) {
      const cols = lines[i]!.split(",").map((c) => cleanText(c));
      const parsed = studentSchema.safeParse({
        name: cols[0] ?? "",
        instituteRollNo: cols[1] ?? "",
        universityRollNo: cols[2] ?? "",
        email: cols[3] ?? "",
        contactNumber: cols[4] || undefined,
        parentEmail: cols[5] || undefined,
      });
      if (parsed.success) {
        added.push({ id: createId(), courseId: course!.id, ...parsed.data });
      }
    }
    if (added.length === 0) {
      setBanner({ type: "err", text: "No valid student rows found in CSV." });
    } else {
      updateState({ ...state!, students: [...state!.students, ...added] });
      setBanner({ type: "ok", text: `Imported ${added.length} student(s) from CSV.` });
    }
    e.target.value = "";
  }

  function handleAddCo(e: React.FormEvent) {
    e.preventDefault();
    setBanner(null);
    const parsed = courseOutcomeSchema.safeParse({
      code: cleanText(coCode).toUpperCase(),
      statement: cleanText(coStatement),
      bloomLevel: coBloom,
      targetLevel: 2,
    });
    if (!parsed.success) {
      setBanner({ type: "err", text: parsed.error.issues[0]?.message ?? "Invalid CO." });
      return;
    }
    const newCo = {
      id: createId(),
      courseId: course!.id,
      code: parsed.data.code,
      statement: parsed.data.statement,
      bloomLevel: parsed.data.bloomLevel as BloomLevel,
      targetLevel: parsed.data.targetLevel,
    };
    updateState({ ...state!, courseOutcomes: [...state!.courseOutcomes, newCo] });
    setCoStatement("");
    setBanner({ type: "ok", text: `${newCo.code} saved.` });
  }

  const selectedCo = courseCos.find((c) => c.id === itemCoId) ?? courseCos[0];
  const candidateItem: AssessableItemInput | null = selectedCo
    ? {
        coId: selectedCo.id,
        coMaxBloomLevel: selectedCo.bloomLevel,
        bloomLevel: itemBl,
        verb: itemVerb,
        verbReason: itemVerbReason,
        marks: itemMarks,
        component: itemComp,
        questionType: itemComp === "continuous_assessment" ? "mcq" : "short",
        hasScenarioOrData: true,
        hasMarkingScheme: true,
      }
    : null;

  const candidateIssues = candidateItem ? validateAssessableItem(candidateItem) : [];
  const hasBlockingError = candidateIssues.some((i) => i.severity === "error");
  const blueprint = computeBlueprint(testItems);

  function handleAddFrameworkItem() {
    if (!candidateItem || hasBlockingError) return;
    setTestItems((prev) => [...prev, { ...candidateItem, id: createId() }]);
    setItemVerbReason("");
  }

  return (
    <AppShell title={`${course.code} — ${course.name}`} userName={state.profile.fullName}>
      <div className="mb-4 flex items-center justify-between print:hidden">
        <Link href="/dashboard/" className="hidden items-center gap-1.5 text-xs font-bold text-slate hover:underline dark:text-sky sm:inline-flex">
          <ArrowLeft className="h-3.5 w-3.5" /> Back to Academic Workspace
        </Link>
        <span className="flex flex-wrap items-center gap-2 text-xs font-medium text-muted">
          {creditTags(course).map((t) => (
            <span key={t} title={t.startsWith("T") ? "Theory credit" : course.courseType === "sessional" ? "Sessional credit" : "Lab credit"} className="whitespace-nowrap rounded-md border border-line px-2 py-0.5 font-bold tabular-nums text-ink">
              {t}
            </span>
          ))}
          <span>
            Year {course.yearOfStudy}, {course.courseType.toLowerCase()} course
          </span>
        </span>
      </div>

      {banner && (
        <div
          className={`mb-4 rounded-xl px-4 py-2.5 text-xs font-bold ${
            banner.type === "ok" ? "bg-sage-tint text-deep-sage" : "bg-peach-tint text-rose"
          }`}
        >
          {banner.text}
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-12">
        {/* Course side panel (Section 3.8): quiet navigation, so the work area leads */}
        <nav aria-label="Course sections" className="side-panel min-w-0 print:hidden lg:col-span-3 lg:sticky lg:top-24 lg:self-start">
          {/* Phones: every section in one row that scrolls sideways, as in the student view, so the work area starts at once. */}
          <ul className="-mx-3 flex gap-2 overflow-x-auto px-3 pb-1 lg:hidden">
            {PHONE_TABS.map((sec) => (
              <li key={sec.id} className="shrink-0">
                <button
                  type="button"
                  ref={activeSection === sec.id ? (el) => el?.scrollIntoView({ inline: "center", block: "nearest" }) : undefined}
                  onClick={() => openSection(sec.id)}
                  aria-current={activeSection === sec.id ? "page" : undefined}
                  className={`min-h-11 whitespace-nowrap rounded-full border px-4 text-sm font-bold ${activeSection === sec.id ? "border-slate bg-slate text-white" : "border-line bg-white text-ink dark:bg-dark-card dark:text-dark-text"}`}
                >
                  {sec.phoneLabel ?? sec.label}
                </button>
              </li>
            ))}
          </ul>
          <ul id="course-section-list" className="hidden flex-col gap-0.5 lg:mt-0 lg:flex">
            {SIDE_TREE.map((node) => {
              if (!isGroup(node)) {
                return node.ready ? (
                  <li key={node.id}>
                    <SideButton sec={node} active={activeSection === node.id} onOpen={openSection} />
                  </li>
                ) : null;
              }
              const items = node.items.filter((i) => i.ready);
              const open = openGroups.has(node.group);
              const hasActive = items.some((i) => i.id === activeSection);
              return (
                <li key={node.group}>
                  <button
                    type="button"
                    aria-expanded={open}
                    aria-controls={`side-group-${node.group}`}
                    onClick={() =>
                      setOpenGroups((prev) => {
                        const next = new Set(prev);
                        if (next.has(node.group)) next.delete(node.group);
                        else next.add(node.group);
                        return next;
                      })
                    }
                    className={`flex w-full items-center justify-between gap-2 rounded-lg border-l-2 px-3 py-2 text-left text-sm transition-colors hover:bg-white/60 dark:hover:bg-white ${
                      hasActive && !open ? "border-clay font-semibold text-ink dark:border-sand" : "border-transparent font-semibold text-ink"
                    }`}
                  >
                    {node.label}
                    <ChevronRight aria-hidden className={`h-4 w-4 shrink-0 text-muted transition-transform motion-reduce:transition-none ${open ? "rotate-90" : ""}`} />
                  </button>
                  {open && (
                    <ul id={`side-group-${node.group}`} className="ml-3 mt-0.5 flex flex-col gap-0.5 border-l border-line pl-1.5">
                      {items.map((sec) => (
                        <li key={sec.id}>
                          <SideButton sec={sec} active={activeSection === sec.id} onOpen={openSection} />
                        </li>
                      ))}
                    </ul>
                  )}
                </li>
              );
            })}
          </ul>
          {COMING_SOON.length > 0 && (
            <div className="mt-6 hidden lg:block">
              <p className="px-3 text-xs font-semibold text-muted">Coming soon</p>
              <ul className="mt-1.5 space-y-0.5">
                {COMING_SOON.map((sec) => (
                  <li key={sec.id} aria-disabled="true" className="px-3 py-1.5 text-sm text-muted/60">
                    {sec.label}
                  </li>
                ))}
              </ul>
            </div>
          )}
          <div className="side-special mt-4 hidden lg:block print:hidden" data-testid="side-special"><Link href="/creative/" className="flex min-h-10 items-center gap-2 rounded-lg px-3 py-2 text-sm font-semibold text-ink hover:bg-white/60 dark:hover:bg-white" data-testid="side-creative"><Lightbulb aria-hidden className="h-4 w-4" /> Creative design</Link><Link href="/store/" className="flex min-h-10 items-center gap-2 rounded-lg px-3 py-2 text-sm font-semibold text-ink hover:bg-white/60 dark:hover:bg-white" data-testid="side-app-store"><LayoutGrid aria-hidden className="h-4 w-4" /> App Store</Link></div>
        </nav>

        {/* Main Course Panel */}
        <section id="course-main" className="min-w-0 scroll-mt-20 rounded-2xl border border-line bg-white p-4 dark:bg-dark-card sm:p-8 lg:col-span-9 print:col-span-12 print:border-0 print:p-0">
          {activeSection === "dashboard" && (
            <CourseOverview course={course} state={state} top={<ForumWaiting courseId={course.id} onOpen={() => setActiveSection("forum")} />} />
          )}

          {activeSection === "students" && (
            <div className="space-y-6">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h1 className="text-xl font-black">Students</h1>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={handleDownloadCsvTemplate}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-mist px-3 py-2 text-xs font-bold text-ink dark:bg-dark-bg dark:text-dark-text"
                  >
                    <Download className="h-3.5 w-3.5" /> CSV Template
                  </button>
                  <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-sage px-3 py-2 text-xs font-bold text-ink">
                    <Upload className="h-3.5 w-3.5" /> Bulk CSV Import
                    <input type="file" accept=".csv" onChange={handleBulkCsvUpload} className="hidden" />
                  </label>
                </div>
              </div>

              <form onSubmit={handleAddStudent} className="grid gap-3 rounded-xl bg-mist/50 p-4 dark:bg-dark-bg sm:grid-cols-4">
                <input
                  type="text"
                  required
                  placeholder="Student Name *"
                  value={stuName}
                  onChange={(e) => setStuName(e.target.value)}
                  className="rounded-lg bg-white px-3 py-2 text-xs dark:bg-dark-card"
                />
                <input
                  type="text"
                  required
                  placeholder="Institute Roll *"
                  value={stuInstRoll}
                  onChange={(e) => setStuInstRoll(e.target.value)}
                  className="rounded-lg bg-white px-3 py-2 text-xs dark:bg-dark-card"
                />
                <input
                  type="text"
                  required
                  placeholder="University Roll *"
                  value={stuUnivRoll}
                  onChange={(e) => setStuUnivRoll(e.target.value)}
                  className="rounded-lg bg-white px-3 py-2 text-xs dark:bg-dark-card"
                />
                <div className="flex gap-2">
                  <input
                    type="email"
                    required
                    placeholder="Institute email *"
                    value={stuEmail}
                    onChange={(e) => setStuEmail(e.target.value)}
                    className="min-w-0 flex-1 rounded-lg bg-white px-3 py-2 text-xs dark:bg-dark-card"
                  />
                  <button type="submit" className="rounded-lg bg-slate px-3 py-2 text-xs font-bold text-white">
                    <Plus className="h-4 w-4" />
                  </button>
                </div>
              </form>

              <StudentRoster
                students={courseStudents}
                onSave={(st) => {
                  updateState({ ...state!, students: state!.students.map((x) => (x.id === st.id && x.courseId === st.courseId ? st : x)) });
                  setBanner({ type: "ok", text: `${st.name}'s details saved.` });
                }}
                onDelete={(st) => {
                  updateState({ ...state!, students: state!.students.filter((x) => !(x.id === st.id && x.courseId === st.courseId)) });
                  setBanner({ type: "ok", text: `${st.name} removed from this course.` });
                }}
              />
            </div>
          )}

          {activeSection === "framework" && (
            <div className="space-y-6">
              <div>
                <h1 className="text-xl font-black">Course Outcomes &amp; Assessment Framework</h1>
                <p className="text-xs text-muted">
                  Shared validation module enforcing AF-1 through AF-8, derived bands (LOCQ/IOCQ/HOCQ) and AICTE’s 40% LOCQ cap.
                </p>
              </div>

              {/* CO List & Add CO */}
              <div className="space-y-3">
                <h2 className="text-sm font-bold">Course Outcomes (COs)</h2>
                <div className="grid gap-2 sm:grid-cols-2">
                  {courseCos.map((co) => (
                    <div key={co.id} className="rounded-xl border border-mist p-3 text-xs dark:border-dark-bg">
                      <div className="flex items-center justify-between">
                        <span className="font-black text-slate dark:text-sky">{co.code}</span>
                        <span className="rounded-full bg-sky-tint px-2 py-0.5 text-[10px] font-bold text-ink">
                          BL{co.bloomLevel} · {deriveBand(co.bloomLevel)}
                        </span>
                      </div>
                      <p className="mt-1 text-muted">{co.statement}</p>
                    </div>
                  ))}
                </div>

                <form onSubmit={handleAddCo} className="grid gap-2 rounded-xl bg-mist/50 p-3 dark:bg-dark-bg sm:grid-cols-6">
                  <input
                    type="text"
                    required
                    placeholder="CO3"
                    value={coCode}
                    onChange={(e) => setCoCode(e.target.value)}
                    className="rounded-lg bg-white px-3 py-1.5 text-xs dark:bg-dark-card"
                  />
                  <input
                    type="text"
                    required
                    placeholder="Course outcome statement..."
                    value={coStatement}
                    onChange={(e) => setCoStatement(e.target.value)}
                    className="sm:col-span-3 rounded-lg bg-white px-3 py-1.5 text-xs dark:bg-dark-card"
                  />
                  <select
                    value={coBloom}
                    onChange={(e) => setCoBloom(Number(e.target.value) as BloomLevel)}
                    className="rounded-lg bg-white px-2 py-1.5 text-xs dark:bg-dark-card"
                  >
                    {([1, 2, 3, 4, 5, 6] as BloomLevel[]).map((lvl) => (
                      <option key={lvl} value={lvl}>
                        BL{lvl} {BLOOM_LEVELS[lvl].name}
                      </option>
                    ))}
                  </select>
                  <button type="submit" className="rounded-lg bg-slate px-3 py-1.5 text-xs font-bold text-white">
                    Add CO
                  </button>
                </form>
              </div>

              {/* Interactive Assessment Blueprint Validator */}
              <div className="rounded-xl border border-mist p-4 dark:border-dark-bg space-y-4">
                <h2 className="text-sm font-bold">Live Blueprint &amp; Framing Rule Validator</h2>

                <div className="grid gap-3 sm:grid-cols-5">
                  <select
                    value={selectedCo?.id ?? ""}
                    onChange={(e) => setItemCoId(e.target.value)}
                    className="rounded-lg border border-mist bg-mist/30 px-2.5 py-2 text-xs dark:border-dark-bg dark:bg-dark-bg"
                  >
                    {courseCos.map((co) => (
                      <option key={co.id} value={co.id}>
                        {co.code} (max BL{co.bloomLevel})
                      </option>
                    ))}
                  </select>

                  <select
                    value={itemComp}
                    onChange={(e) => setItemComp(e.target.value as AssessmentComponent)}
                    className="rounded-lg border border-mist bg-mist/30 px-2.5 py-2 text-xs dark:border-dark-bg dark:bg-dark-bg"
                  >
                    <option value="test">Test (BL1–5)</option>
                    <option value="continuous_assessment">Continuous Assessment (BL1–4)</option>
                    <option value="assignment">Assignment (BL1–6)</option>
                    <option value="rubric">Rubric (BL3–6)</option>
                  </select>

                  <select
                    value={itemBl}
                    onChange={(e) => {
                      const nextBl = Number(e.target.value) as BloomLevel;
                      setItemBl(nextBl);
                      setItemVerb(VERB_BANK[nextBl][0] ?? "");
                    }}
                    className="rounded-lg border border-mist bg-mist/30 px-2.5 py-2 text-xs dark:border-dark-bg dark:bg-dark-bg"
                  >
                    {([1, 2, 3, 4, 5, 6] as BloomLevel[]).map((lvl) => (
                      <option key={lvl} value={lvl}>
                        BL{lvl} ({deriveBand(lvl)})
                      </option>
                    ))}
                  </select>

                  <input
                    type="text"
                    value={itemVerb}
                    onChange={(e) => setItemVerb(e.target.value)}
                    placeholder="Action verb"
                    className="rounded-lg border border-mist bg-mist/30 px-2.5 py-2 text-xs dark:border-dark-bg dark:bg-dark-bg"
                  />

                  <div className="flex gap-2">
                    <input
                      type="number"
                      min={0.5}
                      step={0.5}
                      value={itemMarks}
                      onChange={(e) => setItemMarks(Number(e.target.value))}
                      className="w-16 rounded-lg border border-mist bg-mist/30 px-2 py-2 text-xs dark:border-dark-bg dark:bg-dark-bg"
                    />
                    <button
                      type="button"
                      disabled={hasBlockingError}
                      onClick={handleAddFrameworkItem}
                      className="flex-1 rounded-lg bg-slate px-3 py-2 text-xs font-bold text-white disabled:opacity-40"
                    >
                      Add
                    </button>
                  </div>
                </div>

                {candidateIssues.length > 0 && (
                  <div className="space-y-1.5">
                    {candidateIssues.map((iss, idx) => (
                      <div
                        key={idx}
                        className={`flex items-center gap-2 rounded-lg px-3 py-2 text-xs font-medium ${
                          iss.severity === "error" ? "bg-peach-tint text-rose" : "bg-butter-tint text-ink"
                        }`}
                      >
                        <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                        <span>
                          <strong>{iss.ruleId}:</strong> {iss.message}
                        </span>
                      </div>
                    ))}
                    {candidateIssues.some((i) => i.ruleId === "AF-2") && (
                      <input
                        type="text"
                        placeholder="AF-2 reason (one-line justification for verb)..."
                        value={itemVerbReason}
                        onChange={(e) => setItemVerbReason(e.target.value)}
                        className="w-full rounded-lg border border-butter bg-white px-3 py-1.5 text-xs dark:bg-dark-bg"
                      />
                    )}
                  </div>
                )}

                <div className="grid gap-3 sm:grid-cols-4">
                  <div className="rounded-xl bg-mist/60 p-3 text-xs dark:bg-dark-bg">
                    <p className="text-muted">Total Marks</p>
                    <p className="text-lg font-black">{blueprint.totalMarks}</p>
                  </div>
                  <div className="rounded-xl bg-sky-tint p-3 text-xs dark:bg-dark-bg">
                    <p className="text-muted">LOCQ (Cap 40%)</p>
                    <p className="text-lg font-black">{blueprint.byBand.LOCQ.pct}%</p>
                  </div>
                  <div className="rounded-xl bg-sage-tint p-3 text-xs dark:bg-dark-bg">
                    <p className="text-muted">IOCQ</p>
                    <p className="text-lg font-black">{blueprint.byBand.IOCQ.pct}%</p>
                  </div>
                  <div className="rounded-xl bg-lavender-tint p-3 text-xs dark:bg-dark-bg">
                    <p className="text-muted">HOCQ</p>
                    <p className="text-lg font-black">{blueprint.byBand.HOCQ.pct}%</p>
                  </div>
                </div>

                {blueprint.totalMarks > 0 && (
                  <div
                    className={`flex items-center gap-2 rounded-xl px-4 py-2.5 text-xs font-bold ${
                      blueprint.locqExceedsCap ? "bg-peach-tint text-rose" : "bg-sage-tint text-deep-sage"
                    }`}
                  >
                    {blueprint.locqExceedsCap ? (
                      <>
                        <AlertTriangle className="h-4 w-4" />
                        AF-4 Blocked on Publish: LOCQ is {blueprint.byBand.LOCQ.pct}% (exceeds 40% AICTE cap).
                      </>
                    ) : (
                      <>
                        <CheckCircle2 className="h-4 w-4" />
                        AF-4 Compliant: LOCQ is within the 40% AICTE limit.
                      </>
                    )}
                  </div>
                )}
              </div>
            </div>
          )}

          {activeSection === "syllabus" && (
            <SyllabusPanel course={course} state={state} onUpdateState={updateState} />
          )}

          {activeSection === "lesson-plan" && (
            <LessonPlanPanel course={course} state={state} onUpdateState={updateState} />
          )}

          {activeSection === "attendance" && (
            <AttendancePanel course={course} state={state} onUpdateState={updateState} />
          )}

          {activeSection === "ca" && (
            <ContinuousAssessmentPanel course={course} state={state} onUpdateState={updateState} onRemoteUpdate={mergeRemote} onApply={applyUpdate} />
          )}

          {activeSection === "tests" && (
            <TestsPanel course={course} state={state} onUpdateState={updateState} />
          )}

          {activeSection === "question-paper" && <QuestionPaperPanel course={course} state={state} onUpdateState={updateState} />}

          {activeSection === "assignments" && (
            <AssignmentsPanel course={course} state={state} onUpdateState={updateState} />
          )}

          {activeSection === "rubrics" && <RubricsPanel course={course} state={state} onUpdateState={updateState} />}

          {activeSection === "course-file" && <CourseFilePanel course={course} state={state} />}
          {activeSection === "attainments" && <AttainmentsPanel course={course} state={state} onUpdateState={updateState} />}

          {activeSection === "materials" && (
            <MaterialsPanel course={course} state={state} onUpdateState={updateState} onApply={applyUpdate} />
          )}

          {activeSection === "mastery" && <MasteryPanel course={course} state={state} onApply={applyUpdate} />}
          {activeSection === "lectures" && <LectureNotesPanel course={course} state={state} onApply={applyUpdate} />}
          {activeSection === "performance" && <PerformancePanel course={course} state={state} onUpdateState={updateState} />}

          {activeSection === "collaborators" && <CollaboratorsPanel course={course} />}

          {activeSection === "fdp-participation" && <FdpPanel kind="participation" />}
          {activeSection === "fdp-speaker" && <FdpPanel kind="speaker" />}
          {activeSection === "fdp-organized" && <FdpPanel kind="organized" />}

          {activeSection === "help" && <><StudentRequests course={course} /><HelpInbox course={course} /></>}
          {activeSection === "forum" && (
            <ForumView
              ctx={{ channel: "COURSE", courseId: course.id }}
              title="Forum discussion"
              backend={forumBackend()}
              archiveName={course.code}
              rubricTools={{
                rubrics: state.rubrics
                  .filter((r) => r.courseId === course.id && r.source === "direct" && r.kind === "internal")
                  .map((r) => ({ id: r.id, name: r.name, fullMarks: r.fullMarks })),
                apply: (rubricId, marks) =>
                  applyUpdate((prev) => ({
                    ...prev,
                    rubricMarks: [
                      ...prev.rubricMarks.filter((m) => !(m.rubricId === rubricId && m.itemId === "total")),
                      ...marks.map((m) => ({ rubricId, studentId: m.studentId, itemId: "total", marks: m.marks })),
                    ],
                  })),
              }}
            />
          )}
        </section>
      </div>
      <TrashToast onUndo={(id) => applyUpdate((prev) => restoreFromTrash(prev, id).state)} />
    </AppShell>
  );
}

/** FD-17: unanswered student posts and how long the oldest has waited. */
function ForumWaiting({ courseId, onOpen }: { courseId: string; onOpen: () => void }) {
  const [stats, setStats] = useState<{ unanswered: number; oldest: string | null } | null>(null);
  useEffect(() => {
    forumBackend()
      .stats(courseId)
      .then(setStats)
      .catch(() => setStats(null));
  }, [courseId]);
  if (!stats || stats.unanswered === 0) return null;
  const hours = stats.oldest ? Math.round((Date.now() - new Date(stats.oldest).getTime()) / 3600000) : 0;
  return (
    <button type="button" onClick={onOpen} className="w-full rounded-xl border border-line px-4 py-3 text-left text-sm hover:border-clay">
      <span className="font-semibold">
        {stats.unanswered} student post{stats.unanswered === 1 ? "" : "s"} waiting for an answer
      </span>
      <span className="text-muted">, the oldest for {hours < 24 ? `${hours} hour${hours === 1 ? "" : "s"}` : `${Math.round(hours / 24)} days`}.</span>
    </button>
  );
}

export default function CoursePage() {
  return (
    <Suspense fallback={<div className="p-8 text-sm text-muted">Loading course workspace...</div>}>
      <CourseWorkspaceInner />
    </Suspense>
  );
}
