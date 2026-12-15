"use client";
import { useState } from "react";
import { Plus } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { useLoad } from "@/lib/hooks";
import { api } from "@/lib/api";
import { money, toMinor } from "@/lib/format";
import type { EntitlementKey, Plan } from "@/lib/types";
import { Alert, Badge, btn, Card, Field, inputCls, Modal, Table, useAction } from "@/components/ui";
import { can, useMe } from "@/components/Session";
import { EntitlementEditor } from "@/components/EntitlementEditor";

export default function Plans() {
  const me = useMe();
  const [edit, setEdit] = useState<Plan | "new" | null>(null);
  const { data, error, reload } = useLoad(async () => {
    const [p, k] = await Promise.all([supabase().from("plans").select("*").order("sort"), supabase().from("entitlement_keys").select("*").order("sort")]);
    return { plans: (p.data ?? []) as Plan[], keys: (k.data ?? []) as EntitlementKey[] };
  }, []);
  const label = new Map((data?.keys ?? []).map((k) => [k.key, k]));
  const summary = (p: Plan) => {
    const l = Object.entries(p.limits).map(([k, v]) => `${label.get(k)?.label ?? k}: ${v === null ? "unlimited" : v}`);
    const f = Object.entries(p.features).filter(([, v]) => v).map(([k]) => label.get(k)?.label ?? k);
    const c = [p.monthly_credits ? `${p.monthly_credits} AI credits a month` : "", p.signup_credits ? `${p.signup_credits} free AI credits once` : "", p.ai_tier === "free" ? "free AIs only" : `Claude (${p.ai_tier})`].filter(Boolean);
    return [...l, ...f, ...c].join(" · ") || "Nothing switched on yet";
  };
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-2xl font-black">Plans</h1>
        {can.plans(me.role) && <button className={btn} onClick={() => setEdit("new")}><Plus className="h-4 w-4" /> New plan</button>}
      </div>
      <Alert kind="ok">The Basic, Pro and Institute plans are placeholders. Choose which limits and features go in each one when you are ready, and mark the plan as final.</Alert>
      {error && <Alert>{error}</Alert>}
      <Card>
        <Table head={["Plan", "For", "Price", "Includes", ""]} empty="No plans.">
          {data?.plans.map((p) => (
            <tr key={p.id}>
              <td className="font-bold">{p.name}<div className="flex gap-1 pt-1">{p.is_draft && <Badge tone="warn">draft</Badge>}{!p.active && <Badge tone="bad">retired</Badge>}</div></td>
              <td className="capitalize">{p.audience === "any" ? "anyone" : p.audience}</td>
              <td>{p.billing === "free" ? "Free" : p.billing === "contract" ? "By contract" : `${money(p.price_minor, p.currency)} / ${p.billing === "monthly" ? "month" : "year"}`}{p.trial_days ? <div className="text-xs text-muted">{p.trial_days}-day trial</div> : null}</td>
              <td className="max-w-md text-xs">{summary(p)}</td>
              <td className="text-right">{can.plans(me.role) && <button className="font-bold underline" onClick={() => setEdit(p)}>Edit</button>}</td>
            </tr>
          ))}
        </Table>
      </Card>
      {edit && data && <PlanForm plan={edit === "new" ? null : edit} keys={data.keys} onClose={() => setEdit(null)} onDone={() => { setEdit(null); void reload(); }} />}
    </>
  );
}

