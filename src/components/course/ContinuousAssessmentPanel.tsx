"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { QRCodeSVG } from "qrcode.react";
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  ExternalLink,
  MonitorPlay,
  Pause,
  Play,
  Plus,
  SkipForward,
  StopCircle,
  Users,
} from "lucide-react";
import {
  BLOOM_LEVELS,
  DEFAULT_VERB_BANK,
  deriveBand,
  validateAssessableItem,
  type BloomLevel,
} from "@/lib/assessment-framework";
import {
  computeQrTimeSlot,
  computeSessionAnalytics,
  generateCaQrToken,
  matchStudentsByRollList,
  matchStudentsByRollRange,
  shuffleQuestionOptions,
} from "@/lib/continuous-assessment";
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
}: {
  course: Course;
  state: WorkspaceState;
  onUpdateState: (next: WorkspaceState) => void;
  /** Applies live participants/answers fetched from the server without saving them back */
  onRemoteUpdate?: (update: (prev: WorkspaceState) => WorkspaceState) => void;
}) {
  const showTheory = course.courseType === "theory" || course.courseType === "integrated";
  const showLab = course.courseType === "sessional" || course.courseType === "integrated";

  const [modeTab, setModeTab] = useState<"theory" | "lab">(showTheory ? "theory" : "lab");
  const [selectedGroupId, setSelectedGroupId] = useState<string>("");
  const [viewMode, setViewMode] = useState<"list" | "create" | "review" | "projector" | "report">("list");
  const [activeSessionId, setActiveSessionId] = useState<string>("");
  const [banner, setBanner] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  // Create Assessment form (CA-1 to CA-4)
  const [sessTitle, setSessTitle] = useState("Lecture Quick Check");
  const [selectedTopicIds, setSelectedTopicIds] = useState<string[]>([]);
  const [defaultTimeSec, setDefaultTimeSec] = useState(30);
  const [qrRotationSec, setQrRotationSec] = useState(10);
  const [labStage, setLabStage] = useState<"pre" | "post">("pre");
  const [autoAttendance, setAutoAttendance] = useState(true);
  const [negativeMarking, setNegativeMarking] = useState(false);

  // Add MCQ form (CA-6 to CA-12)
  const [qText, setQText] = useState("");
  const [optA, setOptA] = useState("");
  const [optB, setOptB] = useState("");
  const [optC, setOptC] = useState("");
  const [optD, setOptD] = useState("");
  const [correctIdx, setCorrectIdx] = useState(0);
  const [qExplanation, setQExplanation] = useState("");
  const [qCoId, setQCoId] = useState("");
  const [qBl, setQBl] = useState<BloomLevel>(3);
  const [qVerb, setQVerb] = useState("calculate");

  // Lab group modal (LG-3 to LG-5)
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

  // Tick every second while projector is open
  useEffect(() => {
    if (viewMode !== "projector" || !activeSession) return;
    const timer = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [viewMode, activeSession]);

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

  function handleCreateSession(e: React.FormEvent) {
    e.preventDefault();
    setBanner(null);
    const newSess: CASession = {
      id: createId(),
      courseId: course.id,
      title: cleanText(sessTitle) || "Continuous Assessment",
      date: new Date().toISOString().slice(0, 10),
      mode: modeTab,
      groupId: modeTab === "lab" ? selectedGroupId || undefined : undefined,
      labStage: modeTab === "lab" ? labStage : undefined,
      topicIds: selectedTopicIds.length > 0 ? selectedTopicIds : courseTopics.slice(0, 1).map((t) => t.id),
      questionIds: [],
      state: "draft",
      defaultTimeSec,
      qrRotationSec,
      negativeMarking,
      autoAttendance,
      currentQuestionIndex: 0,
    };

    onUpdateState({ ...state, caSessions: [...state.caSessions, newSess] });
    setActiveSessionId(newSess.id);
    if (courseCos[0]) setQCoId(courseCos[0].id);
    setViewMode("review");
  }

  function handleAddQuestion(e: React.FormEvent) {
    e.preventDefault();
    if (!activeSession) return;
    setBanner(null);
    const targetCo = courseCos.find((c) => c.id === qCoId) ?? courseCos[0];
    if (!targetCo) {
      setBanner({ type: "err", text: "Add at least one Course Outcome (CO) before adding questions." });
      return;
    }

    // Validate against Section 3.13 Assessment Framework (CA-7, CA-8, AF-1 to AF-3)
    const issues = validateAssessableItem({
      coId: targetCo.id,
      coMaxBloomLevel: targetCo.bloomLevel,
      bloomLevel: qBl,
      verb: qVerb,
      marks: 1,
      component: "continuous_assessment",
      questionType: "mcq",
    });
    const blocking = issues.find((i) => i.severity === "error");
    if (blocking) {
      setBanner({ type: "err", text: `${blocking.ruleId}: ${blocking.message}` });
      return;
    }

    const q: QuestionItem = {
      id: createId(),
      courseId: course.id,
      topicId: activeSession.topicIds[0],
      coId: targetCo.id,
      text: cleanText(qText),
      options: [cleanText(optA), cleanText(optB), cleanText(optC), cleanText(optD)],
      correctIndex: correctIdx,
      explanation: cleanText(qExplanation),
      bloomLevel: qBl,
      verb: cleanText(qVerb),
      marks: 1,
      timeSec: activeSession.defaultTimeSec,
      status: "draft",
      createdBy: "teacher",
    };

    onUpdateState({
      ...state,
      questions: [...state.questions, q],
      caSessions: state.caSessions.map((s) =>
        s.id === activeSession.id ? { ...s, questionIds: [...s.questionIds, q.id] } : s
      ),
    });

    setQText("");
    setOptA("");
    setOptB("");
    setOptC("");
    setOptD("");
    setQExplanation("");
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
              onClick={() => setViewMode("create")}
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
                      Review / Edit Questions
                    </button>

                    {(s.state === "approved" ||
                      s.state === "waiting_room" ||
                      s.state === "question_open" ||
                      s.state === "question_closed" ||
                      s.state === "paused") && (
                      <button
                        type="button"
                        onClick={() => {
                          setActiveSessionId(s.id);
                          if (s.state === "approved") {
                            updateSessionState(s.id, { state: "waiting_room", currentQuestionIndex: 0 });
                          }
                          setViewMode("projector");
                        }}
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

      {/* CREATE VIEW */}
      {viewMode === "create" && (
        <form onSubmit={handleCreateSession} className="rounded-xl border border-mist p-5 dark:border-dark-bg space-y-4">
          <h2 className="text-base font-bold">Create Continuous Assessment</h2>
          <div className="grid gap-3 sm:grid-cols-3">
            <div className="sm:col-span-2">
              <label className="block text-xs font-bold mb-1">Session Title</label>
              <input
                type="text"
                required
                value={sessTitle}
                onChange={(e) => setSessTitle(e.target.value)}
                className="w-full rounded-lg border border-mist bg-mist/30 px-3 py-2 text-xs dark:border-dark-bg dark:bg-dark-bg"
              />
            </div>
            <div>
              <label className="block text-xs font-bold mb-1">Time per Question (15–120s)</label>
              <input
                type="number"
                min={15}
                max={120}
                value={defaultTimeSec}
                onChange={(e) => setDefaultTimeSec(Number(e.target.value))}
                className="w-full rounded-lg border border-mist bg-mist/30 px-3 py-2 text-xs dark:border-dark-bg dark:bg-dark-bg"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-bold mb-1">Choose Syllabus Topics (CA-2)</label>
            <div className="flex flex-wrap gap-2">
              {courseTopics.map((t) => {
                const picked = selectedTopicIds.includes(t.id);
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() =>
                      setSelectedTopicIds((prev) =>
                        picked ? prev.filter((id) => id !== t.id) : [...prev, t.id]
                      )
                    }
                    className={`rounded-lg px-3 py-1.5 text-xs font-semibold ${
                      picked ? "bg-slate text-white" : "bg-mist text-ink dark:bg-dark-bg dark:text-dark-text"
                    }`}
                  >
                    {t.title}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="flex flex-wrap gap-4 text-xs">
            <label className="inline-flex items-center gap-2">
              <input
                type="checkbox"
                checked={autoAttendance}
                onChange={(e) => setAutoAttendance(e.target.checked)}
              />
              Mark attendance automatically (CA-51)
            </label>
            <label className="inline-flex items-center gap-2">
              <input
                type="checkbox"
                checked={negativeMarking}
                onChange={(e) => setNegativeMarking(e.target.checked)}
              />
              Negative marking (−0.25)
            </label>
            {modeTab === "lab" && (
              <select
                value={labStage}
                onChange={(e) => setLabStage(e.target.value as "pre" | "post")}
                className="rounded-lg border border-mist px-2 py-1 dark:border-dark-bg dark:bg-dark-bg"
              >
                <option value="pre">Pre-lab</option>
                <option value="post">Post-lab</option>
              </select>
            )}
            <label className="inline-flex items-center gap-2">
              QR rotation (s):
              <input
                type="number"
                min={5}
                max={15}
                value={qrRotationSec}
                onChange={(e) => setQrRotationSec(Number(e.target.value))}
                className="w-14 rounded border border-mist px-2 py-1 dark:border-dark-bg dark:bg-dark-bg"
              />
            </label>
          </div>

          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setViewMode("list")} className="px-4 py-2 text-xs font-bold text-muted">
              Cancel
            </button>
            <button type="submit" className="rounded-xl bg-slate px-4 py-2 text-xs font-bold text-white">
              Create &amp; Add Questions
            </button>
          </div>
        </form>
      )}

      {/* REVIEW & QUESTION BUILDER (CA-11 to CA-15) */}
      {viewMode === "review" && activeSession && (
        <div className="space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-mist/50 p-4 dark:bg-dark-bg">
            <div>
              <h2 className="text-base font-bold">{activeSession.title}</h2>
              <p className="text-xs text-muted">
                {activeQuestions.length} question(s) · Status: <strong>{activeSession.state}</strong>
              </p>
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => handleApproveSession(activeSession)}
                className="rounded-xl bg-sage px-4 py-2 text-xs font-bold text-white"
              >
                Approve &amp; Shuffle Options
              </button>
              {activeSession.state === "approved" && (
                <button
                  type="button"
                  onClick={() => {
                    updateSessionState(activeSession.id, { state: "waiting_room", currentQuestionIndex: 0 });
                    setViewMode("projector");
                  }}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-slate px-4 py-2 text-xs font-bold text-white"
                >
                  <MonitorPlay className="h-4 w-4" /> Launch Projector
                </button>
              )}
            </div>
          </div>

          {/* Add Question Form */}
          <form onSubmit={handleAddQuestion} className="rounded-xl border border-mist p-4 dark:border-dark-bg space-y-3">
            <h3 className="text-xs font-black uppercase text-muted">Add Tagged MCQ (BL1–BL4)</h3>
            <textarea
              rows={2}
              required
              placeholder="Question stem..."
              value={qText}
              onChange={(e) => setQText(e.target.value)}
              className="w-full rounded-lg border border-mist bg-mist/30 p-2.5 text-xs dark:border-dark-bg dark:bg-dark-bg"
            />
            <div className="grid gap-2 sm:grid-cols-2">
              <input type="text" required placeholder="Option A" value={optA} onChange={(e) => setOptA(e.target.value)} className="rounded-lg border border-mist px-3 py-1.5 text-xs dark:border-dark-bg dark:bg-dark-bg" />
              <input type="text" required placeholder="Option B" value={optB} onChange={(e) => setOptB(e.target.value)} className="rounded-lg border border-mist px-3 py-1.5 text-xs dark:border-dark-bg dark:bg-dark-bg" />
              <input type="text" required placeholder="Option C" value={optC} onChange={(e) => setOptC(e.target.value)} className="rounded-lg border border-mist px-3 py-1.5 text-xs dark:border-dark-bg dark:bg-dark-bg" />
              <input type="text" required placeholder="Option D" value={optD} onChange={(e) => setOptD(e.target.value)} className="rounded-lg border border-mist px-3 py-1.5 text-xs dark:border-dark-bg dark:bg-dark-bg" />
            </div>
            <div className="grid gap-2 sm:grid-cols-4">
              <select value={correctIdx} onChange={(e) => setCorrectIdx(Number(e.target.value))} className="rounded-lg border border-mist px-2 py-1.5 text-xs dark:border-dark-bg dark:bg-dark-bg">
                <option value={0}>Correct: A</option>
                <option value={1}>Correct: B</option>
                <option value={2}>Correct: C</option>
                <option value={3}>Correct: D</option>
              </select>
              <select value={qCoId || courseCos[0]?.id || ""} onChange={(e) => setQCoId(e.target.value)} className="rounded-lg border border-mist px-2 py-1.5 text-xs dark:border-dark-bg dark:bg-dark-bg">
                {courseCos.map((co) => (
                  <option key={co.id} value={co.id}>
                    {co.code} (max BL{co.bloomLevel})
                  </option>
                ))}
              </select>
              <select
                value={qBl}
                onChange={(e) => {
                  const bl = Number(e.target.value) as BloomLevel;
                  setQBl(bl);
                  setQVerb(DEFAULT_VERB_BANK[bl][0] ?? "");
                }}
                className="rounded-lg border border-mist px-2 py-1.5 text-xs dark:border-dark-bg dark:bg-dark-bg"
              >
                {([1, 2, 3, 4] as BloomLevel[]).map((lvl) => (
                  <option key={lvl} value={lvl}>
                    BL{lvl} {BLOOM_LEVELS[lvl].name} ({deriveBand(lvl)})
                  </option>
                ))}
              </select>
              <input type="text" placeholder="Action verb" value={qVerb} onChange={(e) => setQVerb(e.target.value)} className="rounded-lg border border-mist px-2 py-1.5 text-xs dark:border-dark-bg dark:bg-dark-bg" />
            </div>
            <div className="flex gap-2">
              <input type="text" placeholder="One-line explanation..." value={qExplanation} onChange={(e) => setQExplanation(e.target.value)} className="flex-1 rounded-lg border border-mist px-3 py-1.5 text-xs dark:border-dark-bg dark:bg-dark-bg" />
              <button type="submit" className="rounded-lg bg-slate px-4 py-1.5 text-xs font-bold text-white">
                Add MCQ
              </button>
            </div>
          </form>

          <div className="space-y-2">
            {activeQuestions.map((q, idx) => {
              const coCode = courseCos.find((c) => c.id === q.coId)?.code ?? "CO";
              return (
                <div key={q.id} className="rounded-xl border border-mist p-4 text-xs dark:border-dark-bg">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-slate dark:text-sky">
                      Q{idx + 1} · {coCode} · BL{q.bloomLevel} ({deriveBand(q.bloomLevel)}) · {q.timeSec}s
                    </span>
                    <span className="rounded-full bg-mist px-2 py-0.5 text-[10px] font-bold uppercase">{q.status}</span>
                  </div>
                  <p className="mt-1.5 font-semibold text-sm">{q.text}</p>
                  <div className="mt-2 grid gap-1 sm:grid-cols-2">
                    {q.options.map((opt, oi) => (
                      <div
                        key={oi}
                        className={`rounded-lg px-2.5 py-1 ${
                          oi === q.correctIndex ? "bg-sage-tint font-bold text-deep-sage" : "bg-mist/50 dark:bg-dark-bg"
                        }`}
                      >
                        {String.fromCharCode(65 + oi)}. {opt}
                      </div>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* LIVE PROJECTOR SCREEN (CA-23 to CA-37, UI-7) */}
      {viewMode === "projector" && activeSession && (
        <div className="space-y-4">
          {/* Teacher controls bar */}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-ink p-3 text-white">
            <div className="text-xs font-bold">
              Projector Mode · {activeSession.state.replace("_", " ").toUpperCase()}
            </div>
            <div className="flex flex-wrap gap-2">
              {activeSession.state === "waiting_room" && (
                <button
                  type="button"
                  onClick={() => {
                    const q0 = activeQuestions[0];
                    updateSessionState(activeSession.id, {
                      state: "question_open",
                      currentQuestionIndex: 0,
                      questionEndsAtMs: Date.now() + (q0?.timeSec ?? activeSession.defaultTimeSec) * 1000,
                    });
                  }}
                  className="inline-flex items-center gap-1 rounded-lg bg-sage px-3 py-1.5 text-xs font-bold text-white"
                >
                  <Play className="h-3.5 w-3.5" /> Start Question 1
                </button>
              )}

              {activeSession.state === "question_open" && (
                <>
                  <button
                    type="button"
                    onClick={() => updateSessionState(activeSession.id, { state: "paused" })}
                    className="inline-flex items-center gap-1 rounded-lg bg-peach px-3 py-1.5 text-xs font-bold text-white"
                  >
                    <Pause className="h-3.5 w-3.5" /> Pause
                  </button>
                  <button
                    type="button"
                    onClick={() => updateSessionState(activeSession.id, { state: "question_closed" })}
                    className="inline-flex items-center gap-1 rounded-lg bg-slate px-3 py-1.5 text-xs font-bold text-white"
                  >
                    Close Question
                  </button>
                </>
              )}

              {activeSession.state === "paused" && currentQ && (
                <button
                  type="button"
                  onClick={() =>
                    updateSessionState(activeSession.id, {
                      state: "question_open",
                      questionEndsAtMs: Date.now() + currentQ.timeSec * 1000,
                    })
                  }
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
                    if (nextIdx >= activeQuestions.length) {
                      completeSessionAndSync(activeSession);
                    } else {
                      const nextQ = activeQuestions[nextIdx];
                      updateSessionState(activeSession.id, {
                        state: "question_open",
                        currentQuestionIndex: nextIdx,
                        questionEndsAtMs: Date.now() + (nextQ?.timeSec ?? activeSession.defaultTimeSec) * 1000,
                      });
                    }
                  }}
                  className="inline-flex items-center gap-1 rounded-lg bg-sage px-3 py-1.5 text-xs font-bold text-white"
                >
                  <SkipForward className="h-3.5 w-3.5" />
                  {activeSession.currentQuestionIndex + 1 >= activeQuestions.length
                    ? "Finish & View Report"
                    : "Next Question"}
                </button>
              )}

              <button
                type="button"
                onClick={() => completeSessionAndSync(activeSession)}
                className="inline-flex items-center gap-1 rounded-lg bg-rose px-3 py-1.5 text-xs font-bold text-white"
              >
                <StopCircle className="h-3.5 w-3.5" /> End Early
              </button>
            </div>
          </div>

          {/* UI-7: Projector screen with large type on white */}
          <div className="rounded-2xl border-2 border-ink/10 bg-white p-8 text-ink shadow-sm">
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
                      value={`${originUrl}/ca/join/?sessionId=${encodeURIComponent(activeSession.id)}`}
                      size={220}
                    />
                  </div>
                </div>
              </div>
            ) : currentQ ? (
              <div className="grid items-start gap-8 md:grid-cols-12">
                <div className="md:col-span-8 space-y-5">
                  <div className="flex items-center justify-between">
                    <span className="text-sm font-black text-slate">
                      QUESTION {activeSession.currentQuestionIndex + 1} OF {activeQuestions.length}
                    </span>
                    <span className="rounded-xl bg-sky-tint px-4 py-1.5 text-2xl font-black text-slate tabular-nums">
                      {remainingSec}s
                    </span>
                  </div>
                  <h2 className="text-2xl font-bold leading-snug sm:text-3xl">{currentQ.text}</h2>
                  <div className="grid gap-3 sm:grid-cols-2">
                    {currentQ.options.map((opt, idx) => {
                      const revealCorrect =
                        activeSession.state === "question_closed" && idx === currentQ.correctIndex;
                      return (
                        <div
                          key={idx}
                          className={`rounded-xl border p-4 text-lg font-semibold ${
                            revealCorrect
                              ? "border-sage bg-sage-tint text-deep-sage"
                              : "border-mist bg-mist/40"
                          }`}
                        >
                          <span className="mr-2 font-black text-slate">
                            {String.fromCharCode(65 + idx)}.
                          </span>
                          {opt}
                        </div>
                      );
                    })}
                  </div>
                  <p className="text-sm font-bold text-muted">
                    Responses received:{" "}
                    {
                      state.caResponses.filter(
                        (r) => r.sessionId === activeSession.id && r.questionId === currentQ.id
                      ).length
                    }
                  </p>
                </div>

                <div className="md:col-span-4 flex flex-col items-center gap-3 rounded-2xl bg-mist/50 p-4">
                  <QRCodeSVG
                    value={`${originUrl}/ca/join/?sessionId=${encodeURIComponent(
                      activeSession.id
                    )}&token=${rotatingToken}`}
                    size={200}
                  />
                  <p className="text-[11px] font-bold text-muted text-center">
                    Rotating signed QR (every {activeSession.qrRotationSec}s)
                  </p>
                  <code className="rounded bg-white px-2 py-1 text-[11px] font-mono text-slate">
                    Token: {rotatingToken}
                  </code>
                </div>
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
                <p className="font-black text-lavender uppercase">AI Remedial Draft Suggestions (CA-48)</p>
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
    </div>
  );
}
