"use client";
import Link from "next/link";
import { Suspense, useState } from "react";
import { useSearchParams } from "next/navigation";
import { Plus } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { useLoad } from "@/lib/hooks";
import { api, type CreditBalance } from "@/lib/api";
import { CHANNEL, day, money, netMinor, stamp, toMinor } from "@/lib/format";
import type { AuditRow, Channel, Customer, EntitlementKey, Entitlements, Payment, Plan, Subscription } from "@/lib/types";
import { Alert, Badge, btn, btn2, Card, Field, inputCls, Modal, statusTone, Table, useAction } from "@/components/ui";
import { can, useMe } from "@/components/Session";
import { EntitlementEditor } from "@/components/EntitlementEditor";

type Account = { id: string; email: string; edu_role: string; note: string | null };
type Domain = { domain: string };
type LedgerRow = { id: number; at: string; bucket: string; delta: number; kind: string; action: string | null; reason: string | null };

export default function Page() {
  return <Suspense fallback={<p className="text-muted">Opening…</p>}><Detail /></Suspense>;
}

function Detail() {
  const id = useSearchParams().get("id") ?? "";
  const me = useMe();
  const [tab, setTab] = useState<"overview" | "subs" | "pay" | "access" | "history">("overview");
  const { data, error, reload } = useLoad(async () => {
    const sb = supabase();
    const [c, s, p, a, d, pl, k, au] = await Promise.all([
      sb.from("customers").select("*").eq("id", id).maybeSingle(),
      sb.from("subscriptions_effective").select("*").eq("customer_id", id).order("starts_on", { ascending: false }),
      sb.from("payments").select("*").eq("customer_id", id).order("paid_at", { ascending: false }),
      sb.from("customer_accounts").select("id,email,edu_role,note").eq("customer_id", id).order("email"),
      sb.from("customer_domains").select("domain").eq("customer_id", id),
      sb.from("plans").select("*").order("sort"),
      sb.from("entitlement_keys").select("*").order("sort"),
      sb.from("audit_log").select("*").eq("entity", "customer").eq("entity_id", id).order("at", { ascending: false }).limit(100),
    ]);
    if (!c.data) throw new Error("Customer not found.");
    const ent = await api.entitlements(id).catch(() => null);
    const credits = await api.credits(id).catch(() => null);
    const ledger = ((await sb.from("credit_ledger").select("id,at,bucket,delta,kind,action,reason").eq("customer_id", id).order("at", { ascending: false }).limit(30)).data ?? []) as LedgerRow[];
    return { c: c.data as Customer, subs: (s.data ?? []) as Subscription[], pays: (p.data ?? []) as Payment[], accts: (a.data ?? []) as Account[], doms: (d.data ?? []) as Domain[], plans: (pl.data ?? []) as Plan[], keys: (k.data ?? []) as EntitlementKey[], audit: (au.data ?? []) as AuditRow[], ent: ent as Entitlements | null, credits, ledger };
  }, [id]);
  if (!id) return <Alert>Choose a customer from the list.</Alert>;
  if (error) return <Alert>{error}</Alert>;
  if (!data) return <p className="text-muted">Opening…</p>;
  const { c } = data;
  const tabs = [["overview", "Overview"], ["subs", `Subscriptions (${data.subs.length})`], ["pay", `Payments (${data.pays.length})`], ["access", "Access and accounts"], ["history", "History"]] as const;
  return (
    <>
      <div>
        <Link href="/customers/" className="text-xs font-bold underline">All customers</Link>
        <div className="mt-1 flex flex-wrap items-center gap-2">
          <h1 className="text-2xl font-black">{c.name}</h1>
          <Badge>{c.kind === "institute" ? "Institute" : "Individual"}</Badge>
          <Badge tone={statusTone(c.status)}>{c.status}</Badge>
          {data.ent && <Badge tone={data.ent.entitled ? "good" : "bad"}>{data.ent.entitled ? `Allowed: ${data.ent.plan?.name} (${data.ent.status})` : "Not allowed to use the app"}</Badge>}
        </div>
      </div>
      <div role="tablist" className="flex flex-wrap gap-1 border-b border-stone">
        {tabs.map(([k, label]) => (
          <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)} className={`rounded-t-lg px-3 py-2 text-sm font-bold ${tab === k ? "bg-cocoa text-white" : "text-cocoa hover:bg-stone/50"}`}>{label}</button>
        ))}
      </div>
      {tab === "overview" && <Overview c={c} role={me.role} onSaved={reload} />}
      {tab === "subs" && <Subs data={data} role={me.role} onChanged={reload} />}
      {tab === "pay" && <Pays data={data} role={me.role} onChanged={reload} />}
      {tab === "access" && <Access data={data} role={me.role} onChanged={reload} />}
      {tab === "history" && (
        <Card title="Changes to this customer">
          <Table head={["When", "Who", "What"]} empty="No history yet.">
            {data.audit.map((a) => <tr key={a.id}><td className="whitespace-nowrap">{stamp(a.at)}</td><td>{a.actor_email ?? a.actor_kind}</td><td>{a.action}{a.reason ? ` · ${a.reason}` : ""}</td></tr>)}
          </Table>
        </Card>
      )}
    </>
  );
}

