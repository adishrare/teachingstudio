"use client";
import Link from "next/link";
import { useState } from "react";
import { Download } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { useLoad } from "@/lib/hooks";
import { CHANNEL, csv, day, money, netMinor } from "@/lib/format";
import type { Payment } from "@/lib/types";
import { Alert, Badge, btn2, Card, inputCls, statusTone, Table } from "@/components/ui";

export default function Payments() {
  const [channel, setChannel] = useState("all"); const [status, setStatus] = useState("all"); const [q, setQ] = useState("");
  const { data, error } = useLoad(async () => {
    const [p, c] = await Promise.all([supabase().from("payments").select("*").order("paid_at", { ascending: false }).limit(2000), supabase().from("customers").select("id,name")]);
    const names = new Map(((c.data ?? []) as { id: string; name: string }[]).map((x) => [x.id, x.name]));
    return ((p.data ?? []) as Payment[]).map((x) => ({ ...x, customer: names.get(x.customer_id) ?? "" }));
  }, []);
  const rows = (data ?? []).filter((p) => (channel === "all" || p.channel === channel) && (status === "all" || p.status === status) && `${p.customer} ${p.external_txn_id ?? ""} ${p.payer_email ?? ""}`.toLowerCase().includes(q.toLowerCase()));
  const inr = rows.filter((r) => r.currency === "INR");
  const download = () => {
    const body = csv([["Date", "Customer", "Type", "Amount", "Currency", "Fee", "Channel", "Transaction", "Status", "Payer", "Method", "Note"], ...rows.map((r) => [r.paid_at.slice(0, 10), r.customer, r.kind, (r.kind === "refund" ? -r.amount_minor : r.amount_minor) / 100, r.currency, r.fee_minor / 100, r.channel, r.external_txn_id, r.status, r.payer_email ?? r.payer_name, r.method, r.note])]);
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([body], { type: "text/csv" }));
    a.download = "wingfold-payments.csv";
    a.click();
  };
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-2xl font-black">Payments</h1>
        <button className={btn2} onClick={download} disabled={!rows.length}><Download className="h-4 w-4" /> Download CSV</button>
      </div>
      <p className="text-sm text-muted">To record a payment or a refund, open the customer. Payments cannot be edited or deleted.</p>
      {error && <Alert>{error}</Alert>}
      <Card title={`Shown: ${rows.length} entries · net ₹ total ${money(netMinor(inr), "INR")}`}>
        <div className="mb-3 flex flex-wrap gap-2">
          <input aria-label="Search payments" className={`${inputCls} !w-64`} placeholder="Customer, transaction or email" value={q} onChange={(e) => setQ(e.target.value)} />
          <select aria-label="Channel" className={`${inputCls} !w-40`} value={channel} onChange={(e) => setChannel(e.target.value)}><option value="all">All channels</option>{Object.entries(CHANNEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
          <select aria-label="Status" className={`${inputCls} !w-36`} value={status} onChange={(e) => setStatus(e.target.value)}><option value="all">Any status</option><option value="succeeded">Received</option><option value="pending">Pending</option><option value="failed">Failed</option></select>
        </div>
        <Table head={["Date", "Customer", "Amount", "Channel", "Transaction", "Status"]} empty="No payments match.">
          {rows.map((p) => (
            <tr key={p.id}>
              <td className="whitespace-nowrap">{day(p.paid_at)}</td>
              <td><Link className="font-bold underline" href={`/customers/detail/?id=${p.customer_id}`}>{p.customer}</Link></td>
              <td className="font-bold">{p.kind === "refund" ? "-" : ""}{money(p.amount_minor, p.currency)}{p.kind === "refund" && <div className="text-xs font-normal text-muted">refund</div>}</td>
              <td>{CHANNEL[p.channel]}</td>
              <td className="break-all text-xs">{p.external_txn_id ?? "none"}</td>
              <td><Badge tone={statusTone(p.status)}>{p.status}</Badge></td>
            </tr>
          ))}
        </Table>
      </Card>
    </>
  );
}
