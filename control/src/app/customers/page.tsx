"use client";
import Link from "next/link";
import { useState } from "react";
import { Plus } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { useLoad } from "@/lib/hooks";
import { api } from "@/lib/api";
import { day } from "@/lib/format";
import type { Customer, Subscription } from "@/lib/types";
import { Alert, Badge, btn, Card, Field, inputCls, Modal, statusTone, Table, useAction } from "@/components/ui";
import { can, useMe } from "@/components/Session";

export default function Customers() {
  const me = useMe();
  const [q, setQ] = useState("");
  const [kind, setKind] = useState("all");
  const [adding, setAdding] = useState(false);
  const { data, error, reload } = useLoad(async () => {
    const [{ data: cs }, { data: ss }] = await Promise.all([
      supabase().from("customers").select("*").order("created_at", { ascending: false }).limit(1000),
      supabase().from("subscriptions_effective").select("customer_id,effective_status,ends_on,plan_id"),
    ]);
    const plans = (await supabase().from("plans").select("id,name")).data ?? [];
    const pn = new Map(plans.map((p: { id: string; name: string }) => [p.id, p.name]));
    const best = new Map<string, { status: string; ends: string | null; plan: string }>();
    const rank: Record<string, number> = { active: 1, trial: 2, grace: 3, scheduled: 4, expired: 5, cancelled: 6, suspended: 7 };
    for (const s of (ss ?? []) as Pick<Subscription, "customer_id" | "effective_status" | "ends_on" | "plan_id">[]) {
      const cur = best.get(s.customer_id);
      if (!cur || (rank[s.effective_status] ?? 9) < (rank[cur.status] ?? 9)) best.set(s.customer_id, { status: s.effective_status, ends: s.ends_on, plan: pn.get(s.plan_id) ?? "" });
    }
    return ((cs ?? []) as Customer[]).map((c) => ({ ...c, sub: best.get(c.id) }));
  }, []);
  const rows = (data ?? []).filter((c) => (kind === "all" || c.kind === kind) && `${c.name} ${c.email ?? ""} ${c.city ?? ""}`.toLowerCase().includes(q.toLowerCase()));
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-2xl font-black">Customers</h1>
        {can.editCustomers(me.role) && <button className={btn} onClick={() => setAdding(true)}><Plus className="h-4 w-4" /> New customer</button>}
      </div>
      {error && <Alert>{error}</Alert>}
      <Card>
        <div className="mb-3 flex flex-wrap gap-2">
          <input aria-label="Search customers" className={`${inputCls} !w-64`} placeholder="Search name, email, city" value={q} onChange={(e) => setQ(e.target.value)} />
          <select aria-label="Customer type" className={`${inputCls} !w-40`} value={kind} onChange={(e) => setKind(e.target.value)}>
            <option value="all">All types</option><option value="institute">Institutes</option><option value="person">Individuals</option>
          </select>
        </div>
        <Table head={["Name", "Type", "Plan", "Subscription", "Ends", "Status"]} empty="No customers match.">
          {rows.map((c) => (
            <tr key={c.id}>
              <td><Link className="font-bold underline" href={`/customers/detail/?id=${c.id}`}>{c.name}</Link><div className="text-xs text-muted">{c.email ?? c.city ?? ""}</div></td>
              <td className="capitalize">{c.kind}</td>
              <td>{c.sub?.plan ?? "None"}</td>
              <td>{c.sub ? <Badge tone={statusTone(c.sub.status)}>{c.sub.status}</Badge> : <span className="text-muted">No subscription</span>}</td>
              <td>{c.sub ? day(c.sub.ends) : ""}</td>
              <td><Badge tone={statusTone(c.status)}>{c.status}</Badge></td>
            </tr>
          ))}
        </Table>
      </Card>
      {adding && <NewCustomer onClose={() => setAdding(false)} onDone={() => { setAdding(false); void reload(); }} />}
    </>
  );
}

function NewCustomer({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const [f, setF] = useState({ kind: "institute", name: "", email: "", phone: "", city: "", country: "India", notes: "" });
  const { busy, error, run } = useAction();
  const set = (k: string, v: string) => setF((p) => ({ ...p, [k]: v }));
  return (
    <Modal title="New customer" onClose={onClose}>
      <form className="space-y-3" onSubmit={async (e) => { e.preventDefault(); if (await run(() => api.customerSave({ id: null, ...f }))) onDone(); }}>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Type"><select className={inputCls} value={f.kind} onChange={(e) => set("kind", e.target.value)}><option value="institute">Institute or university</option><option value="person">Individual (teacher)</option></select></Field>
          <Field label="Name"><input className={inputCls} required value={f.name} onChange={(e) => set("name", e.target.value)} /></Field>
          <Field label="Email" hint={f.kind === "person" ? "The teacher's sign-in email in Wingfold Edu." : "A contact for the institute."}><input className={inputCls} type="email" value={f.email} onChange={(e) => set("email", e.target.value)} /></Field>
          <Field label="Phone"><input className={inputCls} value={f.phone} onChange={(e) => set("phone", e.target.value)} /></Field>
          <Field label="City"><input className={inputCls} value={f.city} onChange={(e) => set("city", e.target.value)} /></Field>
          <Field label="Country"><input className={inputCls} value={f.country} onChange={(e) => set("country", e.target.value)} /></Field>
        </div>
        <Field label="Notes"><textarea className={inputCls} rows={2} value={f.notes} onChange={(e) => set("notes", e.target.value)} /></Field>
        {error && <Alert>{error}</Alert>}
        <button className={btn} disabled={busy}>Create customer</button>
      </form>
    </Modal>
  );
}
