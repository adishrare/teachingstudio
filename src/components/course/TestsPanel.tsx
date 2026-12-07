"use client";

import { useState } from "react";
import { AlertTriangle, BarChart3, CheckCircle2, ClipboardList, Plus } from "lucide-react";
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
  const [showCreate, setShowCreate] = useState(false);
  const [testName, setTestName] = useState("Class Test 2");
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
  const courseTests = state.tests.filter((t) => t.courseId === course.id);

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
    setShowCreate(false);
  }

  const testsForScale =
    selectedTestIds.length > 0
      ? courseTests.filter((t) => selectedTestIds.includes(t.id))
      : courseTests;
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
          <div className="flex justify-end">
            <button
              type="button"
              onClick={() => setShowCreate((v) => !v)}
              className="inline-flex items-center gap-1.5 rounded-xl bg-slate px-4 py-2 text-xs font-bold text-white"
            >
              <Plus className="h-4 w-4" /> Add Test
            </button>
          </div>

          {showCreate && (
            <form onSubmit={handleCreateTest} className="rounded-xl border border-mist bg-mist/40 p-4 dark:border-dark-bg dark:bg-dark-bg space-y-4">
              <div className="grid gap-3 sm:grid-cols-3">
                <input
                  type="text"
                  required
                  placeholder="Test Name"
                  value={testName}
                  onChange={(e) => setTestName(e.target.value)}
                  className="rounded-lg bg-white px-3 py-2 text-xs dark:bg-dark-card"
                />
                <input
                  type="date"
                  value={testDate}
                  onChange={(e) => setTestDate(e.target.value)}
                  className="rounded-lg bg-white px-3 py-2 text-xs dark:bg-dark-card"
                />
                <select
                  value={tagged ? "tagged" : "quick"}
                  onChange={(e) => setTagged(e.target.value === "tagged")}
                  className="rounded-lg bg-white px-3 py-2 text-xs font-bold dark:bg-dark-card"
                >
                  <option value="tagged">Tagged Test (CO Attainment)</option>
                  <option value="quick">Quick Test (Total Only, Not Tagged)</option>
                </select>
              </div>

              {!tagged ? (
                <div className="flex items-center gap-2 text-xs">
                  <label className="font-bold">Full Marks:</label>
                  <input
                    type="number"
                    min={1}
                    value={quickFullMarks}
                    onChange={(e) => setQuickFullMarks(Number(e.target.value))}
                    className="w-24 rounded-lg bg-white px-3 py-1.5 dark:bg-dark-card"
                  />
                </div>
              ) : (
                <div className="space-y-3 rounded-xl bg-white p-4 dark:bg-dark-card">
                  <p className="text-xs font-bold">Add Question Items (BL1–BL5, LOCQ ≤ 40%)</p>
                  <div className="grid gap-2 sm:grid-cols-6">
                    <input
                      type="text"
                      placeholder="Q1"
                      value={itemLabel}
                      onChange={(e) => setItemLabel(e.target.value)}
                      className="rounded-lg border border-mist px-2.5 py-1.5 text-xs dark:border-dark-bg dark:bg-dark-bg"
                    />
                    <select
                      value={itemCoId || courseCos[0]?.id || ""}
                      onChange={(e) => setItemCoId(e.target.value)}
                      className="rounded-lg border border-mist px-2 py-1.5 text-xs dark:border-dark-bg dark:bg-dark-bg"
                    >
                      {courseCos.map((co) => (
                        <option key={co.id} value={co.id}>
                          {co.code} (max BL{co.bloomLevel})
                        </option>
                      ))}
                    </select>
                    <select
                      value={itemBl}
                      onChange={(e) => {
                        const bl = Number(e.target.value) as BloomLevel;
                        setItemBl(bl);
                        setItemVerb(DEFAULT_VERB_BANK[bl][0] ?? "");
                      }}
                      className="rounded-lg border border-mist px-2 py-1.5 text-xs dark:border-dark-bg dark:bg-dark-bg"
                    >
                      {([1, 2, 3, 4, 5] as BloomLevel[]).map((lvl) => (
                        <option key={lvl} value={lvl}>
                          BL{lvl} {BLOOM_LEVELS[lvl].name} ({deriveBand(lvl)})
                        </option>
                      ))}
                    </select>
                    <input
                      type="text"
                      value={itemVerb}
                      onChange={(e) => setItemVerb(e.target.value)}
                      placeholder="Verb"
                      className="rounded-lg border border-mist px-2.5 py-1.5 text-xs dark:border-dark-bg dark:bg-dark-bg"
                    />
                    <input
                      type="number"
                      min={0.5}
                      step={0.5}
                      value={itemMarks}
                      onChange={(e) => setItemMarks(Number(e.target.value))}
                      className="rounded-lg border border-mist px-2.5 py-1.5 text-xs dark:border-dark-bg dark:bg-dark-bg"
                    />
                    <button
                      type="button"
                      onClick={handleAddDraftItem}
                      className="rounded-lg bg-sage px-3 py-1.5 text-xs font-bold text-white"
                    >
                      Add Item
                    </button>
                  </div>

                  {draftItems.length > 0 && (
                    <div className="space-y-2 text-xs">
                      <div className="flex flex-wrap gap-2">
                        {draftItems.map((d) => (
                          <span key={d.id} className="rounded-lg bg-mist px-2.5 py-1 font-semibold dark:bg-dark-bg">
                            {d.label}: {d.marks}m (BL{d.bloomLevel} {deriveBand(d.bloomLevel)})
                          </span>
                        ))}
                      </div>
                      <div
                        className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 font-bold ${
                          blueprint.locqExceedsCap ? "bg-peach-tint text-rose" : "bg-sage-tint text-deep-sage"
                        }`}
                      >
                        {blueprint.locqExceedsCap ? <AlertTriangle className="h-3.5 w-3.5" /> : <CheckCircle2 className="h-3.5 w-3.5" />}
                        Total: {blueprint.totalMarks}m · LOCQ {blueprint.byBand.LOCQ.pct}% · IOCQ {blueprint.byBand.IOCQ.pct}% · HOCQ {blueprint.byBand.HOCQ.pct}%
                      </div>
                    </div>
                  )}
                </div>
              )}

              <div className="flex justify-end gap-2">
                <button type="button" onClick={() => setShowCreate(false)} className="px-3 py-1.5 text-xs font-bold text-muted">
                  Cancel
                </button>
                <button type="submit" className="rounded-xl bg-slate px-4 py-1.5 text-xs font-bold text-white">
                  Save Test
                </button>
              </div>
            </form>
          )}

          {/* Question-wise marks entry per test */}
          {courseTests.map((test) => {
            const totals = courseStudents.map((st) =>
              test.tagged
                ? test.items.reduce((acc, it) => acc + getMark(test.id, st.id, it.id), 0)
                : getMark(test.id, st.id, "total")
            );
            const maxVal = totals.length > 0 ? Math.max(...totals) : 0;
            const minVal = totals.length > 0 ? Math.min(...totals) : 0;
            const avgVal =
              totals.length > 0
                ? Math.round((totals.reduce((a, b) => a + b, 0) / totals.length) * 100) / 100
                : 0;

            return (
              <div key={test.id} className="rounded-xl border border-mist p-4 dark:border-dark-bg space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="text-sm font-bold">
                      {test.name} ({test.fullMarks} marks)
                    </h2>
                    <p className="text-[11px] text-muted">
                      {test.date} · {test.tagged ? "Tagged (CO Attainment)" : "Quick Test (Not Tagged)"}
                    </p>
                  </div>
                  <div className="flex gap-3 text-xs font-bold text-muted">
                    <span>Appeared: {courseStudents.length}</span>
                    <span>Max: {maxVal}</span>
                    <span>Min: {minVal}</span>
                    <span className="text-slate">Avg: {avgVal}</span>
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
                      {courseStudents.map((st, idx) => (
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
                                  value={getMark(test.id, st.id, it.id)}
                                  onChange={(e) =>
                                    setMark(test.id, st.id, it.id, it.marks, Number(e.target.value))
                                  }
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
                                value={getMark(test.id, st.id, "total")}
                                onChange={(e) =>
                                  setMark(test.id, st.id, "total", test.fullMarks, Number(e.target.value))
                                }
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
          })}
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
              {courseTests.map((t) => {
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
