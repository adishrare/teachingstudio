"use client";

import { Suspense, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { AlertTriangle, CheckCircle2, Lock } from "lucide-react";
import { createId, loadWorkspaceState, saveWorkspaceState, type WorkspaceState } from "@/lib/store";
import { verifyCaQrToken } from "@/lib/continuous-assessment";

const DEMO_QR_SECRET = "hitk-pilot-demo-qr-hmac-key";

function StudentCaJoinInner() {
  const params = useSearchParams();
  const sessionId = params.get("sessionId") ?? "";
  const qIndexParam = params.get("q");
  const tokenParam = params.get("token") ?? "";

  const [state, setState] = useState<WorkspaceState | null>(null);
  const [selectedStudentId, setSelectedStudentId] = useState("");
  const [deviceId, setDeviceId] = useState("");
  const [joined, setJoined] = useState(false);
  const [lockedOut, setLockedOut] = useState(false);
  const [optionsShownAtMs, setOptionsShownAtMs] = useState<number>(Date.now());
  const [answeredOption, setAnsweredOption] = useState<number | null>(null);
  const [tokenInput, setTokenInput] = useState(tokenParam);
  const [qIndexInput, setQIndexInput] = useState(qIndexParam ? Number(qIndexParam) : 0);
  const [statusMsg, setStatusMsg] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  useEffect(() => {
    const loaded = loadWorkspaceState();
    setState(loaded);
    let devId = window.localStorage.getItem("ts_student_device_id");
    if (!devId) {
      devId = createId();
      window.localStorage.setItem("ts_student_device_id", devId);
    }
    setDeviceId(devId);
    const firstStu = loaded.students[0];
    if (firstStu) setSelectedStudentId(firstStu.id);
  }, []);

  // CA-35 & CA-36: Watch for focus loss / tab switch during active session
  useEffect(() => {
    if (!joined || lockedOut || !state) return;
    const handleFocusLoss = () => {
      setLockedOut(true);
      const sess = state.caSessions.find((s) => s.id === sessionId);
      if (!sess) return;

      // Record lock-out and write system remark into that day's attendance (CA-36)
      const updatedParticipants = state.caParticipants.map((p) =>
        p.sessionId === sessionId && p.studentId === selectedStudentId
          ? { ...p, lockedAt: new Date().toISOString(), lockedAtQuestion: qIndexInput }
          : p
      );

      const attSessId = createId();
      const updatedState: WorkspaceState = {
        ...state,
        caParticipants: updatedParticipants,
        attendanceSessions: [
          ...state.attendanceSessions,
          {
            id: attSessId,
            courseId: sess.courseId,
            sessionDate: sess.date,
            sessionTime: new Date().toTimeString().slice(0, 5),
          },
        ],
        attendanceEntries: [
          ...state.attendanceEntries,
          {
            id: createId(),
            sessionId: attSessId,
            studentId: selectedStudentId,
            present: true,
            remark: `Left the assessment screen during Continuous Assessment, question ${qIndexInput + 1}`,
            remarkVisibleToStudent: true,
            remarkSource: "system",
          },
        ],
      };
      saveWorkspaceState(updatedState);
      setState(updatedState);
    };

    const onVisibility = () => {
      if (document.hidden) handleFocusLoss();
    };
    window.addEventListener("blur", handleFocusLoss);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.removeEventListener("blur", handleFocusLoss);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [joined, lockedOut, state, sessionId, selectedStudentId, qIndexInput]);

  if (!state) return null;

  const session = state.caSessions.find((s) => s.id === sessionId) ?? state.caSessions[0];
  const courseStudents = session
    ? state.students.filter((st) => st.courseId === session.courseId)
    : state.students;

  function handleJoinSession() {
    if (!session || !selectedStudentId) return;
    setStatusMsg(null);

    // CA-31: Device binding check
    const existingDeviceUser = state!.caParticipants.find(
      (p) => p.sessionId === session.id && p.deviceId === deviceId && p.studentId !== selectedStudentId
    );
    if (existingDeviceUser) {
      setStatusMsg({
        type: "err",
        text: "Device binding error (CA-31): Another student already joined this session from this device.",
      });
      return;
    }

    const already = state!.caParticipants.find(
      (p) => p.sessionId === session.id && p.studentId === selectedStudentId
    );
    if (!already) {
      const next: WorkspaceState = {
        ...state!,
        caParticipants: [
          ...state!.caParticipants,
          {
            sessionId: session.id,
            studentId: selectedStudentId,
            deviceId,
            joinedAt: new Date().toISOString(),
          },
        ],
      };
      saveWorkspaceState(next);
      setState(next);
    }
    setJoined(true);
    setOptionsShownAtMs(Date.now());
  }

  async function handleSubmitOption(optionIdx: number) {
    if (!session || lockedOut || answeredOption !== null) return;
    setStatusMsg(null);

    const qId = session.questionIds[qIndexInput];
    const q = state!.questions.find((item) => item.id === qId);
    if (!q) {
      setStatusMsg({ type: "err", text: "Question not found." });
      return;
    }

    // CA-32 & SEC-20: Verify rotating signed token if provided
    if (tokenInput.trim()) {
      const verified = await verifyCaQrToken(
        DEMO_QR_SECRET,
        session.id,
        qIndexInput,
        tokenInput.trim(),
        Date.now(),
        session.qrRotationSec
      );
      if (!verified.valid) {
        setStatusMsg({
          type: "err",
          text: "Expired or invalid QR token (CA-32). Scan the current projector QR code.",
        });
        return;
      }
    }

    const responseTimeMs = Math.max(100, Date.now() - optionsShownAtMs);
    const isCorrect = optionIdx === q.correctIndex;
    const marks = isCorrect ? 1 : session.negativeMarking ? -0.25 : 0;

    const next: WorkspaceState = {
      ...state!,
      caResponses: [
        ...state!.caResponses.filter(
          (r) => !(r.sessionId === session.id && r.questionId === q.id && r.studentId === selectedStudentId)
        ),
        {
          id: createId(),
          sessionId: session.id,
          questionId: q.id,
          studentId: selectedStudentId,
          selectedOption: optionIdx,
          isCorrect,
          marks,
          noResponse: false,
          responseTimeMs,
          timeSource: "device",
          nonce: createId(),
        },
      ],
    };
    saveWorkspaceState(next);
    setState(next);
    setAnsweredOption(optionIdx);
    setStatusMsg({ type: "ok", text: "Answer recorded (CA-33)." });
  }

  return (
    <div className="min-h-screen bg-mist p-4 text-ink flex items-center justify-center">
      <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-sm space-y-5">
        <div>
          <span className="rounded-full bg-sky-tint px-2.5 py-0.5 text-[10px] font-bold uppercase text-slate">
            Student Live Assessment
          </span>
          <h1 className="mt-2 text-xl font-black">{session?.title ?? "No active session"}</h1>
        </div>

        {lockedOut ? (
          <div className="rounded-xl bg-peach-tint p-5 text-center space-y-2">
            <Lock className="mx-auto h-8 w-8 text-rose" />
            <p className="font-black text-rose">Locked Out (CA-36)</p>
            <p className="text-xs text-ink">
              You left the assessment screen. Ask your teacher to reinstate you if this was accidental.
            </p>
          </div>
        ) : !joined ? (
          <div className="space-y-3">
            <div>
              <label className="block text-xs font-bold mb-1">Select Student (Demo)</label>
              <select
                value={selectedStudentId}
                onChange={(e) => setSelectedStudentId(e.target.value)}
                className="w-full rounded-xl border border-mist bg-mist/40 px-3 py-2 text-xs"
              >
                {courseStudents.map((st) => (
                  <option key={st.id} value={st.id}>
                    {st.instituteRollNo} — {st.name}
                  </option>
                ))}
              </select>
            </div>
            <button
              type="button"
              onClick={handleJoinSession}
              className="w-full rounded-xl bg-slate py-2.5 text-sm font-bold text-white"
            >
              Join Live Session
            </button>
          </div>
        ) : (
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-2 text-xs">
              <div>
                <label className="block font-bold mb-1">Question #</label>
                <input
                  type="number"
                  min={1}
                  max={Math.max(1, session?.questionIds.length ?? 1)}
                  value={qIndexInput + 1}
                  onChange={(e) => {
                    setQIndexInput(Math.max(0, Number(e.target.value) - 1));
                    setAnsweredOption(null);
                    setOptionsShownAtMs(Date.now());
                  }}
                  className="w-full rounded-lg border border-mist px-2.5 py-1.5"
                />
              </div>
              <div>
                <label className="block font-bold mb-1">QR Token (optional in preview)</label>
                <input
                  type="text"
                  placeholder="16-char token"
                  value={tokenInput}
                  onChange={(e) => setTokenInput(e.target.value)}
                  className="w-full rounded-lg border border-mist px-2.5 py-1.5 font-mono"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              {["A", "B", "C", "D"].map((letter, idx) => (
                <button
                  key={letter}
                  type="button"
                  disabled={answeredOption !== null}
                  onClick={() => handleSubmitOption(idx)}
                  className={`rounded-2xl py-8 text-2xl font-black transition ${
                    answeredOption === idx
                      ? "bg-sage text-white"
                      : "bg-slate text-white hover:opacity-95 disabled:opacity-40"
                  }`}
                >
                  {letter}
                </button>
              ))}
            </div>
          </div>
        )}

        {statusMsg && (
          <div
            className={`flex items-center gap-2 rounded-xl px-3.5 py-2.5 text-xs font-bold ${
              statusMsg.type === "ok" ? "bg-sage-tint text-deep-sage" : "bg-peach-tint text-rose"
            }`}
          >
            {statusMsg.type === "ok" ? <CheckCircle2 className="h-4 w-4" /> : <AlertTriangle className="h-4 w-4" />}
            <span>{statusMsg.text}</span>
          </div>
        )}
      </div>
    </div>
  );
}

export default function StudentCaJoinPage() {
  return (
    <Suspense fallback={<div className="p-8 text-sm text-muted">Loading live session...</div>}>
      <StudentCaJoinInner />
    </Suspense>
  );
}