function Overview({ c, role, onSaved }: { c: Customer; role: string; onSaved: () => void }) {
  const [f, setF] = useState({ name: c.name, email: c.email ?? "", phone: c.phone ?? "", city: c.city ?? "", country: c.country, notes: c.notes, status: c.status });
  const { busy, error, run } = useAction();
  const [saved, setSaved] = useState(false);
  const set = (k: string, v: string) => { setSaved(false); setF((p) => ({ ...p, [k]: v })); };
  const edit = can.editCustomers(role);
  return (
    <Card title="Details">
      <form className="space-y-3" onSubmit={async (e) => { e.preventDefault(); if (await run(() => api.customerSave({ id: c.id, kind: c.kind, ...f }))) { setSaved(true); onSaved(); } }}>
        <fieldset disabled={!edit} className="grid gap-3 sm:grid-cols-2">
          <Field label="Name"><input className={inputCls} required value={f.name} onChange={(e) => set("name", e.target.value)} /></Field>
          <Field label="Email"><input className={inputCls} type="email" value={f.email} onChange={(e) => set("email", e.target.value)} /></Field>
          <Field label="Phone"><input className={inputCls} value={f.phone} onChange={(e) => set("phone", e.target.value)} /></Field>
          <Field label="City"><input className={inputCls} value={f.city} onChange={(e) => set("city", e.target.value)} /></Field>
          <Field label="Country"><input className={inputCls} value={f.country} onChange={(e) => set("country", e.target.value)} /></Field>
          <Field label="Status" hint="Suspended or closed customers lose access in the app straight away."><select className={inputCls} disabled={!can.statusChange(role)} value={f.status} onChange={(e) => set("status", e.target.value)}><option value="active">Active</option><option value="suspended">Suspended</option><option value="closed">Closed</option></select></Field>
          <div className="sm:col-span-2"><Field label="Notes"><textarea className={inputCls} rows={3} value={f.notes} onChange={(e) => set("notes", e.target.value)} /></Field></div>
        </fieldset>
        {error && <Alert>{error}</Alert>}{saved && <Alert kind="ok">Saved.</Alert>}
        {edit ? <button className={btn} disabled={busy}>Save changes</button> : <p className="text-xs text-muted">Your role can read this but not change it.</p>}
      </form>
    </Card>
  );
}

type D = { c: Customer; subs: Subscription[]; pays: Payment[]; accts: Account[]; doms: Domain[]; plans: Plan[]; keys: EntitlementKey[]; ent: Entitlements | null; credits: CreditBalance | null; ledger: LedgerRow[] };

