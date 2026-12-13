"use client";
import { useState } from "react";
import { supabase } from "@/lib/supabase";
import { useLoad } from "@/lib/hooks";
import { api } from "@/lib/api";
import { day } from "@/lib/format";
import type { Invite, Role, StaffRow } from "@/lib/types";
import { Alert, Badge, btn, Card, Field, inputCls, Table, useAction } from "@/components/ui";
import { can, useMe } from "@/components/Session";

const ROLES: [Role, string][] = [
  ["owner", "Owner: everything, including staff and settings"],
  ["developer", "Developer: customers, plans, subscriptions"],
  ["finance", "Finance: payments, refunds, subscriptions"],
  ["support", "Support: customer details and linked accounts"],
  ["viewer", "Viewer: read only"],
];

export default function Staff() {
  const me = useMe();
  const { data, error, reload } = useLoad(async () => {
    const [s, i] = await Promise.all([supabase().from("control_staff").select("*").order("created_at"), supabase().from("staff_invites").select("*").is("claimed_at", null)]);
    return { staff: (s.data ?? []) as StaffRow[], invites: (i.data ?? []) as Invite[] };
  }, []);
  const [email, setEmail] = useState(""); const [role, setRole] = useState<Role>("support"); const [note, setNote] = useState("");
  const { busy, error: err, run } = useAction();
  const owner = can.staff(me.role);
  return (
    <>
      <h1 className="text-2xl font-black">Staff</h1>
      {error && <Alert>{error}</Alert>}
      {err && <Alert>{err}</Alert>}
      <Card title="People with access to Wingfold Control">
        <Table head={["Email", "Role", "Status", ""]}>
          {data?.staff.map((s) => (
            <tr key={s.user_id}>
              <td className="break-all font-bold">{s.email}{s.user_id === me.userId && <span className="font-normal text-muted"> (you)</span>}</td>
              <td>{owner ? <select aria-label={`Role of ${s.email}`} className={`${inputCls} !w-36`} value={s.role} onChange={(e) => void run(async () => { await api.staffSet(s.user_id, e.target.value, s.active); await reload(); })}>{ROLES.map(([r]) => <option key={r} value={r} className="capitalize">{r}</option>)}</select> : <span className="capitalize">{s.role}</span>}</td>
              <td><Badge tone={s.active ? "good" : "bad"}>{s.active ? "active" : "turned off"}</Badge></td>
              <td className="text-right">{owner && <button className="font-bold underline" onClick={() => void run(async () => { await api.staffSet(s.user_id, s.role, !s.active); await reload(); })}>{s.active ? "Turn off" : "Turn on"}</button>}</td>
            </tr>
          ))}
        </Table>
        {!!data?.invites.length && (
          <div className="mt-4"><h3 className="mb-1 text-xs font-black uppercase text-muted">Waiting to sign in for the first time</h3>
            <ul className="text-sm">{data.invites.map((i) => <li key={i.email}>{i.email} · <span className="capitalize">{i.role}</span> · invited {day(i.created_at)}</li>)}</ul></div>
        )}
      </Card>
      {owner && (
        <Card title="Add someone">
          <p className="mb-3 text-xs text-muted">They need an account in this project's sign-in list (create the user in Supabase, Authentication, Users). When they first sign in they set up 2-step verification.</p>
          <form className="flex flex-wrap items-end gap-3" onSubmit={async (e) => { e.preventDefault(); setNote(""); if (await run(async () => { const r = await api.staffInvite(email, role); setNote(r.active_now ? "Added. They can sign in now." : "Invited. Access starts when they first sign in with this email."); })) { setEmail(""); void reload(); } }}>
            <div className="min-w-[14rem] flex-1"><Field label="Email"><input className={inputCls} type="email" required value={email} onChange={(e) => setEmail(e.target.value)} /></Field></div>
            <div className="min-w-[14rem]"><Field label="Role"><select className={inputCls} value={role} onChange={(e) => setRole(e.target.value as Role)}>{ROLES.map(([r, d]) => <option key={r} value={r}>{d}</option>)}</select></Field></div>
            <button className={btn} disabled={busy}>Add</button>
          </form>
          {note && <div className="mt-3"><Alert kind="ok">{note}</Alert></div>}
        </Card>
      )}
    </>
  );
}
