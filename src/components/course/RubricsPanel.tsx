"use client";

import { announceTrashed, moveToTrash } from "@/lib/trash";
import { useState } from "react";
import { AlertTriangle, ArrowDown, ArrowUp, Check, ChevronDown, Download, Plus, Trash2, Upload, X } from "lucide-react";
import { BLOOM_LEVELS, type BloomLevel } from "@/lib/assessment-framework";
import {
  cleanText,
  createId,
  type Course,
  type ExamItem,
  type Rubric,
  type RubricKind,
  type RubricLink,
  type RubricMark,
  type RubricSource,
  type RubricTab,
  type StudentRecord,
  type WorkspaceState,
  outcomesOfKind,
} from "@/lib/store";
import {
  KIND_LABEL,
  TAB_LABEL,
  courseRubrics,
  getSettings,
  hasMarks,
  itemMax,
  itemName,
  itemObtained,
  linkKey,
  linkableItems,
  isAttendanceRubric,
  linkedElsewhere,
  linkedRubricMarks,
  linkedTags,
  markTemplateCsv,
  parseMarkSheet,
  putSettings,
  remainingMarks,
  sectionKey,
  summaryGrid,
  tabsForCourse,
  toCsv,
} from "@/lib/rubrics";
import {
  dangerQuietBtn,
  downloadText,
  inputCls,
  parseMark,
  primaryBtn,
  quietBtn,
  secondaryBtn,
  sectionTitle,
  smallInputCls,
  tdCls,
  thCls,
} from "./ui";

type Props = { course: Course; state: WorkspaceState; onUpdateState: (next: WorkspaceState) => void };

const SOURCE_LABEL: Record<RubricSource, string> = {
  direct: "Marks entered directly",
  linked: "Marks from linked work",
  uploaded: "End-semester marks",
};
const LINK_LABEL: Record<RubricLink["type"], string> = { attendance: "Attendance", assignment: "Assignments", ca: "Continuous assessment", test: "Tests" };
const BLOOMS = [1, 2, 3, 4, 5, 6] as BloomLevel[];
const fmt = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(2).replace(/0$/, ""));

