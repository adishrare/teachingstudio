"use client";

/** A student's own attendance: the percentage, each class, and the remarks the teacher made visible. */
import { useEffect, useState } from "react";
import Link from "next/link";
import { CheckCircle2, ScanFace, XCircle } from "lucide-react";
import { EmptyNote, PanelHeader } from "@/components/student/PanelHeader";
import { faceDeleteMine, faceStatus, type FaceStatus } from "@/lib/selfie";
import { attendanceSummary, myAttendance, type AttendanceRow } from "@/lib/student-data";

export function AttendancePanel({ courseId }: { courseId: string }) {
  const [rows, setRows] = useState<AttendanceRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [face, setFace] = useState<FaceStatus | null>(null);

  useEffect(() => {
    myAttendance(courseId).then(setRows).catch((e) => setError(e instanceof Error ? e.message : String(e)));
  }, [courseId]);
  useEffect(() => {
    faceStatus().then(setFace).catch(() => setFace(null));
  }, []);

  const sum = attendanceSummary(rows ?? []);
  const low = sum.held > 0 && sum.percent < 75;
  return (
    <div className="space-y-5">
      <PanelHeader title="Attendance" note="Every class recorded for you, with notes from your teacher." />
      <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-line p-4 text-sm">
        <ScanFace className="h-5 w-5 shrink-0" aria-hidden />
        <p className="min-w-0 flex-1">
          <span className="font-black">Selfie attendance.</span>{" "}
          <span className="text-muted">
            {!face || !face.enrolled
              ? "Register your face once, then mark attendance with the code on the classroom screen."
              : face.status === "pending"
                ? "Registered. Waiting for your teacher to approve."
                : face.status === "rejected"
                  ? "Your teacher did not approve the registration. Speak to your teacher."
                  : "Registered and approved."}
          </span>
        </p>
        <Link href="/student/selfie/" className="rounded-xl bg-slate px-4 py-2 font-bold text-white">
          {face?.enrolled && face.status === "approved" ? "Mark attendance" : face?.enrolled ? "Open" : "Register my face"}
        </Link>
        {face?.enrolled && (
          <button
            type="button"
            className="font-bold underline"
            onClick={() => {
              if (window.confirm("Delete your registered face numbers? You can register again later.")) void faceDeleteMine().then(() => faceStatus().then(setFace));
            }}
          >
            Delete my face data
          </button>
        )}
      </div>
      {error && <p role="alert" className="rounded-xl bg-peach-tint px-4 py-3 text-sm text-rose">{error}</p>}
      {!error && rows === null && <p className="text-sm text-muted">Loading…</p>}
      {rows && rows.length === 0 && <EmptyNote>No class has been recorded for you in this course yet.</EmptyNote>}
      {rows && rows.length > 0 && (
        <>
          <div className="rounded-2xl border border-line p-5">
            <p className="text-3xl font-black tabular-nums">{sum.percent}%</p>
            <p className="text-sm text-muted">
              Present in {sum.present} of {sum.held} classes.
            </p>
            <div className="mt-3 h-2.5 overflow-hidden rounded-full bg-mist" role="progressbar" aria-valuenow={sum.percent} aria-valuemin={0} aria-valuemax={100} aria-label="Attendance">
              <div className={`h-full rounded-full ${low ? "bg-rose" : "bg-slate"}`} style={{ width: `${sum.percent}%` }} />
            </div>
            {low && <p className="mt-2 text-xs font-bold text-rose">Below 75%. Speak to your teacher if you have been unwell or away.</p>}
          </div>
          <ul className="divide-y divide-line rounded-2xl border border-line">
            {[...rows].reverse().map((r) => (
              <li key={r.sessionId} className="flex flex-wrap items-start gap-3 px-4 py-3 text-sm">
                {r.present ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-deep-sage" aria-label="Present" /> : <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose" aria-label="Absent" />}
                <span className="w-36 shrink-0 font-bold">
                  {new Date(r.date).toLocaleDateString()} <span className="font-normal text-muted">{r.time}</span>
                </span>
                <span className="min-w-0 flex-1 text-muted">
                  {r.present ? "Present" : "Absent"}
                  {r.remark && (
                    <span className="block text-ink dark:text-dark-text">
                      {r.system ? "Note from Wingfold Edu: " : "Teacher's note: "}
                      {r.remark}
                    </span>
                  )}
                </span>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