function Subs({ data, role, onChanged }: { data: D; role: string; onChanged: () => void }) {
  const [edit, setEdit] = useState<Subscription | "new" | null>(null);
  const plan = new Map(data.plans.map((p) => [p.id, p]));
  return (
    <>
      <Card title="Subscriptions" action={can.subscriptions(role) && <button className={btn} onClick={() => setEdit("new")}><Plus className="h-4 w-4" /> Add subscription</button>}>
        <Table head={["Plan", "Status", "Channel", "From", "To", ""]} empty="No subscription yet.">
          {data.subs.map((s) => (
            <tr key={s.id}>
              <td className="font-bold">{plan.get(s.plan_id)?.name}{s.contract_ref ? <div className="text-xs font-normal text-muted">Contract {s.contract_ref}</div> : null}</td>
              <td><Badge tone={statusTone(s.effective_status)}>{s.effective_status}</Badge></td>
              <td>{CHANNEL[s.channel]}</td><td>{day(s.starts_on)}</td><td>{day(s.ends_on)}</td>
              <td className="text-right">{can.subscriptions(role) && <button className="font-bold underline" onClick={() => setEdit(s)}>Edit</button>}</td>
            </tr>
          ))}
        </Table>
      </Card>
      {data.ent && (
        <Card title="What this customer can use right now">
          {!data.ent.entitled ? <p className="text-sm text-muted">Nothing: {data.ent.status === "none" ? "there is no current subscription and no Free plan to fall back to." : `the customer is ${data.ent.status}.`}</p> : (
            <div className="grid gap-4 sm:grid-cols-2">
              <ul className="space-y-1 text-sm">
                {data.keys.filter((k) => k.kind === "limit" && k.key in data.ent!.limits).map((k) => <li key={k.key} className="flex justify-between"><span>{k.label}</span><b>{data.ent!.limits[k.key] === null ? "Unlimited" : `${data.ent!.limits[k.key]} ${k.unit ?? ""}`}</b></li>)}
                {!Object.keys(data.ent.limits).length && <li className="text-muted">No limits set on this plan yet.</li>}
              </ul>
              <ul className="space-y-1 text-sm">
                {data.keys.filter((k) => k.kind === "feature").map((k) => <li key={k.key} className="flex justify-between"><span>{k.label}</span><b className={data.ent!.features[k.key] ? "text-good" : "text-muted"}>{data.ent!.features[k.key] ? "On" : "Off"}</b></li>)}
              </ul>
            </div>
          )}
        </Card>
      )}
      <CreditsCard customerId={data.c.id} credits={data.credits} ledger={data.ledger} role={role} onChanged={onChanged} />
      {edit && <SubForm customer={data.c} sub={edit === "new" ? null : edit} plans={data.plans} keys={data.keys} onClose={() => setEdit(null)} onDone={() => { setEdit(null); onChanged(); }} />}
    </>
  );
}

