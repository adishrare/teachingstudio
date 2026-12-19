"use client";

/** The parts, equipment and instruments a project needs, as an editable list. */
import { Plus, Trash2 } from "lucide-react";
import { NEED_KINDS, type Need, type NeedKind } from "@/lib/creative-design";
import { field } from "./CreativeShell";

export function NeedsEditor({ needs, onChange, readOnly = false }: { needs: Need[]; onChange: (n: Need[]) => void; readOnly?: boolean }) {
  const set = (i: number, patch: Partial<Need>) => onChange(needs.map((n, j) => (j === i ? { ...n, ...patch } : n)));
  if (readOnly) {
    if (!needs.length) return <p className="text-sm text-muted">No parts, equipment or instruments listed yet.</p>;
    return (
      <div className="overflow-x-auto">
        <table className="w-full text-left text-sm" data-testid="needs-table">
          <thead><tr className="border-b border-line text-xs text-muted"><th className="py-2 pr-3">Item</th><th className="pr-3">Kind</th><th className="pr-3">Quantity</th><th className="pr-3">Status</th><th>Note</th></tr></thead>
          <tbody>
            {needs.map((n, i) => (
              <tr key={i} className="border-b border-line/60 align-top">
                <td className="py-2 pr-3 font-semibold">{n.item}</td>
                <td className="pr-3">{NEED_KINDS.find((k) => k.id === n.kind)?.label}</td>
                <td className="pr-3 tabular-nums">{n.qty}</td>
                <td className="pr-3">{n.status === "arranged" ? "Arranged" : "Still needed"}</td>
                <td className="text-muted">{n.note}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  }
  return (
    <div className="space-y-2" data-testid="needs-editor">
      {needs.map((n, i) => (
        <div key={i} className="grid gap-2 rounded-xl border border-line p-3 sm:grid-cols-[2fr_1.3fr_5rem_1.1fr_2fr_auto] sm:items-end">
          <label className="text-xs font-bold">Item<input value={n.item} maxLength={120} onChange={(e) => set(i, { item: e.target.value })} className={`${field} mt-1 font-normal`} placeholder="Servo motor" /></label>
          <label className="text-xs font-bold">Kind
            <select value={n.kind} onChange={(e) => set(i, { kind: e.target.value as NeedKind })} className={`${field} mt-1 font-normal`}>{NEED_KINDS.map((k) => <option key={k.id} value={k.id}>{k.label}</option>)}</select>
          </label>
          <label className="text-xs font-bold">How many<input type="number" min={1} max={10000} value={n.qty} onChange={(e) => set(i, { qty: Math.max(1, Math.min(10000, Number(e.target.value) || 1)) })} className={`${field} mt-1 font-normal`} /></label>
          <label className="text-xs font-bold">Status
            <select value={n.status} onChange={(e) => set(i, { status: e.target.value as Need["status"] })} className={`${field} mt-1 font-normal`}><option value="needed">Still needed</option><option value="arranged">Arranged</option></select>
          </label>
          <label className="text-xs font-bold">Note<input value={n.note} maxLength={200} onChange={(e) => set(i, { note: e.target.value })} className={`${field} mt-1 font-normal`} placeholder="Where from, or a model number" /></label>
          <button type="button" aria-label={`Remove ${n.item || "this item"}`} onClick={() => onChange(needs.filter((_, j) => j !== i))} className="min-h-10 rounded-lg border border-line p-2 text-muted hover:bg-mist"><Trash2 aria-hidden className="h-4 w-4" /></button>
        </div>
      ))}
      <button type="button" onClick={() => onChange([...needs, { item: "", kind: "component", qty: 1, status: "needed", note: "" }])} disabled={needs.length >= 60}
        className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-dashed border-line px-3 py-1.5 text-sm font-semibold hover:bg-mist" data-testid="needs-add">
        <Plus aria-hidden className="h-4 w-4" /> Add an item
      </button>
    </div>
  );
}
