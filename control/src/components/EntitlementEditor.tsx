"use client";
import type { EntitlementKey } from "@/lib/types";
import { inputCls } from "./ui";

type Limits = Record<string, number | null>;
type Features = Record<string, boolean>;

/**
 * Picks limits and features. In a plan, an unset limit means "not included".
 * In a subscription override, an unset value means "same as the plan".
 */
export function EntitlementEditor({ keys, limits, features, onChange, override }: {
  keys: EntitlementKey[]; limits: Limits; features: Features; override?: boolean;
  onChange: (l: Limits, f: Features) => void;
}) {
  const unset = override ? "Same as plan" : "Not included";
  const setLimit = (k: string, mode: string, n?: string) => {
    const next = { ...limits };
    if (mode === "unset") delete next[k];
    else if (mode === "unlimited") next[k] = null;
    else next[k] = n === undefined || n === "" ? 0 : Math.max(0, Math.floor(Number(n)));
    onChange(next, features);
  };
  const setFeature = (k: string, v: string) => {
    const next = { ...features };
    if (v === "unset") delete next[k]; else next[k] = v === "on";
    onChange(limits, next);
  };
  const lim = keys.filter((k) => k.kind === "limit");
  const fea = keys.filter((k) => k.kind === "feature");
  return (
    <div className="grid gap-4 md:grid-cols-2">
      <div>
        <h3 className="mb-2 text-xs font-black uppercase tracking-wide text-muted">Limits</h3>
        <div className="space-y-2">
          {lim.map((k) => {
            const has = k.key in limits;
            const v = limits[k.key];
            const mode = !has ? "unset" : v === null ? "unlimited" : "number";
            return (
              <div key={k.key} className="flex flex-wrap items-center gap-2">
                <span className="w-40 text-sm font-bold" title={k.description ?? ""}>{k.label}</span>
                <select aria-label={`${k.label} mode`} className={`${inputCls} !w-36`} value={mode} onChange={(e) => setLimit(k.key, e.target.value, mode === "number" ? String(v) : "0")}>
                  <option value="unset">{unset}</option>
                  <option value="number">Up to…</option>
                  <option value="unlimited">Unlimited</option>
                </select>
                {mode === "number" && (
                  <>
                    <input aria-label={`${k.label} amount`} type="number" min={0} className={`${inputCls} !w-24`} value={String(v)} onChange={(e) => setLimit(k.key, "number", e.target.value)} />
                    <span className="text-xs text-muted">{k.unit}</span>
                  </>
                )}
              </div>
            );
          })}
        </div>
      </div>
      <div>
        <h3 className="mb-2 text-xs font-black uppercase tracking-wide text-muted">Features</h3>
        <div className="space-y-2">
          {fea.map((k) => {
            const v = k.key in features ? (features[k.key] ? "on" : "off") : "unset";
            return (
              <div key={k.key} className="flex flex-wrap items-center gap-2">
                <span className="w-52 text-sm font-bold" title={k.description ?? ""}>{k.label}</span>
                <select aria-label={`${k.label} setting`} className={`${inputCls} !w-36`} value={v} onChange={(e) => setFeature(k.key, e.target.value)}>
                  <option value="unset">{override ? "Same as plan" : "Off"}</option>
                  <option value="on">On</option>
                  {override && <option value="off">Off</option>}
                </select>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
