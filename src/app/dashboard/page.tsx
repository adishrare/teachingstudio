"use client";

import { CourseCopyDialog } from "@/components/dashboard/CourseCopyDialog";
import { TodayPanel } from "@/components/dashboard/TodayPanel";
import { RemedialInbox } from "@/components/dashboard/RemedialInbox";
import { getSupabaseClient } from "@/lib/supabase";
import { myAdminAccess } from "@/lib/admin";
import { authErrorQuery } from "@/lib/auth-errors";
import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { BookOpen, Calendar, Copy, Lock, MessagesSquare, Pencil, Plus, Trash2, Users } from "lucide-react";
import { TeachingProfilePanel } from "@/components/teacher/TeachingProfilePanel";
import { AppShell } from "@/components/AppShell";
import { LoadErrorScreen, LoadingScreen } from "@/components/LoadStatus";
import { canTeach, getCurrentUser, loadWorkspace, persistWorkspace, takeNextPath, useWorkspaceHolder } from "@/lib/workspace";
import {
  cleanText,
  createId,
  type ScheduleSlot,
  type WorkspaceState,
  removeCourses,
  creditFields,
  creditTags,
} from "@/lib/store";
import { deriveYearOfStudy } from "@/lib/assessment-framework";
import { academicYearSchema, courseSchema, semesterSchema } from "@/lib/validation";
import { removeFiles } from "@/lib/material-storage";
import { TAB_LABEL, tabsForCourse } from "@/lib/rubrics";

const DAY_ORDER = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const sortedSlots = <T extends { day: string; startTime: string }>(slots: T[]) =>
  [...slots].sort((a, b) => DAY_ORDER.indexOf(a.day) - DAY_ORDER.indexOf(b.day) || a.startTime.localeCompare(b.startTime));
const courseTypeLabel = (t: "theory" | "sessional" | "integrated") => (t === "integrated" ? "Laboratory integrated" : t === "sessional" ? "Laboratory" : "Theory");

