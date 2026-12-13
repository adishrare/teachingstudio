"use client";

/**
 * Teacher side of selfie attendance.
 *  - Faces: approve or reject each student's registered face, allow a new phone, or remove the data.
 *  - Class: start a round for one attendance column, show the code (it changes every two seconds) on the
 *    classroom screen, and watch students arrive. Matches mark the student present in that column;
 *    uncertain ones wait for the teacher to accept or reject. Nobody is ever marked absent by a round.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { QRCodeSVG } from "qrcode.react";
import { Check, Maximize2, Minimize2, Play, ScanFace, Square, X } from "lucide-react";
import { useFullscreen } from "@/components/student/useFullscreen";
import {
  CAMPUS_ERRORS,
  campusAdd,
  campusList,
  campusRemove,
  faceReview,
  faceRoster,
  presentIds,
  roundActive,
  roundEnd,
  roundResults,
  roundStart,
  roundToken,
  selfieDecide,
  selfieUrl,
  type CampusInfo,
  type RosterRow,
  type RoundResults,
} from "@/lib/selfie";
import { createId, type Course, type WorkspaceState } from "@/lib/store";

const STATUS_TEXT: Record<RosterRow["status"], string> = {
  none: "Not registered",
  pending: "Waiting for approval",
  approved: "Approved",
  rejected: "Rejected",
};

/** The institute network: saved once from the campus Wi-Fi; selfie attendance is refused from anywhere else. */
function Networks({ onChange }: { onChange: (n: number) => void }) {
  const [info, setInfo] = useState<CampusInfo | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [label, setLabel] = useState("Institute Wi-Fi");
  const [range, setRange] = useState("");
  const load = useCallback(
    () =>
      campusList()
        .then((i) => {
          setInfo(i);
          onChange(i.networks.length);
        })
        .catch((e) => setError(e instanceof Error ? e.message : String(e))),
    [onChange],
  );
  useEffect(() => {
    void load();
  }, [load]);
  async function add(cidr: string | null) {
    setError(null);
    try {
      const r = await campusAdd(label, cidr);
      if (!r.ok) setError(CAMPUS_ERRORS[r.error ?? ""] ?? "Could not save.");
      else {
        setRange("");
        await load();
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }
  return (
    <section className="space-y-3 rounded-2xl border border-line p-4">
      <h2 className="text-sm font-black">Institute network</h2>
      <p className="text-xs text-muted">
        Students can register a face and mark attendance only from these networks, so mobile data and home connections are refused. Save the network while you are connected to the institute Wi-Fi.
        A web page cannot read the Wi-Fi name, so the check is on the public address of the connection. If your institute has several connections or its address changes, save each one.
      </p>
      {error && <p role="alert" className="rounded-xl bg-peach-tint px-3 py-2 text-xs text-rose">{error}</p>}
      {info && (
        <>
          <p className="text-xs">
            You are connecting from <span className="font-black">{info.myIp ?? "an unknown address"}</span>:{" "}
            <span className={info.onCampus ? "font-bold text-deep-sage" : "font-bold text-rose"}>{info.onCampus ? "this is a saved institute network" : "not a saved institute network"}</span>
          </p>
          {info.networks.length > 0 && (
            <ul className="divide-y divide-line text-sm">
              {info.networks.map((n) => (
                <li key={n.id} className="flex items-center gap-2 py-1.5">
                  <span className="flex-1">
                    <span className="font-bold">{n.label || "Network"}</span> <span className="text-xs text-muted">{n.cidr}</span>
                  </span>
                  <button type="button" onClick={() => campusRemove(n.id).then(load)} className="text-xs font-bold text-rose underline">
                    Remove
                  </button>
                </li>
              ))}
            </ul>
          )}
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <input value={label} onChange={(e) => setLabel(e.target.value)} aria-label="Name for this network" className="rounded-lg border border-line px-2 py-1.5" />
            <button type="button" onClick={() => add(null)} className="rounded-lg bg-slate px-3 py-1.5 font-bold text-white">
              Save the network I am on now
            </button>
            <input value={range} onChange={(e) => setRange(e.target.value)} placeholder="or a range, e.g. 203.0.113.0/24" aria-label="Address range" className="rounded-lg border border-line px-2 py-1.5" />
            <button type="button" disabled={!range.trim()} onClick={() => add(range.trim())} className="rounded-lg border border-line px-3 py-1.5 font-bold disabled:opacity-50">
              Save range
            </button>
          </div>
        </>
      )}
    </section>
  );
}

function Roster({ course }: { course: Course }) {
  const [rows, setRows] = useState<RosterRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => faceRoster(course.id).then(setRows).catch((e) => setError(e instanceof Error ? e.message : String(e))), [course.id]);
  useEffect(() => {
    void load();
  }, [load]);

  async function act(studentId: string, action: "approve" | "reject" | "reset_phone" | "remove") {
    if (action === "remove" && !window.confirm("Remove this student's registered face data?")) return;
    try {
      await faceReview(course.id, studentId, action);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  const sorted = useMemo(() => [...(rows ?? [])].sort((a, b) => Number(b.status === "pending") - Number(a.status === "pending") || a.rollNo.localeCompare(b.rollNo)), [rows]);
  return (
    <section className="space-y-3 rounded-2xl border border-line p-4">
      <h2 className="text-sm font-black">Registered faces</h2>
      <p className="text-xs text-muted">
        Check that each registration was made by the student themselves, in class, before you approve it. Only face numbers are kept, never pictures.
      </p>
      {error && <p role="alert" className="rounded-xl bg-peach-tint px-3 py-2 text-xs text-rose">{error}</p>}
      {rows === null && !error && <p className="text-xs text-muted">Loading…</p>}
      {rows && rows.length === 0 && <p className="text-xs text-muted">No students are enrolled in this course yet.</p>}
      {sorted.length > 0 && (
        <ul className="divide-y divide-line text-sm">
          {sorted.map((r) => (
            <li key={r.studentId} className="flex flex-wrap items-center gap-2 py-2">
              <span className="min-w-0 flex-1">
                <span className="font-bold">{r.name}</span> <span className="text-xs text-muted">{r.rollNo}</span>
                <span className={`ml-2 rounded-full px-2 py-0.5 text-[11px] font-bold ${r.status === "approved" ? "bg-sage-tint text-deep-sage" : r.status === "pending" ? "bg-sand" : r.status === "rejected" ? "bg-peach-tint text-rose" : "bg-mist text-muted"}`}>
                  {r.linked || r.status !== "none" ? STATUS_TEXT[r.status] : "Has not signed in yet"}
                </span>
                {r.phoneReset && <span className="ml-2 text-[11px] text-muted">new phone allowed</span>}
              </span>
              {r.status === "pending" && (
                <>
                  <button type="button" onClick={() => act(r.studentId, "approve")} className="inline-flex items-center gap-1 rounded-lg bg-slate px-3 py-1 text-xs font-bold text-white">
                    <Check className="h-3 w-3" aria-hidden /> Approve
                  </button>
                  <button type="button" onClick={() => act(r.studentId, "reject")} className="inline-flex items-center gap-1 rounded-lg border border-line px-3 py-1 text-xs font-bold">
                    <X className="h-3 w-3" aria-hidden /> Reject
                  </button>
                </>
              )}
              {r.status === "approved" && (
                <button type="button" onClick={() => act(r.studentId, "reset_phone")} className="rounded-lg border border-line px-3 py-1 text-xs font-bold">
                  Allow a new phone
                </button>
              )}
              {r.status !== "none" && (
                <button type="button" onClick={() => act(r.studentId, "remove")} className="rounded-lg px-2 py-1 text-xs font-bold text-rose underline">
                  Remove
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** The code on the classroom screen: asks for a fresh one just as the last runs out. */
function Projector({ round, count, onClose }: { round: string; count: number; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const { full, toggle } = useFullscreen(ref);
  const [url, setUrl] = useState<string | null>(null);
  const [closed, setClosed] = useState(false);

  useEffect(() => {
    let stop = false;
    let timer: number | undefined;
    const tick = async () => {
      try {
        const t = await roundToken(round);
        if (stop) return;
        if (t.closed || !t.token) return setClosed(true);
        setUrl(selfieUrl(window.location.origin, round, t.token));
        timer = window.setTimeout(tick, Math.max(150, (t.expiresInMs ?? 2000) + 40));
      } catch {
        timer = window.setTimeout(tick, 1000);
      }
    };
    void tick();
    return () => {
      stop = true;
      window.clearTimeout(timer);
    };
  }, [round]);

  return (
    <div ref={ref} className={`flex flex-col items-center gap-4 rounded-2xl bg-white p-6 text-ink ${full ? "min-h-screen justify-center" : "border border-line"}`}>
      <p className="text-center text-lg font-black">Open Wingfold Edu on your phone and scan this code, then take the selfie check</p>
      {closed ? (
        <p className="rounded-xl bg-sand px-4 py-3 text-sm font-bold">This round has ended.</p>
      ) : url ? (
        <QRCodeSVG value={url} size={full ? 460 : 280} level="L" marginSize={2} aria-label="Attendance code" />
      ) : (
        <p className="text-sm text-muted">Getting the code…</p>
      )}
      <p className="text-sm font-bold">{count} marked present so far</p>
      <p className="text-xs text-muted">The code changes every two seconds, so it cannot be passed on.</p>
      <div className="flex gap-2">
        <button type="button" onClick={toggle} className="inline-flex items-center gap-1 rounded-lg border border-line px-3 py-1.5 text-xs font-bold">
          {full ? <Minimize2 className="h-3 w-3" aria-hidden /> : <Maximize2 className="h-3 w-3" aria-hidden />} {full ? "Exit full screen" : "Full screen"}
        </button>
        <button type="button" onClick={onClose} className="rounded-lg border border-line px-3 py-1.5 text-xs font-bold">
          Hide code
        </button>
      </div>
    </div>
  );
}

export function SelfieAttendancePanel({ course, state, onUpdateState }: { course: Course; state: WorkspaceState; onUpdateState: (next: WorkspaceState) => void }) {
  const sessions = useMemo(
    () => state.attendanceSessions.filter((s) => s.courseId === course.id).sort((a, b) => `${b.sessionDate} ${b.sessionTime}`.localeCompare(`${a.sessionDate} ${a.sessionTime}`)),
    [state.attendanceSessions, course.id],
  );
  const [sessionId, setSessionId] = useState<string>("");
  const [round, setRound] = useState<string | null>(null);
  const [results, setResults] = useState<RoundResults | null>(null);
  const [showCode, setShowCode] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [networks, setNetworks] = useState<number | null>(null);
  const stateRef = useRef(state);
  stateRef.current = state;
  const sessionRef = useRef(sessionId);
  sessionRef.current = sessionId;

  const key = `ts_selfie_round_${course.id}`;
  useEffect(() => {
    roundActive(course.id)
      .then((r) => {
        if (r.id) {
          setRound(r.id);
          try {
            const saved = window.sessionStorage.getItem(`${key}_${r.id}`);
            if (saved) setSessionId(saved);
          } catch {
            /* the choice is simply asked for again */
          }
        }
      })
      .catch(() => undefined);
  }, [course.id, key]);
  useEffect(() => {
    if (!sessionId && sessions[0]) setSessionId(sessions[0].id);
  }, [sessions, sessionId]);

  /** Mark matched and accepted students present in the chosen column; never un-mark anyone. */
  const apply = useCallback(
    (r: RoundResults) => {
      const sid = sessionRef.current;
      if (!sid) return;
      const present = presentIds(r);
      const cur = stateRef.current;
      const need = [...present].filter((id) => !cur.attendanceEntries.some((e) => e.sessionId === sid && e.studentId === id && e.present));
      if (need.length === 0) return;
      const nextEntries = cur.attendanceEntries.map((e) => (e.sessionId === sid && need.includes(e.studentId) ? { ...e, present: true } : e));
      for (const id of need) {
        if (!nextEntries.some((e) => e.sessionId === sid && e.studentId === id)) {
          nextEntries.push({ id: createId(), sessionId: sid, studentId: id, present: true, remark: "", remarkVisibleToStudent: false, remarkSource: "user" });
        }
      }
      onUpdateState({ ...cur, attendanceEntries: nextEntries });
    },
    [onUpdateState],
  );

  useEffect(() => {
    if (!round) return;
    let stop = false;
    const poll = async () => {
      try {
        const r = await roundResults(round);
        if (stop) return;
        setResults(r);
        apply(r);
        if (r.closed) setRound(null);
      } catch (e) {
        if (!stop) setError(e instanceof Error ? e.message : String(e));
      }
    };
    void poll();
    const t = window.setInterval(poll, 2500);
    return () => {
      stop = true;
      window.clearInterval(t);
    };
  }, [round, apply]);

  async function start() {
    setError(null);
    const s = sessions.find((x) => x.id === sessionId);
    if (!s) return setError("Add an attendance column first (on the Attendance tab), then choose it here.");
    try {
      const r = await roundStart(course.id, `${s.sessionDate} ${s.sessionTime}`);
      if (!r.id) return setError(r.error === "network_not_set" ? "Save the institute network first (below), from the institute Wi-Fi." : "Could not start.");
      try {
        window.sessionStorage.setItem(`${key}_${r.id}`, sessionId);
      } catch {
        /* optional */
      }
      setRound(r.id);
      setShowCode(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  async function end() {
    if (!round) return;
    try {
      await roundEnd(round);
      const last = await roundResults(round).catch(() => null);
      if (last) apply(last);
      setRound(null);
      setShowCode(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  async function decide(id: string, accept: boolean) {
    try {
      await selfieDecide(id, accept);
      if (round) {
        const r = await roundResults(round);
        setResults(r);
        apply(r);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  const present = results ? presentIds(results).size : 0;
  const uncertain = results?.checkins.filter((c) => c.status === "uncertain") ?? [];
  return (
    <div className="space-y-4">
      <section className="space-y-3 rounded-2xl border border-line p-4">
        <h2 className="flex items-center gap-2 text-sm font-black">
          <ScanFace className="h-4 w-4" aria-hidden /> Take attendance with selfies
        </h2>
        <p className="text-xs text-muted">
          Students scan the code on your screen with their own phone, then blink and turn their head. Matching students are marked present in the column you choose. You can still change any mark by hand.
        </p>
        {error && <p role="alert" className="rounded-xl bg-peach-tint px-3 py-2 text-xs text-rose">{error}</p>}
        <div className="flex flex-wrap items-center gap-2">
          <label className="text-xs font-bold" htmlFor="selfie-column">Attendance column</label>
          <select id="selfie-column" value={sessionId} onChange={(e) => setSessionId(e.target.value)} disabled={!!round} className="rounded-lg border border-line bg-white px-2 py-1.5 text-xs dark:bg-dark-card">
            {sessions.length === 0 && <option value="">No attendance columns yet</option>}
            {sessions.map((s) => (
              <option key={s.id} value={s.id}>
                {new Date(s.sessionDate).toLocaleDateString()} {s.sessionTime}
                {s.labGroupLabel ? ` · ${s.labGroupLabel}` : ""}
              </option>
            ))}
          </select>
          {!round ? (
            <button type="button" onClick={start} disabled={!sessionId || networks === 0} className="inline-flex items-center gap-1 rounded-lg bg-slate px-3 py-1.5 text-xs font-bold text-white disabled:opacity-50">
              <Play className="h-3 w-3" aria-hidden /> Start
            </button>
          ) : (
            <>
              <button type="button" onClick={() => setShowCode((v) => !v)} className="rounded-lg border border-line px-3 py-1.5 text-xs font-bold">
                {showCode ? "Hide code" : "Show code"}
              </button>
              <button type="button" onClick={end} className="inline-flex items-center gap-1 rounded-lg border border-line px-3 py-1.5 text-xs font-bold">
                <Square className="h-3 w-3" aria-hidden /> End round
              </button>
            </>
          )}
        </div>
        {round && showCode && <Projector round={round} count={present} onClose={() => setShowCode(false)} />}
        {round && results && (
          <div className="space-y-2 text-sm">
            <p className="font-bold">
              {present} present · {results.approved} of {results.enrolled} registered students approved
            </p>
            {uncertain.length > 0 && (
              <ul className="divide-y divide-line rounded-xl border border-line">
                {uncertain.map((c) => (
                  <li key={c.id} className="flex flex-wrap items-center gap-2 px-3 py-2">
                    <span className="min-w-0 flex-1">
                      <span className="font-bold">{c.name}</span> <span className="text-xs text-muted">{c.rollNo} · face close but not certain</span>
                    </span>
                    <button type="button" onClick={() => decide(c.id, true)} className="rounded-lg bg-slate px-3 py-1 text-xs font-bold text-white">Accept</button>
                    <button type="button" onClick={() => decide(c.id, false)} className="rounded-lg border border-line px-3 py-1 text-xs font-bold">Reject</button>
                  </li>
                ))}
              </ul>
            )}
            {results.checkins.some((c) => c.status === "no_match") && (
              <p className="text-xs text-muted">{results.checkins.filter((c) => c.status === "no_match").length} face did not match; those students can try again.</p>
            )}
          </div>
        )}
      </section>
      <Networks onChange={setNetworks} />
      <Roster course={course} />
    </div>
  );
}
