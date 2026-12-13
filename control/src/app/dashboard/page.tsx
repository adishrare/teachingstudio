"use client";
import Link from "next/link";
import { api } from "@/lib/api";
import { useLoad } from "@/lib/hooks";
import { supabase } from "@/lib/supabase";
import { CHANNEL, day, money } from "@/lib/format";
import type { Customer, Subscription } from "@/lib/types";
import { Alert, Badge, Card, Table } from "@/components/ui";

function Stat({ label, value, sub }: { label: string; value: string | number; sub?: string }) {
  return (
    <div className="rounded-2xl border border-stone bg-card p-4">
      <p className="text-xs font-bold text-muted">{label}</p>
      <p className="mt-1 text-2xl font-black">{value}</p>
      {sub && <p className="text-xs text-muted">{sub}</p>}
    </div>
  );
}

export default function Dashboard() {
  const { data, error } = useLoad(api.dashboard, []);
  const soon = useLoad(async () => {
    const { data: subs } = await supabase().from("subscriptions_effective").select("*").in("effective_status", ["active", "trial", "grace"]).not("ends_on", "is", null).order("ends_on").limit(10);
    const rows = (subs ?? []) as Subscription[];
    const ids = [...new Set(rows.map((r) => r.customer_id))];
    const { data: cs } = ids.length ? await supabase().from("customers").select("id,name,kind").in("id", ids) : { data: [] };
    const name = new Map(((cs ?? []) as Customer[]).map((c) => [c.id, c]));
    return rows.map((r) => ({ ...r, customer: name.get(r.customer_id) }));
  }, []);
  if (error) return <Alert>{error}</Alert>;
  const d = data;
  const subs = d?.subscriptions ?? {};
  return (
    <>
      <h1 className="text-2xl font-black">Dashboard</h1>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="Institutes" value={d?.customers.institute ?? "…"} sub="active" />
        <Stat label="Individual customers" value={d?.customers.person ?? "…"} sub="active" />
        <Stat label="Active subscriptions" value={(subs.active ?? 0) + (subs.trial ?? 0)} sub={`${subs.trial ?? 0} on trial`} />
        <Stat label="Expiring in 30 days" value={d?.expiringSoon ?? "…"} sub={`${d?.inGrace ?? 0} in grace period`} />
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Received this month (after refunds)">
          {d && d.revenueThisMonth.length === 0 && <p className="text-sm text-muted">No payments recorded this month.</p>}
          <ul className="space-y-1.5">
            {d?.revenueThisMonth.map((r) => (
              <li key={r.currency + r.channel} className="flex items-center justify-between text-sm">
                <span>{CHANNEL[r.channel] ?? r.channel}</span><span className="font-bold">{money(Number(r.net_minor), r.currency)}</span>
              </li>
            ))}
          </ul>
          {d && d.pendingPayments > 0 && <p className="mt-3 text-sm"><Badge tone="warn">{d.pendingPayments} pending</Badge> <Link href="/payments/" className="font-bold underline">Review payments</Link></p>}
        </Card>
        <Card title="Ending soonest">
          <Table head={["Customer", "Ends", "Status"]} empty="No subscriptions with an end date.">
            {soon.data?.map((s) => (
              <tr key={s.id}>
                <td><Link className="font-bold underline" href={`/customers/detail/?id=${s.customer_id}`}>{s.customer?.name ?? "Customer"}</Link></td>
                <td>{day(s.ends_on)}</td>
                <td><Badge tone={s.effective_status === "grace" ? "warn" : "good"}>{s.effective_status}</Badge></td>
              </tr>
            ))}
          </Table>
        </Card>
      </div>
    </>
  );
}
