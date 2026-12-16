"use client";
import { useCallback, useEffect, useState } from "react";
import { LayoutGrid, Plus } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { Alert, Badge, btn, btn2, Card, Field, inputCls, Modal, Table } from "@/components/ui";
import { can, useMe } from "@/components/Session";

interface StoreApp { code: string; name: string; tagline: string; description: string; category: string; icon: string; audience: string; route: string; price_inr: number; institute_price_inr: number | null; active: boolean; sort: number; pending: number; paid: number }
const EDU = (process.env.NEXT_PUBLIC_EDU_FUNCTIONS_URL ?? "").replace(/\/+$/, "");
const CATEGORIES = [["simulator", "Simulator"], ["practice", "Practice"], ["tool", "Tool"], ["reference", "Reference"]];
const ICONS = ["app", "circuit", "calculator", "flask", "chart", "book", "pencil", "brain"];
const AUDIENCES = [["both", "Teachers and students"], ["teacher", "Teachers only"], ["student", "Students only"]];
const EMPTY = { code: "", name: "", tagline: "", description: "", category: "tool", icon: "app", audience: "both", route: "", price_inr: "0", institute_price_inr: "", active: true, sort: "0" };
type Form = typeof EMPTY;

/** Calls the Wingfold Edu function "store-sync" with this person's Control sign-in; Edu checks they are the owner. */
async function call(body: Record<string, unknown>): Promise<{ ok: boolean; message?: string; apps?: StoreApp[]; created?: boolean }> {
  if (!EDU) return { ok: false, message: "Wingfold Edu is not connected here (NEXT_PUBLIC_EDU_FUNCTIONS_URL is not set)." };
  const { data } = await supabase().auth.getSession();
  const token = data.session?.access_token;
  if (!token) return { ok: false, message: "Please sign in again." };
  try {
    const r = await fetch(`${EDU}/store-sync`, { method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: JSON.stringify(body) });
    return (await r.json()) as { ok: boolean; message?: string };
  } catch {
    return { ok: false, message: "Wingfold Edu could not be reached. Check that the store-sync function is deployed." };
  }
}

