"use client";
import { Fragment, useState } from "react";
import { supabase } from "@/lib/supabase";
import { useLoad } from "@/lib/hooks";
import { stamp } from "@/lib/format";
import type { AuditRow } from "@/lib/types";
import { Alert, Badge, Card, inputCls, Table } from "@/components/ui";

export default function Audit() {
  const [q, setQ] = useState(""); const [open, setOpen] = useState<number | null>(null);
  const { data, error } = useLoad(async () => ((await supabase().from("audit_log").select("*").order("at", { ascending: false }).limit(500)).data ?? []) as AuditRow[], []);
  const rows = (data ?? []).filter((r) => `${r.action} ${r.actor_email ?? ""} ${r.entity_id ?? ""}`.toLowerCase().includes(q.toLowerCase()));
  return (
    <>
      <h1 className="text-2xl font-black">Audit log</h1>
      <p className="text-sm text-muted">Every change made through Wingfold Control: who did it, when, and what changed. It cannot be edited.</p>
      {error && <Alert>{error}</Alert>}
      <Card>
        <input aria-label="Search the log" className={`${inputCls} mb-3 !w-72`} placeholder="Search action or person" value={q} onChange={(e) => setQ(e.target.value)} />
        <Table head={["When", "Who", "Action", ""]} empty="Nothing logged yet.">
          {rows.map((r) => (
            <Fragment key={r.id}>
              <tr>
                <td className="whitespace-nowrap">{stamp(r.at)}</td>
                <td>{r.actor_email ?? r.actor_kind}{r.actor_kind !== "staff" && <> <Badge>{r.actor_kind}</Badge></>}</td>
                <td className="font-bold">{r.action}</td>
                <td className="text-right"><button className="font-bold underline" onClick={() => setOpen(open === r.id ? null : r.id)}>{open === r.id ? "Hide" : "Details"}</button></td>
              </tr>
              {open === r.id && <tr><td colSpan={4}><pre className="max-h-72 overflow-auto rounded-lg bg-linen p-3 text-xs">{JSON.stringify({ before: r.before, after: r.after, reason: r.reason }, null, 2)}</pre></td></tr>}
            </Fragment>
          ))}
        </Table>
      </Card>
    </>
  );
}
