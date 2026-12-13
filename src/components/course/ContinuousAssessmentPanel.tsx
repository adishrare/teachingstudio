"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { QRCodeSVG } from "qrcode.react";
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  ExternalLink,
  Maximize2,
  Minimize2,
  MonitorPlay,
  Pause,
  Pencil,
  Trash2,
  Play,
  Plus,
  SkipForward,
  StopCircle,
  Users,
} from "lucide-react";
import {
  computeQrTimeSlot,
  computeSessionAnalytics,
  generateCaQrToken,
  matchStudentsByRollList,
  matchStudentsByRollRange,
  caEditLevel,
  correctShare,
  optionShares,
  deleteCode,
  projectorTick,
  remainingMs,
  revealSecondsLeft,
  REVEAL_MS,
  removeCaSession,
  shuffleQuestionOptions,
} from "@/lib/continuous-assessment";
import { ConfirmDeleteDialog } from "@/components/ConfirmDeleteDialog";
import { CaQuestionReview } from "./ca/CaQuestionReview";
import { CaSetupForm } from "./ca/CaSetupForm";
import { sanitizeCsvCell } from "@/lib/sanitize";
import {
  cleanText,
  createId,
  type CAParticipant,
  type CASession,
  type Course,
  type QuestionItem,
  type StudentGroup,
  type WorkspaceState,
} from "@/lib/store";
import { getSupabaseClient, isSupabaseConfigured } from "@/lib/supabase";
import { caParticipants as caParticipantSpec, caResponses as caResponseSpec } from "@/lib/sync/mappers";

// Local development only (no Supabase): tokens are signed in the browser with a placeholder key.
// With Supabase, the projector asks the database for the token (ca_current_token) and the real
// secret never leaves the server (SEC-20).
const LOCAL_DEV_QR_SECRET = "local-development-only";
const LIVE_STATES = new Set(["lecture_running", "waiting_room", "question_open", "question_closed", "paused"]);

