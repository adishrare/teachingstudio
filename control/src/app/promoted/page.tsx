"use client";
import Link from "next/link";
import { useState } from "react";
import { UserPlus } from "lucide-react";
import { api, type PromotedAdd } from "@/lib/api";
import { useLoad } from "@/lib/hooks";
import { day } from "@/lib/format";
import { supabase } from "@/lib/supabase";
import { Alert, Badge, btn, Card, Field, inputCls, Table, useAction } from "@/components/ui";
import { can, useMe } from "@/components/Session";

interface SyncRow { email: string; status: string; message: string }

const EDU = (process.env.NEXT_PUBLIC_EDU_FUNCTIONS_URL ?? "").replace(/\/+$/, "");

/** Asks Wingfold Edu to create the accounts (it checks that the caller is Control staff). */
async function syncToEdu(emails: string[]): Promise<{ results: SyncRow[]; error: string }> {
  if (!EDU) return { results: [], error: "Wingfold Edu is not connected here (NEXT_PUBLIC_EDU_FUNCTIONS_URL is not set), so no accounts were created there yet." };
  const { data } = await supabase().auth.getSession();
  const token = data.session?.access_token;
  if (!token) return { results: [], error: "Please sign in again." };
  try {
    const r = await fetch(`${EDU}/promoted-sync`, { method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: JSON.stringify({ emails }) });
    const j = (await r.json()) as { ok?: boolean; results?: SyncRow[]; message?: string };
    return r.ok && j.ok ? { results: j.results ?? [], error: "" } : { results: [], error: j.message ?? "Wingfold Edu did not accept the request." };
  } catch {
    return { results: [], error: "Wingfold Edu could not be reached. Check that the promoted-sync function is deployed, then add the addresses again." };
  }
}

export default function Promoted() {
  const me = useMe();
  const edit = can.plans(me.role);
  const { data, error, reload } = useLoad(() => api.promotedList(), []);
  const [text, setText] = useState("");
  const [out, setOut] = useState<{ add: PromotedAdd; sync: SyncRow[]; syncError: string } | null>(null);
  const { busy, error: err, run } = useAction();
  const add = () => void run(async () => {
    const add = await api.promotedAdd(text);
    const toSync = [...add.added, ...add.already];
    const s = toSync.length ? await syncToEdu(toSync) : { results: [], error: "" };
    setOut({ add, sync: s.results, syncError: s.error });
    if (add.added.length || add.already.length) setText("");
    await reload();
  });
  return (
    <>
      <h1 className="text-2xl font-black">Promoted users</h1>
      <p className="text-sm text-muted">For your own institute. Everyone here gets every feature by default and 200 AI credits a month, served by the free AIs only (never Claude). Credits a person buys are reserved for them. While someone holds bought credits, their unused free credits are shared with the other Promoted users. You can change what one person may use on their customer page.</p>
      {error && <Alert>{error}</Alert>}
      {edit && (
        <Card title="Add people">
          <Field label="E-mail addresses" hint="Paste a list: one per line, or separated by commas or spaces. Each person can then open Wingfold Edu, ask for a sign-in code (OTP) and choose a password.">
            <textarea className={`${inputCls} font-mono`} rows={6} value={text} onChange={(e) => setText(e.target.value)} placeholder={"teacher.one@institute.edu.in\nteacher.two@institute.edu.in"} />
          </Field>
          <div className="mt-3"><button className={btn} disabled={busy || !text.trim()} onClick={add}><UserPlus className="h-4 w-4" /> Add promoted users</button></div>
          {err && <div className="mt-3"><Alert>{err}</Alert></div>}
          {out && (
            <div className="mt-3 space-y-2 text-sm">
              {out.add.added.length > 0 && <Alert kind="ok">Added {out.add.added.length}: {out.add.added.join(", ")}</Alert>}
              {out.add.already.length > 0 && <p>Already promoted: {out.add.already.join(", ")}</p>}
              {out.add.skipped.map((s) => <Alert key={s.email}>{s.email}: {s.reason}</Alert>)}
              {out.add.invalid.length > 0 && <Alert>Not an e-mail address: {out.add.invalid.join(", ")}</Alert>}
              {out.syncError && <Alert>{out.syncError}</Alert>}
              {out.sync.length > 0 && (
                <ul className="list-disc space-y-1 pl-5">
                  {out.sync.map((s) => <li key={s.email}><b>{s.email}</b>: {s.message}</li>)}
                </ul>
              )}
            </div>
          )}
        </Card>
      )}
      <Card title={`Promoted users (${data?.length ?? 0})`}>
        <Table head={["Person", "Since", "AI credits left", "Access", ""]} empty="No promoted users yet.">
          {data?.map((p) => (
            <tr key={p.customerId}>
              <td><Link className="font-bold underline" href={`/customers/detail/?id=${p.customerId}`}>{p.name}</Link><div className="text-xs text-muted">{p.email}</div></td>
              <td>{day(p.since)}</td>
              <td>{p.credits.total} <span className="text-xs text-muted">({p.credits.monthly} of {p.credits.monthlyAllowance} this month)</span></td>
              <td>{p.status !== "active" ? <Badge tone="bad">{p.status}</Badge> : p.overrides ? <Badge tone="warn">changed</Badge> : <Badge tone="good">everything</Badge>}</td>
              <td className="text-right">{edit && <button className="font-bold underline" disabled={busy} onClick={() => { if (confirm(`Remove ${p.email} from Promoted? Their account stays and falls back to the Free plan.`)) void run(async () => { await api.promotedRemove(p.customerId); await reload(); }); }}>Remove</button>}</td>
            </tr>
          ))}
        </Table>
      </Card>
    </>
  );
}