function SubForm({ customer, sub, plans, keys, onClose, onDone }: { customer: Customer; sub: Subscription | null; plans: Plan[]; keys: EntitlementKey[]; onClose: () => void; onDone: () => void }) {
  const usable = plans.filter((p) => p.active && (p.audience === "any" || p.audience === customer.kind));
  const today = new Date().toISOString().slice(0, 10);
  const [f, setF] = useState({
    plan: sub?.plan_id ?? usable[0]?.id ?? "", status: sub?.status ?? "active", channel: (sub?.channel ?? (customer.kind === "institute" ? "contract" : "play_store")) as Channel,
    starts_on: sub?.starts_on ?? today, ends_on: sub?.ends_on ?? "", grace_days: String(sub?.grace_days ?? 7), contract_ref: sub?.contract_ref ?? "", external_ref: sub?.external_ref ?? "", auto_renew: sub?.auto_renew ?? false, note: sub?.note ?? "",
  });
  const [lim, setLim] = useState(sub?.limits_override ?? {});
  const [fea, setFea] = useState(sub?.features_override ?? {});
  const { busy, error, run } = useAction();
  const set = (k: string, v: string | boolean) => setF((p) => ({ ...p, [k]: v }));
  return (
    <Modal title={sub ? "Edit subscription" : "Add subscription"} onClose={onClose}>
      <form className="space-y-4" onSubmit={async (e) => { e.preventDefault(); if (await run(() => api.subscriptionSave({ id: sub?.id ?? null, customer: customer.id, plan: f.plan, status: f.status, channel: f.channel, starts_on: f.starts_on, ends_on: f.ends_on || null, grace_days: Number(f.grace_days || 0), limits: lim, features: fea, contract_ref: f.contract_ref, auto_renew: f.auto_renew, external_ref: f.external_ref, note: f.note }))) onDone(); }}>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Plan"><select className={inputCls} required value={f.plan} onChange={(e) => set("plan", e.target.value)}>{usable.map((p) => <option key={p.id} value={p.id}>{p.name}{p.is_draft ? " (draft)" : ""}</option>)}</select></Field>
          <Field label="Status"><select className={inputCls} value={f.status} onChange={(e) => set("status", e.target.value)}><option value="active">Active</option><option value="trial">Trial</option><option value="suspended">Suspended</option><option value="cancelled">Cancelled</option></select></Field>
          <Field label="Paid through" hint="Manual is for the Founding and Promoted plans only. Other plans: pick how it was paid, or set the status to Trial."><select className={inputCls} value={f.channel} onChange={(e) => set("channel", e.target.value)}>{Object.entries(CHANNEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
          <Field label="Starts"><input type="date" className={inputCls} required value={f.starts_on} onChange={(e) => set("starts_on", e.target.value)} /></Field>
          <Field label="Ends" hint="Leave empty for open-ended."><input type="date" className={inputCls} value={f.ends_on} onChange={(e) => set("ends_on", e.target.value)} /></Field>
          <Field label="Grace days after the end" hint="Access continues this long after the end date."><input type="number" min={0} className={inputCls} value={f.grace_days} onChange={(e) => set("grace_days", e.target.value)} /></Field>
          {customer.kind === "institute" && <Field label="Contract reference"><input className={inputCls} value={f.contract_ref} onChange={(e) => set("contract_ref", e.target.value)} /></Field>}
          <Field label="Store or gateway reference" hint="Purchase token or subscription id."><input className={inputCls} value={f.external_ref} onChange={(e) => set("external_ref", e.target.value)} /></Field>
        </div>
        <label className="flex items-center gap-2 text-sm font-bold"><input type="checkbox" checked={f.auto_renew} onChange={(e) => set("auto_renew", e.target.checked)} /> Renews automatically</label>
        <div>
          <h3 className="mb-1 text-sm font-black">Changes for this customer only</h3>
          <p className="mb-2 text-xs text-muted">For example a contract with 2000 students on top of the plan. Leave as “Same as plan” to follow the plan.</p>
          <EntitlementEditor override keys={keys} limits={lim} features={fea} onChange={(l, ff) => { setLim(l); setFea(ff); }} />
        </div>
        <Field label="Note"><textarea className={inputCls} rows={2} value={f.note} onChange={(e) => set("note", e.target.value)} /></Field>
        {error && <Alert>{error}</Alert>}
        <button className={btn} disabled={busy}>Save subscription</button>
      </form>
    </Modal>
  );
}

function Pays({ data, role, onChanged }: { data: D; role: string; onChanged: () => void }) {
  const [adding, setAdding] = useState(false);
  const [refund, setRefund] = useState<Payment | null>(null);
  const done = (p: Payment) => data.pays.filter((x) => x.refers_to === p.id && x.status === "succeeded").reduce((a, x) => a + x.amount_minor, 0);
  const { run, error } = useAction();
  return (
    <>
      <Card title={`Payments · net ${money(netMinor(data.pays))}`} action={can.payments(role) && <button className={btn} onClick={() => setAdding(true)}><Plus className="h-4 w-4" /> Record payment</button>}>
        {error && <Alert>{error}</Alert>}
        <Table head={["Date", "Type", "Amount", "Channel", "Transaction", "Status", ""]} empty="No payments recorded.">
          {data.pays.map((p) => (
            <tr key={p.id}>
              <td className="whitespace-nowrap">{day(p.paid_at)}</td>
              <td>{p.kind === "refund" ? "Refund" : "Payment"}</td>
              <td className="font-bold">{p.kind === "refund" ? "-" : ""}{money(p.amount_minor, p.currency)}{p.fee_minor ? <div className="text-xs font-normal text-muted">fee {money(p.fee_minor, p.currency)}</div> : null}</td>
              <td>{CHANNEL[p.channel]}</td>
              <td className="break-all text-xs">{p.external_txn_id ?? "none"}{p.payer_name ? <div className="text-muted">{p.payer_name}</div> : null}</td>
              <td><Badge tone={statusTone(p.status)}>{p.status}</Badge></td>
              <td className="whitespace-nowrap text-right">
                {can.payments(role) && p.status === "pending" && <><button className="font-bold underline" onClick={() => void run(async () => { await api.paymentSettle(p.id, "succeeded"); onChanged(); })}>Mark paid</button> · <button className="font-bold underline" onClick={() => void run(async () => { await api.paymentSettle(p.id, "failed"); onChanged(); })}>Failed</button></>}
                {can.payments(role) && p.kind === "payment" && p.status === "succeeded" && done(p) < p.amount_minor && <button className="font-bold underline" onClick={() => setRefund(p)}>Refund</button>}
              </td>
            </tr>
          ))}
        </Table>
      </Card>
      {adding && <PayForm data={data} onClose={() => setAdding(false)} onDone={() => { setAdding(false); onChanged(); }} />}
      {refund && <RefundForm pay={refund} left={refund.amount_minor - done(refund)} onClose={() => setRefund(null)} onDone={() => { setRefund(null); onChanged(); }} />}
    </>
  );
}

function PayForm({ data, onClose, onDone }: { data: D; onClose: () => void; onDone: () => void }) {
  const [f, setF] = useState({ channel: (data.c.kind === "institute" ? "contract" : "play_store") as Channel, txn: "", amount: "", currency: "INR", fee: "", status: "succeeded", paid: new Date().toISOString().slice(0, 10), payer_name: "", payer_email: data.c.email ?? "", method: "", sub: data.subs[0]?.id ?? "", note: "" });
  const { busy, error, run, setError } = useAction();
  const [dup, setDup] = useState(false);
  const set = (k: string, v: string) => setF((p) => ({ ...p, [k]: v }));
  return (
    <Modal title="Record a payment" onClose={onClose}>
      <form className="space-y-3" onSubmit={async (e) => {
        e.preventDefault();
        const amount = toMinor(f.amount); const fee = f.fee ? toMinor(f.fee) : 0;
        if (amount === null || amount <= 0) return setError("Enter the amount as a number such as 499 or 1499.50.");
        if (fee === null) return setError("Enter the fee as a number or leave it empty.");
        let result: { duplicate: boolean } | null = null;
        const ok = await run(async () => { result = await api.paymentRecord({ customer: data.c.id, subscription: f.sub || null, channel: f.channel, txn: f.txn, amount_minor: amount, currency: f.currency, tax_minor: 0, fee_minor: fee, status: f.status, paid_at: new Date(f.paid + "T12:00:00").toISOString(), payer_name: f.payer_name, payer_email: f.payer_email, method: f.method, note: f.note }); });
        if (ok && (result as { duplicate: boolean } | null)?.duplicate) { setDup(true); return; }
        if (ok) onDone();
      }}>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Received through"><select className={inputCls} value={f.channel} onChange={(e) => set("channel", e.target.value)}>{Object.entries(CHANNEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
          <Field label="Transaction ID" hint={f.channel === "contract" || f.channel === "manual" ? "Cheque, UTR or invoice number, if any." : "Required. Recording the same one twice is ignored."}><input className={inputCls} value={f.txn} onChange={(e) => set("txn", e.target.value)} /></Field>
          <Field label="Amount"><input className={inputCls} inputMode="decimal" required placeholder="499" value={f.amount} onChange={(e) => set("amount", e.target.value)} /></Field>
          <Field label="Currency"><select className={inputCls} value={f.currency} onChange={(e) => set("currency", e.target.value)}><option>INR</option><option>USD</option><option>EUR</option></select></Field>
          <Field label="Store or gateway fee" hint="Optional."><input className={inputCls} inputMode="decimal" value={f.fee} onChange={(e) => set("fee", e.target.value)} /></Field>
          <Field label="Status"><select className={inputCls} value={f.status} onChange={(e) => set("status", e.target.value)}><option value="succeeded">Received</option><option value="pending">Pending</option></select></Field>
          <Field label="Date"><input type="date" className={inputCls} required value={f.paid} onChange={(e) => set("paid", e.target.value)} /></Field>
          <Field label="Method"><input className={inputCls} placeholder="UPI, card, bank transfer…" value={f.method} onChange={(e) => set("method", e.target.value)} /></Field>
          <Field label="Paid by (name)"><input className={inputCls} value={f.payer_name} onChange={(e) => set("payer_name", e.target.value)} /></Field>
          <Field label="Paid by (email)"><input className={inputCls} type="email" value={f.payer_email} onChange={(e) => set("payer_email", e.target.value)} /></Field>
          <Field label="For subscription"><select className={inputCls} value={f.sub} onChange={(e) => set("sub", e.target.value)}><option value="">Not linked</option>{data.subs.map((s) => <option key={s.id} value={s.id}>{data.plans.find((p) => p.id === s.plan_id)?.name} · {day(s.starts_on)}</option>)}</select></Field>
        </div>
        <Field label="Note"><textarea className={inputCls} rows={2} value={f.note} onChange={(e) => set("note", e.target.value)} /></Field>
        {error && <Alert>{error}</Alert>}
        {dup && <Alert>This transaction was already recorded, so nothing new was added.</Alert>}
        <p className="text-xs text-muted">Payments cannot be edited or deleted afterwards. A mistake is fixed with a refund and a new entry.</p>
        <button className={btn} disabled={busy}>Record payment</button>
      </form>
    </Modal>
  );
}

function RefundForm({ pay, left, onClose, onDone }: { pay: Payment; left: number; onClose: () => void; onDone: () => void }) {
  const [amount, setAmount] = useState(String(left / 100)); const [txn, setTxn] = useState(""); const [note, setNote] = useState("");
  const { busy, error, run, setError } = useAction();
  return (
    <Modal title="Refund" onClose={onClose}>
      <form className="space-y-3" onSubmit={async (e) => { e.preventDefault(); const m = toMinor(amount); if (m === null || m <= 0) return setError("Enter the amount as a number."); if (await run(() => api.paymentRefund(pay.id, m, txn, note))) onDone(); }}>
        <p className="text-sm">Up to {money(left, pay.currency)} can still be refunded on this payment.</p>
        <Field label="Refund amount"><input className={inputCls} inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} /></Field>
        <Field label="Refund transaction ID" hint="Optional."><input className={inputCls} value={txn} onChange={(e) => setTxn(e.target.value)} /></Field>
        <Field label="Reason"><input className={inputCls} required value={note} onChange={(e) => setNote(e.target.value)} /></Field>
        {error && <Alert>{error}</Alert>}
        <button className={btn} disabled={busy}>Record refund</button>
      </form>
    </Modal>
  );
}

function Access({ data, role, onChanged }: { data: D; role: string; onChanged: () => void }) {
  const [email, setEmail] = useState(""); const [eduRole, setEduRole] = useState("teacher"); const [domain, setDomain] = useState("");
  const { busy, error, run } = useAction();
  const edit = can.editCustomers(role);
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Card title="Wingfold Edu accounts">
        <p className="mb-3 text-xs text-muted">Link a sign-in email in Wingfold Edu to this customer, so the app knows which plan applies to it.</p>
        <Table head={["Email", "Role in Edu", ""]} empty="No accounts linked.">
          {data.accts.map((a) => <tr key={a.id}><td className="break-all">{a.email}</td><td>{a.edu_role.replace("_", " ")}</td><td className="text-right">{edit && <button className="font-bold underline" onClick={() => void run(async () => { await api.accountUnlink(a.id); onChanged(); })}>Remove</button>}</td></tr>)}
        </Table>
        {edit && (
          <form className="mt-3 flex flex-wrap items-end gap-2" onSubmit={async (e) => { e.preventDefault(); if (await run(() => api.accountLink(data.c.id, email, eduRole, ""))) { setEmail(""); onChanged(); } }}>
            <div className="min-w-[12rem] flex-1"><Field label="Email"><input className={inputCls} type="email" required value={email} onChange={(e) => setEmail(e.target.value)} /></Field></div>
            <Field label="Role"><select className={inputCls} value={eduRole} onChange={(e) => setEduRole(e.target.value)}><option value="teacher">Teacher</option><option value="student">Student</option><option value="dept_admin">Department admin</option><option value="institute_admin">Institute admin</option><option value="collaborator">Collaborator</option></select></Field>
            <button className={btn} disabled={busy}>Link</button>
          </form>
        )}
        {error && <div className="mt-3"><Alert>{error}</Alert></div>}
      </Card>
      {data.c.kind === "institute" && (
        <Card title="Email domains">
          <p className="mb-3 text-xs text-muted">Everyone who signs in with an email at these domains counts as part of this institute.</p>
          <ul className="space-y-1">
            {data.doms.map((d) => <li key={d.domain} className="flex items-center justify-between text-sm"><b>@{d.domain}</b>{can.plans(role) && <button className="font-bold underline" onClick={() => void run(async () => { await api.domainSet(data.c.id, d.domain, false); onChanged(); })}>Remove</button>}</li>)}
            {!data.doms.length && <li className="text-sm text-muted">No domain added.</li>}
          </ul>
          {can.plans(role) && (
            <form className="mt-3 flex items-end gap-2" onSubmit={async (e) => { e.preventDefault(); if (await run(() => api.domainSet(data.c.id, domain, true))) { setDomain(""); onChanged(); } }}>
              <div className="flex-1"><Field label="Add a domain"><input className={inputCls} required placeholder="institute.edu.in" value={domain} onChange={(e) => setDomain(e.target.value)} /></Field></div>
              <button className={btn2} disabled={busy}>Add</button>
            </form>
          )}
        </Card>
      )}
    </div>
  );
}

