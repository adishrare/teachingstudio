"use client";

/**
 * Laboratory groups of a course (LG-2 to LG-6). They are made here, in Attendance → Settings, and
 * every other place that needs them (Lab Attendance, Continuous Assessment) reads the same groups.
 */
import { useState } from "react";
import { AlertTriangle, CheckCircle2, Plus, Users } from "lucide-react";
import { matchStudentsByRollList, matchStudentsByRollRange } from "@/lib/continuous-assessment";
import { addLabGroup, courseLabGroups } from "@/lib/lab-groups";
import { cleanText, createId, type Course, type StudentGroup, type WorkspaceState } from "@/lib/store";

export function LabGroupsManager({
  course,
  state,
  onUpdateState,
  selectedId,
  onSelect,
  readOnly = false,
}: {
  course: Course;
  state: WorkspaceState;
  onUpdateState: (next: WorkspaceState) => void;
  /** When given, a group's card can be chosen (Continuous Assessment). */
  selectedId?: string;
  onSelect?: (id: string) => void;
  /** Only show and choose groups: they are made in Attendance → Settings. */
  readOnly?: boolean;
}) {
  const [show, setShow] = useState(false);
  const [name, setName] = useState("Batch A");
  const [day, setDay] = useState("Fri");
  const [time, setTime] = useState("14:00");
  const [room, setRoom] = useState("Lab-2");
  const [method, setMethod] = useState<"checkbox" | "range" | "list">("checkbox");
  const [picked, setPicked] = useState<string[]>([]);
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [list, setList] = useState("");
  const [banner, setBanner] = useState<{ type: "ok" | "err"; text: string } | null>(null);
  const [toRemove, setToRemove] = useState<string | null>(null);

  const students = state.students.filter((s) => s.courseId === course.id);
  const groups = courseLabGroups(state, course.id);
  const groupOf = (studentId: string) => groups.find((g) => g.studentIds.includes(studentId));

  function create(e: React.FormEvent) {
    e.preventDefault();
    setBanner(null);
    const label = cleanText(name);
    if (!label) return setBanner({ type: "err", text: "Give the group a name." });
    if (groups.some((g) => g.name.toLowerCase() === label.toLowerCase())) return setBanner({ type: "err", text: `A group named “${label}” already exists.` });
    let ids = [...picked];
    if (method === "range") ids = matchStudentsByRollRange(students, from, to, "institute").map((s) => s.id);
    else if (method === "list") {
      const res = matchStudentsByRollList(students, list, "institute");
      if (res.notFound.length) return setBanner({ type: "err", text: `Roll numbers not found: ${res.notFound.join(", ")}` });
      ids = res.matched.map((s) => s.id);
    }
    if (!ids.length) return setBanner({ type: "err", text: "Choose at least one student." });
    const g: StudentGroup = { id: createId(), courseId: course.id, name: label, kind: "lab", studentIds: ids, labDay: day, labTime: time, room: cleanText(room), archived: false };
    const moved = ids.filter((id) => groupOf(id));
    onUpdateState(addLabGroup(state, g));
    onSelect?.(g.id);
    setShow(false);
    setPicked([]);
    setBanner({ type: "ok", text: `Created “${g.name}” with ${ids.length} student${ids.length === 1 ? "" : "s"}.${moved.length ? ` ${moved.length} moved from another group (a student belongs to one group).` : ""}` });
  }

  function remove(id: string) {
    onUpdateState({ ...state, studentGroups: state.studentGroups.map((g) => (g.id === id ? { ...g, archived: true } : g)) });
    setToRemove(null);
    setBanner({ type: "ok", text: "The group was removed. Attendance already recorded for it is kept." });
  }

  const field = "rounded-lg border border-mist px-3 py-1.5 text-xs dark:border-dark-bg dark:bg-dark-bg";
  return (
    <div className="rounded-xl border border-mist bg-mist/40 p-4 dark:border-dark-bg dark:bg-dark-bg space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-bold flex items-center gap-2">
          <Users className="h-4 w-4 text-slate" /> Laboratory Groups
        </h2>
        {!readOnly && (
          <button type="button" onClick={() => setShow((v) => !v)} className="inline-flex items-center gap-1 rounded-lg bg-slate px-3 py-1.5 text-xs font-bold text-white">
            <Plus className="h-3.5 w-3.5" /> Add Group
          </button>
        )}
      </div>

      {banner && (
        <p role="status" className={`flex items-center gap-2 rounded-lg px-3 py-2 text-xs font-bold ${banner.type === "ok" ? "bg-sage-tint text-deep-sage" : "bg-peach-tint text-rose"}`}>
          {banner.type === "ok" ? <CheckCircle2 className="h-4 w-4" /> : <AlertTriangle className="h-4 w-4" />} {banner.text}
        </p>
      )}

      {show && !readOnly && (
        <form onSubmit={create} className="rounded-xl bg-white p-4 dark:bg-dark-card space-y-3">
          <div className="grid gap-2 sm:grid-cols-4">
            <input type="text" required aria-label="Group name" placeholder="Group Name (e.g. Batch A)" value={name} onChange={(e) => setName(e.target.value)} className={field} />
            <input type="text" aria-label="Lab day" placeholder="Day (e.g. Fri)" value={day} onChange={(e) => setDay(e.target.value)} className={field} />
            <input type="time" aria-label="Lab time" value={time} onChange={(e) => setTime(e.target.value)} className={field} />
            <input type="text" aria-label="Room" placeholder="Room" value={room} onChange={(e) => setRoom(e.target.value)} className={field} />
          </div>
          <div className="flex flex-wrap gap-2 text-xs font-bold">
            {(["checkbox", "range", "list"] as const).map((m) => (
              <button key={m} type="button" onClick={() => setMethod(m)} className={`rounded-lg px-3 py-1 ${method === m ? "bg-slate text-white" : "bg-mist text-muted dark:bg-dark-bg"}`}>
                {m === "checkbox" ? "Select Roll Numbers" : m === "range" ? "Roll-Number Range" : "Paste Roll List"}
              </button>
            ))}
          </div>
          {method === "checkbox" && (
            <div className="max-h-36 overflow-y-auto grid gap-1.5 sm:grid-cols-2">
              {students.map((st) => (
                <label key={st.id} className="flex items-center gap-2 text-xs">
                  <input type="checkbox" checked={picked.includes(st.id)} onChange={(e) => setPicked((p) => (e.target.checked ? [...p, st.id] : p.filter((id) => id !== st.id)))} />
                  <span>
                    {st.instituteRollNo} — {st.name}
                    {groupOf(st.id) && <em className="ml-1 text-muted">({groupOf(st.id)!.name})</em>}
                  </span>
                </label>
              ))}
            </div>
          )}
          {method === "range" && (
            <div className="grid grid-cols-2 gap-2">
              <input type="text" aria-label="Start Institute Roll" placeholder="Start Institute Roll" value={from} onChange={(e) => setFrom(e.target.value)} className={field} />
              <input type="text" aria-label="End Institute Roll" placeholder="End Institute Roll" value={to} onChange={(e) => setTo(e.target.value)} className={field} />
            </div>
          )}
          {method === "list" && (
            <textarea rows={2} aria-label="Roll list" placeholder="Paste roll numbers separated by commas, spaces, or newlines..." value={list} onChange={(e) => setList(e.target.value)} className="w-full rounded-lg border border-mist p-2 text-xs dark:border-dark-bg dark:bg-dark-bg" />
          )}
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setShow(false)} className="rounded-lg px-3 py-1.5 text-xs font-bold text-muted">
              Cancel
            </button>
            <button type="submit" className="rounded-lg bg-sage px-4 py-1.5 text-xs font-bold text-white">
              Save Group
            </button>
          </div>
        </form>
      )}

      {groups.length === 0 ? (
        <p className="text-xs text-muted">{readOnly ? "No lab groups yet. Make them in Attendance → Settings." : "No lab groups yet. Click Add Group."}</p>
      ) : (
        <ul className="flex flex-wrap gap-2">
          {groups.map((g) => {
            const inner = (
              <>
                <span className="block font-bold text-ink dark:text-dark-text">{g.name}</span>
                <span className="text-[11px]">
                  {g.studentIds.length} students · {g.labDay} {g.labTime}
                  {g.room ? ` · ${g.room}` : ""}
                </span>
              </>
            );
            const cls = `rounded-xl border px-3 py-2 text-left text-xs ${selectedId === g.id ? "border-slate bg-sky-tint font-bold text-ink" : "border-mist bg-white text-muted dark:border-dark-card dark:bg-dark-card"}`;
            return (
              <li key={g.id} className="flex items-start gap-1">
                {onSelect ? (
                  <button type="button" onClick={() => onSelect(selectedId === g.id ? "" : g.id)} className={cls}>
                    {inner}
                  </button>
                ) : (
                  <div className={cls}>{inner}</div>
                )}
                {!readOnly &&
                  (toRemove === g.id ? (
                    <span className="flex flex-col gap-1 text-[11px] font-bold">
                      <button type="button" onClick={() => remove(g.id)} className="text-rose underline">
                        Remove {g.name}
                      </button>
                      <button type="button" onClick={() => setToRemove(null)} className="text-muted underline">
                        Keep
                      </button>
                    </span>
                  ) : (
                    <button type="button" onClick={() => setToRemove(g.id)} aria-label={`Remove group ${g.name}`} className="px-1 text-[11px] font-bold text-muted hover:text-rose">
                      ×
                    </button>
                  ))}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