function PlanForm({ plan, keys, onClose, onDone }: { plan: Plan | null; keys: EntitlementKey[]; onClose: () => void; onDone: () => void }) {
  const [f, setF] = useState({ code: plan?.code ?? "", name: plan?.name ?? "", description: plan?.description ?? "", audience: plan?.audience ?? "any", billing: plan?.billing ?? "monthly", price: plan ? String(plan.price_minor / 100) : "0", currency: plan?.currency ?? "INR", trial: String(plan?.trial_days ?? 0), store: plan?.store_product_id ?? "", draft: plan?.is_draft ?? true, active: plan?.active ?? true, monthly: String(plan?.monthly_credits ?? 0), signup: String(plan?.signup_credits ?? 0), aiTier: plan?.ai_tier ?? "free", buyClaude: plan?.purchased_uses_claude ?? true });
  const [lim, setLim] = useState(plan?.limits ?? {});
  const [fea, setFea] = useState(plan?.features ?? {});
  const { busy, error, run, setError } = useAction();
  const set = (k: string, v: string | boolean) => setF((p) => ({ ...p, [k]: v }));
  return (
    <Modal title={plan ? `Edit ${plan.name}` : "New plan"} onClose={onClose}>
      <form className="space-y-4" onSubmit={async (e) => {
        e.preventDefault();
        const price = toMinor(f.price || "0");
        if (price === null) return setError("Enter the price as a number.");
        const monthly = Number(f.monthly || 0), signup = Number(f.signup || 0);
        if (!Number.isInteger(monthly) || !Number.isInteger(signup) || monthly < 0 || signup < 0) return setError("Credits must be whole numbers, zero or more.");
        if (await run(async () => {
          const r = (await api.planSave({ id: plan?.id ?? null, code: f.code, name: f.name, description: f.description, audience: f.audience, billing: f.billing, price_minor: price, currency: f.currency, trial_days: Number(f.trial || 0), limits: lim, features: fea, store_product_id: f.store, is_draft: f.draft, active: f.active })) as { id?: string };
          await api.planCredits(plan?.id ?? r.id ?? "", monthly, signup);
          await api.planAi(plan?.id ?? r.id ?? "", f.aiTier, f.buyClaude);
        })) onDone();
      }}>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Name"><input className={inputCls} required value={f.name} onChange={(e) => set("name", e.target.value)} /></Field>
          <Field label="Code" hint="Short, lowercase, cannot change later."><input className={inputCls} required disabled={!!plan} pattern="[a-z][a-z0-9_]*" value={f.code} onChange={(e) => set("code", e.target.value)} /></Field>
          <Field label="For"><select className={inputCls} value={f.audience} onChange={(e) => set("audience", e.target.value)}><option value="any">Anyone</option><option value="person">Individuals</option><option value="institute">Institutes</option></select></Field>
          <Field label="Billing"><select className={inputCls} value={f.billing} onChange={(e) => set("billing", e.target.value)}><option value="free">Free</option><option value="monthly">Monthly</option><option value="yearly">Yearly</option><option value="contract">By contract</option></select></Field>
          <Field label="Price"><input className={inputCls} inputMode="decimal" value={f.price} onChange={(e) => set("price", e.target.value)} /></Field>
          <Field label="Currency"><select className={inputCls} value={f.currency} onChange={(e) => set("currency", e.target.value)}><option>INR</option><option>USD</option><option>EUR</option></select></Field>
          <Field label="Trial days"><input type="number" min={0} className={inputCls} value={f.trial} onChange={(e) => set("trial", e.target.value)} /></Field>
          <Field label="Play Store or App Store product id" hint="Optional. Used to match store purchases to this plan."><input className={inputCls} value={f.store} onChange={(e) => set("store", e.target.value)} /></Field>
        </div>
        <Field label="Description"><textarea className={inputCls} rows={2} value={f.description} onChange={(e) => set("description", e.target.value)} /></Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="AI credits each month" hint="Used first. Unused credits do not carry over to the next month."><input type="number" min={0} className={inputCls} value={f.monthly} onChange={(e) => set("monthly", e.target.value)} /></Field>
          <Field label="Free AI credits, given once" hint="Given the first time a customer on this plan signs in."><input type="number" min={0} className={inputCls} value={f.signup} onChange={(e) => set("signup", e.target.value)} /></Field>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Which AIs serve this plan" hint="Free: Gemini and Groq only, never Claude. Basic and Pro: Claude first, the free AIs only as a back-up. The routes themselves are set on the AI and costs page."><select className={inputCls} value={f.aiTier} onChange={(e) => set("aiTier", e.target.value)}><option value="free">Free AIs only</option><option value="basic">Claude, basic routes</option><option value="pro">Claude, pro routes</option></select></Field>
          <label className="flex items-center gap-2 self-end pb-2 text-sm font-bold"><input type="checkbox" checked={f.buyClaude} disabled={f.aiTier !== "free"} onChange={(e) => set("buyClaude", e.target.checked)} /> Credits bought on this plan use Claude</label>
        </div>
        <EntitlementEditor keys={keys} limits={lim} features={fea} onChange={(l, ff) => { setLim(l); setFea(ff); }} />
        <div className="flex flex-wrap gap-4 text-sm font-bold">
          <label className="flex items-center gap-2"><input type="checkbox" checked={f.draft} onChange={(e) => set("draft", e.target.checked)} /> Still a draft (limits not final)</label>
          <label className="flex items-center gap-2"><input type="checkbox" checked={f.active} onChange={(e) => set("active", e.target.checked)} /> Can be given to customers</label>
        </div>
        {error && <Alert>{error}</Alert>}
        <button className={btn} disabled={busy}>Save plan</button>
      </form>
    </Modal>
  );
}