export function ContinuousAssessmentPanel({
  course,
  state,
  onUpdateState,
  onRemoteUpdate,
  onApply,
}: {
  course: Course;
  state: WorkspaceState;
  onUpdateState: (next: WorkspaceState) => void;
  /** Applies live participants/answers fetched from the server without saving them back */
  onRemoteUpdate?: (update: (prev: WorkspaceState) => WorkspaceState) => void;
  /** Saves a change computed from the latest workspace (for results that arrive later, such as AI questions). */
  onApply?: (fn: (prev: WorkspaceState) => WorkspaceState) => void;
}) {
  const showTheory = course.courseType === "theory" || course.courseType === "integrated";
  const showLab = course.courseType === "sessional" || course.courseType === "integrated";

  const [modeTab, setModeTab] = useState<"theory" | "lab">(showTheory ? "theory" : "lab");
  const [selectedGroupId, setSelectedGroupId] = useState<string>("");
  const [viewMode, setViewMode] = useState<"list" | "create" | "edit" | "review" | "projector" | "report">("list");
  const [activeSessionId, setActiveSessionId] = useState<string>("");
  const [banner, setBanner] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  // Edit and delete (an assessment can be edited; deleting needs the typed code, as for courses)
  const [editingSessionId, setEditingSessionId] = useState("");
  const [deleting, setDeleting] = useState<{ session: CASession; code: string } | null>(null);

  // Laboratory group form (LG-3, LG-4)
  const [showGroupForm, setShowGroupForm] = useState(false);
  const [grpName, setGrpName] = useState("Batch A");
  const [grpDay, setGrpDay] = useState("Fri");
  const [grpTime, setGrpTime] = useState("14:00");
  const [grpRoom, setGrpRoom] = useState("Lab-2");
  const [grpMethod, setGrpMethod] = useState<"checkbox" | "range" | "list">("checkbox");
  const [grpSelectedIds, setGrpSelectedIds] = useState<string[]>([]);
  const [rangeStart, setRangeStart] = useState("");
  const [rangeEnd, setRangeEnd] = useState("");
  const [rollListText, setRollListText] = useState("");

  // Live projector timer & rotating QR token (CA-25, CA-28)
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [rotatingToken, setRotatingToken] = useState("");

  const courseStudents = state.students.filter((s) => s.courseId === course.id);
  const courseTopics = state.topics.filter((t) => t.courseId === course.id);
  const courseCos = state.courseOutcomes.filter((c) => c.courseId === course.id);
  const courseGroups = state.studentGroups.filter((g) => g.courseId === course.id && !g.archived);

  const sessions = state.caSessions.filter(
    (s) =>
      s.courseId === course.id &&
      s.mode === modeTab &&
      (modeTab === "theory" || !selectedGroupId || s.groupId === selectedGroupId)
  );
  const activeSession = state.caSessions.find((s) => s.id === activeSessionId);
  const activeQuestions = useMemo(
    () =>
      activeSession
        ? activeSession.questionIds
            .map((id) => state.questions.find((q) => q.id === id))
            .filter((q): q is QuestionItem => Boolean(q))
        : [],
    [activeSession, state.questions]
  );

  // Tick while the projector is open (4 times a second, so time-up is acted on promptly)
  useEffect(() => {
    if (viewMode !== "projector" || !activeSession) return;
    const timer = setInterval(() => setNowMs(Date.now()), 250);
    return () => clearInterval(timer);
  }, [viewMode, activeSession]);

  // Projector settings (CA-26): move on by itself; show the answer for 2 s first. Remembered on this computer.
  const [autoNext, setAutoNext] = useState(true);
  const [revealOn, setRevealOn] = useState(true);
  useEffect(() => {
    try {
      setAutoNext(localStorage.getItem("ts_ca_auto_next") !== "0");
      setRevealOn(localStorage.getItem("ts_ca_reveal") !== "0");
    } catch {
      /* storage unavailable */
    }
  }, []);
  const saveSetting = (key: string, on: boolean) => {
    try {
      localStorage.setItem(key, on ? "1" : "0");
    } catch {
      /* storage unavailable */
    }
  };

  // Full screen for the projector (UI-7)
  const [isFullScreen, setIsFullScreen] = useState(false);
  useEffect(() => {
    const onChange = () => setIsFullScreen(Boolean(document.fullscreenElement));
    document.addEventListener("fullscreenchange", onChange);
    return () => document.removeEventListener("fullscreenchange", onChange);
  }, []);
  function enterFullScreen() {
    const el = document.documentElement;
    if (!document.fullscreenElement && typeof el.requestFullscreen === "function") el.requestFullscreen().catch(() => undefined);
  }
  function exitFullScreen() {
    if (document.fullscreenElement && typeof document.exitFullscreen === "function") document.exitFullscreen().catch(() => undefined);
  }

  // When the current question closed (for the 5-second answer reveal), and time left when paused.
  const closedAt = useRef<{ key: string; at: number } | null>(null);
  const lastAction = useRef("");
  const pausedLeft = useRef<Record<string, number>>({});

  // CA-26: when the countdown ends the question closes, the answer shows for 2 s, then the next question
  // opens by itself; after the last one the session finishes and the report opens.
  useEffect(() => {
    if (viewMode !== "projector" || !activeSession) return;
    const sess = activeSession;
    const key = `${sess.id}:${sess.currentQuestionIndex}`;
    if (sess.state === "question_closed" && closedAt.current?.key !== key) closedAt.current = { key, at: nowMs };
    const action = projectorTick(
      sess,
      activeQuestions.length,
      nowMs,
      { autoNext, revealMs: revealOn ? REVEAL_MS : 0 },
      closedAt.current?.key === key ? closedAt.current.at : undefined
    );
    if (action.type === "none") return;
    const actionKey = `${key}:${sess.state}:${action.type}`;
    if (lastAction.current === actionKey) return; // already done; waiting for the state to update
    lastAction.current = actionKey;
    if (action.type === "close") {
      closedAt.current = { key, at: nowMs };
      updateSessionState(sess.id, { state: "question_closed" });
    } else if (action.type === "open") openQuestion(sess, action.index);
    else finishSession(sess);
  }, [nowMs, viewMode, activeSession?.id, activeSession?.state, activeSession?.currentQuestionIndex, autoNext, revealOn]);

  // Rotate signed QR token every qrRotationSec (CA-25, SEC-20)
  useEffect(() => {
    if (viewMode !== "projector" || !activeSession) return;
    if (isSupabaseConfigured) return; // handled by the server-token effect below
    const slot = computeQrTimeSlot(nowMs, activeSession.qrRotationSec);
    generateCaQrToken(LOCAL_DEV_QR_SECRET, activeSession.id, activeSession.currentQuestionIndex, slot).then(
      setRotatingToken
    );
  }, [viewMode, activeSession, nowMs]);

  // Server-signed QR token (SEC-20): refreshed shortly before each rotation.
  const activeId = activeSession?.id;
  const activeQIndex = activeSession?.currentQuestionIndex;
  const activeLive = activeSession ? LIVE_STATES.has(activeSession.state) : false;
  useEffect(() => {
    if (!isSupabaseConfigured || viewMode !== "projector" || !activeId || !activeLive) return;
    const supabase = getSupabaseClient()!;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout>;
    async function fetchToken() {
      const { data, error } = await supabase.rpc("ca_current_token", { p_session: activeId });
      if (cancelled) return;
      if (!error && data) {
        const t = data as { token: string; expiresInMs: number };
        setRotatingToken(t.token);
        timer = setTimeout(fetchToken, Math.max(1000, Math.min(t.expiresInMs + 200, 15000)));
      } else {
        timer = setTimeout(fetchToken, 3000);
      }
    }
    void fetchToken();
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [viewMode, activeId, activeQIndex, activeLive]);

  // Live participants and answers from students' phones (Realtime + polling fallback, FL-4).
  const remoteRef = useRef(onRemoteUpdate);
  remoteRef.current = onRemoteUpdate;
  const hasRemote = Boolean(onRemoteUpdate);
  useEffect(() => {
    if (!isSupabaseConfigured || !hasRemote || !activeId || !activeLive) return;
    const supabase = getSupabaseClient()!;
    const sessionId = activeId;
    async function pull() {
      const [parts, resps] = await Promise.all([
        supabase.from("ca_participants").select("*").eq("session_id", sessionId),
        supabase.from("ca_responses").select("*").eq("session_id", sessionId),
      ]);
      if (parts.error || resps.error) return;
      const participants = (parts.data ?? []).map((r) => caParticipantSpec.fromRow(r));
      const responses = (resps.data ?? []).map((r) => caResponseSpec.fromRow(r));
      remoteRef.current?.((prev) => ({
        ...prev,
        caParticipants: [...prev.caParticipants.filter((p) => p.sessionId !== sessionId), ...participants],
        caResponses: [...prev.caResponses.filter((r) => r.sessionId !== sessionId), ...responses],
      }));
    }
    const channel = supabase
      .channel(`ca-teacher-${sessionId}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "ca_responses", filter: `session_id=eq.${sessionId}` }, () => void pull())
      .on("postgres_changes", { event: "*", schema: "public", table: "ca_participants", filter: `session_id=eq.${sessionId}` }, () => void pull())
      .subscribe();
    void pull();
    const poll = setInterval(() => void pull(), 3000);
    return () => {
      clearInterval(poll);
      void supabase.removeChannel(channel);
    };
  }, [activeId, activeLive, hasRemote]);

  function handleCreateGroup(e: React.FormEvent) {
    e.preventDefault();
    setBanner(null);
    let ids = [...grpSelectedIds];
    if (grpMethod === "range") {
      ids = matchStudentsByRollRange(courseStudents, rangeStart, rangeEnd, "institute").map((s) => s.id);
    } else if (grpMethod === "list") {
      const res = matchStudentsByRollList(courseStudents, rollListText, "institute");
      if (res.notFound.length > 0) {
        setBanner({ type: "err", text: `Roll numbers not found: ${res.notFound.join(", ")}` });
        return;
      }
      ids = res.matched.map((s) => s.id);
    }

    const newGroup: StudentGroup = {
      id: createId(),
      courseId: course.id,
      name: cleanText(grpName),
      kind: "lab",
      studentIds: ids,
      labDay: grpDay,
      labTime: grpTime,
      room: cleanText(grpRoom),
      archived: false,
    };

    // LG-5: Student belongs to only one lab group -> remove from other groups if moved
    const updatedGroups = state.studentGroups.map((g) =>
      g.courseId === course.id
        ? { ...g, studentIds: g.studentIds.filter((id) => !ids.includes(id)) }
        : g
    );

    onUpdateState({
      ...state,
      studentGroups: [...updatedGroups, newGroup],
    });
    setSelectedGroupId(newGroup.id);
    setShowGroupForm(false);
    setGrpSelectedIds([]);
    setBanner({ type: "ok", text: `Created lab group "${newGroup.name}" with ${ids.length} student(s).` });
  }

  function handleApproveSession(sess: CASession) {
    if (sess.questionIds.length === 0) {
      setBanner({ type: "err", text: "Add at least one question before approving." });
      return;
    }
    // CA-14: Shuffle options once on approval
    const qSet = new Set(sess.questionIds);
    const updatedQuestions = state.questions.map((q) =>
      qSet.has(q.id) ? shuffleQuestionOptions(q) : q
    );
    onUpdateState({
      ...state,
      questions: updatedQuestions,
      caSessions: state.caSessions.map((s) => (s.id === sess.id ? { ...s, state: "approved" } : s)),
    });
    setBanner({ type: "ok", text: "Assessment approved and options shuffled (CA-14). Ready to start." });
  }

  function updateSessionState(sessId: string, patch: Partial<CASession>) {
    onUpdateState({
      ...state,
      caSessions: state.caSessions.map((s) => (s.id === sessId ? { ...s, ...patch } : s)),
    });
  }

  /** Open the projector in full screen (called from the click, as browsers require). */
  function openProjector(sess: CASession) {
    enterFullScreen();
    setActiveSessionId(sess.id);
    // The code changes every 2 s so a photo or screenshot cannot be passed on. Older assessments were saved with 10 s.
    if (sess.state === "approved") updateSessionState(sess.id, { state: "waiting_room", currentQuestionIndex: 0, qrRotationSec: sess.qrRotationSec === 10 ? 2 : sess.qrRotationSec });
    setViewMode("projector");
  }

  function openQuestion(sess: CASession, index: number) {
    const q = activeQuestions[index];
    setNowMs(Date.now()); // the countdown starts from the full time, not from the last tick
    updateSessionState(sess.id, {
      state: "question_open",
      currentQuestionIndex: index,
      questionEndsAtMs: Date.now() + (q?.timeSec ?? sess.defaultTimeSec) * 1000,
    });
  }

  function finishSession(sess: CASession) {
    exitFullScreen();
    completeSessionAndSync(sess);
  }

  function completeSessionAndSync(sess: CASession) {
    // CA-43: Mark assessed topics in Lesson Plan as assessmentGiven = true
    const assessedTopicSet = new Set(sess.topicIds);
    const updatedTopics = state.topics.map((t) =>
      assessedTopicSet.has(t.id) ? { ...t, assessmentGiven: true } : t
    );

    // CA-51: If autoAttendance is on, mark participating students present for that date
    let updatedAttSessions = state.attendanceSessions;
    let updatedAttEntries = state.attendanceEntries;
    if (sess.autoAttendance) {
      const partIds = new Set(
        state.caParticipants.filter((p) => p.sessionId === sess.id).map((p) => p.studentId)
      );
      if (partIds.size > 0) {
        const attSessId = createId();
        updatedAttSessions = [
          ...updatedAttSessions,
          {
            id: attSessId,
            courseId: course.id,
            sessionDate: sess.date,
            sessionTime: new Date().toTimeString().slice(0, 5),
          },
        ];
        updatedAttEntries = [
          ...updatedAttEntries,
          ...courseStudents.map((st) => ({
            id: createId(),
            sessionId: attSessId,
            studentId: st.id,
            present: partIds.has(st.id),
            remark: "",
            remarkVisibleToStudent: false,
            remarkSource: "system" as const,
          })),
        ];
      }
    }

    onUpdateState({
      ...state,
      topics: updatedTopics,
      attendanceSessions: updatedAttSessions,
      attendanceEntries: updatedAttEntries,
      caSessions: state.caSessions.map((s) =>
        s.id === sess.id ? { ...s, state: "completed" } : s
      ),
    });
    setViewMode("report");
  }

  function handleReinstateParticipant(p: CAParticipant) {
    onUpdateState({
      ...state,
      caParticipants: state.caParticipants.map((item) =>
        item.sessionId === p.sessionId && item.studentId === p.studentId
          ? { ...item, lockedAt: undefined, reinstatedBy: state.profile.email }
          : item
      ),
    });
  }

  function handleExportCsv(sess: CASession) {
    const sessQs = sess.questionIds
      .map((id) => state.questions.find((q) => q.id === id))
      .filter((q): q is QuestionItem => Boolean(q));
    const rows = [
      ["Student", "Roll No", "Question", "CO", "Bloom", "Marks", "Response Time (ms)"].join(","),
    ];
    for (const st of courseStudents) {
      for (const q of sessQs) {
        const res = state.caResponses.find(
          (r) => r.sessionId === sess.id && r.questionId === q.id && r.studentId === st.id
        );
        const coCode = courseCos.find((c) => c.id === q.coId)?.code ?? "";
        rows.push(
          [
            sanitizeCsvCell(st.name),
            sanitizeCsvCell(st.instituteRollNo),
            sanitizeCsvCell(q.text.slice(0, 50)),
            coCode,
            `BL${q.bloomLevel}`,
            String(res?.marks ?? 0),
            String(res?.responseTimeMs ?? ""),
          ].join(",")
        );
      }
    }
    const blob = new Blob([rows.join("\n")], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${course.code}_${sess.date}_CA_Results.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  const originUrl = typeof window !== "undefined" ? window.location.origin : "";
  const currentQ = activeSession ? activeQuestions[activeSession.currentQuestionIndex] : undefined;
  const remainingSec =
    activeSession?.questionEndsAtMs && activeSession.state === "question_open"
      ? Math.max(0, Math.ceil((activeSession.questionEndsAtMs - nowMs) / 1000))
      : 0;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-black">Continuous Assessment</h1>
          <p className="text-xs text-muted">
            Live CO- and Bloom’s-tagged MCQs with rotating signed QR codes, response-time tracking, and instant reports.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {showTheory && showLab && (
            <div className="flex rounded-xl bg-mist p-1 text-xs font-bold dark:bg-dark-bg">
              <button
                type="button"
                onClick={() => {
                  setModeTab("theory");
                  setViewMode("list");
                }}
                className={`rounded-lg px-3 py-1.5 ${
                  modeTab === "theory" ? "bg-white text-ink shadow-2xs dark:bg-dark-card dark:text-dark-text" : "text-muted"
                }`}
              >
                Theory
              </button>
              <button
                type="button"
                onClick={() => {
                  setModeTab("lab");
                  setViewMode("list");
                }}
                className={`rounded-lg px-3 py-1.5 ${
                  modeTab === "lab" ? "bg-white text-ink shadow-2xs dark:bg-dark-card dark:text-dark-text" : "text-muted"
                }`}
              >
                Laboratory
              </button>
            </div>
          )}

          {viewMode !== "list" && (
            <button
              type="button"
              onClick={() => setViewMode("list")}
              className="rounded-xl border border-mist px-3 py-1.5 text-xs font-bold text-muted hover:bg-mist dark:border-dark-bg"
            >
              Back to Sessions
            </button>
          )}
        </div>
      </div>

      {banner && (
        <div
          className={`flex items-center gap-2 rounded-xl px-4 py-2.5 text-xs font-bold ${
            banner.type === "ok" ? "bg-sage-tint text-deep-sage" : "bg-peach-tint text-rose"
          }`}
        >
          {banner.type === "ok" ? <CheckCircle2 className="h-4 w-4" /> : <AlertTriangle className="h-4 w-4" />}
          <span>{banner.text}</span>
        </div>
      )}

      {/* Laboratory Groups bar (LG-2 to LG-6) */}
      {modeTab === "lab" && viewMode === "list" && (
        <div className="rounded-xl border border-mist bg-mist/40 p-4 dark:border-dark-bg dark:bg-dark-bg space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-bold flex items-center gap-2">
              <Users className="h-4 w-4 text-slate" /> Laboratory Groups
            </h2>
            <button
              type="button"
              onClick={() => setShowGroupForm((v) => !v)}
              className="inline-flex items-center gap-1 rounded-lg bg-slate px-3 py-1.5 text-xs font-bold text-white"
            >
              <Plus className="h-3.5 w-3.5" /> Add Group
            </button>
          </div>

          {showGroupForm && (
            <form onSubmit={handleCreateGroup} className="rounded-xl bg-white p-4 dark:bg-dark-card space-y-3">
              <div className="grid gap-2 sm:grid-cols-4">
                <input
                  type="text"
                  required
                  placeholder="Group Name (e.g. Batch A)"
                  value={grpName}
                  onChange={(e) => setGrpName(e.target.value)}
                  className="rounded-lg border border-mist px-3 py-1.5 text-xs dark:border-dark-bg dark:bg-dark-bg"
                />
                <input
                  type="text"
                  placeholder="Day (e.g. Fri)"
                  value={grpDay}
                  onChange={(e) => setGrpDay(e.target.value)}
                  className="rounded-lg border border-mist px-3 py-1.5 text-xs dark:border-dark-bg dark:bg-dark-bg"
                />
                <input
                  type="time"
                  value={grpTime}
                  onChange={(e) => setGrpTime(e.target.value)}
                  className="rounded-lg border border-mist px-3 py-1.5 text-xs dark:border-dark-bg dark:bg-dark-bg"
                />
                <input
                  type="text"
                  placeholder="Room"
                  value={grpRoom}
                  onChange={(e) => setGrpRoom(e.target.value)}
                  className="rounded-lg border border-mist px-3 py-1.5 text-xs dark:border-dark-bg dark:bg-dark-bg"
                />
              </div>

              <div className="flex flex-wrap gap-2 text-xs font-bold">
                {(["checkbox", "range", "list"] as const).map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setGrpMethod(m)}
                    className={`rounded-lg px-3 py-1 ${
                      grpMethod === m ? "bg-slate text-white" : "bg-mist text-muted dark:bg-dark-bg"
                    }`}
                  >
                    {m === "checkbox" ? "Select Roll Numbers" : m === "range" ? "Roll-Number Range" : "Paste Roll List"}
                  </button>
                ))}
              </div>

              {grpMethod === "checkbox" && (
                <div className="max-h-36 overflow-y-auto grid gap-1.5 sm:grid-cols-2">
                  {courseStudents.map((st) => (
                    <label key={st.id} className="flex items-center gap-2 text-xs">
                      <input
                        type="checkbox"
                        checked={grpSelectedIds.includes(st.id)}
                        onChange={(e) =>
                          setGrpSelectedIds((prev) =>
                            e.target.checked ? [...prev, st.id] : prev.filter((id) => id !== st.id)
                          )
                        }
                      />
                      <span>
                        {st.instituteRollNo} — {st.name}
                      </span>
                    </label>
                  ))}
                </div>
              )}

              {grpMethod === "range" && (
                <div className="grid grid-cols-2 gap-2">
                  <input
                    type="text"
                    placeholder="Start Institute Roll"
                    value={rangeStart}
                    onChange={(e) => setRangeStart(e.target.value)}
                    className="rounded-lg border border-mist px-3 py-1.5 text-xs dark:border-dark-bg dark:bg-dark-bg"
                  />
                  <input
                    type="text"
                    placeholder="End Institute Roll"
                    value={rangeEnd}
                    onChange={(e) => setRangeEnd(e.target.value)}
                    className="rounded-lg border border-mist px-3 py-1.5 text-xs dark:border-dark-bg dark:bg-dark-bg"
                  />
                </div>
              )}

              {grpMethod === "list" && (
                <textarea
                  rows={2}
                  placeholder="Paste roll numbers separated by commas, spaces, or newlines..."
                  value={rollListText}
                  onChange={(e) => setRollListText(e.target.value)}
                  className="w-full rounded-lg border border-mist p-2 text-xs dark:border-dark-bg dark:bg-dark-bg"
                />
              )}

              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowGroupForm(false)}
                  className="rounded-lg px-3 py-1.5 text-xs font-bold text-muted"
                >
                  Cancel
                </button>
                <button type="submit" className="rounded-lg bg-sage px-4 py-1.5 text-xs font-bold text-white">
                  Save Group
                </button>
              </div>
            </form>
          )}

          <div className="flex flex-wrap gap-2">
            {courseGroups.map((g) => (
              <button
                key={g.id}
                type="button"
                onClick={() => setSelectedGroupId(g.id === selectedGroupId ? "" : g.id)}
                className={`rounded-xl border px-3 py-2 text-left text-xs ${
                  selectedGroupId === g.id
                    ? "border-slate bg-sky-tint font-bold text-ink"
                    : "border-mist bg-white text-muted dark:border-dark-card dark:bg-dark-card"
                }`}
              >
                <span className="block font-bold text-ink dark:text-dark-text">{g.name}</span>
                <span className="text-[11px]">
                  {g.studentIds.length} students · {g.labDay} {g.labTime}
                </span>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* LIST VIEW */}
      {viewMode === "list" && (
        <div className="space-y-4">
          <div className="flex justify-end">
            <button
              type="button"
              onClick={() => {
                setBanner(null);
                setViewMode("create");
              }}
              className="inline-flex items-center gap-1.5 rounded-xl bg-slate px-4 py-2 text-xs font-bold text-white"
            >
              <Plus className="h-4 w-4" /> Add Assessment
            </button>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            {sessions.length === 0 ? (
              <div className="sm:col-span-2 rounded-xl border border-dashed border-mist p-8 text-center text-sm text-muted">
                No Continuous Assessments yet. Click <strong>Add Assessment</strong> to create one.
              </div>
            ) : (
              sessions.map((s) => (
                <div
                  key={s.id}
                  className="rounded-xl border border-mist bg-mist/30 p-4 dark:border-dark-bg dark:bg-dark-bg space-y-3"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <h3 className="text-sm font-bold">{s.title}</h3>
                      <p className="text-[11px] text-muted">
                        {s.date} · {s.questionIds.length} questions · {s.defaultTimeSec}s/q
                      </p>
                    </div>
                    <span className="rounded-full bg-sky-tint px-2.5 py-0.5 text-[10px] font-bold uppercase text-slate">
                      {s.state.replace("_", " ")}
                    </span>
                  </div>

                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setActiveSessionId(s.id);
                        setViewMode("review");
                      }}
                      className="rounded-lg bg-white px-3 py-1.5 text-xs font-bold text-ink shadow-2xs dark:bg-dark-card dark:text-dark-text"
                    >
                      {caEditLevel(s) === "full" ? "Review questions" : "View questions"}
                    </button>

                    {caEditLevel(s) !== "none" && (
                      <button
                        type="button"
                        onClick={() => {
                          setBanner(null);
                          setEditingSessionId(s.id);
                          setViewMode("edit");
                        }}
                        aria-label={`Edit ${s.title}`}
                        className="inline-flex items-center gap-1 rounded-lg px-3 py-1.5 text-xs font-bold text-muted hover:bg-white hover:text-ink dark:hover:bg-dark-card"
                      >
                        <Pencil className="h-3.5 w-3.5" /> Edit
                      </button>
                    )}
                    {caEditLevel(s) !== "none" && (
                      <button
                        type="button"
                        onClick={() => setDeleting({ session: s, code: deleteCode(s.title) })}
                        aria-label={`Delete ${s.title}`}
                        className="inline-flex items-center gap-1 rounded-lg px-3 py-1.5 text-xs font-bold text-muted hover:bg-peach-tint hover:text-rose"
                      >
                        <Trash2 className="h-3.5 w-3.5" /> Delete
                      </button>
                    )}

                    {(s.state === "approved" ||
                      s.state === "waiting_room" ||
                      s.state === "question_open" ||
                      s.state === "question_closed" ||
                      s.state === "paused") && (
                      <button
                        type="button"
                        onClick={() => openProjector(s)}
                        className="inline-flex items-center gap-1 rounded-lg bg-sage px-3 py-1.5 text-xs font-bold text-white"
                      >
                        <MonitorPlay className="h-3.5 w-3.5" /> Start / Projector
                      </button>
                    )}

                    {s.state === "completed" && (
                      <button
                        type="button"
                        onClick={() => {
                          setActiveSessionId(s.id);
                          setViewMode("report");
                        }}
                        className="rounded-lg bg-slate px-3 py-1.5 text-xs font-bold text-white"
                      >
                        View Report
                      </button>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* CREATE / EDIT (CA-1 to CA-10) */}
      {(viewMode === "create" || viewMode === "edit") && (
        <CaSetupForm
          key={viewMode === "edit" ? editingSessionId : "new"}
          course={course}
          state={state}
          mode={modeTab}
          groupId={modeTab === "lab" ? selectedGroupId || undefined : undefined}
          editing={viewMode === "edit" ? state.caSessions.find((s) => s.id === editingSessionId) : undefined}
          onCancel={() => setViewMode("list")}
          onDone={(id, text, openReview) => {
            setBanner({ type: "ok", text });
            setActiveSessionId(id);
            setViewMode(openReview ? "review" : "list");
          }}
          onUpdateState={onUpdateState}
          onApply={onApply}
        />
      )}

      {/* REVIEW (CA-11 to CA-15) */}
      {viewMode === "review" && activeSession && (
        <CaQuestionReview
          course={course}
          state={state}
          session={activeSession}
          onUpdateState={onUpdateState}
          onApply={onApply}
          onApprove={() => handleApproveSession(activeSession)}
          onLaunch={() => openProjector(activeSession)}
          onBanner={setBanner}
        />
      )}

      {/* LIVE PROJECTOR SCREEN (CA-23 to CA-37, UI-7): fills the screen, full screen when the browser allows */}
      {viewMode === "projector" && activeSession && (
        <div className="fixed inset-0 z-50 flex flex-col gap-3 overflow-auto bg-white p-3 text-ink sm:p-5" role="region" aria-label="Projector">
          {/* Teacher controls bar */}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-cocoa p-2.5 text-linen">
            <div className="flex flex-wrap items-center gap-3 text-xs font-bold">
              <span>Projector · {activeSession.state.replace(/_/g, " ")}</span>
              <label className="inline-flex items-center gap-1.5 font-semibold">
                <input
                  type="checkbox"
                  checked={autoNext}
                  onChange={(e) => {
                    setAutoNext(e.target.checked);
                    saveSetting("ts_ca_auto_next", e.target.checked);
                  }}
                />
                Auto next
              </label>
              <label className="inline-flex items-center gap-1.5 font-semibold">
                <input
                  type="checkbox"
                  checked={revealOn}
                  onChange={(e) => {
                    setRevealOn(e.target.checked);
                    saveSetting("ts_ca_reveal", e.target.checked);
                  }}
                />
                Show answer 3 s
              </label>
            </div>
            <div className="flex flex-wrap gap-2">
              {activeSession.state === "waiting_room" && (
                <button
                  type="button"
                  onClick={() => openQuestion(activeSession, 0)}
                  className="inline-flex items-center gap-1 rounded-lg bg-sage px-3 py-1.5 text-xs font-bold text-white"
                >
                  <Play className="h-3.5 w-3.5" /> Start Question 1
                </button>
              )}

              {activeSession.state === "question_open" && (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      pausedLeft.current[activeSession.id] = remainingMs(activeSession.questionEndsAtMs, Date.now());
                      updateSessionState(activeSession.id, { state: "paused" });
                    }}
                    className="inline-flex items-center gap-1 rounded-lg bg-peach px-3 py-1.5 text-xs font-bold text-ink"
                  >
                    <Pause className="h-3.5 w-3.5" /> Pause
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      closedAt.current = { key: `${activeSession.id}:${activeSession.currentQuestionIndex}`, at: Date.now() };
                      updateSessionState(activeSession.id, { state: "question_closed" });
                    }}
                    className="inline-flex items-center gap-1 rounded-lg bg-slate px-3 py-1.5 text-xs font-bold text-white"
                  >
                    Close Question
                  </button>
                </>
              )}

              {activeSession.state === "paused" && currentQ && (
                <button
                  type="button"
                  onClick={() => {
                    // Continue from where it stopped (3.15 state table), not from the full time
                    const left = pausedLeft.current[activeSession.id] ?? currentQ.timeSec * 1000;
                    delete pausedLeft.current[activeSession.id];
                    setNowMs(Date.now());
                    updateSessionState(activeSession.id, { state: "question_open", questionEndsAtMs: Date.now() + Math.max(1000, left) });
                  }}
                  className="inline-flex items-center gap-1 rounded-lg bg-sage px-3 py-1.5 text-xs font-bold text-white"
                >
                  <Play className="h-3.5 w-3.5" /> Resume
                </button>
              )}

              {activeSession.state === "question_closed" && (
                <button
                  type="button"
                  onClick={() => {
                    const nextIdx = activeSession.currentQuestionIndex + 1;
                    if (nextIdx >= activeQuestions.length) finishSession(activeSession);
                    else openQuestion(activeSession, nextIdx);
                  }}
                  className="inline-flex items-center gap-1 rounded-lg bg-sage px-3 py-1.5 text-xs font-bold text-white"
                >
                  <SkipForward className="h-3.5 w-3.5" />
                  {activeSession.currentQuestionIndex + 1 >= activeQuestions.length ? "Finish & View Report" : "Next Question"}
                </button>
              )}

              <button
                type="button"
                onClick={() => finishSession(activeSession)}
                className="inline-flex items-center gap-1 rounded-lg bg-rose px-3 py-1.5 text-xs font-bold text-white"
              >
                <StopCircle className="h-3.5 w-3.5" /> End Early
              </button>
              <button
                type="button"
                onClick={() => (isFullScreen ? exitFullScreen() : enterFullScreen())}
                className="inline-flex items-center gap-1 rounded-lg bg-linen/15 px-3 py-1.5 text-xs font-bold text-linen hover:bg-linen/25"
              >
                {isFullScreen ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}
                {isFullScreen ? "Exit full screen" : "Full screen"}
              </button>
              <button
                type="button"
                onClick={() => {
                  exitFullScreen();
                  setViewMode("list");
                }}
                title="The assessment keeps running; open it again with Start / Projector"
                className="inline-flex items-center gap-1 rounded-lg bg-linen/15 px-3 py-1.5 text-xs font-bold text-linen hover:bg-linen/25"
              >
                Leave projector
              </button>
            </div>
          </div>

          {/* UI-7: Projector screen with large type on white */}
          <div className="flex-1 rounded-2xl border-2 border-ink/10 bg-white p-6 text-ink sm:p-10">
            {activeSession.state === "waiting_room" ? (
              <div className="grid items-center gap-8 md:grid-cols-2">
                <div className="space-y-4">
                  <span className="rounded-full bg-sky-tint px-3 py-1 text-xs font-bold text-slate">
                    WAITING ROOM
                  </span>
                  <h2 className="text-4xl font-black">ARE YOU READY?</h2>
                  <p className="text-base text-muted">
                    {activeQuestions.length} questions · Scan the QR code to join on your phone.
                  </p>
                  <p className="text-lg font-bold text-deep-sage">
                    Students joined:{" "}
                    {state.caParticipants.filter((p) => p.sessionId === activeSession.id).length}
                  </p>
                  <Link
                    href={`/ca/join/?sessionId=${encodeURIComponent(activeSession.id)}`}
                    target="_blank"
                    className="inline-flex items-center gap-1.5 text-xs font-bold text-slate underline"
                  >
                    Open Student Join View in New Tab <ExternalLink className="h-3.5 w-3.5" />
                  </Link>
                </div>
                <div className="flex justify-center">
                  <div className="rounded-2xl border border-mist bg-white p-4">
                    <QRCodeSVG
                      value={`${originUrl}/ca/join/?sessionId=${encodeURIComponent(activeSession.id)}&token=${rotatingToken}`}
                      size={300}
                      level="L"
                    />
                  </div>
                  <p className="mt-2 text-center text-[11px] font-bold text-muted">Changes every {activeSession.qrRotationSec}s. Scan it inside the app.</p>
                </div>
              </div>
            ) : currentQ ? (
              <div className="grid items-start gap-8 md:grid-cols-12">
                <div className="md:col-span-8 space-y-5">
                  <div className="flex items-center justify-between">
                    <span className="text-base font-black text-slate lg:text-xl">
                      QUESTION {activeSession.currentQuestionIndex + 1} OF {activeQuestions.length}
                    </span>
                    <span
                      className="rounded-xl bg-sky-tint px-5 py-2 text-3xl font-black text-slate tabular-nums lg:text-5xl"
                      aria-label="Time left"
                      role="timer"
                    >
                      {activeSession.state === "question_closed" ? "Time’s up" : activeSession.state === "paused" ? "Paused" : `${remainingSec}s`}
                    </span>
                  </div>
                  <h2 className="text-3xl font-bold leading-snug lg:text-5xl">{currentQ.text}</h2>
                  <div className="grid gap-4 sm:grid-cols-2">
                    {currentQ.options.map((opt, idx) => {
                      const closed = activeSession.state === "question_closed";
                      const revealCorrect = closed && idx === currentQ.correctIndex;
                      const shares = closed ? optionShares(state.caResponses, activeSession.id, currentQ.id, currentQ.options.length) : null;
                      const pct = shares ? shares.pct[idx] ?? 0 : null;
                      return (
                        <div
                          key={idx}
                          data-correct={revealCorrect ? "true" : undefined}
                          className={`relative overflow-hidden rounded-xl border p-5 text-xl font-semibold lg:text-3xl ${
                            revealCorrect
                              ? "border-sage bg-sage-tint text-deep-sage"
                              : "border-mist bg-mist/40"
                          }`}
                        >
                          {pct !== null && (
                            <div
                              aria-hidden="true"
                              className={`absolute inset-y-0 left-0 ${revealCorrect ? "bg-sage/40" : "bg-sand"}`}
                              style={{ width: `${pct}%`, transition: "width .5s ease-out" }}
                            />
                          )}
                          <div className="relative flex items-center justify-between gap-3">
                            <span>
                              <span className="mr-2 font-black text-slate">
                                {String.fromCharCode(65 + idx)}.
                              </span>
                              {opt}
                              {revealCorrect && <CheckCircle2 className="ml-2 inline h-6 w-6 align-[-4px] lg:h-8 lg:w-8" aria-label="correct" />}
                            </span>
                            {pct !== null && <span data-share className="font-black tabular-nums">{pct}%</span>}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                  {activeSession.state === "question_closed" &&
                    (() => {
                      const share = correctShare(state.caResponses, activeSession.id, currentQ.id, currentQ.correctIndex);
                      const left = revealSecondsLeft(nowMs, closedAt.current?.at, revealOn ? REVEAL_MS : 0);
                      const last = activeSession.currentQuestionIndex + 1 >= activeQuestions.length;
                      return (
                        <p className="text-xl font-bold text-deep-sage lg:text-2xl" role="status">
                          Correct answer: {String.fromCharCode(65 + currentQ.correctIndex)}
                          {share.answered > 0
                            ? ` · ${share.pct}% of those who answered chose it (${share.correct} of ${share.answered})`
                            : " · no answers"}
                          {autoNext && (
                            <span className="ml-3 text-base font-semibold text-muted">
                              {last ? "Results" : "Next question"} in {left} s
                            </span>
                          )}
                        </p>
                      );
                    })()}
                  <p className="text-base font-bold text-muted">
                    Responses received:{" "}
                    {
                      state.caResponses.filter(
                        (r) => r.sessionId === activeSession.id && r.questionId === currentQ.id
                      ).length
                    }
                  </p>
                </div>

                {activeSession.state !== "question_closed" && (
                <div className="md:col-span-4 flex flex-col items-center gap-3 rounded-2xl bg-mist/50 p-4">
                  <QRCodeSVG
                    value={`${originUrl}/ca/join/?sessionId=${encodeURIComponent(
                      activeSession.id
                    )}&token=${rotatingToken}`}
                    size={300}
                    level="L"
                  />
                  <p className="text-[11px] font-bold text-muted text-center">
                    Rotating signed QR (every {activeSession.qrRotationSec}s)
                  </p>
                  <code className="rounded bg-white px-2 py-1 text-[11px] font-mono text-slate">
                    Token: {rotatingToken}
                  </code>
                </div>
                )}
              </div>
            ) : null}
          </div>

          {/* CA-37: Locked-out students side list with Reinstate */}
          {state.caParticipants.some((p) => p.sessionId === activeSession.id && p.lockedAt) && (
            <div className="rounded-xl border border-peach bg-peach-tint p-4 text-xs">
              <p className="font-bold text-ink">Locked-out Students (CA-36 / CA-37)</p>
              <div className="mt-2 flex flex-wrap gap-2">
                {state.caParticipants
                  .filter((p) => p.sessionId === activeSession.id && p.lockedAt)
                  .map((p) => {
                    const st = courseStudents.find((s) => s.id === p.studentId);
                    return (
                      <div key={p.studentId} className="flex items-center gap-2 rounded-lg bg-white px-3 py-1.5">
                        <span>
                          {st?.name ?? p.studentId} (Q{(p.lockedAtQuestion ?? 0) + 1})
                        </span>
                        <button
                          type="button"
                          onClick={() => handleReinstateParticipant(p)}
                          className="font-bold text-slate underline"
                        >
                          Reinstate
                        </button>
                      </div>
                    );
                  })}
              </div>
            </div>
          )}
        </div>
      )}

      {/* REPORT VIEW (CA-41 to CA-55) */}
      {viewMode === "report" && activeSession && (() => {
        const analytics = computeSessionAnalytics(
          activeSession,
          state.questions,
          state.caParticipants,
          state.caResponses,
          state.caSessions,
          state.caResponses,
          courseStudents,
          courseCos
        );
        return (
          <div className="space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-lg font-black">{activeSession.title} — Session Report</h2>
                <p className="text-xs text-muted">
                  Joined: {analytics.joinedCount} · Absent: {analytics.absentCount} · Locked out:{" "}
                  {analytics.lockedCount}
                </p>
              </div>
              <button
                type="button"
                onClick={() => handleExportCsv(activeSession)}
                className="inline-flex items-center gap-1.5 rounded-xl bg-slate px-4 py-2 text-xs font-bold text-white"
              >
                <Download className="h-4 w-4" /> Export CSV
              </button>
            </div>

            <div className="grid gap-4 sm:grid-cols-3">
              <div className="rounded-xl bg-sage-tint p-4 dark:bg-dark-bg">
                <p className="text-xs font-bold text-muted">Class Mean</p>
                <p className="mt-1 text-2xl font-black text-deep-sage">{analytics.meanPct}%</p>
              </div>
              <div className="rounded-xl bg-sky-tint p-4 dark:bg-dark-bg">
                <p className="text-xs font-bold text-muted">Class Median</p>
                <p className="mt-1 text-2xl font-black text-sky">{analytics.medianPct}%</p>
              </div>
              <div className="rounded-xl bg-lavender-tint p-4 dark:bg-dark-bg">
                <p className="text-xs font-bold text-muted">Spread (Std Dev)</p>
                <p className="mt-1 text-2xl font-black text-lavender">{analytics.stdDevPct}%</p>
              </div>
            </div>

            {/* Per-question facility & response time */}
            <div className="overflow-x-auto rounded-xl border border-mist dark:border-dark-bg">
              <table className="w-full text-left text-xs">
                <thead className="bg-mist text-[11px] uppercase text-muted dark:bg-dark-bg">
                  <tr>
                    <th className="px-3 py-2.5">Question</th>
                    <th className="px-3 py-2.5">CO / BL</th>
                    <th className="px-3 py-2.5">Facility</th>
                    <th className="px-3 py-2.5">Median RT</th>
                    <th className="px-3 py-2.5">Flag (CA-44)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-mist dark:divide-dark-bg">
                  {analytics.questionStats.map((qs, idx) => {
                    const coCode = courseCos.find((c) => c.id === qs.coId)?.code ?? "CO";
                    return (
                      <tr key={qs.questionId}>
                        <td className="px-3 py-2.5 font-semibold">
                          Q{idx + 1}: {qs.text.slice(0, 70)}
                        </td>
                        <td className="px-3 py-2.5">
                          {coCode} · BL{qs.bloomLevel}
                        </td>
                        <td className="px-3 py-2.5 font-bold">{qs.facilityPct}%</td>
                        <td className="px-3 py-2.5">
                          {qs.medianResponseMs !== null ? `${Math.round(qs.medianResponseMs / 100) / 10}s` : "—"}
                        </td>
                        <td className="px-3 py-2.5">
                          {qs.flagged ? (
                            <span className="rounded bg-peach-tint px-2 py-0.5 text-[10px] font-bold text-rose">
                              {qs.flagReason}
                            </span>
                          ) : (
                            <span className="text-deep-sage font-bold">OK</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Remedial suggestions (CA-48) */}
            {analytics.remedialNeeded.length > 0 && (
              <div className="rounded-xl bg-lavender-tint p-4 space-y-2 text-xs">
                <p className="font-black text-sky uppercase">AI Remedial Draft Suggestions (CA-48)</p>
                {analytics.remedialNeeded.map((rem, i) => (
                  <p key={i} className="text-ink">
                    • <strong>{rem.scope}:</strong> {rem.suggestion}
                  </p>
                ))}
              </div>
            )}
          </div>
        );
      })()}

      {deleting && (
        <ConfirmDeleteDialog
          title={`Delete ${deleting.session.title}?`}
          code={deleting.code}
          confirmLabel="OK, Delete Assessment"
          message={
            deleting.session.state === "completed" ? (
              <>
                Do you really want to permanently delete <strong>{deleting.session.title}</strong> ({deleting.session.date})? Its{" "}
                {deleting.session.questionIds.length} questions and every student’s answers and score will be removed, and CO
                attainment, learner tracking and reports will be recalculated without it. This cannot be undone.
              </>
            ) : (
              <>
                Do you really want to permanently delete <strong>{deleting.session.title}</strong> and its{" "}
                {deleting.session.questionIds.length} questions? Questions also used by another assessment are kept. This cannot be undone.
              </>
            )
          }
          onCancel={() => setDeleting(null)}
          onConfirm={() => {
            const gone = deleting.session;
            onUpdateState(removeCaSession(state, gone.id));
            setDeleting(null);
            if (activeSessionId === gone.id) setActiveSessionId("");
            setViewMode("list");
            setBanner({ type: "ok", text: `Deleted “${gone.title}”.` });
          }}
        />
      )}
    </div>
  );
}