function CreditsCard({ customerId, credits, ledger, role, onChanged }: { customerId: string; credits: CreditBalance | null; ledger: LedgerRow[]; role: string; onChanged: () => void }) {
  const [amount, setAmount] = useState("");
  const [bucket, setBucket] = useState<"purchased" | "signup">("purchased");
  const [reason, setReason] = useState("");
  const { busy, error, run } = useAction();
  const allowed = can.subscriptions(role);
  return (
    <Card title="AI credits">
      {credits && (
        <div className="grid gap-2 text-sm sm:grid-cols-4">
          <div><div className="text-xs text-muted">Left in total</div><b className="text-xl">{credits.total}</b></div>
          <div><div className="text-xs text-muted">This month&apos;s allowance</div><b>{credits.monthly} of {credits.monthlyAllowance}</b></div>
          <div><div className="text-xs text-muted">Free gift</div><b>{credits.signup}</b></div>
          <div><div className="text-xs text-muted">Bought</div><b>{credits.purchased}</b></div>
        </div>
      )}
      {allowed && (
        <form className="mt-4 grid gap-3 sm:grid-cols-[8rem_10rem_1fr_auto]" onSubmit={async (e) => {
          e.preventDefault();
          const n = Number(amount);
          if (!Number.isInteger(n) || n === 0) return;
          if (await run(() => api.creditGrant(customerId, n, bucket, reason))) { setAmount(""); setReason(""); onChanged(); }
        }}>
          <Field label="Credits" hint="Use a minus sign to take some back."><input className={inputCls} inputMode="numeric" required value={amount} onChange={(e) => setAmount(e.target.value)} /></Field>
          <Field label="Add to"><select className={inputCls} value={bucket} onChange={(e) => setBucket(e.target.value as "purchased" | "signup")}><option value="purchased">Bought</option><option value="signup">Free gift</option></select></Field>
          <Field label="Why"><input className={inputCls} required value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Top-up paid by UPI, goodwill, correction…" /></Field>
          <div className="self-end"><button className={btn} disabled={busy}>Add credits</button></div>
        </form>
      )}
      {error && <Alert>{error}</Alert>}
      <div className="mt-4">
        <Table head={["When", "What", "Credits", "Note"]} empty="No credit activity yet.">
          {ledger.map((l) => (
            <tr key={l.id}>
              <td>{stamp(l.at)}</td>
              <td className="capitalize">{l.kind}{l.action ? ` · ${l.action}` : ""}<div className="text-xs text-muted">{l.bucket === "signup" ? "free gift" : l.bucket === "purchased" ? "bought" : "monthly"}</div></td>
              <td className={l.delta < 0 ? "font-bold" : "font-bold text-good"}>{l.delta > 0 ? `+${l.delta}` : l.delta}</td>
              <td className="text-xs text-muted">{l.reason ?? ""}</td>
            </tr>
          ))}
        </Table>
      </div>
    </Card>
  );
}