export default function DashboardPage() {
  const router = useRouter();
  const [state, setState] = useState<WorkspaceState | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [selectedYearId, setSelectedYearId] = useState<string>("");
  const [selectedSemId, setSelectedSemId] = useState<string>("");
  const [error, setError] = useState<string | null>(null);

  // Forms
  const [newYearLabel, setNewYearLabel] = useState("2027-2028");
  const [showYearForm, setShowYearForm] = useState(false);

  const [showSemForm, setShowSemForm] = useState(false);
  const [editingSemId, setEditingSemId] = useState<string | null>(null);
  const [semName, setSemName] = useState<"Odd" | "Even">("Even");
  const [semDate, setSemDate] = useState("2027-01-15");
  const [semDuration, setSemDuration] = useState("18");

  const [semActionModal, setSemActionModal] = useState<{
    action: "end" | "delete" | "delete_year" | "delete_course";
    semId: string;
    semLabel: string;
    step: 1 | 2;
    confirmToken: string;
    typedToken: string;
  } | null>(null);

  const [showCourseForm, setShowCourseForm] = useState(false);
  const [editingCourseId, setEditingCourseId] = useState<string | null>(null);
  /** True while the person is choosing which course of the newly selected semester to edit. */
  const [pickingCourse, setPickingCourse] = useState(false);
  const [courseName, setCourseName] = useState("");
  const [courseCode, setCourseCode] = useState("");
  const [courseSemNo, setCourseSemNo] = useState(5);
  const [courseSection, setCourseSection] = useState("A");
  const [courseOffering, setCourseOffering] = useState("");
  const [copyingId, setCopyingId] = useState<string | null>(null);
  const [offerings, setOfferings] = useState<{ id: string; academicYear: string; semester: number; code: string; name: string; section: string; programme: string | null }[]>([]);
  const [courseType, setCourseType] = useState<"theory" | "sessional" | "integrated">("theory");
  const [internalMarks, setInternalMarks] = useState("30");
  const [theoryCredit, setTheoryCredit] = useState("");
  const [labCredit, setLabCredit] = useState("");
  const [externalMarks, setExternalMarks] = useState("70");
  const [labInternalMarks, setLabInternalMarks] = useState("");
  const [labExternalMarks, setLabExternalMarks] = useState("");
  const [scheduleSlots, setScheduleSlots] = useState<ScheduleSlot[]>([
    { day: "Mon", startTime: "10:00", endTime: "11:00", room: "CB-304" },
  ]);

  useEffect(() => {
    async function init() {
      const user = await getCurrentUser();
      if (!user) {
        router.push(`/login/${authErrorQuery(window.location.href)}`);
        return;
      }
      const next = takeNextPath();
      if (next) {
        router.replace(next);
        return;
      }
      if (user.role === "collaborator") {
        router.push("/collaborator/");
        return;
      }
      if (!canTeach(user)) {
        // An administrator appointed on an account that began as a student goes to the console, not the student page.
        const a = getSupabaseClient() ? await myAdminAccess().catch(() => null) : null;
        router.push(a && a.assignments.length > 0 ? "/admin/" : "/student/");
        return;
      }
      let loaded: WorkspaceState;
      try {
        loaded = await loadWorkspace(user);
      } catch (e) {
        setLoadError(e instanceof Error ? e.message : String(e));
        return;
      }
      if (loaded.courses.length === 0 && getSupabaseClient()) {
        // An administrator with no courses of their own goes straight to the console.
        const a = await myAdminAccess().catch(() => null);
        if (a && a.assignments.length > 0) {
          router.replace("/admin/");
          return;
        }
      }
      void getSupabaseClient()?.rpc("offerings_for_me").then((r) => { if (!r.error && Array.isArray(r.data)) setOfferings(r.data); });
      setState(loaded);
      setSelectedYearId(loaded.academicYears[0]?.id ?? "");
      const firstSem = loaded.semesters.find((s) => s.academicYearId === loaded.academicYears[0]?.id);
      setSelectedSemId(firstSem?.id ?? loaded.semesters[0]?.id ?? "");
    }
    init();
  }, [router]);

  useWorkspaceHolder(state, (next) => {
    setState(next);
    persistWorkspace(next);
  });

  // The course form belongs to one semester. When another semester is selected while the form is open,
  // follow the selection: one course there opens for editing, several ask which one, none closes the form.
  useEffect(() => {
    if (!state || (!showCourseForm && !pickingCourse)) return;
    if (editingCourseId) {
      const current = state.courses.find((c) => c.id === editingCourseId);
      if (!current || current.semesterId === selectedSemId) return;
    } else if (!pickingCourse) {
      // A new course goes into the selected semester, which must still be open for new courses.
      if (state.semesters.find((s) => s.id === selectedSemId)?.status === "active") return;
      closeCourseForm();
      return;
    }
    const there = state.courses.filter((c) => c.semesterId === selectedSemId);
    if (there.length === 1) openEditCourse(there[0]!);
    else {
      closeCourseForm();
      setPickingCourse(there.length > 1);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedSemId]);

  if (loadError) return <LoadErrorScreen message={loadError} />;
  if (!state) return <LoadingScreen />;

  const yearSemesters = state.semesters.filter((s) => s.academicYearId === selectedYearId);
  const activeSemester = state.semesters.find((s) => s.id === selectedSemId);
  const semesterCourses = state.courses.filter((c) => c.semesterId === selectedSemId);

  function updateState(next: WorkspaceState) {
    setState(next);
    persistWorkspace(next);
  }

  function handleAddYear(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const parsed = academicYearSchema.safeParse({ label: newYearLabel.trim() });
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? "Invalid academic year.");
      return;
    }
    if (state!.academicYears.some((y) => y.label === parsed.data.label)) {
      setError("This academic year already exists.");
      return;
    }
    const id = createId();
    const next: WorkspaceState = {
      ...state!,
      academicYears: [...state!.academicYears, { id, label: parsed.data.label }],
    };
    updateState(next);
    setSelectedYearId(id);
    setSelectedSemId("");
    setShowYearForm(false);
  }

  function handleAddSemester(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const parsed = semesterSchema.safeParse({
      academicYearId: selectedYearId,
      name: semName,
      commencementDate: semDate,
      durationWeeks: semDuration ? Number(semDuration) : undefined,
    });
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? "Invalid semester details.");
      return;
    }
    if (editingSemId) {
      updateState({
        ...state!,
        semesters: state!.semesters.map((x) =>
          x.id === editingSemId
            ? { ...x, name: parsed.data.name, commencementDate: parsed.data.commencementDate, durationWeeks: parsed.data.durationWeeks }
            : x,
        ),
      });
      closeSemForm();
      return;
    }
    const id = createId();
    const next: WorkspaceState = {
      ...state!,
      semesters: [
        ...state!.semesters,
        {
          id,
          academicYearId: parsed.data.academicYearId,
          name: parsed.data.name,
          commencementDate: parsed.data.commencementDate,
          durationWeeks: parsed.data.durationWeeks,
          status: "active",
        },
      ],
    };
    updateState(next);
    setSelectedSemId(id);
    closeSemForm();
  }

  function openNewSemester() {
    setEditingSemId(null);
    setSemName("Even");
    setSemDate("2027-01-15");
    setSemDuration("18");
    setError(null);
    setShowSemForm(true);
  }

  function openEditSemester(sem: WorkspaceState["semesters"][number]) {
    setEditingSemId(sem.id);
    setSemName(sem.name as "Odd" | "Even");
    setSemDate(sem.commencementDate);
    setSemDuration(sem.durationWeeks ? String(sem.durationWeeks) : "");
    setError(null);
    setShowSemForm(true);
  }

  function closeSemForm() {
    setShowSemForm(false);
    setEditingSemId(null);
  }

  function handleEndSemester(semId: string) {
    const next: WorkspaceState = {
      ...state!,
      semesters: state!.semesters.map((s) =>
        s.id === semId ? { ...s, status: "ended", endedAt: new Date().toISOString(), endedBy: "manual" } : s
      ),
    };
    updateState(next);
  }

  function handleFinaliseSemester(semId: string) {
    const next: WorkspaceState = {
      ...state!,
      semesters: state!.semesters.map((s) => (s.id === semId ? { ...s, status: "finalised" } : s)),
    };
    updateState(next);
  }

  function handleDeleteSemester(semId: string) {
    const deletedCourseIds = new Set(
      state!.courses.filter((c) => c.semesterId === semId).map((c) => c.id)
    );
    const remainingSemesters = state!.semesters.filter((s) => s.id !== semId);
    removeMaterialFiles(deletedCourseIds);
    const next: WorkspaceState = {
      ...removeCourses(state!, deletedCourseIds),
      semesters: remainingSemesters,
    };
    updateState(next);
    if (selectedSemId === semId) {
      const nextSem = remainingSemesters.find((s) => s.academicYearId === selectedYearId);
      setSelectedSemId(nextSem?.id ?? "");
    }
  }

  function handleDeleteAcademicYear(yearId: string) {
    const deletedSemIds = new Set(
      state!.semesters.filter((s) => s.academicYearId === yearId).map((s) => s.id)
    );
    const deletedCourseIds = new Set(
      state!.courses.filter((c) => deletedSemIds.has(c.semesterId)).map((c) => c.id)
    );
    const remainingYears = state!.academicYears.filter((ay) => ay.id !== yearId);
    const remainingSemesters = state!.semesters.filter((s) => s.academicYearId !== yearId);

    removeMaterialFiles(deletedCourseIds);
    const next: WorkspaceState = {
      ...removeCourses(state!, deletedCourseIds),
      academicYears: remainingYears,
      semesters: remainingSemesters,
    };
    updateState(next);

    if (selectedYearId === yearId) {
      const nextYearId = remainingYears[0]?.id ?? "";
      setSelectedYearId(nextYearId);
      const nextSem = remainingSemesters.find((s) => s.academicYearId === nextYearId);
      setSelectedSemId(nextSem?.id ?? "");
    }
  }

  /** Study material files live in storage, outside the workspace: remove them too (best effort). */
  function removeMaterialFiles(courseIds: Set<string>) {
    const paths = [
      ...state!.materials.filter((m) => courseIds.has(m.courseId)).flatMap((m) => m.versions.map((v) => v.storagePath)),
      // Files of deleted materials still waiting in the Trash
      ...state!.trash.filter((t) => courseIds.has(t.courseId)).flatMap((t) => t.files),
    ];
    if (paths.length) void removeFiles(paths).catch(() => undefined);
  }

  function handleDeleteCourse(courseId: string) {
    const ids = new Set([courseId]);
    removeMaterialFiles(ids);
    updateState(removeCourses(state!, ids));
    if (editingCourseId === courseId) closeCourseForm();
  }

  const DEFAULT_SLOT: ScheduleSlot = { day: "Mon", startTime: "10:00", endTime: "11:00", room: "CB-304" };

  function openNewCourse() {
    setPickingCourse(false);
    setEditingCourseId(null);
    setCourseName("");
    setCourseCode("");
    setCourseSemNo(5);
    setCourseSection("A");
    setCourseOffering("");
    setCourseType("theory");
    setTheoryCredit("");
    setLabCredit("");
    setInternalMarks("30");
    setExternalMarks("70");
    setScheduleSlots([DEFAULT_SLOT]);
    setError(null);
    setShowCourseForm(true);
  }

  function openEditCourse(c: WorkspaceState["courses"][number]) {
    setPickingCourse(false);
    setEditingCourseId(c.id);
    setCourseName(c.name);
    setCourseCode(c.code);
    setCourseSemNo(c.semesterNumber);
    setCourseSection(c.section ?? "");
    setCourseOffering(c.offeringId ?? "");
    setCourseType(c.courseType);
    setTheoryCredit(c.theoryCredits !== undefined ? String(c.theoryCredits) : "");
    setLabCredit(c.labCredits !== undefined ? String(c.labCredits) : "");
    setInternalMarks(c.internalFullMarks !== undefined ? String(c.internalFullMarks) : "");
    setExternalMarks(c.externalFullMarks !== undefined ? String(c.externalFullMarks) : "");
    setLabInternalMarks(c.labInternalFullMarks !== undefined ? String(c.labInternalFullMarks) : "");
    setLabExternalMarks(c.labExternalFullMarks !== undefined ? String(c.labExternalFullMarks) : "");
    setScheduleSlots(c.weeklySchedule.length ? c.weeklySchedule.map((x) => ({ ...x })) : [DEFAULT_SLOT]);
    setError(null);
    setShowCourseForm(true);
    requestAnimationFrame(() => document.getElementById("course-form")?.scrollIntoView({ behavior: "smooth", block: "center" }));
  }

  function closeCourseForm() {
    setPickingCourse(false);
    setShowCourseForm(false);
    setEditingCourseId(null);
    setError(null);
  }

  function handleAddCourse(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const parsed = courseSchema.safeParse({
      semesterId: (editingCourseId && state!.courses.find((c) => c.id === editingCourseId)?.semesterId) || selectedSemId,
      name: cleanText(courseName),
      code: cleanText(courseCode).toUpperCase(),
      semesterNumber: Number(courseSemNo),
      section: courseSection ? cleanText(courseSection) : undefined,
      courseType,
      weeklySchedule: scheduleSlots.map((slot) => ({
        ...slot,
        room: cleanText(slot.room),
      })),
      internalFullMarks: internalMarks ? Number(internalMarks) : undefined,
      externalFullMarks: externalMarks ? Number(externalMarks) : undefined,
      labInternalFullMarks: courseType === "integrated" && labInternalMarks ? Number(labInternalMarks) : undefined,
      labExternalFullMarks: courseType === "integrated" && labExternalMarks ? Number(labExternalMarks) : undefined,
      // Only the credits that belong to the course type are kept.
      theoryCredits: creditFields(courseType).theory && theoryCredit.trim() ? Number(theoryCredit) : undefined,
      labCredits: creditFields(courseType).lab && labCredit.trim() ? Number(labCredit) : undefined,
    });
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? "Invalid course details.");
      return;
    }

    const editing = editingCourseId ? state!.courses.find((c) => c.id === editingCourseId) : undefined;
    if (editing) {
      // Rubric tabs follow the course type (RB-1): do not strand rubrics on a tab that would disappear.
      const keptTabs = tabsForCourse({ courseType: parsed.data.courseType });
      const stranded = state!.rubrics.filter((r) => r.courseId === editing.id && !keptTabs.includes(r.tab));
      if (stranded.length > 0) {
        setError(
          `This course has ${TAB_LABEL[stranded[0]!.tab]} rubrics (${stranded.map((r) => r.name).join(", ")}). Delete them in Evaluation rubrics before changing the course type.`,
        );
        return;
      }
    }

    const newCourse = {
      id: editing?.id ?? createId(),
      semesterId: parsed.data.semesterId,
      name: parsed.data.name,
      code: parsed.data.code,
      semesterNumber: parsed.data.semesterNumber,
      yearOfStudy: deriveYearOfStudy(parsed.data.semesterNumber),
      section: parsed.data.section,
      courseType: parsed.data.courseType,
      weeklySchedule: parsed.data.weeklySchedule,
      internalFullMarks: parsed.data.internalFullMarks,
      externalFullMarks: parsed.data.externalFullMarks,
      labInternalFullMarks: parsed.data.labInternalFullMarks,
      labExternalFullMarks: parsed.data.labExternalFullMarks,
      theoryCredits: parsed.data.theoryCredits,
      labCredits: parsed.data.labCredits,
      // Linked to a department offering (DA-7). Cleared only if it was linked before.
      offeringId: courseOffering || (editing?.offeringId ? null : undefined),
    };

    updateState({
      ...state!,
      courses: editing ? state!.courses.map((c) => (c.id === editing.id ? { ...c, ...newCourse } : c)) : [...state!.courses, newCourse],
    });
    closeCourseForm();
  }

  return (
    <AppShell title="Academic Workspace" userName={state.profile.fullName}>
      {error && !showCourseForm && !showSemForm && (
        <div className="mb-4 rounded-xl bg-peach-tint px-4 py-3 text-sm font-medium text-rose">
          {error}
        </div>
      )}

      <RemedialInbox />
      <TodayPanel state={state} />

      <div className="mb-4 flex justify-end gap-4">
        <Link href="/library/" className="inline-flex items-center gap-1.5 text-sm font-semibold text-slate hover:underline dark:text-sky">
          <BookOpen className="h-4 w-4" aria-hidden /> My library
        </Link>
        <Link href="/forum/" className="inline-flex items-center gap-1.5 text-sm font-semibold text-slate hover:underline dark:text-sky">
          <MessagesSquare className="h-4 w-4" aria-hidden /> Faculty forum
        </Link>
      </div>

      {/* Academic Years & Semesters bar (3.4 & 3.5) */}
      <div className="grid gap-6 lg:grid-cols-12">
        <div className="space-y-6 lg:col-span-4">
        <section className="rounded-2xl bg-white p-5 dark:bg-dark-card space-y-4">
          <div className="flex items-center justify-between">
            <h1 className="text-base font-black">Academic Years</h1>
            <button
              type="button"
              onClick={() => setShowYearForm((v) => !v)}
              className="inline-flex items-center gap-1 rounded-lg bg-sage-tint px-2.5 py-1 text-xs font-bold text-deep-sage"
            >
              <Plus className="h-3.5 w-3.5" /> Add Year
            </button>
          </div>

          {showYearForm && (
            <form onSubmit={handleAddYear} className="flex flex-wrap gap-2">
              <input
                type="text"
                value={newYearLabel}
                onChange={(e) => setNewYearLabel(e.target.value)}
                placeholder="2027-2028"
                className="min-w-0 flex-1 rounded-lg border border-mist bg-mist/40 px-3 py-1.5 text-xs dark:border-dark-bg dark:bg-dark-bg"
              />
              <button
                type="button"
                onClick={() => setShowYearForm(false)}
                className="rounded-lg border border-mist px-3 py-1.5 text-xs font-bold text-muted hover:bg-mist dark:border-dark-bg"
              >
                Cancel
              </button>
              <button type="submit" className="rounded-lg bg-slate px-3 py-1.5 text-xs font-bold text-white">
                Save
              </button>
            </form>
          )}

          <div className="flex flex-wrap gap-2">
            {state.academicYears.map((ay) => (
              <button
                key={ay.id}
                type="button"
                onClick={() => {
                  setSelectedYearId(ay.id);
                  const first = state.semesters.find((s) => s.academicYearId === ay.id);
                  setSelectedSemId(first?.id ?? "");
                }}
                className={`rounded-xl px-3.5 py-2 text-xs font-bold ${
                  ay.id === selectedYearId
                    ? "bg-slate text-white"
                    : "bg-mist text-ink dark:bg-dark-bg dark:text-dark-text"
                }`}
              >
                {ay.label}
              </button>
            ))}
          </div>

          {selectedYearId && (
            <div>
              <button
                type="button"
                onClick={() => {
                  const ay = state.academicYears.find((y) => y.id === selectedYearId);
                  if (!ay) return;
                  const token = `DEL-AY-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
                  setSemActionModal({
                    action: "delete_year",
                    semId: ay.id,
                    semLabel: `Academic Year ${ay.label}`,
                    step: 1,
                    confirmToken: token,
                    typedToken: "",
                  });
                }}
                className="inline-flex items-center gap-1 text-[11px] font-bold text-rose hover:underline"
              >
                <Trash2 className="h-3 w-3" /> Delete selected academic year
              </button>
            </div>
          )}

          <hr className="border-mist dark:border-dark-bg" />

          <div className="flex items-center justify-between">
            <h2 className="text-sm font-black">Semesters / Sessions</h2>
            <button
              type="button"
              onClick={() => (showSemForm && !editingSemId ? closeSemForm() : openNewSemester())}
              className="inline-flex items-center gap-1 rounded-lg bg-sky-tint px-2.5 py-1 text-xs font-bold text-slate"
            >
              <Plus className="h-3.5 w-3.5" /> Add Semester
            </button>
          </div>

          {showSemForm && (
            <form id="semester-form" onSubmit={handleAddSemester} className="space-y-2 rounded-xl bg-mist/60 p-3 dark:bg-dark-bg">
              <p className="text-xs font-bold">{editingSemId ? "Edit semester" : "New semester"}</p>
              <div className="grid grid-cols-2 gap-2">
                <label className="flex flex-col gap-1 text-[11px] font-bold">
                  Semester
                  <select
                    value={semName}
                    onChange={(e) => setSemName(e.target.value as "Odd" | "Even")}
                    className="rounded-lg bg-white px-2.5 py-1.5 text-xs font-normal dark:bg-dark-card"
                  >
                    <option value="Odd">Odd</option>
                    <option value="Even">Even</option>
                  </select>
                </label>
                <label className="flex flex-col gap-1 text-[11px] font-bold">
                  Length in weeks
                  <input
                    type="number"
                    min={1}
                    max={52}
                    placeholder="Optional"
                    value={semDuration}
                    onChange={(e) => setSemDuration(e.target.value)}
                    className="rounded-lg bg-white px-2.5 py-1.5 text-xs font-normal dark:bg-dark-card"
                  />
                </label>
              </div>
              <label className="flex flex-col gap-1 text-[11px] font-bold">
                Starts on
                <input
                  type="date"
                  value={semDate}
                  onChange={(e) => setSemDate(e.target.value)}
                  className="w-full rounded-lg bg-white px-2.5 py-1.5 text-xs font-normal dark:bg-dark-card"
                />
              </label>
              {editingSemId && (
                <p className="text-[11px] text-muted">
                  Lesson plan dates already set are not moved. If you change the start date, update them in each course&apos;s Lesson plan.
                </p>
              )}
              {error && showSemForm && (
                <p role="alert" className="text-[11px] font-medium text-rose">
                  {error}
                </p>
              )}
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={closeSemForm}
                  className="flex-1 rounded-lg border border-mist bg-white py-1.5 text-xs font-bold text-muted hover:bg-mist dark:border-dark-card dark:bg-dark-card"
                >
                  Cancel
                </button>
                <button type="submit" className="flex-1 rounded-lg bg-slate py-1.5 text-xs font-bold text-white">
                  {editingSemId ? "Save changes" : "Create Semester"}
                </button>
              </div>
            </form>
          )}

          <div className="space-y-2">
            {yearSemesters.length === 0 ? (
              <p className="text-xs text-muted">No semesters yet in this academic year.</p>
            ) : (
              yearSemesters.map((sem) => (
                <div
                  key={sem.id}
                  onClick={() => setSelectedSemId(sem.id)}
                  className={`cursor-pointer rounded-xl border p-3 transition ${
                    sem.id === selectedSemId
                      ? "border-slate bg-sky-tint/40 dark:bg-dark-bg"
                      : "border-mist bg-white dark:border-dark-bg dark:bg-dark-card"
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="text-sm font-bold">{sem.name} Semester</span>
                    <span
                      className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${
                        sem.status === "active"
                          ? "bg-sage-tint text-deep-sage"
                          : sem.status === "ended"
                          ? "bg-butter-tint text-ink"
                          : "bg-mist text-muted"
                      }`}
                    >
                      {sem.status}
                    </span>
                  </div>
                  <div className="mt-1 flex items-center justify-between gap-2">
                    <p className="flex items-center gap-1.5 text-xs text-muted">
                      <Calendar className="h-3 w-3" /> Starts {sem.commencementDate}
                      {sem.durationWeeks ? `, ${sem.durationWeeks} weeks` : ""}
                    </p>
                    {sem.status !== "finalised" && (
                      <button
                        type="button"
                        aria-label={`Edit ${sem.name} semester`}
                        onClick={(e) => {
                          e.stopPropagation();
                          setSelectedSemId(sem.id);
                          openEditSemester(sem);
                        }}
                        className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] font-bold text-muted hover:bg-mist hover:text-ink"
                      >
                        <Pencil className="h-3 w-3" /> Edit
                      </button>
                    )}
                  </div>
                  {sem.id === selectedSemId && sem.status === "active" && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        const token = `END-${sem.name.toUpperCase()}-${Math.random()
                          .toString(36)
                          .slice(2, 6)
                          .toUpperCase()}`;
                        setSemActionModal({
                          action: "end",
                          semId: sem.id,
                          semLabel: `${sem.name} Semester`,
                          step: 1,
                          confirmToken: token,
                          typedToken: "",
                        });
                      }}
                      className="mt-2 text-[11px] font-bold text-rose hover:underline"
                    >
                      End semester
                    </button>
                  )}
                  {sem.id === selectedSemId && (sem.status === "ended" || sem.status === "finalised") && (
                    <div className="mt-2 flex flex-wrap items-center gap-3">
                      {sem.status === "ended" && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleFinaliseSemester(sem.id);
                          }}
                          className="inline-flex items-center gap-1 text-[11px] font-bold text-slate hover:underline"
                        >
                          <Lock className="h-3 w-3" /> Finalise semester
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          const token = `DEL-${sem.name.toUpperCase()}-${Math.random()
                            .toString(36)
                            .slice(2, 6)
                            .toUpperCase()}`;
                          setSemActionModal({
                            action: "delete",
                            semId: sem.id,
                            semLabel: `${sem.name} Semester`,
                            step: 1,
                            confirmToken: token,
                            typedToken: "",
                          });
                        }}
                        className="inline-flex items-center gap-1 text-[11px] font-bold text-rose hover:underline"
                      >
                        <Trash2 className="h-3 w-3" /> Delete semester
                      </button>
                    </div>
                  )}
                </div>
              ))
            )}
          </div>
        </section>
        <TeachingProfilePanel />
        </div>

        {/* Courses in selected semester (3.6) */}
        <section className="rounded-2xl bg-white p-5 dark:bg-dark-card lg:col-span-8">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-lg font-black">
                Courses {activeSemester ? `— ${activeSemester.name} Semester` : ""}
              </h2>
              <p className="text-xs text-muted">
                Click any course to open its side panel, student roster, COs, and Assessment Framework.
              </p>
            </div>
            {activeSemester && activeSemester.status === "active" && (
              <button
                type="button"
                onClick={() => (showCourseForm && !editingCourseId ? closeCourseForm() : openNewCourse())}
                className="inline-flex items-center gap-1.5 rounded-xl bg-slate px-4 py-2 text-xs font-bold text-white"
              >
                <Plus className="h-4 w-4" /> Add Course
              </button>
            )}
          </div>

          {pickingCourse && !showCourseForm && (
            <div data-testid="course-picker" className="mt-5 rounded-xl bg-mist/60 p-4 dark:bg-dark-bg">
              <h3 className="text-sm font-bold">Which course of {activeSemester?.name} Semester do you want to edit?</h3>
              <div className="mt-3 flex flex-wrap gap-2">
                {semesterCourses.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => openEditCourse(c)}
                    className="rounded-xl border border-line bg-white px-3 py-2 text-left text-xs font-bold hover:border-slate dark:bg-dark-card"
                  >
                    {c.code} · {c.name}
                  </button>
                ))}
              </div>
              <button type="button" onClick={closeCourseForm} className="mt-3 text-xs font-bold text-muted hover:text-ink">
                Cancel
              </button>
            </div>
          )}

          {showCourseForm && (
            <form id="course-form" noValidate onSubmit={handleAddCourse} className="mt-5 grid gap-3 rounded-xl bg-mist/60 p-4 dark:bg-dark-bg sm:grid-cols-3">
              <h3 className="sm:col-span-3 text-sm font-bold">{editingCourseId ? "Edit course" : "New course"}</h3>
              {error && (
                <p role="alert" className="sm:col-span-3 text-xs font-medium text-rose">
                  {error}
                </p>
              )}
              <div>
                <label className="block text-[11px] font-bold mb-1">Course Name *</label>
                <input
                  type="text"
                  required
                  placeholder="Data Structures"
                  value={courseName}
                  onChange={(e) => setCourseName(e.target.value)}
                  className="w-full rounded-lg bg-white px-3 py-1.5 text-xs dark:bg-dark-card"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold mb-1">Course Code *</label>
                <input
                  type="text"
                  required
                  placeholder="CS301"
                  value={courseCode}
                  onChange={(e) => setCourseCode(e.target.value)}
                  className="w-full rounded-lg bg-white px-3 py-1.5 text-xs dark:bg-dark-card"
                />
              </div>
              {offerings.length > 0 && (
                <div className="sm:col-span-2" data-testid="offering-pick">
                  <label className="block text-[11px] font-bold mb-1">Department course offering</label>
                  <select
                    value={courseOffering}
                    onChange={(e) => {
                      const o = offerings.find((x) => x.id === e.target.value);
                      setCourseOffering(e.target.value);
                      if (o) { setCourseCode(o.code); if (o.name) setCourseName(o.name); setCourseSemNo(o.semester); setCourseSection(o.section); }
                    }}
                    className="w-full rounded-lg bg-white px-3 py-1.5 text-xs dark:bg-dark-card"
                  >
                    <option value="">Not linked</option>
                    {offerings.map((o) => <option key={o.id} value={o.id}>{o.code} {o.name} · semester {o.semester}{o.section ? ` · section ${o.section}` : ""} · {o.academicYear}</option>)}
                  </select>
                </div>
              )}
              <div>
                <label className="block text-[11px] font-bold mb-1">Course Type *</label>
                <select
                  value={courseType}
                  onChange={(e) => setCourseType(e.target.value as typeof courseType)}
                  className="w-full rounded-lg bg-white px-3 py-1.5 text-xs dark:bg-dark-card"
                >
                  <option value="theory">Theory</option>
                  <option value="sessional">Sessional (Lab)</option>
                  <option value="integrated">Integrated</option>
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-bold mb-1">Semester (1–8)</label>
                <input
                  type="number"
                  min={1}
                  max={12}
                  value={courseSemNo}
                  onChange={(e) => setCourseSemNo(Number(e.target.value))}
                  className="w-full rounded-lg bg-white px-3 py-1.5 text-xs dark:bg-dark-card"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold mb-1">Section</label>
                <input
                  type="text"
                  value={courseSection}
                  onChange={(e) => setCourseSection(e.target.value)}
                  className="w-full rounded-lg bg-white px-3 py-1.5 text-xs dark:bg-dark-card"
                />
              </div>
              <div className={courseType === "integrated" ? "grid grid-cols-2 gap-2" : ""}>
                {creditFields(courseType).theory && (
                  <label className="block">
                    <span className="mb-1 block text-[11px] font-bold">Theory credit *</span>
                    <input
                      type="number"
                      min={0.5}
                      max={20}
                      step={0.5}
                      inputMode="decimal"
                      placeholder="e.g. 3"
                      value={theoryCredit}
                      onChange={(e) => setTheoryCredit(e.target.value)}
                      className="w-full rounded-lg bg-white px-3 py-1.5 text-xs dark:bg-dark-card"
                    />
                  </label>
                )}
                {creditFields(courseType).lab && (
                  <label className="block">
                    <span className="mb-1 block text-[11px] font-bold">{courseType === "sessional" ? "Sessional credit *" : "Lab credit *"}</span>
                    <input
                      type="number"
                      min={0.5}
                      max={20}
                      step={0.5}
                      inputMode="decimal"
                      placeholder="e.g. 1.5"
                      value={labCredit}
                      onChange={(e) => setLabCredit(e.target.value)}
                      className="w-full rounded-lg bg-white px-3 py-1.5 text-xs dark:bg-dark-card"
                    />
                  </label>
                )}
              </div>
              {(() => {
                const field = (label: string, value: string, set: (v: string) => void, hint?: string) => (
                  <div>
                    <label className="block text-[11px] font-bold mb-1">{label}</label>
                    <input type="number" value={value} onChange={(e) => set(e.target.value)} placeholder={hint} className="w-full rounded-lg bg-white px-2 py-1.5 text-xs dark:bg-dark-card" />
                  </div>
                );
                const part = courseType === "sessional" ? "Laboratory" : "Theory";
                return (
                  <div className="space-y-2">
                    <p className="text-[11px] font-bold">{part} marks</p>
                    <div className="grid grid-cols-2 gap-2">
                      {field("Internal (full marks)", internalMarks, setInternalMarks)}
                      {field("External (full marks)", externalMarks, setExternalMarks)}
                    </div>
                    {courseType === "integrated" && (
                      <>
                        <p className="pt-1 text-[11px] font-bold">Laboratory marks</p>
                        <div className="grid grid-cols-2 gap-2">
                          {field("Internal (full marks)", labInternalMarks, setLabInternalMarks, "same as theory")}
                          {field("External (full marks)", labExternalMarks, setLabExternalMarks, "same as theory")}
                        </div>
                        <p className="text-[10px] text-muted">Leave the laboratory marks blank to use the theory marks for the laboratory too.</p>
                      </>
                    )}
                  </div>
                );
              })()}
              <div className="sm:col-span-3 space-y-2">
                <div className="flex items-center justify-between">
                  <label className="text-[11px] font-bold">Weekly Timetable &amp; Rooms *</label>
                  <button
                    type="button"
                    onClick={() =>
                      setScheduleSlots((prev) => [
                        ...prev,
                        { day: "Wed", startTime: "11:00", endTime: "12:00", room: prev[0]?.room ?? "CB-304" },
                      ])
                    }
                    className="inline-flex items-center gap-1 rounded-lg bg-sage-tint px-2.5 py-1 text-[11px] font-bold text-deep-sage"
                  >
                    <Plus className="h-3 w-3" /> Add class slot
                  </button>
                </div>

                {scheduleSlots.map((slot, idx) => (
                  <div key={idx} className="grid grid-cols-6 items-center gap-2 sm:grid-cols-12">
                    <select
                      value={slot.day}
                      onChange={(e) =>
                        setScheduleSlots((prev) =>
                          prev.map((s, i) => (i === idx ? { ...s, day: e.target.value as ScheduleSlot["day"] } : s))
                        )
                      }
                      className="col-span-2 rounded-lg bg-white px-2 py-2.5 text-xs sm:col-span-3 sm:py-1.5 dark:bg-dark-card"
                    >
                      {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((d) => (
                        <option key={d} value={d}>{d}</option>
                      ))}
                    </select>
                    <input
                      type="time"
                      value={slot.startTime}
                      onChange={(e) =>
                        setScheduleSlots((prev) =>
                          prev.map((s, i) => (i === idx ? { ...s, startTime: e.target.value } : s))
                        )
                      }
                      className="col-span-3 rounded-lg bg-white px-2 py-1.5 text-xs dark:bg-dark-card"
                    />
                    <input
                      type="time"
                      value={slot.endTime}
                      onChange={(e) =>
                        setScheduleSlots((prev) =>
                          prev.map((s, i) => (i === idx ? { ...s, endTime: e.target.value } : s))
                        )
                      }
                      className="col-span-3 rounded-lg bg-white px-2 py-1.5 text-xs dark:bg-dark-card"
                    />
                    <input
                      type="text"
                      required
                      placeholder="Room"
                      value={slot.room}
                      onChange={(e) =>
                        setScheduleSlots((prev) =>
                          prev.map((s, i) => (i === idx ? { ...s, room: e.target.value } : s))
                        )
                      }
                      className={`${scheduleSlots.length > 1 ? "col-span-2" : "col-span-3"} rounded-lg bg-white px-2 py-1.5 text-xs dark:bg-dark-card`}
                    />
                    {scheduleSlots.length > 1 && (
                      <button
                        type="button"
                        aria-label="Remove class slot"
                        onClick={() => setScheduleSlots((prev) => prev.filter((_, i) => i !== idx))}
                        className="col-span-1 flex justify-center rounded-lg p-1.5 text-rose hover:bg-peach-tint"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                ))}
              </div>
              <div className="sm:col-span-3 flex justify-end gap-2">
                <button type="button" onClick={closeCourseForm} className="rounded-lg px-3 py-1.5 text-xs font-bold text-muted">
                  Cancel
                </button>
                <button type="submit" className="rounded-lg bg-slate px-4 py-1.5 text-xs font-bold text-white">
                  {editingCourseId ? "Save changes" : "OK & Save Course"}
                </button>
              </div>
            </form>
          )}

          <div className="mt-5 grid gap-4 sm:grid-cols-2">
            {semesterCourses.length === 0 ? (
              <div className="sm:col-span-2 rounded-xl border border-dashed border-mist p-8 text-center text-sm text-muted">
                No courses in this semester yet. Click <strong>Add Course</strong> to begin.
              </div>
            ) : (
              semesterCourses.map((c) => {
                const enrolledCount = state.students.filter((s) => s.courseId === c.id).length;
                const coCount = state.courseOutcomes.filter((co) => co.courseId === c.id).length;
                return (
                  <div
                    key={c.id}
                    className="group flex flex-col rounded-xl border border-mist bg-mist/30 transition hover:border-slate hover:bg-sky-tint/30 dark:border-dark-bg dark:bg-dark-bg"
                  >
                    <Link href={`/course/?id=${encodeURIComponent(c.id)}`} className="flex-1 p-5 pb-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="rounded-lg bg-sage-tint px-2.5 py-1 text-xs font-bold text-deep-sage">{c.code}</span>
                        <span className="flex flex-wrap items-center gap-1.5 text-[11px] font-bold">
                          <span className="rounded-full bg-sand/60 px-2.5 py-1 text-clay">{courseTypeLabel(c.courseType)}</span>
                          <span className="rounded-full border border-line px-2.5 py-1 text-muted">Year {c.yearOfStudy}</span>
                        </span>
                      </div>
                      <h3 className="mt-3 text-lg font-black leading-snug group-hover:text-slate dark:group-hover:text-sky">{c.name}</h3>
                      <dl className="mt-3 grid grid-cols-[auto_1fr] items-center gap-x-4 gap-y-2 text-xs">
                        <dt className="font-bold text-muted">Semester</dt>
                        <dd className="font-semibold">
                          {c.semesterNumber}
                          {c.section ? <span className="ml-2 rounded-md bg-mist px-1.5 py-0.5 text-[11px] font-bold">Section {c.section}</span> : null}
                        </dd>
                        <dt className="font-bold text-muted">Credits</dt>
                        <dd className="flex flex-wrap items-center gap-1.5">
                          {creditTags(c).map((t) => (
                            <span key={t} title={t.startsWith("T") ? "Theory credit" : c.courseType === "sessional" ? "Sessional credit" : "Lab credit"} className="rounded-md border border-line px-1.5 py-0.5 text-[11px] font-bold tabular-nums">
                              {t}
                            </span>
                          ))}
                          {creditTags(c).length === 0 && <span className="text-muted">Not set</span>}
                        </dd>
                        <dt className="self-start pt-1 font-bold text-muted">Classes</dt>
                        <dd>
                          {c.weeklySchedule.length === 0 ? (
                            <span className="text-muted">No weekly schedule yet</span>
                          ) : (
                            <ul className="grid gap-1" aria-label="Weekly schedule">
                              {sortedSlots(c.weeklySchedule).map((sl, i) => (
                                <li key={i} className="flex items-center gap-2 rounded-md bg-white/70 px-2 py-1 dark:bg-dark-card">
                                  <span className="w-8 font-black text-slate dark:text-sky">{sl.day}</span>
                                  <span className="tabular-nums font-semibold">{sl.startTime}{sl.endTime ? `–${sl.endTime}` : ""}</span>
                                  {sl.room && <span className="ml-auto rounded bg-mist px-1.5 py-0.5 text-[11px] font-bold text-muted">{sl.room}</span>}
                                </li>
                              ))}
                            </ul>
                          )}
                        </dd>
                      </dl>
                      <div className="mt-4 flex items-center gap-2 text-xs font-bold">
                        <span className="inline-flex items-center gap-1.5 rounded-full bg-white px-3 py-1 text-slate shadow-xs dark:bg-dark-card">
                          <Users className="h-3.5 w-3.5" /> {enrolledCount} students
                        </span>
                        <span className="inline-flex items-center gap-1.5 rounded-full bg-white px-3 py-1 text-slate shadow-xs dark:bg-dark-card">
                          <BookOpen className="h-3.5 w-3.5" /> {coCount} COs
                        </span>
                      </div>
                  </Link>
                    <div className="flex items-center justify-end gap-1 border-t border-mist px-3 py-1.5 dark:border-dark-card">
                      <button
                        type="button"
                        onClick={() => openEditCourse(c)}
                        aria-label={`Edit ${c.code} ${c.name}`}
                        className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-bold text-muted hover:bg-mist hover:text-ink"
                      >
                        <Pencil className="h-3 w-3" /> Edit
                      </button>
                      <button
                        type="button"
                        onClick={() => setCopyingId(c.id)}
                        aria-label={`Copy ${c.code} ${c.name} to another semester`}
                        className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-bold text-muted hover:bg-mist hover:text-ink"
                      >
                        <Copy className="h-3 w-3" /> Copy
                      </button>
                      <button
                        type="button"
                        aria-label={`Delete ${c.code} ${c.name}`}
                        onClick={() => {
                          const token = `DEL-${c.code.replace(/[^A-Za-z0-9]/g, "").toUpperCase()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
                          setSemActionModal({
                            action: "delete_course",
                            semId: c.id,
                            semLabel: `${c.code} ${c.name}`,
                            step: 1,
                            confirmToken: token,
                            typedToken: "",
                          });
                        }}
                        className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-bold text-rose hover:bg-peach-tint"
                      >
                        <Trash2 className="h-3 w-3" /> Delete
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </section>
      </div>

      {copyingId && <CourseCopyDialog state={state} courseId={copyingId} onApply={updateState} onClose={() => setCopyingId(null)} />}

      {semActionModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="sem-action-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-ink/50 p-4 backdrop-blur-xs"
        >
          <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-xl dark:bg-dark-card">
            <h2 id="sem-action-title" className="text-lg font-black text-rose">
              {semActionModal.action === "end" ? "End" : "Delete"} {semActionModal.semLabel}?
            </h2>

            {semActionModal.step === 1 ? (
              <div className="mt-3 space-y-4">
                <p className="text-sm text-muted dark:text-dark-text/80">
                  {semActionModal.action === "delete_course" ? (
                    <>
                      Do you really want to permanently delete the course <strong>{semActionModal.semLabel}</strong> and
                      everything in it: its students, COs, syllabus and lesson plan, attendance, continuous assessment,
                      tests, assignments, rubrics and marks, attainment, study materials and forum? This cannot be undone.
                    </>
                  ) : semActionModal.action === "delete_year" ? (
                    <>
                      Do you really want to permanently delete <strong>{semActionModal.semLabel}</strong> and all of its
                      semesters, courses, students, and Course Outcomes? This cannot be undone.
                    </>
                  ) : semActionModal.action === "delete" ? (
                    <>
                      Do you really want to permanently delete <strong>{semActionModal.semLabel}</strong> and all of its
                      courses, students, and Course Outcomes? This cannot be undone.
                    </>
                  ) : (
                    <>
                      Do you really want to end <strong>{semActionModal.semLabel}</strong>? Ending a semester closes all
                      teaching features (Continuous Assessment, attendance, assignments, recordings) and makes forums
                      read-only (SE-3). Marks entry remains open until you finalise the semester.
                    </>
                  )}
                </p>
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setSemActionModal(null)}
                    className="rounded-xl border border-mist px-4 py-2 text-xs font-bold text-muted hover:bg-mist dark:border-dark-bg"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={() => setSemActionModal({ ...semActionModal, step: 2 })}
                    className="rounded-xl bg-rose px-4 py-2 text-xs font-bold text-white"
                  >
                    OK, Continue
                  </button>
                </div>
              </div>
            ) : (
              <div className="mt-3 space-y-4">
                <p className="text-sm text-muted dark:text-dark-text/80">
                  To confirm {semActionModal.action === "end" ? "ending" : "deleting"}{" "}
                  <strong>{semActionModal.semLabel}</strong>, type or paste the auto-generated confirmation code below:
                </p>
                <div className="select-all rounded-xl bg-mist px-3 py-2 text-center font-mono text-sm font-black tracking-wider text-ink dark:bg-dark-bg dark:text-dark-text">
                  {semActionModal.confirmToken}
                </div>
                <input
                  type="text"
                  autoFocus
                  placeholder="Paste confirmation code here"
                  value={semActionModal.typedToken}
                  onChange={(e) => setSemActionModal({ ...semActionModal, typedToken: e.target.value })}
                  className="w-full rounded-xl border border-mist bg-mist/40 px-3 py-2 font-mono text-sm dark:border-dark-bg dark:bg-dark-bg"
                />
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setSemActionModal(null)}
                    className="rounded-xl border border-mist px-4 py-2 text-xs font-bold text-muted hover:bg-mist dark:border-dark-bg"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={semActionModal.typedToken.trim() !== semActionModal.confirmToken}
                    onClick={() => {
                      if (semActionModal.action === "delete_course") {
                        handleDeleteCourse(semActionModal.semId);
                      } else if (semActionModal.action === "delete_year") {
                        handleDeleteAcademicYear(semActionModal.semId);
                      } else if (semActionModal.action === "delete") {
                        handleDeleteSemester(semActionModal.semId);
                      } else {
                        handleEndSemester(semActionModal.semId);
                      }
                      setSemActionModal(null);
                    }}
                    className="rounded-xl bg-rose px-4 py-2 text-xs font-bold text-white disabled:opacity-40"
                  >
                    {semActionModal.action === "delete_course"
                      ? "OK, Delete Course"
                      : semActionModal.action === "delete_year"
                      ? "OK, Delete Academic Year"
                      : semActionModal.action === "delete"
                      ? "OK, Delete Semester"
                      : "OK, End Semester"}
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </AppShell>
  );
}