export default function Store() {
  const me = useMe();
  const owner = can.staff(me.role);
  const [list, setList] = useState<StoreApp[] | null>(null);
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState<(Form & { isNew: boolean }) | null>(null);
  const load = useCallback(async () => { const r = await call({ action: "list" }); if (r.ok) { setList(r.apps ?? []); setError(""); } else setError(r.message ?? "Could not load the apps."); }, []);
  useEffect(() => { if (owner) void load(); }, [owner, load]);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!form) return;
    setBusy(true); setNote("");
    const { isNew, ...f } = form;
    const r = await call({ action: "save", ...f, price_inr: f.price_inr, institute_price_inr: f.institute_price_inr });
    setBusy(false);
    if (!r.ok) return setError(r.message ?? "That did not work.");
    setError(""); setNote(isNew ? "App added." : "Saved."); setForm(null); await load();
  }
  const edit = (a: StoreApp) => setForm({ code: a.code, name: a.name, tagline: a.tagline, description: a.description, category: a.category, icon: a.icon, audience: a.audience, route: a.route, price_inr: String(a.price_inr), institute_price_inr: a.institute_price_inr === null ? "" : String(a.institute_price_inr), active: a.active, sort: String(a.sort), isNew: false });
  const toggle = async (a: StoreApp) => {
    if (a.active && !confirm(`Switch off ${a.name}? People who own it will not be able to open it until you switch it on again.`)) return;
    setBusy(true);
    const r = await call({ action: "save", ...a, price_inr: String(a.price_inr), institute_price_inr: a.institute_price_inr === null ? "" : String(a.institute_price_inr), active: !a.active });
    setBusy(false);
    if (!r.ok) return setError(r.message ?? "That did not work.");
    setError(""); setNote(a.active ? "Switched off." : "Switched on."); await load();
  };
  const set = (k: keyof Form, v: string | boolean) => setForm((f) => (f ? { ...f, [k]: v } : f));

  return (
    <>
      <h1 className="text-2xl font-black">App Store</h1>
      <p className="text-sm text-muted">Keep the apps that teachers and students see in the Wingfold Edu App Store: price (0 is free), who each app is for, and on or off. Each change is written to the Edu audit log. Payments are confirmed by the institute admin in Wingfold Edu (Administration, App Store orders).</p>
      {!owner && <Alert>Only the owner can change the App Store.</Alert>}
      {owner && (
        <>
          {error && <Alert>{error}</Alert>}
          {note && <Alert kind="ok">{note}</Alert>}
          <Card title={`Apps (${list?.length ?? 0})`} action={<button className={btn} onClick={() => setForm({ ...EMPTY, isNew: true })}><Plus className="h-4 w-4" /> Add an app</button>}>
            <Table head={["App", "For", "Price", "Whole institute", "Orders", "Status", ""]} empty={list ? "No apps yet." : "Loading…"}>
              {list?.map((a) => (
                <tr key={a.code}>
                  <td><b><LayoutGrid className="mr-1 inline h-3.5 w-3.5" aria-hidden />{a.name}</b><div className="text-xs text-muted">{a.code} · {a.route}</div></td>
                  <td>{AUDIENCES.find(([v]) => v === a.audience)?.[1]}</td>
                  <td>{a.price_inr === 0 ? <Badge tone="good">Free</Badge> : `₹${a.price_inr.toLocaleString("en-IN")}`}</td>
                  <td>{a.institute_price_inr ? `₹${a.institute_price_inr.toLocaleString("en-IN")}` : "Not sold"}</td>
                  <td>{a.pending} waiting · {a.paid} paid</td>
                  <td><Badge tone={a.active ? "good" : "warn"}>{a.active ? "On" : "Off"}</Badge></td>
                  <td className="space-x-3 text-right"><button className="font-bold underline" disabled={busy} onClick={() => edit(a)}>Edit</button><button className="font-bold underline" disabled={busy} onClick={() => void toggle(a)}>{a.active ? "Switch off" : "Switch on"}</button></td>
                </tr>
              ))}
            </Table>
          </Card>
        </>
      )}
      {form && (
        <Modal title={form.isNew ? "Add an app" : `Edit ${form.name}`} onClose={() => setForm(null)}>
          <form className="grid gap-3 sm:grid-cols-2" onSubmit={save}>
            <Field label="Code" hint="Letters, digits, underscore. Cannot change later."><input className={inputCls} required disabled={!form.isNew} value={form.code} onChange={(e) => set("code", e.target.value)} placeholder="adv_sim" /></Field>
            <Field label="Name"><input className={inputCls} required maxLength={60} value={form.name} onChange={(e) => set("name", e.target.value)} /></Field>
            <Field label="One-line summary"><input className={inputCls} maxLength={140} value={form.tagline} onChange={(e) => set("tagline", e.target.value)} /></Field>
            <Field label="Page address inside Edu" hint={form.isNew ? "For example /circuit-lab/. The page must exist in Wingfold Edu." : "Fixed when the app was added."}><input className={inputCls} required disabled={!form.isNew} value={form.route} onChange={(e) => set("route", e.target.value)} placeholder="/adv-sim/" /></Field>
            <div className="sm:col-span-2"><Field label="Description"><textarea className={inputCls} rows={3} maxLength={1200} value={form.description} onChange={(e) => set("description", e.target.value)} /></Field></div>
            <Field label="Category"><select className={inputCls} value={form.category} onChange={(e) => set("category", e.target.value)}>{CATEGORIES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></Field>
            <Field label="Icon"><select className={inputCls} value={form.icon} onChange={(e) => set("icon", e.target.value)}>{ICONS.map((v) => <option key={v}>{v}</option>)}</select></Field>
            <Field label="Who it is for"><select className={inputCls} value={form.audience} onChange={(e) => set("audience", e.target.value)}>{AUDIENCES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></Field>
            <Field label="Order in the store" hint="Smaller comes first."><input className={inputCls} inputMode="numeric" value={form.sort} onChange={(e) => set("sort", e.target.value)} /></Field>
            <Field label="Price per person (₹)" hint="0 makes the app free."><input className={inputCls} inputMode="numeric" required value={form.price_inr} onChange={(e) => set("price_inr", e.target.value)} /></Field>
            <Field label="Whole-institute price (₹)" hint="Leave empty if it is not sold to the institute."><input className={inputCls} inputMode="numeric" value={form.institute_price_inr} onChange={(e) => set("institute_price_inr", e.target.value)} /></Field>
            <label className="flex items-center gap-2 text-sm font-semibold sm:col-span-2"><input type="checkbox" checked={form.active} onChange={(e) => set("active", e.target.checked)} /> Shown in the store (switched on)</label>
            <div className="flex gap-2 sm:col-span-2"><button className={btn} disabled={busy}>{busy ? "Saving…" : "Save"}</button><button type="button" className={btn2} onClick={() => setForm(null)}>Cancel</button></div>
          </form>
        </Modal>
      )}
    </>
  );
}
