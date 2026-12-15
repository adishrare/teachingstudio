"use client";
import { useState } from "react";
import { supabase } from "@/lib/supabase";
import { useLoad } from "@/lib/hooks";
import { api, type AiStep } from "@/lib/api";
import type { AiPrice, AiRoute, AiTask } from "@/lib/types";
import { Alert, Badge, btn, Card, Field, inputCls, Modal, Table, useAction } from "@/components/ui";
import { can, useMe } from "@/components/Session";

const TIERS = [
  { id: "free", label: "Free AIs only", note: "Free plans and Promoted. Claude is not allowed here." },
  { id: "basic", label: "Basic plan", note: "Claude first, the free AIs as a back-up." },
  { id: "pro", label: "Pro plan and above", note: "Claude first, the free AIs as a back-up." },
] as const;
const PROVIDERS = ["gemini", "groq", "claude"] as const;
const rupees = (n: number) => `₹${n.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
const stepText = (s: AiStep[]) => s.map((x) => (x.model ? `${x.provider} (${x.model})` : x.provider)).join(" → ");

export default function AiPage() {
  const me = useMe();
  const edit = can.plans(me.role);
  const owner = can.staff(me.role);
  const { data, error, reload } = useLoad(async () => {
    const [t, r, p, s, st] = await Promise.all([
      supabase().from("ai_tasks").select("*").order("sort"),
      supabase().from("ai_routes").select("*"),
      supabase().from("ai_prices").select("*").order("provider").order("model"),
      api.aiSpend(),
      supabase().from("control_settings").select("*").like("key", "ai_%"),
    ]);
    return {
      tasks: (t.data ?? []) as AiTask[], routes: (r.data ?? []) as AiRoute[], prices: (p.data ?? []) as AiPrice[], spend: s,
      settings: Object.fromEntries(((st.data ?? []) as { key: string; value: unknown }[]).map((x) => [x.key, x.value])) as Record<string, unknown>,
    };
  }, []);
  const [open, setOpen] = useState<AiTask | null>(null);
  const [vals, setVals] = useState<Record<string, string>>({});
  const { busy, error: err, run } = useAction();
  const [ok, setOk] = useState("");
  if (!data) return error ? <Alert>{error}</Alert> : <p className="text-muted">Opening…</p>;
  const c = data.spend.claude;
  const route = (task: string, tier: string) => data.routes.find((r) => r.task === task && r.tier === tier)?.steps ?? [];
  const setting = (k: string) => vals[k] ?? String(data.settings[k] ?? "");
  const save = (k: string, v: unknown) => void run(async () => { await api.settingSet(k, v); setOk("Saved."); await reload(); });
  return (
    <>
      <h1 className="text-2xl font-black">AI and costs</h1>
      {error && <Alert>{error}</Alert>}{err && <Alert>{err}</Alert>}{ok && <Alert kind="ok">{ok}</Alert>}
      <Card title="Claude this month">
        <div className="grid gap-3 text-sm sm:grid-cols-4">
          <div><p className="text-xs font-bold text-muted">Spent</p><p className="text-xl font-black">{rupees(c.spentInr)}</p></div>
          <div><p className="text-xs font-bold text-muted">Limit</p><p className="text-xl font-black">{rupees(c.capInr)}</p></div>
          <div><p className="text-xs font-bold text-muted">Revenue recorded</p><p className="text-xl font-black">{rupees(c.revenueInr)}</p></div>
          <div><p className="text-xs font-bold text-muted">Status</p><p className="pt-1">{!c.on ? <Badge tone="bad">switched off</Badge> : c.blocked ? <Badge tone="warn">limit reached: free AIs only</Badge> : <Badge tone="good">available</Badge>}</p></div>
        </div>
        <p className="mt-3 text-xs text-muted">The limit is the lower of the rupee ceiling and a share of this month&apos;s recorded revenue (payments, after tax and fees). Record each payment on the Payments page so the share grows. When the limit is reached, Claude is skipped and the free AIs are used.</p>
        {data.spend.byProvider.length > 0 && (
          <div className="mt-3"><Table head={["AI", "Calls", "Tokens in", "Tokens out", "Cost"]}>{data.spend.byProvider.map((p) => <tr key={p.provider}><td className="font-bold capitalize">{p.provider}</td><td>{p.calls}</td><td>{p.inTokens.toLocaleString("en-IN")}</td><td>{p.outTokens.toLocaleString("en-IN")}</td><td>{rupees(p.costInr)}</td></tr>)}</Table></div>
        )}
      </Card>
      <Card title="Free AI capacity this month">
        <div className="grid gap-3 text-sm sm:grid-cols-4">
          <div><p className="text-xs font-bold text-muted">Free AIs can serve</p><p className="text-xl font-black">{data.spend.freePool.capacity}</p></div>
          <div><p className="text-xs font-bold text-muted">Already used</p><p className="text-xl font-black">{data.spend.freePool.used}</p></div>
          <div><p className="text-xs font-bold text-muted">Kept for Promoted buyers</p><p className="text-xl font-black">{data.spend.freePool.reserved}</p></div>
          <div><p className="text-xs font-bold text-muted">Left for Free users</p><p className="text-xl font-black">{data.spend.freePool.available}</p></div>
        </div>
        <p className="mt-3 text-xs text-muted">Credits are counted, not tokens. Enter how many credits the free Gemini and Groq allowances can serve in a month. Every credit a Promoted user has bought is kept back from this. When Free users use up the rest, they see the &quot;very busy&quot; message until the allowance renews on the 1st (India time).</p>
        {owner && <div className="mt-3 max-w-xs"><Field label="Free AI capacity (credits a month)"><input type="number" min={0} className={inputCls} value={setting("ai_free_capacity")} onChange={(e) => setVals((v) => ({ ...v, ai_free_capacity: e.target.value }))} /></Field>
          <button className={`${btn} mt-2`} disabled={busy} onClick={() => { const n = Number(setting("ai_free_capacity")); if (!Number.isFinite(n) || n < 0) return; save("ai_free_capacity", Math.round(n)); }}>Save capacity</button></div>}
      </Card>
      <Card title="Limits">
        <div className="grid gap-3 sm:grid-cols-4">
          <Field label="Most Claude may cost in a month (₹)"><input type="number" min={0} className={inputCls} disabled={!owner} value={setting("ai_claude_cap_abs_inr")} onChange={(e) => setVals((v) => ({ ...v, ai_claude_cap_abs_inr: e.target.value }))} /></Field>
          <Field label="…and at most this % of revenue"><input type="number" min={0} max={100} className={inputCls} disabled={!owner} value={setting("ai_claude_cap_percent")} onChange={(e) => setVals((v) => ({ ...v, ai_claude_cap_percent: e.target.value }))} /></Field>
          <Field label="Rupees per US dollar"><input type="number" min={1} step="0.5" className={inputCls} disabled={!owner} value={setting("ai_usd_inr")} onChange={(e) => setVals((v) => ({ ...v, ai_usd_inr: e.target.value }))} /></Field>
          <label className="flex items-center gap-2 self-end pb-2 text-sm font-bold"><input type="checkbox" disabled={!owner} checked={data.settings.ai_claude_switch !== false} onChange={(e) => save("ai_claude_switch", e.target.checked)} /> Claude is on</label>
        </div>
        {owner && <div className="mt-3"><button className={btn} disabled={busy} onClick={() => void run(async () => {
          for (const k of ["ai_claude_cap_abs_inr", "ai_claude_cap_percent", "ai_usd_inr"]) { const n = Number(setting(k)); if (!Number.isFinite(n) || n < 0) throw new Error("Enter numbers of zero or more."); await api.settingSet(k, n); }
          setOk("Saved."); await reload();
        })}>Save limits</button></div>}
        {!owner && <p className="mt-2 text-xs text-muted">Only the owner can change these.</p>}
      </Card>
      <Card title="Operations, credits and AIs">
        <p className="mb-2 text-xs text-muted">Credits are what one use costs a customer. Each plan type has its own list of AIs, tried in order. The free list can never include Claude.</p>
        <Table head={["Operation", "Credits", "Free AIs", "Basic plan", "Pro plan", ""]}>
          {data.tasks.map((t) => (
            <tr key={t.task}>
              <td className="font-bold">{t.label}{!t.active && <> <Badge tone="bad">off</Badge></>}<div className="text-xs font-normal text-muted">{t.unit_note}</div></td>
              <td>{t.credits}</td>
              <td className="text-xs">{stepText(route(t.task, "free"))}</td>
              <td className="text-xs">{stepText(route(t.task, "basic"))}</td>
              <td className="text-xs">{stepText(route(t.task, "pro"))}</td>
              <td className="text-right">{edit && <button className="font-bold underline" onClick={() => setOpen(t)}>Edit</button>}</td>
            </tr>
          ))}
        </Table>
      </Card>
      <Card title="Prices Claude charges (US dollars per million tokens)">
        <PriceTable prices={data.prices} edit={edit} onDone={reload} />
      </Card>
      {open && <TaskForm task={open} routes={data.routes.filter((r) => r.task === open.task)} onClose={() => setOpen(null)} onDone={() => { setOpen(null); void reload(); }} />}
    </>
  );
}

function PriceTable({ prices, edit, onDone }: { prices: AiPrice[]; edit: boolean; onDone: () => void }) {
  const [v, setV] = useState<Record<string, string>>({});
  const { busy, error, run } = useAction();
  return (
    <>
      {error && <Alert>{error}</Alert>}
      <Table head={["AI", "Model", "Input", "Output", "Cached input", ""]}>
        {prices.map((p) => {
          const k = `${p.provider}/${p.model}`;
          const f = (n: "in" | "out" | "cache", base: number) => v[`${k}:${n}`] ?? String(base);
          const inp = (n: "in" | "out" | "cache", base: number) => <input className={`${inputCls} !w-24`} disabled={!edit} value={f(n, base)} onChange={(e) => setV((x) => ({ ...x, [`${k}:${n}`]: e.target.value }))} />;
          return (
            <tr key={k}>
              <td className="font-bold capitalize">{p.provider}</td><td className="text-xs">{p.model === "*" ? "all other models" : p.model}</td>
              <td>{inp("in", p.usd_in)}</td><td>{inp("out", p.usd_out)}</td><td>{inp("cache", p.usd_cache_read)}</td>
              <td className="text-right">{edit && <button className="font-bold underline" disabled={busy} onClick={() => void run(async () => { await api.aiPriceSet(p.provider, p.model, Number(f("in", p.usd_in)), Number(f("out", p.usd_out)), Number(f("cache", p.usd_cache_read))); onDone(); })}>Save</button>}</td>
            </tr>
          );
        })}
      </Table>
      <p className="mt-2 text-xs text-muted">Used to work out what each call cost in rupees. Check these against Anthropic&apos;s price page now and then. A Claude model not listed here is priced like the dearest one, so cost is never understated.</p>
    </>
  );
}

function TaskForm({ task, routes, onClose, onDone }: { task: AiTask; routes: AiRoute[]; onClose: () => void; onDone: () => void }) {
  const [credits, setCredits] = useState(String(task.credits));
  const [active, setActive] = useState(task.active);
  const [r, setR] = useState<Record<string, AiStep[]>>(() => Object.fromEntries(TIERS.map((t) => [t.id, routes.find((x) => x.tier === t.id)?.steps ?? []])));
  const { busy, error, run } = useAction();
  const setStep = (tier: string, i: number, patch: Partial<AiStep>) => setR((p) => ({ ...p, [tier]: p[tier]!.map((s, j) => (j === i ? { ...s, ...patch } : s)) }));
  return (
    <Modal title={task.label} onClose={onClose}>
      <form className="space-y-4" onSubmit={async (e) => {
        e.preventDefault();
        const n = Number(credits);
        if (!Number.isInteger(n) || n < 1) return;
        if (await run(async () => {
          await api.aiTaskSet(task.task, n, active);
          for (const t of TIERS) await api.aiRouteSet(task.task, t.id, (r[t.id] ?? []).map((s) => (s.model?.trim() ? { provider: s.provider, model: s.model.trim() } : { provider: s.provider })));
        })) onDone();
      }}>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={`Credits (${task.unit_note})`}><input type="number" min={1} max={1000} className={inputCls} value={credits} onChange={(e) => setCredits(e.target.value)} /></Field>
          <label className="flex items-center gap-2 self-end pb-2 text-sm font-bold"><input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} /> Available to customers</label>
        </div>
        {TIERS.map((t) => (
          <div key={t.id} className="rounded-xl border border-stone p-3">
            <p className="text-sm font-black">{t.label}</p><p className="mb-2 text-xs text-muted">{t.note}</p>
            {(r[t.id] ?? []).map((s, i) => (
              <div key={i} className="mb-2 flex flex-wrap items-center gap-2">
                <span className="w-6 text-xs font-bold text-muted">{i + 1}.</span>
                <select className={`${inputCls} !w-32`} value={s.provider} onChange={(e) => setStep(t.id, i, { provider: e.target.value as AiStep["provider"] })}>
                  {PROVIDERS.filter((p) => t.id !== "free" || p !== "claude").map((p) => <option key={p} value={p}>{p}</option>)}
                </select>
                <input className={`${inputCls} !w-60`} placeholder={s.provider === "claude" ? "claude-haiku-5-5 or claude-sonnet-5-5" : "model (empty = the usual one)"} value={s.model ?? ""} onChange={(e) => setStep(t.id, i, { model: e.target.value })} />
                <button type="button" className="text-xs font-bold underline" onClick={() => setR((p) => ({ ...p, [t.id]: p[t.id]!.filter((_, j) => j !== i) }))}>Remove</button>
              </div>
            ))}
            {(r[t.id]?.length ?? 0) < 4 && <button type="button" className="text-xs font-bold underline" onClick={() => setR((p) => ({ ...p, [t.id]: [...(p[t.id] ?? []), { provider: t.id === "free" ? "gemini" : "claude", model: t.id === "free" ? undefined : "claude-haiku-5-5" }] }))}>Add an AI</button>}
          </div>
        ))}
        {error && <Alert>{error}</Alert>}
        <button className={btn} disabled={busy}>Save</button>
      </form>
    </Modal>
  );
}
