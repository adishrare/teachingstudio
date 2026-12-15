"use client";

import { useEffect, useMemo, useState } from "react";
import { AlertTriangle, BarChart3, CheckCircle2, ClipboardList, Pencil, Plus, Trash2, X } from "lucide-react";
import { announceTrashed, moveToTrash } from "@/lib/trash";
import {
  BLOOM_LEVELS,
  computeBlueprint,
  DEFAULT_VERB_BANK,
  deriveBand,
  validateAssessableItem,
  type BloomLevel,
} from "@/lib/assessment-framework";
import { computeScaledTestAverage } from "@/lib/tests-assignments";
import {
  cleanText,
  createId,
  type Course,
  type TestItem,
  type TestMark,
  type TestRecord,
  type WorkspaceState,
} from "@/lib/store";

export function TestsPanel({
  course,
  state,
  onUpdateState,
}: {
  course: Course;
  state: WorkspaceState;
  onUpdateState: (next: WorkspaceState) => void;
}) {
  const [tab, setTab] = useState<"marks" | "reports">("marks");
  // The form: creating a new test, or editing one; null when closed.
  const [editor, setEditor] = useState<{ mode: "create" } | { mode: "edit"; testId: string } | null>(null);
  const showCreate = editor !== null;
  const [activeTestId, setActiveTestId] = useState<string | null>(null);
  const [testName, setTestName] = useState("Class Test 1");
  const [testDate, setTestDate] = useState(new Date().toISOString().slice(0, 10));
  const [tagged, setTagged] = useState(true);
  const [quickFullMarks, setQuickFullMarks] = useState(20);
  const [draftItems, setDraftItems] = useState<TestItem[]>([]);

  // Draft item inputs
  const [itemLabel, setItemLabel] = useState("Q1");
  const [itemCoId, setItemCoId] = useState("");
  const [itemBl, setItemBl] = useState<BloomLevel>(3);
  const [itemVerb, setItemVerb] = useState("calculate");
  const [itemMarks, setItemMarks] = useState(5);
  const [banner, setBanner] = useState<string | null>(null);

  // Reports: Scaled average
  const [selectedTestIds, setSelectedTestIds] = useState<string[]>([]);
  const [targetFullMark, setTargetFullMark] = useState(20);

  const courseStudents = state.students.filter((s) => s.courseId === course.id);
  const courseCos = state.courseOutcomes.filter((c) => c.courseId === course.id);
  const courseTests = useMemo(
    () => state.tests.map((t, i) => ({ t, i })).filter(({ t }) => t.courseId === course.id).sort((a, b) => a.t.date.localeCompare(b.t.date) || a.i - b.i).map(({ t }) => t),
    [state.tests, course.id]
  );
  const activeTest = courseTests.find((t) => t.id === activeTestId) ?? courseTests.at(-1) ?? null;
  const editingTest = editor?.mode === "edit" ? (courseTests.find((t) => t.id === editor.testId) ?? null) : null;
  const marksOf = (testId: string, itemId?: string) => state.testMarks.filter((m) => m.testId === testId && (itemId === undefined || m.itemId === itemId));

  // Question levels allowed for the chosen CO: up to the CO's own level (AF-3), and BL1–BL5 in a test.
  const chosenCo = courseCos.find((c) => c.id === itemCoId) ?? courseCos[0];
  const allowedBls = ([1, 2, 3, 4, 5] as BloomLevel[]).filter((l) => !chosenCo || l <= chosenCo.bloomLevel);
  useEffect(() => {
    if (allowedBls.length && !allowedBls.includes(itemBl)) {
      const top = allowedBls[allowedBls.length - 1]!;
      setItemBl(top);
      setItemVerb(DEFAULT_VERB_BANK[top][0] ?? "");
    }
  }, [allowedBls, itemBl]);

  function openCreate() {
    setBanner(null);
    setTestName(`Class Test ${courseTests.length + 1}`);
    setTestDate(new Date().toISOString().slice(0, 10));
    setTagged(true);
    setQuickFullMarks(20);
    setDraftItems([]);
    setItemLabel("Q1");
    setEditor({ mode: "create" });
  }

  function openEdit(test: TestRecord) {
    setBanner(null);
    setTestName(test.name);
    setTestDate(test.date);
    setTagged(test.tagged);
    setQuickFullMarks(test.fullMarks);
    setDraftItems(test.items);
    setItemLabel(`Q${test.items.length + 1}`);
    setEditor({ mode: "edit", testId: test.id });
  }

  /** Delete moves the test and its marks to the Trash (restorable for 7 days), no confirmation code. */
  function handleDeleteTest(test: TestRecord) {
    const { state: next, item } = moveToTrash(state, {
      kind: "test",
      label: `${test.name} (${test.date})`,
      courseId: course.id,
      take: {
        tests: (t: TestRecord) => t.id === test.id,
        testMarks: (m: TestMark) => m.testId === test.id,
      },
    });
    onUpdateState(next);
    if (editor?.mode === "edit" && editor.testId === test.id) setEditor(null);
    setActiveTestId(null);
    announceTrashed(item);
  }

  function getMark(testId: string, studentId: string, itemId: string): number {
    return (
      state.testMarks.find(
        (m) => m.testId === testId && m.studentId === studentId && m.itemId === itemId
      )?.marksObtained ?? 0
    );
  }

  function setMark(testId: string, studentId: string, itemId: string, maxMarks: number, val: number) {
    const clamped = Math.max(0, Math.min(maxMarks, Number.isNaN(val) ? 0 : val));
    const exists = state.testMarks.some(
      (m) => m.testId === testId && m.studentId === studentId && m.itemId === itemId
    );
    const updated = exists
      ? state.testMarks.map((m) =>
          m.testId === testId && m.studentId === studentId && m.itemId === itemId
            ? { ...m, marksObtained: clamped }
            : m
        )
      : [...state.testMarks, { testId, studentId, itemId, marksObtained: clamped }];

    onUpdateState({ ...state, testMarks: updated });
  }

  function handleAddDraftItem() {
    setBanner(null);
    const co = courseCos.find((c) => c.id === itemCoId) ?? courseCos[0];
    if (!co) {
      setBanner("Add a Course Outcome first.");
      return;
    }
    const issues = validateAssessableItem({
      coId: co.id,
      coMaxBloomLevel: co.bloomLevel,
      bloomLevel: itemBl,
      verb: itemVerb,
      marks: itemMarks,
      component: "test",
      questionType: "short",
    });
    const blocking = issues.find((i) => i.severity === "error");
    if (blocking) {
      setBanner(`${blocking.ruleId}: ${blocking.message}`);
      return;
    }
    setDraftItems((prev) => [
      ...prev,
      {
        id: createId(),
        label: cleanText(itemLabel) || `Q${prev.length + 1}`,
        coId: co.id,
        bloomLevel: itemBl,
        verb: cleanText(itemVerb),
        marks: Math.max(0.5, itemMarks),
      },
    ]);
    setItemLabel(`Q${draftItems.length + 2}`);
  }

  const blueprint = computeBlueprint(
    draftItems.map((d) => ({ coId: d.coId, bloomLevel: d.bloomLevel, marks: d.marks, component: "test" as const }))
  );

  function handleCreateTest(e: React.FormEvent) {
    e.preventDefault();
    setBanner(null);
    if (tagged) {
      if (draftItems.length === 0) {
        setBanner("Add at least one tagged question for a Tagged Test.");
        return;
      }
      if (blueprint.locqExceedsCap) {
        setBanner("AF-4 Blocked: LOCQ exceeds 40% of total marks.");
        return;
      }
    }
    const fullMarks = tagged ? blueprint.totalMarks : Math.max(1, quickFullMarks);

    if (editor?.mode === "edit" && editingTest) {
      const keep = new Set(tagged ? draftItems.map((d) => d.id) : ["total"]);
      onUpdateState({
        ...state,
        tests: state.tests.map((t) =>
          t.id === editingTest.id ? { ...t, name: cleanText(testName) || t.name, date: testDate, tagged, fullMarks, items: tagged ? draftItems : [] } : t
        ),
        // Marks of questions removed from the test go; the others stay (clipped to the new maximum).
        testMarks: state.testMarks
          .filter((m) => m.testId !== editingTest.id || keep.has(m.itemId))
          .map((m) => {
            if (m.testId !== editingTest.id) return m;
            const max = tagged ? (draftItems.find((d) => d.id === m.itemId)?.marks ?? 0) : fullMarks;
            return m.marksObtained > max ? { ...m, marksObtained: max } : m;
          }),
      });
      setActiveTestId(editingTest.id);
      setEditor(null);
      return;
    }

    const newTest: TestRecord = {
      id: createId(),
      courseId: course.id,
      name: cleanText(testName),
      date: testDate,
      fullMarks,
      tagged,
      items: tagged ? draftItems : [],
    };
    onUpdateState({ ...state, tests: [...state.tests, newTest] });
    setDraftItems([]);
    setActiveTestId(newTest.id);
    setEditor(null);
  }

  // Retests set for chosen students stay out of the class's scaled average.
  const regularTests = courseTests.filter((t) => !t.forStudentIds?.length);
  const studentsOf = (t: { forStudentIds?: string[] }) => (t.forStudentIds?.length ? courseStudents.filter((s) => t.forStudentIds!.includes(s.id)) : courseStudents);
  const testsForScale =
    selectedTestIds.length > 0
      ? regularTests.filter((t) => selectedTestIds.includes(t.id))
      : regularTests;
  const scaledResults = computeScaledTestAverage(
    testsForScale,
    state.testMarks,
    courseStudents,
    targetFullMark
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-black">Tests</h1>
          <p className="text-xs text-muted">
            Create Tagged Tests (question-wise marks for CO attainment) or Quick Tests, and compute scaled averages.
          </p>
        </div>

        <div className="flex rounded-xl bg-mist p-1 text-xs font-bold dark:bg-dark-bg">
          <button
            type="button"
            onClick={() => setTab("marks")}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 ${
              tab === "marks" ? "bg-white text-ink shadow-2xs dark:bg-dark-card dark:text-dark-text" : "text-muted"
            }`}
          >
            <ClipboardList className="h-3.5 w-3.5" /> Marks
          </button>
          <button
            type="button"
            onClick={() => setTab("reports")}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 ${
              tab === "reports" ? "bg-white text-ink shadow-2xs dark:bg-dark-card dark:text-dark-text" : "text-muted"
            }`}
          >
            <BarChart3 className="h-3.5 w-3.5" /> Reports
          </button>
        </div>
      </div>

      {banner && (
        <div className="flex items-center gap-2 rounded-xl bg-peach-tint px-4 py-2.5 text-xs font-bold text-rose">
          <AlertTriangle className="h-4 w-4" />
          <span>{banner}</span>
        </div>
      )}

      {tab === "marks" ? (
        <div className="space-y-5">
          {/* One tab per test */}
          <div className="flex flex-wrap items-end gap-2 border-b border-mist dark:border-dark-bg">
            <div role="tablist" aria-label="Tests" className="flex min-w-0 flex-1 flex-wrap gap-1">
              {courseTests.length === 0 && <p className="pb-2 text-xs text-muted">No tests yet. Use “Add test” to create the first one.</p>}
              {courseTests.map((t) => {
                const on = activeTest?.id === t.id && editor?.mode !== "create";
                return (
                  <button
                    key={t.id}
                    type="button"
                    role="tab"
                    aria-selected={on}
                    onClick={() => {
                      setActiveTestId(t.id);
                      if (editor) setEditor(null);
                    }}
                    className={`-mb-px rounded-t-lg border px-3.5 py-2 text-xs font-bold ${
                      on ? "border-mist border-b-white bg-white text-ink dark:border-dark-bg dark:border-b-dark-card dark:bg-dark-card dark:text-dark-text" : "border-transparent text-muted hover:text-ink"
                    }`}
                  >
                    {t.name}
                  </button>
                );
              })}
            </div>
            <button type="button" onClick={openCreate} className="mb-1.5 inline-flex items-center gap-1.5 rounded-xl bg-slate px-4 py-2 text-xs font-bold text-white">
              <Plus className="h-4 w-4" /> Add test
            </button>
          </div>

          {showCreate && (
            <form onSubmit={handleCreateTest} aria-label={editor?.mode === "edit" ? "Edit test" : "New test"} className="space-y-4 rounded-xl border border-mist bg-mist/40 p-4 dark:border-dark-bg dark:bg-dark-bg">
              <p className="text-sm font-bold">{editor?.mode === "edit" ? `Edit ${editingTest?.name ?? "test"}` : "New test"}</p>
              <div className="grid gap-3 sm:grid-cols-3">
                <label className="flex flex-col gap-1 text-[11px] font-bold text-muted">
                  Test name
                  <input type="text" required value={testName} onChange={(e) => setTestName(e.target.value)} className="rounded-lg bg-white px-3 py-2 text-xs font-normal text-ink dark:bg-dark-card dark:text-dark-text" />
                </label>
                <label className="flex flex-col gap-1 text-[11px] font-bold text-muted">
                  Date
                  <input type="date" value={testDate} onChange={(e) => setTestDate(e.target.value)} className="rounded-lg bg-white px-3 py-2 text-xs font-normal text-ink dark:bg-dark-card dark:text-dark-text" />
                </label>
                <label className="flex flex-col gap-1 text-[11px] font-bold text-muted">
                  Type
                  <select
                    value={tagged ? "tagged" : "quick"}
                    onChange={(e) => setTagged(e.target.value === "tagged")}
                    disabled={editor?.mode === "edit" && editingTest !== null && marksOf(editingTest.id).length > 0}
                    title={editor?.mode === "edit" ? "The type cannot change once marks are entered" : undefined}
                    className="rounded-lg bg-white px-3 py-2 text-xs font-bold text-ink dark:bg-dark-card dark:text-dark-text"
                  >
                    <option value="tagged">Tagged test (question-wise, counts for CO attainment)</option>
                    <option value="quick">Quick test (total only, not tagged)</option>
                  </select>
                </label>
              </div>

              {!tagged ? (
                <label className="flex items-center gap-2 text-xs font-bold">
                  Full marks
                  <input type="number" min={1} value={quickFullMarks} onChange={(e) => setQuickFullMarks(Number(e.target.value))} className="w-24 rounded-lg bg-white px-3 py-1.5 font-normal dark:bg-dark-card" />
                </label>
              ) : (
                <div className="space-y-3 rounded-xl bg-white p-4 dark:bg-dark-card">
                  <div>
                    <p className="text-xs font-bold">Questions</p>
                    <p className="text-[11px] text-muted">
                      Each question is tagged with the CO it tests and its own Bloom&apos;s level. A question may test the CO at its level or lower, never higher (rule AF-3), so
                      only those levels are offered. Tests use BL1–BL5; BL6 (Create) is assessed through assignments, projects and labs. At most 40% of the marks may be
                      recall questions (LOCQ, BL1–BL2).
                    </p>
                  </div>
                  <div className="grid gap-2 sm:grid-cols-[5rem_1fr_1.3fr_1fr_5rem_auto] sm:items-end">
                    <label className="flex flex-col gap-1 text-[11px] font-bold text-muted">
                      Question
                      <input type="text" placeholder="Q1" value={itemLabel} onChange={(e) => setItemLabel(e.target.value)} className="rounded-lg border border-mist px-2.5 py-1.5 text-xs font-normal text-ink dark:border-dark-bg dark:bg-dark-bg dark:text-dark-text" />
                    </label>
                    <label className="flex flex-col gap-1 text-[11px] font-bold text-muted">
                      CO tested
                      <select
                        value={itemCoId || courseCos[0]?.id || ""}
                        onChange={(e) => setItemCoId(e.target.value)}
                        className="rounded-lg border border-mist px-2 py-1.5 text-xs font-normal text-ink dark:border-dark-bg dark:bg-dark-bg dark:text-dark-text"
                      >
                        {courseCos.map((co) => (
                          <option key={co.id} value={co.id}>
                            {co.code} (the CO is at BL{co.bloomLevel})
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="flex flex-col gap-1 text-[11px] font-bold text-muted">
                      This question&apos;s level
                      <select
                        value={itemBl}
                        onChange={(e) => {
                          const bl = Number(e.target.value) as BloomLevel;
                          setItemBl(bl);
                          setItemVerb(DEFAULT_VERB_BANK[bl][0] ?? "");
                        }}
                        className="rounded-lg border border-mist px-2 py-1.5 text-xs font-normal text-ink dark:border-dark-bg dark:bg-dark-bg dark:text-dark-text"
                      >
                        {allowedBls.map((lvl) => (
                          <option key={lvl} value={lvl}>
                            BL{lvl} {BLOOM_LEVELS[lvl].name} ({deriveBand(lvl)})
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="flex flex-col gap-1 text-[11px] font-bold text-muted">
                      Action verb in the question
                      <input
                        type="text"
                        list={`verbs-bl${itemBl}`}
                        value={itemVerb}
                        onChange={(e) => setItemVerb(e.target.value)}
                        placeholder="Verb"
                        className="rounded-lg border border-mist px-2.5 py-1.5 text-xs font-normal text-ink dark:border-dark-bg dark:bg-dark-bg dark:text-dark-text"
                      />
                      <datalist id={`verbs-bl${itemBl}`}>
                        {DEFAULT_VERB_BANK[itemBl].map((v) => (
                          <option key={v} value={v} />
                        ))}
                      </datalist>
                    </label>
                    <label className="flex flex-col gap-1 text-[11px] font-bold text-muted">
                      Marks
                      <input type="number" min={0.5} step={0.5} value={itemMarks} onChange={(e) => setItemMarks(Number(e.target.value))} className="rounded-lg border border-mist px-2.5 py-1.5 text-xs font-normal text-ink dark:border-dark-bg dark:bg-dark-bg dark:text-dark-text" />
                    </label>
                    <button type="button" onClick={handleAddDraftItem} className="rounded-lg bg-sage px-3 py-1.5 text-xs font-bold text-white">
                      Add question
                    </button>
                  </div>

                  {draftItems.length > 0 && (
                    <div className="space-y-2 text-xs">
                      <ul className="flex flex-wrap gap-2" aria-label="Questions in this test">
                        {draftItems.map((d) => {
                          const coCode = courseCos.find((c) => c.id === d.coId)?.code ?? "CO";
                          const entered = editingTest ? marksOf(editingTest.id, d.id).length : 0;
                          return (
                            <li key={d.id} className="inline-flex items-center gap-1 rounded-lg bg-mist py-1 pl-2.5 pr-1 font-semibold dark:bg-dark-bg">
                              {d.label}: {d.marks}m · {coCode} · BL{d.bloomLevel} {deriveBand(d.bloomLevel)}
                              <button
                                type="button"
                                aria-label={`Remove ${d.label}`}
                                title={entered ? `Removing ${d.label} also removes the ${entered} mark(s) entered for it` : `Remove ${d.label}`}
                                onClick={() => setDraftItems((prev) => prev.filter((x) => x.id !== d.id))}
                                className="rounded p-0.5 text-muted hover:text-rose"
                              >
                                <X className="h-3 w-3" />
                              </button>
                            </li>
                          );
                        })}
                      </ul>
                      <div className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 font-bold ${blueprint.locqExceedsCap ? "bg-peach-tint text-rose" : "bg-sage-tint text-deep-sage"}`}>
                        {blueprint.locqExceedsCap ? <AlertTriangle className="h-3.5 w-3.5" /> : <CheckCircle2 className="h-3.5 w-3.5" />}
                        Total: {blueprint.totalMarks}m · LOCQ {blueprint.byBand.LOCQ.pct}% · IOCQ {blueprint.byBand.IOCQ.pct}% · HOCQ {blueprint.byBand.HOCQ.pct}%
                      </div>
                    </div>
                  )}
                </div>
              )}

              <div className="flex justify-end gap-2">
                <button type="button" onClick={() => setEditor(null)} className="px-3 py-1.5 text-xs font-bold text-muted">
                  Cancel
                </button>
                <button type="submit" className="rounded-xl bg-slate px-4 py-1.5 text-xs font-bold text-white">
                  {editor?.mode === "edit" ? "Save changes" : "Save test"}
                </button>
              </div>
            </form>
          )}

          {/* The selected test: question-wise marks entry */}
          {activeTest && editor?.mode !== "create" && (() => {
            const test = activeTest;
            const testStudents = studentsOf(test);
            const totals = testStudents.map((st) =>
              test.tagged ? test.items.reduce((acc, it) => acc + getMark(test.id, st.id, it.id), 0) : getMark(test.id, st.id, "total")
            );
            const maxVal = totals.length > 0 ? Math.max(...totals) : 0;
            const minVal = totals.length > 0 ? Math.min(...totals) : 0;
            const avgVal = totals.length > 0 ? Math.round((totals.reduce((x, y) => x + y, 0) / totals.length) * 100) / 100 : 0;

            return (
              <div role="tabpanel" aria-label={test.name} className="space-y-3 rounded-xl border border-mist p-4 dark:border-dark-bg">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="text-sm font-bold">
                      {test.name} ({test.fullMarks} marks)
                    </h2>
                    <p className="text-[11px] text-muted">
                      {test.date} · {test.tagged ? "Tagged (CO attainment)" : "Quick test (not tagged)"}
                      {test.forStudentIds?.length ? ` · retest for ${test.forStudentIds.length} student${test.forStudentIds.length === 1 ? "" : "s"}, not counted in the class average` : ""}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-3 text-xs font-bold text-muted">
                    <span>Appeared: {testStudents.length}</span>
                    <span>Max: {maxVal}</span>
                    <span>Min: {minVal}</span>
                    <span className="text-slate">Avg: {avgVal}</span>
                    <button type="button" onClick={() => openEdit(test)} className="inline-flex items-center gap-1 rounded-lg border border-mist px-2.5 py-1 text-ink hover:bg-mist dark:border-dark-bg dark:text-dark-text">
                      <Pencil className="h-3.5 w-3.5" /> Edit test
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeleteTest(test)}
                      aria-label={`Delete ${test.name}`}
                      title="Move this test and its marks to the Trash (restorable for 7 days)"
                      className="inline-flex items-center gap-1 rounded-lg border border-mist px-2.5 py-1 hover:bg-peach-tint hover:text-rose dark:border-dark-bg"
                    >
                      <Trash2 className="h-3.5 w-3.5" /> Delete
                    </button>
                  </div>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-mist text-[11px] uppercase text-muted dark:bg-dark-bg">
                      <tr>
                        <th className="px-3 py-2">Student</th>
                        {test.tagged ? (
                          test.items.map((it) => {
                            const coCode = courseCos.find((c) => c.id === it.coId)?.code ?? "CO";
                            return (
                              <th key={it.id} className="px-3 py-2">
                                {it.label} ({it.marks}m · {coCode} · BL{it.bloomLevel})
                              </th>
                            );
                          })
                        ) : (
                          <th className="px-3 py-2">Total Marks ({test.fullMarks}m)</th>
                        )}
                        <th className="px-3 py-2">Total</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-mist dark:divide-dark-bg">
                      {testStudents.map((st, idx) => (
                        <tr key={st.id}>
                          <td className="px-3 py-2 font-bold">
                            {st.name}
                            <span className="block text-[10px] font-normal text-muted">{st.instituteRollNo}</span>
                          </td>
                          {test.tagged ? (
                            test.items.map((it) => (
                              <td key={it.id} className="px-3 py-2">
                                <input
                                  type="number"
                                  min={0}
                                  max={it.marks}
                                  step={0.5}
                                  aria-label={`${st.name}, ${it.label}`}
                                  value={getMark(test.id, st.id, it.id)}
                                  onChange={(e) => setMark(test.id, st.id, it.id, it.marks, Number(e.target.value))}
                                  className="w-20 rounded-lg border border-mist bg-mist/30 px-2 py-1 text-xs dark:border-dark-bg dark:bg-dark-bg"
                                />
                              </td>
                            ))
                          ) : (
                            <td className="px-3 py-2">
                              <input
                                type="number"
                                min={0}
                                max={test.fullMarks}
                                step={0.5}
                                aria-label={`${st.name}, total`}
                                value={getMark(test.id, st.id, "total")}
                                onChange={(e) => setMark(test.id, st.id, "total", test.fullMarks, Number(e.target.value))}
                                className="w-24 rounded-lg border border-mist bg-mist/30 px-2 py-1 text-xs dark:border-dark-bg dark:bg-dark-bg"
                              />
                            </td>
                          )}
                          <td className="px-3 py-2 font-black text-slate">{totals[idx]}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            );
          })()}
        </div>
      ) : (
        <div className="space-y-5">
          {/* Scaled Average Selector */}
          <div className="rounded-xl bg-mist/50 p-4 dark:bg-dark-bg space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="text-sm font-bold">Scaled Average Over Selected Tests</h2>
              <div className="flex items-center gap-2 text-xs">
                <label className="font-bold">Target Full Mark:</label>
                <input
                  type="number"
                  min={1}
                  value={targetFullMark}
                  onChange={(e) => setTargetFullMark(Math.max(1, Number(e.target.value)))}
                  className="w-20 rounded-lg bg-white px-2.5 py-1 dark:bg-dark-card"
                />
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              {regularTests.map((t) => {
                const active = selectedTestIds.length === 0 || selectedTestIds.includes(t.id);
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() =>
                      setSelectedTestIds((prev) =>
                        prev.includes(t.id) ? prev.filter((id) => id !== t.id) : [...prev, t.id]
                      )
                    }
                    className={`rounded-lg px-3 py-1 text-xs font-bold ${
                      active ? "bg-slate text-white" : "bg-white text-muted dark:bg-dark-card"
                    }`}
                  >
                    {t.name} ({t.fullMarks}m)
                  </button>
                );
              })}
            </div>
          </div>

          <div className="overflow-x-auto rounded-xl border border-mist dark:border-dark-bg">
            <table className="w-full text-left text-xs">
              <thead className="bg-mist text-[11px] uppercase text-muted dark:bg-dark-bg">
                <tr>
                  <th className="px-3 py-2.5">Student</th>
                  <th className="px-3 py-2.5">Obtained / Full</th>
                  <th className="px-3 py-2.5">Scaled (out of {targetFullMark})</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-mist dark:divide-dark-bg">
                {courseStudents.map((st) => {
                  const res = scaledResults.find((r) => r.studentId === st.id);
                  return (
                    <tr key={st.id}>
                      <td className="px-3 py-2.5 font-bold">{st.name}</td>
                      <td className="px-3 py-2.5">
                        {res?.obtainedSum ?? 0} / {res?.fullSum ?? 0}
                      </td>
                      <td className="px-3 py-2.5 font-black text-deep-sage">{res?.scaledMark ?? 0}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
