"use client";

/**
 * The course roster with Edit and Delete for each student. Edits are checked like a new student;
 * deleting uses the same two-step confirmation as courses and assessments.
 */
import { Check, KeyRound, Pencil, Trash2, X } from "lucide-react";
import { useState } from "react";
import { ConfirmDeleteDialog } from "@/components/ConfirmDeleteDialog";
import { ResetPasswordDialog } from "@/components/course/ResetPasswordDialog";
import { getSupabaseClient } from "@/lib/supabase";
import { deleteCode } from "@/lib/continuous-assessment";
import type { StudentRecord } from "@/lib/store";
import { studentSchema } from "@/lib/validation";

const cell = "px-3 py-2.5";
const field = "w-full min-w-0 rounded-md border border-line bg-white px-2 py-1 text-xs focus:border-clay focus:outline-none dark:bg-dark-card";

export function StudentRoster({
  students,
  onSave,
  onDelete,
}: {
  students: StudentRecord[];
  onSave: (s: StudentRecord) => void;
  onDelete: (s: StudentRecord) => void;
}) {
  const [editing, setEditing] = useState<StudentRecord | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<{ s: StudentRecord; code: string } | null>(null);
  const [reset, setReset] = useState<StudentRecord | null>(null);

  function save() {
    if (!editing) return;
    const parsed = studentSchema.safeParse({
      name: editing.name.trim(),
      instituteRollNo: editing.instituteRollNo.trim(),
      universityRollNo: editing.universityRollNo.trim(),
      email: editing.email.trim(),
    });
    if (!parsed.success) return setError(parsed.error.issues[0]?.message ?? "Check the fields.");
    const clash = students.find((x) => x.id !== editing.id && (x.instituteRollNo === parsed.data.instituteRollNo || x.email.toLowerCase() === parsed.data.email.toLowerCase()));
    if (clash) return setError(`${clash.name} already has this ${clash.email.toLowerCase() === parsed.data.email.toLowerCase() ? "email" : "institute roll number"}.`);
    onSave({ ...editing, ...parsed.data });
    setEditing(null);
    setError(null);
  }

  return (
    <>
      <div className="overflow-x-auto rounded-xl border border-mist dark:border-dark-bg">
        <table className="rt w-full text-left text-xs">
          <thead className="bg-mist text-muted dark:bg-dark-bg">
            <tr>
              <th className={cell}>Name</th>
              <th className={cell}>Institute Roll</th>
              <th className={cell}>University Roll</th>
              <th className={cell}>Email</th>
              <th className={`${cell} w-24 text-right`}>
                <span className="sr-only">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-mist dark:divide-dark-bg">
            {students.map((s) =>
              editing?.id === s.id ? (
                <tr key={s.id} className="bg-sky-tint/50">
                  <td className={cell}>
                    <input aria-label="Name" value={editing.name} onChange={(e) => setEditing({ ...editing, name: e.target.value })} className={field} />
                  </td>
                  <td className={cell}>
                    <input aria-label="Institute roll" value={editing.instituteRollNo} onChange={(e) => setEditing({ ...editing, instituteRollNo: e.target.value })} className={field} />
                  </td>
                  <td className={cell}>
                    <input aria-label="University roll" value={editing.universityRollNo} onChange={(e) => setEditing({ ...editing, universityRollNo: e.target.value })} className={field} />
                  </td>
                  <td className={cell}>
                    <input aria-label="Email" type="email" value={editing.email} onChange={(e) => setEditing({ ...editing, email: e.target.value })} className={field} />
                    {error && (
                      <p role="alert" className="mt-1 text-rose">
                        {error}
                      </p>
                    )}
                  </td>
                  <td className={`${cell} text-right whitespace-nowrap`}>
                    <button type="button" onClick={save} aria-label={`Save ${s.name}`} className="rounded-md p-1.5 text-ink hover:bg-sand/50">
                      <Check className="h-4 w-4" />
                    </button>
                    <button type="button" onClick={() => (setEditing(null), setError(null))} aria-label="Cancel editing" className="rounded-md p-1.5 text-muted hover:bg-mist">
                      <X className="h-4 w-4" />
                    </button>
                  </td>
                </tr>
              ) : (
                <tr key={s.id}>
                  <td className={`${cell} font-bold`}>{s.name}</td>
                  <td className={cell}>{s.instituteRollNo}</td>
                  <td className={cell}>{s.universityRollNo}</td>
                  <td className={`${cell} text-muted`}>{s.email}</td>
                  <td className={`${cell} text-right whitespace-nowrap`}>
                    <button type="button" onClick={() => (setEditing({ ...s }), setError(null))} aria-label={`Edit ${s.name}`} className="rounded-md p-1.5 text-muted hover:bg-mist hover:text-ink">
                      <Pencil className="h-3.5 w-3.5" />
                    </button>
                    {getSupabaseClient() && (
                      <button type="button" onClick={() => setReset(s)} aria-label={`Reset password of ${s.name}`} title="Reset password" className="rounded-md p-1.5 text-muted hover:bg-mist hover:text-ink">
                        <KeyRound className="h-3.5 w-3.5" />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setConfirm({ s, code: deleteCode(s.instituteRollNo || s.name) })}
                      aria-label={`Delete ${s.name}`}
                      className="rounded-md p-1.5 text-muted hover:bg-peach-tint hover:text-rose"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </td>
                </tr>
              )
            )}
          </tbody>
        </table>
      </div>
      {reset && <ResetPasswordDialog studentId={reset.id} name={reset.name} onClose={() => setReset(null)} />}
      {confirm && (
        <ConfirmDeleteDialog
          title={`Remove ${confirm.s.name} from this course?`}
          message={`${confirm.s.name} (${confirm.s.instituteRollNo}) is removed from the roster, with their attendance, answers and marks in this course. This cannot be undone.`}
          code={confirm.code}
          confirmLabel="Remove student"
          onConfirm={() => {
            onDelete(confirm.s);
            setConfirm(null);
          }}
          onCancel={() => setConfirm(null)}
        />
      )}
    </>
  );
}