export function RubricsPanel({ course, state, onUpdateState }: Props) {
  const tabs = tabsForCourse(course);
  const [tab, setTab] = useState<RubricTab>(tabs[0]!);
  const [openId, setOpenId] = useState<string | null>(null);
  const settings = getSettings(state, course);
  const students = state.students.filter((s) => s.courseId === course.id);
  // Lab rubrics tag the laboratory syllabus's own Course Outcomes; theory rubrics the theory ones.
  const cos = outcomesOfKind(state.courseOutcomes, course.id, tab === "lab");
  const allRubrics = courseRubrics(state, course.id);

  return (
    <div className="space-y-10">
      <header>
        <h1 className="text-2xl font-extrabold">Evaluation rubrics</h1>
        <p className="mt-1 max-w-[70ch] text-sm text-muted">
          How {course.code}&apos;s final marks are made up, and where each part&apos;s marks come from. Every rubric carries
          a CO, so its marks count toward attainment.
        </p>
      </header>

      {tabs.length > 1 && (
        <div role="tablist" aria-label="Rubric tabs" className="inline-flex rounded-lg border border-line p-0.5">
          {tabs.map((t) => (
            <button
              key={t}
              role="tab"
              type="button"
              aria-selected={tab === t}
              onClick={() => setTab(t)}
              className={`rounded-md px-4 py-1.5 text-sm font-semibold ${tab === t ? "bg-slate text-white" : "text-muted hover:text-ink"}`}
            >
              {TAB_LABEL[t]}
            </button>
          ))}
        </div>
      )}

      {(["internal", "external"] as RubricKind[]).map((kind) => (
        <SubCategory
          key={`${tab}-${kind}`}
          tab={tab}
          kind={kind}
          course={course}
          state={state}
          students={students}
          cos={cos}
          openId={openId}
          setOpenId={setOpenId}
          onUpdateState={onUpdateState}
        />
      ))}

      <Summary course={course} state={state} tab={tab} onUpdateState={onUpdateState} published={settings.publishedTabs.includes(tab)} />

      {allRubrics.length === 0 && cos.length === 0 && (
        <p className="text-sm text-muted">Add the course outcomes first (COs and assessment framework), so rubrics can be tagged.</p>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// One sub-category: internal or external rubrics of a tab (RB-2 to RB-6)
// ---------------------------------------------------------------------------
function SubCategory({
  tab,
  kind,
  course,
  state,
  students,
  cos,
  openId,
  setOpenId,
  onUpdateState,
}: {
  tab: RubricTab;
  kind: RubricKind;
  course: Course;
  state: WorkspaceState;
  students: StudentRecord[];
  cos: WorkspaceState["courseOutcomes"];
  openId: string | null;
  setOpenId: (id: string | null) => void;
  onUpdateState: (next: WorkspaceState) => void;
}) {
  const settings = getSettings(state, course);
  const full = settings.sectionFullMarks[sectionKey(tab, kind)] ?? 0;
  const rubrics = courseRubrics(state, course.id, tab, kind);
  const remaining = remainingMarks(state, settings, course.id, tab, kind);
  const used = Math.round((full - remaining) * 100) / 100;
  const [adding, setAdding] = useState(false);
  const [fullDraft, setFullDraft] = useState(String(full));
  const id = `rb-${tab}-${kind}`;

  function setFull(v: string) {
    const n = Number(v);
    if (!Number.isFinite(n) || n < 0 || n > 1000) {
      setFullDraft(String(full));
      return;
    }
    if (n < used) {
      window.alert(`The rubrics here already use ${fmt(used)} marks. Reduce or remove a rubric first.`);
      setFullDraft(String(full));
      return;
    }
    onUpdateState(putSettings(state, { ...settings, sectionFullMarks: { ...settings.sectionFullMarks, [sectionKey(tab, kind)]: n } }));
  }

  function move(r: Rubric, dir: -1 | 1) {
    const idx = rubrics.findIndex((x) => x.id === r.id);
    const other = rubrics[idx + dir];
    if (!other) return;
    onUpdateState({
      ...state,
      rubrics: state.rubrics.map((x) =>
        x.id === r.id ? { ...x, sortOrder: other.sortOrder } : x.id === other.id ? { ...x, sortOrder: r.sortOrder } : x,
      ),
    });
  }

  function remove(r: Rubric) {
    const { state: next, item } = moveToTrash(state, {
      kind: "rubric",
      label: `Rubric: ${r.name}`,
      courseId: course.id,
      take: {
        rubrics: (x: Rubric) => x.id === r.id,
        rubricMarks: (m: RubricMark) => m.rubricId === r.id,
      },
    });
    onUpdateState(next);
    announceTrashed(item);
    if (openId === r.id) setOpenId(null);
  }

  return (
    <section aria-labelledby={id} className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3 border-b border-line pb-3">
        <div>
          <h2 id={id} className={sectionTitle}>
            {KIND_LABEL[kind]} rubrics
          </h2>
          <p className="mt-0.5 text-sm text-muted">
            {full <= 0 ? (
              "Set the full marks to start."
            ) : remaining === 0 ? (
              <span className="inline-flex items-center gap-1 text-ink">
                <Check className="h-4 w-4 text-clay" /> All {fmt(full)} marks allotted
              </span>
            ) : (
              `${fmt(used)} of ${fmt(full)} marks allotted, ${fmt(remaining)} remaining`
            )}
          </p>
        </div>
        <label className="flex items-center gap-2 text-sm text-muted">
          Full marks
          <input
            type="number"
            min={0}
            max={1000}
            value={fullDraft}
            onChange={(e) => setFullDraft(e.target.value)}
            onBlur={(e) => setFull(e.target.value)}
            className={`${smallInputCls} w-20`}
          />
        </label>
      </div>

      {rubrics.length === 0 && !adding && (
        <p className="text-sm text-muted">
          {kind === "internal"
            ? "No internal rubrics yet. Add parts such as lab record, viva, or class work linked to your assessments."
            : "No external rubric yet. Add the end-semester examination to upload its marks."}
        </p>
      )}

      <ul className="divide-y divide-line">
        {rubrics.map((r, i) => {
          const open = openId === r.id;
          const tags =
            r.source === "linked"
              ? linkedTags(state, r)
              : r.source === "uploaded"
                ? { coIds: [...new Set(r.examItems.map((x) => x.coId))], blooms: [...new Set(r.examItems.map((x) => x.bloomLevel))].sort() }
                : { coIds: r.coId ? [r.coId] : [], blooms: r.bloomLevel ? [r.bloomLevel] : [] };
          const coCodes = tags.coIds.map((cid) => cos.find((c) => c.id === cid)?.code).filter(Boolean);
          return (
            <li key={r.id} className="py-3">
              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={() => setOpenId(open ? null : r.id)}
                  aria-expanded={open}
                  className="group flex min-w-0 flex-1 items-center gap-2 text-left"
                >
                  <ChevronDown className={`h-4 w-4 shrink-0 text-muted transition-transform ${open ? "rotate-180" : ""}`} />
                  <span className="min-w-0">
                    <span className="block font-semibold group-hover:underline">{r.name}</span>
                    <span className="block text-xs text-muted">
                      {isAttendanceRubric(r) ? (
                        "Marks from attendance %"
                      ) : (
                        <>
                          {SOURCE_LABEL[r.source]}
                          {coCodes.length > 0 ? `, ${coCodes.join(" ")}` : ", no CO yet"}
                        </>
                      )}
                      {tags.blooms.length > 0 ? `, BL${tags.blooms.join(" BL")}` : ""}
                    </span>
                  </span>
                </button>
                <span className="text-sm font-semibold tabular-nums">{fmt(r.fullMarks)} marks</span>
                <span className="flex items-center">
                  <button type="button" className={quietBtn} onClick={() => move(r, -1)} disabled={i === 0} aria-label={`Move ${r.name} up`}>
                    <ArrowUp className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    className={quietBtn}
                    onClick={() => move(r, 1)}
                    disabled={i === rubrics.length - 1}
                    aria-label={`Move ${r.name} down`}
                  >
                    <ArrowDown className="h-3.5 w-3.5" />
                  </button>
                  <button type="button" className={dangerQuietBtn} onClick={() => remove(r)} aria-label={`Delete ${r.name}`}>
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </span>
              </div>
              {open && (
                <div className="mt-4 rounded-xl border border-line p-4 sm:p-5">
                  <RubricDetail rubric={r} course={course} state={state} students={students} cos={cos} onUpdateState={onUpdateState} />
                </div>
              )}
            </li>
          );
        })}
      </ul>

      {adding ? (
        <AddRubric
          tab={tab}
          kind={kind}
          course={course}
          state={state}
          cos={cos}
          remaining={remaining}
          onCancel={() => setAdding(false)}
          onAdd={(r) => {
            onUpdateState({ ...state, rubrics: [...state.rubrics, r] });
            setAdding(false);
            setOpenId(r.id);
          }}
        />
      ) : (
        <button type="button" className={secondaryBtn} onClick={() => setAdding(true)} disabled={full <= 0 || remaining <= 0}>
          <Plus className="h-4 w-4" /> Add {kind} rubric
          {full > 0 && <span className="font-normal text-muted">({fmt(remaining)} marks left)</span>}
        </button>
      )}
    </section>
  );
}

// ---------------------------------------------------------------------------
// Adding a rubric (RB-3, RB-4)
// ---------------------------------------------------------------------------
function AddRubric({
  tab,
  kind,
  course,
  state,
  cos,
  remaining,
  onAdd,
  onCancel,
}: {
  tab: RubricTab;
  kind: RubricKind;
  course: Course;
  state: WorkspaceState;
  cos: WorkspaceState["courseOutcomes"];
  remaining: number;
  onAdd: (r: Rubric) => void;
  onCancel: () => void;
}) {
  const [name, setName] = useState(kind === "external" ? "End-semester examination" : "");
  const [marks, setMarks] = useState(String(remaining));
  const [source, setSource] = useState<RubricSource>(kind === "external" ? "uploaded" : "direct");
  const [coId, setCoId] = useState(cos[0]?.id ?? "");
  const [bloom, setBloom] = useState<BloomLevel>(cos[0]?.bloomLevel ?? 3);
  const [error, setError] = useState("");

  function submit(e: React.FormEvent) {
    e.preventDefault();
    const n = Number(marks);
    const title = cleanText(name).slice(0, 200);
    if (!title) return setError("Give the rubric a name.");
    if (!Number.isFinite(n) || n <= 0) return setError("Full marks must be more than 0.");
    if (n > remaining + 1e-9) return setError(`Only ${fmt(remaining)} marks remaining in ${KIND_LABEL[kind].toLowerCase()} rubrics.`);
    if (source === "direct" && !coId) return setError("Choose the CO this rubric assesses.");
    const order = Math.max(-1, ...courseRubrics(state, course.id, tab, kind).map((r) => r.sortOrder)) + 1;
    onAdd({
      id: createId(),
      courseId: course.id,
      tab,
      kind,
      name: title,
      fullMarks: n,
      source,
      coId: source === "direct" ? coId : undefined,
      bloomLevel: source === "direct" ? bloom : undefined,
      links: [],
      examItems: [],
      excused: [],
      sortOrder: order,
    });
  }

  return (
    <form onSubmit={submit} className="space-y-4 rounded-xl border border-line p-4 sm:p-5">
      <div className="flex items-center justify-between">
        <h3 className="font-semibold">New {kind} rubric</h3>
        <button type="button" onClick={onCancel} className={quietBtn} aria-label="Cancel">
          <X className="h-4 w-4" />
        </button>
      </div>
      <div className="grid gap-3 sm:grid-cols-[1fr_8rem]">
        <label className="flex flex-col gap-1 text-sm font-medium">
          Name
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Lab record, viva, class work…" className={inputCls} autoFocus />
        </label>
        <label className="flex flex-col gap-1 text-sm font-medium">
          Full marks
          <input type="number" min={0.5} step={0.5} value={marks} onChange={(e) => setMarks(e.target.value)} className={inputCls} />
        </label>
      </div>

      {kind === "internal" && (
        <fieldset className="space-y-2">
          <legend className="text-sm font-medium">Where the marks come from</legend>
          <div className="flex flex-wrap gap-2">
            {(["direct", "linked"] as RubricSource[]).map((s) => (
              <label
                key={s}
                className={`flex cursor-pointer items-start gap-2 rounded-lg border px-3 py-2 text-sm ${
                  source === s ? "border-clay bg-white dark:bg-dark-bg" : "border-line"
                }`}
              >
                <input type="radio" name="source" checked={source === s} onChange={() => setSource(s)} className="mt-1 accent-[var(--color-clay)]" />
                <span>
                  <span className="block font-semibold">{s === "direct" ? "Enter marks directly" : "Link to assessments"}</span>
                  <span className="block text-xs text-muted">
                    {s === "direct" ? "You type each student's marks." : "Scaled from assignments, CA sessions or tests."}
                  </span>
                </span>
              </label>
            ))}
          </div>
        </fieldset>
      )}

      {source === "direct" && (
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="flex flex-col gap-1 text-sm font-medium">
            Course outcome
            <select value={coId} onChange={(e) => setCoId(e.target.value)} className={inputCls}>
              {cos.length === 0 && <option value="">No COs yet</option>}
              {cos.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.code}: {c.statement.slice(0, 60)}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1 text-sm font-medium">
            Bloom&apos;s level
            <select value={bloom} onChange={(e) => setBloom(Number(e.target.value) as BloomLevel)} className={inputCls}>
              {BLOOMS.map((b) => (
                <option key={b} value={b}>
                  BL{b} {BLOOM_LEVELS[b].name}
                </option>
              ))}
            </select>
          </label>
        </div>
      )}
      {source === "linked" && <p className="text-sm text-muted">You choose the linked items next; the CO and Bloom&apos;s tags come from them.</p>}
      {source === "uploaded" && (
        <p className="text-sm text-muted">Next, enter the question paper with each question&apos;s CO, so the exam counts toward attainment CO by CO.</p>
      )}

      {error && (
        <p role="alert" className="flex items-center gap-1.5 text-sm text-rose">
          <AlertTriangle className="h-4 w-4" /> {error}
        </p>
      )}
      <div className="flex justify-end gap-2">
        <button type="button" onClick={onCancel} className={secondaryBtn}>
          Cancel
        </button>
        <button type="submit" className={primaryBtn}>
          Add rubric
        </button>
      </div>
    </form>
  );
}

// ---------------------------------------------------------------------------
// Rubric detail: marks grid (direct), links (linked), paper and upload (external)
// ---------------------------------------------------------------------------
function RubricDetail({
  rubric,
  course,
  state,
  students,
  cos,
  onUpdateState,
}: {
  rubric: Rubric;
  course: Course;
  state: WorkspaceState;
  students: StudentRecord[];
  cos: WorkspaceState["courseOutcomes"];
  onUpdateState: (next: WorkspaceState) => void;
}) {
  const settings = getSettings(state, course);
  const locked = hasMarks(state, rubric);
  const maxFull = remainingMarks(state, settings, course.id, rubric.tab, rubric.kind, rubric.id);

  function patch(p: Partial<Rubric>) {
    onUpdateState({ ...state, rubrics: state.rubrics.map((r) => (r.id === rubric.id ? { ...r, ...p } : r)) });
  }

  return (
    <div className="space-y-6">
      <div className="grid gap-3 sm:grid-cols-[1fr_8rem]">
        <label className="flex flex-col gap-1 text-sm font-medium">
          Name
          <input
            defaultValue={rubric.name}
            onBlur={(e) => {
              const v = cleanText(e.target.value).slice(0, 200);
              if (v && v !== rubric.name) patch({ name: v });
            }}
            className={inputCls}
          />
        </label>
        <label className="flex flex-col gap-1 text-sm font-medium">
          Full marks
          <input
            type="number"
            min={0.5}
            step={0.5}
            defaultValue={rubric.fullMarks}
            disabled={locked}
            title={locked ? "Marks have been entered, so full marks are fixed. Delete the marks to change it." : undefined}
            onBlur={(e) => {
              const n = Number(e.target.value);
              if (!Number.isFinite(n) || n <= 0 || n > maxFull + 1e-9) {
                e.target.value = String(rubric.fullMarks);
                if (n > maxFull) window.alert(`Only ${fmt(maxFull)} marks are available for this rubric.`);
                return;
              }
              if (n !== rubric.fullMarks) patch({ fullMarks: n });
            }}
            className={inputCls}
          />
        </label>
      </div>

      {rubric.source === "direct" && (
        <>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="flex flex-col gap-1 text-sm font-medium">
              Course outcome
              <select value={rubric.coId ?? ""} onChange={(e) => patch({ coId: e.target.value || undefined })} className={inputCls}>
                <option value="">Choose a CO</option>
                {cos.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.code}: {c.statement.slice(0, 60)}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex flex-col gap-1 text-sm font-medium">
              Bloom&apos;s level
              <select
                value={rubric.bloomLevel ?? 3}
                onChange={(e) => patch({ bloomLevel: Number(e.target.value) as BloomLevel })}
                className={inputCls}
              >
                {BLOOMS.map((b) => (
                  <option key={b} value={b}>
                    BL{b} {BLOOM_LEVELS[b].name}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <MarksGrid rubric={rubric} state={state} students={students} onUpdateState={onUpdateState} />
        </>
      )}

      {rubric.source === "linked" && <LinkedDetail rubric={rubric} course={course} state={state} students={students} cos={cos} onUpdateState={onUpdateState} />}

      {rubric.source === "uploaded" && (
        <ExternalDetail rubric={rubric} course={course} state={state} students={students} cos={cos} onUpdateState={onUpdateState} />
      )}
    </div>
  );
}

/** Replace one student's marks for a rubric item (null clears it). */
function setMark(state: WorkspaceState, rubricId: string, studentId: string, itemId: string, value: number | null): WorkspaceState {
  const rest = state.rubricMarks.filter((m) => !(m.rubricId === rubricId && m.studentId === studentId && m.itemId === itemId));
  return { ...state, rubricMarks: value === null ? rest : [...rest, { rubricId, studentId, itemId, marks: value }] };
}

function MarkCell({
  value,
  max,
  label,
  onCommit,
}: {
  value: number | null;
  max: number;
  label: string;
  onCommit: (v: number | null) => void;
}) {
  const [draft, setDraft] = useState(value === null ? "" : String(value));
  const [bad, setBad] = useState(false);
  return (
    <input
      inputMode="decimal"
      aria-label={label}
      aria-invalid={bad}
      value={draft}
      onChange={(e) => {
        setDraft(e.target.value);
        setBad(false);
      }}
      onBlur={() => {
        const v = parseMark(draft);
        if (v !== null && (Number.isNaN(v) || v > max)) {
          setBad(true);
          return;
        }
        if (v !== value) onCommit(v);
      }}
      title={bad ? `Enter a mark from 0 to ${fmt(max)}` : undefined}
      className={`${smallInputCls} w-16 text-right tabular-nums ${bad ? "border-rose focus:border-rose" : ""}`}
    />
  );
}

function MarksGrid({
  rubric,
  state,
  students,
  onUpdateState,
}: {
  rubric: Rubric;
  state: WorkspaceState;
  students: StudentRecord[];
  onUpdateState: (next: WorkspaceState) => void;
}) {
  const entered = students.filter((s) => state.rubricMarks.some((m) => m.rubricId === rubric.id && m.studentId === s.id)).length;
  if (students.length === 0) return <p className="text-sm text-muted">Add students to the course to enter marks.</p>;
  return (
    <div>
      <p className="mb-2 text-sm text-muted">
        Marks entered for {entered} of {students.length} students. Out of {fmt(rubric.fullMarks)}.
      </p>
      <div className="max-h-[28rem] overflow-auto">
        <table className="w-full text-sm">
          <thead className="sticky top-0 bg-white dark:bg-dark-card">
            <tr className="border-b border-line">
              <th className={thCls}>Roll no.</th>
              <th className={thCls}>Name</th>
              <th className={`${thCls} text-right`}>Marks</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {students.map((s) => {
              const m = state.rubricMarks.find((x) => x.rubricId === rubric.id && x.studentId === s.id && x.itemId === "total");
              return (
                <tr key={s.id}>
                  <td className={`${tdCls} text-muted`}>{s.instituteRollNo}</td>
                  <td className={tdCls}>{s.name}</td>
                  <td className={`${tdCls} text-right`}>
                    <MarkCell
                      key={`${s.id}-${m?.marks ?? ""}`}
                      value={m?.marks ?? null}
                      max={rubric.fullMarks}
                      label={`${rubric.name} marks for ${s.name}`}
                      onCommit={(v) => onUpdateState(setMark(state, rubric.id, s.id, "total", v))}
                    />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Linked rubric (RB-8 to RB-12)
// ---------------------------------------------------------------------------
function LinkedDetail({
  rubric,
  course,
  state,
  students,
  cos,
  onUpdateState,
}: {
  rubric: Rubric;
  course: Course;
  state: WorkspaceState;
  students: StudentRecord[];
  cos: WorkspaceState["courseOutcomes"];
  onUpdateState: (next: WorkspaceState) => void;
}) {
  const items = linkableItems(state, course.id);
  const tags = linkedTags(state, rubric);
  const groups = (["attendance", "assignment", "ca", "test"] as RubricLink["type"][]).map((t) => ({ type: t, items: items.filter((i) => i.link.type === t) }));
  const totalMax = rubric.links.reduce((n, l) => n + itemMax(state, l), 0);
  const byAttendance = isAttendanceRubric(rubric);

  function toggle(link: RubricLink) {
    const key = linkKey(link);
    const on = rubric.links.some((l) => linkKey(l) === key);
    // A rubric linked to attendance takes attendance only: ticking it replaces the other items.
    const links = on ? rubric.links.filter((l) => linkKey(l) !== key) : link.type === "attendance" ? [link] : [...rubric.links, link];
    const excused = on ? rubric.excused.filter((e) => e.linkKey !== key) : link.type === "attendance" ? [] : rubric.excused;
    onUpdateState({ ...state, rubrics: state.rubrics.map((r) => (r.id === rubric.id ? { ...r, links, excused } : r)) });
  }

  function toggleExcuse(studentId: string, key: string) {
    const has = rubric.excused.some((e) => e.studentId === studentId && e.linkKey === key);
    const excused = has
      ? rubric.excused.filter((e) => !(e.studentId === studentId && e.linkKey === key))
      : [...rubric.excused, { studentId, linkKey: key }];
    onUpdateState({ ...state, rubrics: state.rubrics.map((r) => (r.id === rubric.id ? { ...r, excused } : r)) });
  }

  return (
    <div className="space-y-6">
      <fieldset>
        <legend className="text-sm font-semibold">Linked items</legend>
        <p className="mt-0.5 text-xs text-muted">
          Each item can count toward one rubric only, so no marks are counted twice. A rubric linked to attendance takes attendance only.
        </p>
        <div className="mt-3 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {groups.map((g) => (
            <div key={g.type}>
              <p className="text-xs font-semibold text-muted">{LINK_LABEL[g.type]}</p>
              {g.items.length === 0 ? (
                <p className="mt-1 text-xs text-muted/80">None yet</p>
              ) : (
                <ul className="mt-1 space-y-1">
                  {g.items.map((it) => {
                    const on = rubric.links.some((l) => linkKey(l) === linkKey(it.link));
                    const taken = linkedElsewhere(state, course.id, it.link, rubric.id);
                    const blocked = byAttendance && it.link.type !== "attendance";
                    return (
                      <li key={linkKey(it.link)}>
                        <label className={`flex items-start gap-2 text-sm ${taken || blocked ? "opacity-60" : "cursor-pointer"}`}>
                          <input
                            type="checkbox"
                            checked={on}
                            disabled={Boolean(taken) || blocked}
                            onChange={() => toggle(it.link)}
                            className="mt-0.5 h-4 w-4 accent-[var(--color-clay)]"
                          />
                          <span>
                            {it.link.type === "attendance" ? (
                              <>
                                Attendance <span className="text-muted">(% of classes)</span>
                              </>
                            ) : (
                              <>
                                {it.name} <span className="text-muted">({fmt(it.max)})</span>
                              </>
                            )}
                            {taken && <span className="block text-xs text-muted">Already in “{taken.name}”</span>}
                          </span>
                        </label>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          ))}
        </div>
      </fieldset>

      <div className="text-sm">
        <span className="font-semibold">Tags from linked items: </span>
        {tags.coIds.length === 0 ? (
          <span className="text-muted">none yet</span>
        ) : (
          <span className="text-muted">
            {tags.coIds.map((id) => cos.find((c) => c.id === id)?.code ?? "?").join(", ")}; BL{tags.blooms.join(", BL")}
          </span>
        )}
      </div>

      {rubric.links.length > 0 && students.length > 0 && (
        <div>
          <p className="mb-2 text-sm text-muted">
            {byAttendance ? (
              <>
                Rubric marks = (attendance % ÷ 100) × {fmt(rubric.fullMarks)}, to one decimal. For example, 37% attendance gives{" "}
                {fmt(Math.round(0.37 * rubric.fullMarks * 10) / 10)} of {fmt(rubric.fullMarks)}.
              </>
            ) : (
              <>
                Rubric marks = (marks on linked items ÷ {fmt(totalMax)}) × {fmt(rubric.fullMarks)}, rounded to 0.5. An absence counts 0
                unless you excuse it.
              </>
            )}
          </p>
          <div className="max-h-[28rem] overflow-auto">
            <table className="w-full text-sm">
              <thead className="sticky top-0 bg-white dark:bg-dark-card">
                <tr className="border-b border-line">
                  <th className={thCls}>Student</th>
                  {rubric.links.map((l) => (
                    <th key={linkKey(l)} className={`${thCls} text-right`}>
                      {itemName(state, l)}
                      <span className="block font-normal">{l.type === "attendance" ? "% of classes" : `of ${fmt(itemMax(state, l))}`}</span>
                    </th>
                  ))}
                  <th className={`${thCls} text-right`}>Rubric marks</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {students.map((s) => {
                  const res = linkedRubricMarks(state, rubric, s.id);
                  return (
                    <tr key={s.id}>
                      <td className={tdCls}>
                        {s.name}
                        <span className="block text-xs text-muted">{s.instituteRollNo}</span>
                      </td>
                      {rubric.links.map((l) => {
                        const key = linkKey(l);
                        const got = itemObtained(state, l, s.id);
                        const excused = rubric.excused.some((e) => e.studentId === s.id && e.linkKey === key);
                        return (
                          <td key={key} className={`${tdCls} text-right tabular-nums`}>
                            {l.type === "attendance" ? (
                              got.present ? (
                                `${fmt(got.obtained)}%`
                              ) : (
                                <span className="text-muted">No classes yet</span>
                              )
                            ) : excused ? (
                              <button type="button" className={quietBtn} onClick={() => toggleExcuse(s.id, key)} title="Count this item again">
                                Excused
                              </button>
                            ) : got.present ? (
                              fmt(got.obtained)
                            ) : (
                              <span className="inline-flex items-center gap-1">
                                <span className="text-muted">Absent, 0</span>
                                <button type="button" className={quietBtn} onClick={() => toggleExcuse(s.id, key)}>
                                  Excuse
                                </button>
                              </span>
                            )}
                          </td>
                        );
                      })}
                      <td className={`${tdCls} text-right font-semibold tabular-nums`}>{res ? fmt(res.marks) : "–"}</td>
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

// ---------------------------------------------------------------------------
// External rubric: CO-tagged paper and mark upload (RB-13 to RB-17)
// ---------------------------------------------------------------------------
function ExternalDetail({
  rubric,
  course,
  state,
  students,
  cos,
  onUpdateState,
}: {
  rubric: Rubric;
  course: Course;
  state: WorkspaceState;
  students: StudentRecord[];
  cos: WorkspaceState["courseOutcomes"];
  onUpdateState: (next: WorkspaceState) => void;
}) {
  const [report, setReport] = useState<{ ok: number; rejected: { line: number; roll: string; reason: string }[] } | null>(null);
  const paperTotal = rubric.examItems.reduce((n, i) => n + i.marks, 0);
  const locked = hasMarks(state, rubric);
  const studentsWithMarks = new Set(state.rubricMarks.filter((m) => m.rubricId === rubric.id).map((m) => m.studentId)).size;

  function setItems(examItems: ExamItem[]) {
    onUpdateState({ ...state, rubrics: state.rubrics.map((r) => (r.id === rubric.id ? { ...r, examItems } : r)) });
  }

  function addItem() {
    const n = rubric.examItems.length + 1;
    setItems([...rubric.examItems, { id: createId(), label: `Q${n}`, coId: cos[0]?.id ?? "", bloomLevel: 3, marks: 10 }]);
  }

  async function onFile(e: React.ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0];
    e.target.value = "";
    if (!f) return;
    if (f.size > 2_000_000) {
      setReport({ ok: 0, rejected: [{ line: 0, roll: "", reason: "The file is larger than 2 MB." }] });
      return;
    }
    const text = await f.text();
    const { accepted, rejected } = parseMarkSheet(text, rubric, students);
    const ids = new Set(accepted.map((m) => m.studentId));
    // A student's uploaded row replaces their earlier marks for this rubric.
    const kept: RubricMark[] = state.rubricMarks.filter((m) => !(m.rubricId === rubric.id && ids.has(m.studentId)));
    onUpdateState({ ...state, rubricMarks: [...kept, ...accepted] });
    setReport({ ok: ids.size, rejected });
  }

  const cols = rubric.examItems.length > 0 ? rubric.examItems.map((i) => ({ id: i.id, label: i.label, max: i.marks })) : [{ id: "total", label: "Total", max: rubric.fullMarks }];

  return (
    <div className="space-y-6">
      <div>
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h4 className="text-sm font-semibold">Question paper</h4>
          <span className={`text-xs ${paperTotal > rubric.fullMarks ? "text-rose" : "text-muted"}`}>
            Questions total {fmt(paperTotal)} of {fmt(rubric.fullMarks)}
          </span>
        </div>
        <p className="mt-0.5 text-xs text-muted">
          Tag each question with its CO and Bloom&apos;s level. With question-wise marks, the exam counts toward attainment CO by CO;
          totals alone are kept for results only.
        </p>
        {rubric.examItems.length > 0 && (
          <div className="overflow-x-auto"><table className="mt-3 w-full text-sm">
            <thead>
              <tr className="border-b border-line">
                <th className={thCls}>Question</th>
                <th className={thCls}>CO</th>
                <th className={thCls}>Bloom&apos;s level</th>
                <th className={`${thCls} text-right`}>Marks</th>
                <th className="w-8" />
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {rubric.examItems.map((it) => (
                <tr key={it.id}>
                  <td className={tdCls}>
                    <input
                      defaultValue={it.label}
                      aria-label="Question label"
                      onBlur={(e) =>
                        setItems(rubric.examItems.map((x) => (x.id === it.id ? { ...x, label: cleanText(e.target.value).slice(0, 40) || x.label } : x)))
                      }
                      className={`${smallInputCls} w-24`}
                    />
                  </td>
                  <td className={tdCls}>
                    <select
                      value={it.coId}
                      aria-label="CO"
                      onChange={(e) => setItems(rubric.examItems.map((x) => (x.id === it.id ? { ...x, coId: e.target.value } : x)))}
                      className={smallInputCls}
                    >
                      {cos.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.code}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td className={tdCls}>
                    <select
                      value={it.bloomLevel}
                      aria-label="Bloom's level"
                      onChange={(e) =>
                        setItems(rubric.examItems.map((x) => (x.id === it.id ? { ...x, bloomLevel: Number(e.target.value) as BloomLevel } : x)))
                      }
                      className={smallInputCls}
                    >
                      {BLOOMS.map((b) => (
                        <option key={b} value={b}>
                          BL{b} {BLOOM_LEVELS[b].name}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td className={`${tdCls} text-right`}>
                    <input
                      type="number"
                      min={0.5}
                      step={0.5}
                      defaultValue={it.marks}
                      aria-label="Marks"
                      disabled={locked}
                      onBlur={(e) => {
                        const n = Number(e.target.value);
                        if (!Number.isFinite(n) || n <= 0) {
                          e.target.value = String(it.marks);
                          return;
                        }
                        setItems(rubric.examItems.map((x) => (x.id === it.id ? { ...x, marks: n } : x)));
                      }}
                      className={`${smallInputCls} w-20 text-right`}
                    />
                  </td>
                  <td className="py-2 text-right">
                    <button
                      type="button"
                      disabled={locked}
                      className={dangerQuietBtn}
                      aria-label={`Remove ${it.label}`}
                      onClick={() => setItems(rubric.examItems.filter((x) => x.id !== it.id))}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table></div>
        )}
        <button type="button" onClick={addItem} disabled={locked || cos.length === 0} className={`${quietBtn} mt-2`}>
          <Plus className="h-3.5 w-3.5" /> Add question
        </button>
        {locked && <p className="mt-1 text-xs text-muted">Marks have been entered, so questions can be relabelled and retagged but not added or removed.</p>}
      </div>

      <div className="space-y-3">
        <h4 className="text-sm font-semibold">Marks</h4>
        <p className="text-xs text-muted">
          Download the template, fill it in Excel and upload it, or type marks below. Marks for {studentsWithMarks} of {students.length} students
          so far.
        </p>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            className={secondaryBtn}
            disabled={paperTotal > rubric.fullMarks}
            onClick={() => downloadText(`${course.code}-${rubric.name}-marks.csv`.replace(/[^\w.-]+/g, "_"), markTemplateCsv(rubric, students))}
          >
            <Download className="h-4 w-4" /> Download template
          </button>
          <label className={`${secondaryBtn} cursor-pointer`}>
            <Upload className="h-4 w-4" /> Upload filled sheet
            <input type="file" accept=".csv,text/csv" onChange={onFile} className="hidden" />
          </label>
        </div>
        {report && (
          <div role="status" className="rounded-lg bg-mist/60 p-3 text-sm">
            <p className="font-semibold">
              Marks accepted for {report.ok} student{report.ok === 1 ? "" : "s"}.
              {report.rejected.length > 0 && ` ${report.rejected.length} row${report.rejected.length === 1 ? " was" : "s were"} not accepted:`}
            </p>
            {report.rejected.length > 0 && (
              <ul className="mt-1 space-y-0.5 text-muted">
                {report.rejected.map((r, i) => (
                  <li key={i}>
                    {r.line > 0 ? `Row ${r.line}` : "File"}
                    {r.roll ? ` (${r.roll})` : ""}: {r.reason}
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
        {students.length > 0 && (
          <div className="max-h-[28rem] overflow-auto">
            <table className="w-full text-sm">
              <thead className="sticky top-0 bg-white dark:bg-dark-card">
                <tr className="border-b border-line">
                  <th className={thCls}>Student</th>
                  {cols.map((c) => (
                    <th key={c.id} className={`${thCls} text-right`}>
                      {c.label}
                      <span className="block font-normal">of {fmt(c.max)}</span>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {students.map((s) => (
                  <tr key={s.id}>
                    <td className={tdCls}>
                      {s.name}
                      <span className="block text-xs text-muted">{s.instituteRollNo}</span>
                    </td>
                    {cols.map((c) => {
                      const m = state.rubricMarks.find((x) => x.rubricId === rubric.id && x.studentId === s.id && x.itemId === c.id);
                      return (
                        <td key={c.id} className={`${tdCls} text-right`}>
                          <MarkCell
                            key={`${c.id}-${m?.marks ?? ""}`}
                            value={m?.marks ?? null}
                            max={c.max}
                            label={`${c.label} for ${s.name}`}
                            onCommit={(v) => onUpdateState(setMark(state, rubric.id, s.id, c.id, v))}
                          />
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Summary grid, export and publishing (RB-18, RB-20)
// ---------------------------------------------------------------------------
function Summary({
  course,
  state,
  tab,
  published,
  onUpdateState,
}: {
  course: Course;
  state: WorkspaceState;
  tab: RubricTab;
  published: boolean;
  onUpdateState: (next: WorkspaceState) => void;
}) {
  const { rubrics, rows } = summaryGrid(state, course, tab);
  if (rubrics.length === 0) return null;
  const settings = getSettings(state, course);

  function exportCsv() {
    const head = ["Institute roll no", "University roll no", "Name", ...rubrics.map((r) => `${r.name} (${fmt(r.fullMarks)})`), "Internal", "External", "Total"];
    const body = rows.map((r) => [
      r.student.instituteRollNo,
      r.student.universityRollNo,
      r.student.name,
      ...rubrics.map((x) => r.marks[x.id] ?? ""),
      r.internal,
      r.external,
      r.total,
    ]);
    downloadText(`${course.code}-${TAB_LABEL[tab]}-rubric-summary.csv`, toCsv([head, ...body]));
  }

  function togglePublish() {
    const tabsNow = published ? settings.publishedTabs.filter((t) => t !== tab) : [...settings.publishedTabs, tab];
    onUpdateState(putSettings(state, { ...settings, publishedTabs: tabsNow }));
  }

  return (
    <section aria-labelledby="rb-summary" className="space-y-3">
      <div className="flex flex-wrap items-end justify-between gap-3 border-b border-line pb-3">
        <div>
          <h2 id="rb-summary" className={sectionTitle}>
            Summary
          </h2>
          <p className="mt-0.5 text-sm text-muted">Every rubric&apos;s marks and the totals for each student.</p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <label className="inline-flex items-center gap-2 text-sm">
            <input type="checkbox" checked={published} onChange={togglePublish} className="h-4 w-4 accent-[var(--color-clay)]" />
            Students can see their totals
          </label>
          <button type="button" className={secondaryBtn} onClick={exportCsv}>
            <Download className="h-4 w-4" /> Export for Excel
          </button>
        </div>
      </div>
      {rows.length === 0 ? (
        <p className="text-sm text-muted">No students in this course yet.</p>
      ) : (
        <div className="max-h-[32rem] overflow-auto">
          <table className="w-full text-sm">
            <thead className="sticky top-0 bg-white dark:bg-dark-card">
              <tr className="border-b border-line">
                <th className={thCls}>Student</th>
                {rubrics.map((r) => (
                  <th key={r.id} className={`${thCls} text-right`}>
                    {r.name}
                    <span className="block font-normal">of {fmt(r.fullMarks)}</span>
                  </th>
                ))}
                <th className={`${thCls} text-right`}>Internal</th>
                <th className={`${thCls} text-right`}>External</th>
                <th className={`${thCls} text-right`}>Total</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {rows.map((r) => (
                <tr key={r.student.id}>
                  <td className={tdCls}>
                    {r.student.name}
                    <span className="block text-xs text-muted">{r.student.instituteRollNo}</span>
                  </td>
                  {rubrics.map((x) => (
                    <td key={x.id} className={`${tdCls} text-right tabular-nums`}>
                      {r.marks[x.id] === null || r.marks[x.id] === undefined ? <span className="text-muted">–</span> : fmt(r.marks[x.id]!)}
                    </td>
                  ))}
                  <td className={`${tdCls} text-right tabular-nums`}>{fmt(r.internal)}</td>
                  <td className={`${tdCls} text-right tabular-nums`}>{fmt(r.external)}</td>
                  <td className={`${tdCls} text-right font-semibold tabular-nums`}>{fmt(r.total)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
