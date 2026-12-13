"use client";
import { useState } from "react";
import { supabase } from "@/lib/supabase";
import { useLoad } from "@/lib/hooks";
import { api } from "@/lib/api";
import { Alert, btn, Card, Field, inputCls, useAction } from "@/components/ui";
import { can, useMe } from "@/components/Session";

export default function Settings() {
  const me = useMe();
  const { data, error, reload } = useLoad(async () => Object.fromEntries(((await supabase().from("control_settings").select("*")).data ?? []).map((r: { key: string; value: unknown }) => [r.key, r.value])), []);
  const { busy, error: err, run } = useAction();
  const [grace, setGrace] = useState<string | null>(null); const [gstin, setGstin] = useState<string | null>(null); const [ok, setOk] = useState("");
  const owner = can.staff(me.role);
  if (!data) return error ? <Alert>{error}</Alert> : <p className="text-muted">Opening…</p>;
  const save = (k: string, v: unknown) => void run(async () => { await api.settingSet(k, v); setOk("Saved."); await reload(); });
  return (
    <>
      <h1 className="text-2xl font-black">Settings</h1>
      {err && <Alert>{err}</Alert>}{ok && <Alert kind="ok">{ok}</Alert>}
      <Card title="Tax (GST)">
        <p className="mb-3 text-sm text-muted">Switched off for now. Payments already have a place to record tax, so turning this on later needs no rebuild.</p>
        <label className="mb-3 flex items-center gap-2 text-sm font-bold"><input type="checkbox" disabled={!owner} checked={data.gst_enabled === true} onChange={(e) => save("gst_enabled", e.target.checked)} /> Use GST</label>
        <div className="flex flex-wrap items-end gap-2">
          <Field label="GSTIN (company registration number for tax)"><input className={`${inputCls} !w-64`} disabled={!owner} value={gstin ?? (data.gstin as string | null) ?? ""} onChange={(e) => setGstin(e.target.value)} /></Field>
          {owner && <button className={btn} disabled={busy} onClick={() => save("gstin", gstin ? gstin.trim() : null)}>Save</button>}
        </div>
      </Card>
      <Card title="Subscriptions">
        <div className="flex flex-wrap items-end gap-2">
          <Field label="Default grace days after a subscription ends"><input type="number" min={0} className={`${inputCls} !w-32`} disabled={!owner} value={grace ?? String(data.default_grace_days ?? 7)} onChange={(e) => setGrace(e.target.value)} /></Field>
          {owner && <button className={btn} disabled={busy} onClick={() => save("default_grace_days", Number(grace ?? data.default_grace_days))}>Save</button>}
        </div>
      </Card>
      {!owner && <p className="text-xs text-muted">Only the owner can change settings.</p>}
    </>
  );
}
