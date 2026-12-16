"use client";
import { useCallback, useEffect, useState } from "react";
import { ShieldCheck, UserPlus } from "lucide-react";
import { day } from "@/lib/format";
import { supabase } from "@/lib/supabase";
import { Alert, Badge, btn, Card, Field, inputCls, Table } from "@/components/ui";
import { can, useMe } from "@/components/Session";

interface Admin { id: string; email: string; name: string; role: "institute_admin" | "dept_admin"; department: string | null; since: string }
const EDU = (process.env.NEXT_PUBLIC_EDU_FUNCTIONS_URL ?? "").replace(/\/+$/, "");
const LABEL = { institute_admin: "Institute admin", dept_admin: "Department admin" } as const;

/** Calls the Wingfold Edu function "admin-sync" with this person's Control sign-in; Edu checks they are the owner. */
async function call(body: Record<string, unknown>): Promise<{ ok: boolean; message?: string; admins?: Admin[]; moved?: boolean; unchanged?: boolean }> {
  if (!EDU) return { ok: false, message: "Wingfold Edu is not connected here (NEXT_PUBLIC_EDU_FUNCTIONS_URL is not set)." };
  const { data } = await supabase().auth.getSession();
  const token = data.session?.access_token;
  if (!token) return { ok: false, message: "Please sign in again." };
  try {
    const r = await fetch(`${EDU}/admin-sync`, { method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: JSON.stringify(body) });
    return (await r.json()) as { ok: boolean; message?: string };
  } catch {
    return { ok: false, message: "Wingfold Edu could not be reached. Check that the admin-sync function is deployed." };
  }
}

export default function Admins() {
  const me = useMe();
  const owner = can.staff(me.role);
  const [list, setList] = useState<Admin[] | null>(null);
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<"institute_admin" | "dept_admin">("dept_admin");
  const [dept, setDept] = useState("");
  const load = useCallback(async () => { const r = await call({ action: "list" }); if (r.ok) { setList(r.admins ?? []); setError(""); } else setError(r.message ?? "Could not load the administrators."); }, []);
  useEffect(() => { if (owner) void load(); }, [owner, load]);

  async function act(body: Record<string, unknown>, ok: string) {
    setBusy(true); setNote("");
    const r = await call(body);
    setBusy(false);
    if (!r.ok) { setError(r.message ?? "That did not work."); return false; }
    setError(""); setNote(r.unchanged ? (r.message ?? "No change.") : ok); await load(); return true;
  }
  // Institute-level changes need the person's address typed back, so nobody is changed by a stray click.
  const confirmInst = (a: Admin, what: string) => (prompt(`${what}\nType ${a.email} to confirm.`) ?? "").trim().toLowerCase() === a.email.toLowerCase();
  const change = (a: Admin) => {
    const toInst = a.role === "dept_admin";
    const d = toInst ? null : (prompt(`Which department will ${a.email} administer?`, a.department ?? "") ?? "").trim();
    if (!toInst && !d) return;
    if ((toInst || a.role === "institute_admin") && !confirmInst(a, toInst ? `Make ${a.email} the institute admin.` : `Change ${a.email} from institute admin to department admin of ${d}.`)) return;
    void act({ action: "set", email: a.email, role: toInst ? "institute_admin" : "dept_admin", department: d }, toInst ? "Now institute admin." : `Now department admin of ${d}.`);
  };
  const remove = (a: Admin) => {
    if (a.role === "institute_admin" ? !confirmInst(a, `Remove ${a.email} as institute admin.`) : !confirm(`Remove ${a.email} as department admin of ${a.department}?`)) return;
    void act({ action: "revoke", id: a.id }, "Removed. They can still sign in as a teacher.");
  };
  async function add(e: React.FormEvent) {
    e.preventDefault();
    if (role === "institute_admin" && (prompt(`Appoint ${email} as institute admin.\nType the address to confirm.`) ?? "").trim().toLowerCase() !== email.trim().toLowerCase()) return;
    if (await act({ action: "set", email, role, department: dept }, "Appointed. If they had no account, they can open Wingfold Edu, ask for a sign-in code and choose a password.")) { setEmail(""); setDept(""); }
  }
  const depts = [...new Set((list ?? []).map((a) => a.department).filter(Boolean))] as string[];

  return (
    <>
      <h1 className="text-2xl font-black">Edu administrators</h1>
      <p className="text-sm text-muted">Appoint, move and remove the institute admin and department admins of Wingfold Edu from here. Each change is written to the Edu admin audit log. Students&apos; accounts are never changed.</p>
      {!owner && <Alert>Only the owner can change administrators.</Alert>}
      {owner && (
        <>
          {error && <Alert>{error}</Alert>}
          {note && <Alert kind="ok">{note}</Alert>}
          <Card title="Appoint">
            <form className="flex flex-wrap items-end gap-3" onSubmit={add}>
              <Field label="E-mail address"><input className={inputCls} type="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="name@institute.edu.in" /></Field>
              <Field label="Role"><select className={inputCls} value={role} onChange={(e) => setRole(e.target.value as "institute_admin" | "dept_admin")}><option value="dept_admin">Department admin</option><option value="institute_admin">Institute admin</option></select></Field>
              {role === "dept_admin" && <Field label="Department"><input className={inputCls} list="depts" required value={dept} onChange={(e) => setDept(e.target.value)} placeholder="ECE" /><datalist id="depts">{depts.map((d) => <option key={d} value={d} />)}</datalist></Field>}
              <button className={btn} disabled={busy || !email.trim() || (role === "dept_admin" && !dept.trim())}><UserPlus className="h-4 w-4" /> Appoint</button>
            </form>
            <p className="mt-2 text-xs text-muted">A person with no account gets one; they sign in with an e-mailed code and then choose a password. Appointing someone who already holds the other admin role moves them.</p>
          </Card>
          <Card title={`Current administrators (${list?.length ?? 0})`}>
            <Table head={["Person", "Role", "Department", "Since", ""]} empty={list ? "No administrators yet." : "Loading…"}>
              {list?.map((a) => (
                <tr key={a.id}>
                  <td><b>{a.name || a.email}</b><div className="break-all text-xs text-muted">{a.email}</div></td>
                  <td><Badge tone={a.role === "institute_admin" ? "good" : "warn"}><ShieldCheck className="mr-1 inline h-3 w-3" aria-hidden />{LABEL[a.role]}</Badge></td>
                  <td>{a.department ?? "All departments"}</td>
                  <td>{day(a.since)}</td>
                  <td className="space-x-3 text-right">
                    <button className="font-bold underline" disabled={busy} onClick={() => change(a)}>{a.role === "institute_admin" ? "Make department admin" : "Make institute admin"}</button>
                    <button className="font-bold text-red-700 underline" disabled={busy} onClick={() => remove(a)}>Remove</button>
                  </td>
                </tr>
              ))}
            </Table>
          </Card>
        </>
      )}
    </>
  );
}
