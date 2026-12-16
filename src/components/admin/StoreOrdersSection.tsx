"use client";

/** Admin console: App Store orders. Until online payment is connected, the institute admin confirms each payment here. */
import { useCallback, useEffect, useState } from "react";
import { adminOrders, cancelOrder, markOrderPaid, priceText, type AdminOrder } from "@/lib/app-store";
import { Empty } from "./ui";

export function StoreOrdersSection({ institute }: { institute: boolean }) {
  const [orders, setOrders] = useState<AdminOrder[] | null | undefined>(undefined);
  const [msg, setMsg] = useState("");
  const load = useCallback(async () => setOrders(await adminOrders()), []);
  useEffect(() => { if (institute) void load(); }, [institute, load]);
  if (!institute) return <Empty>Only the institute administrator confirms App Store payments.</Empty>;
  const act = async (fn: () => Promise<void>, ok: string) => { setMsg(""); try { await fn(); setMsg(ok); await load(); } catch (e) { setMsg(e instanceof Error ? e.message : String(e)); } };
  return (
    <div className="space-y-4">
      <div>
        <h2 className="text-lg font-bold">App Store orders</h2>
        <p className="mt-1 max-w-2xl text-sm text-muted">When someone orders a paid app, collect the payment (for example by UPI or bank transfer), then confirm it here with the payment reference. The app opens for them straight away. A confirmed payment is written to the audit log.</p>
      </div>
      {msg && <p role="status" className="rounded-xl bg-mist px-4 py-2 text-sm dark:bg-dark-bg">{msg}</p>}
      {orders === undefined ? <p className="text-sm text-muted">Loading…</p> : orders === null || orders.length === 0 ? <Empty>No orders yet.</Empty> : (
        <div className="overflow-auto rounded-xl border border-line">
          <table className="w-full text-left text-sm">
            <thead className="bg-mist text-xs text-muted"><tr><th className="px-3 py-2">Buyer</th><th className="px-3 py-2">App</th><th className="px-3 py-2">For</th><th className="px-3 py-2">Amount</th><th className="px-3 py-2">Status</th><th className="px-3 py-2" /></tr></thead>
            <tbody className="divide-y divide-line">
              {orders.map((o) => (
                <tr key={o.id}>
                  <td className="px-3 py-2"><b>{o.buyer}</b><div className="break-all text-xs text-muted">{o.email}</div></td>
                  <td className="px-3 py-2">{o.app}</td>
                  <td className="px-3 py-2">{o.scope === "institute" ? "Whole institute" : "One person"}</td>
                  <td className="px-3 py-2">{priceText(o.price)}</td>
                  <td className="px-3 py-2">{o.status === "pending" ? "Waiting" : o.status === "paid" ? `Paid${o.ref ? ` (${o.ref})` : ""}` : "Cancelled"}</td>
                  <td className="space-x-2 px-3 py-2 text-right">
                    {o.status === "pending" && (
                      <>
                        <button type="button" className="rounded-lg bg-slate px-3 py-1.5 text-xs font-bold text-white" onClick={() => { const ref = (prompt(`Payment received for ${o.app} from ${o.buyer}: ${priceText(o.price)}.\nEnter the payment reference (UPI id, transaction number):`) ?? "").trim(); if (ref) void act(() => markOrderPaid(o.id, ref), "Payment confirmed. The app is now open for the buyer."); }}>Confirm payment</button>
                        <button type="button" className="rounded-lg border border-line px-3 py-1.5 text-xs font-bold" onClick={() => { if (confirm("Cancel this order?")) void act(() => cancelOrder(o.id), "Order cancelled."); }}>Cancel</button>
                      </>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
