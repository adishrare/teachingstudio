"use client";
import { useState } from "react";
import { api, type CreditGroup } from "@/lib/api";
import { useLoad } from "@/lib/hooks";
import { Alert, Card, Table, btn2 } from "@/components/ui";

const LABEL: Record<CreditGroup, string> = { teachers: "Teachers", students: "Students", promoted: "Promoted users", institutes: "Institutes", other: "Other profiles" };
const ACTION: Record<string, string> = { syllabus_ai: "Syllabus with AI", questions_ai: "Question set with AI", other: "Other" };
const when = (iso: string) => new Date(iso).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

export default function Credits() {
  const [group, setGroup] = useState<CreditGroup | null>(null);
  const ov = useLoad(api.creditOverview, []);
  const use = useLoad(() => api.creditUsage(group, 100), [group]);
  if (ov.error) return <Alert>{ov.error}</Alert>;
  const gs = ov.data?.groups ?? [];
  const tot = gs.reduce((a, g) => ({ offered: a.offered + g.offered, used: a.used + g.used, left: a.left + g.left, customers: a.customers + g.customers }), { offered: 0, used: 0, left: 0, customers: 0 });
  const n = (x: number) => x.toLocaleString("en-IN");
  return (
    <>
      <h1 className="text-2xl font-black">Credits</h1>
      <p className="text-sm text-muted">Offered is this month&apos;s plan allowance plus every gift and purchased credit granted. Used is what was spent this month from the allowance, plus all spending from gift and purchased credits, less refunds.</p>
      <Card title="Offered and used, by kind of user">
        <Table head={["", "Customers", "Offered", "Used", "Left", ""]}>
          {gs.map((g) => (
            <tr key={g.group} data-testid={`credit-row-${g.group}`} className={group === g.group ? "bg-stone/40" : ""}>
              <td className="font-bold">{LABEL[g.group]}</td><td>{n(g.customers)}</td><td>{n(g.offered)}</td><td>{n(g.used)}</td><td>{n(g.left)}</td>
              <td className="text-right"><button className={btn2} onClick={() => setGroup(group === g.group ? null : g.group)}>{group === g.group ? "Show everyone" : "Show usage"}</button></td>
            </tr>
          ))}
          <tr className="font-black"><td>All</td><td>{n(tot.customers)}</td><td>{n(tot.offered)}</td><td>{n(tot.used)}</td><td>{n(tot.left)}</td><td /></tr>
        </Table>
      </Card>
      <Card title={`Where the credits went${group ? `: ${LABEL[group]}` : ""}`}>
        {use.error && <Alert>{use.error}</Alert>}
        <Table head={["What for", "Credits", "Times"]} empty="No credits have been spent yet.">
          {(use.data?.actions ?? []).map((a) => <tr key={a.action}><td>{ACTION[a.action] ?? a.action}</td><td>{n(a.credits)}</td><td>{n(a.calls)}</td></tr>)}
        </Table>
      </Card>
      <Card title="Latest spending">
        <Table head={["When", "Who", "Kind of user", "What for", "Credits"]} empty="Nothing spent yet.">
          {(use.data?.recent ?? []).map((r, i) => (
            <tr key={i}>
              <td className="whitespace-nowrap">{when(r.at)}</td>
              <td><span className="font-bold">{r.customer}</span>{r.email && <span className="block break-all text-xs text-muted">{r.email}</span>}</td>
              <td>{LABEL[r.group]}</td><td>{ACTION[r.action ?? "other"] ?? r.action}</td>
              <td>{r.kind === "refund" ? `+${n(-r.credits)} refunded` : n(r.credits)}</td>
            </tr>
          ))}
        </Table>
      </Card>
    </>
  );
}
