"use client";

/** The person's own AI credits: what is left, what was used this month and for what, and the latest entries. */
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Coins } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { LoadingScreen } from "@/components/LoadStatus";
import { actionLabel, loadMyCredits, type MyCredits } from "@/lib/my-credits";
import { getCurrentUser, type CurrentUser } from "@/lib/workspace";

const when = (iso: string) => new Date(iso).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
const n = (x: number) => x.toLocaleString("en-IN");

export default function CreditsPage() {
  const router = useRouter();
  const [user, setUser] = useState<CurrentUser | null>(null);
  const [c, setC] = useState<MyCredits | null>(null);
  useEffect(() => {
    void getCurrentUser().then((u) => { if (!u) return router.push("/login/"); setUser(u); void loadMyCredits().then(setC); });
  }, [router]);
  if (!user || !c) return <LoadingScreen />;
  const b = c.balance;
  return (
    <AppShell title="AI credits" userName={user.fullName || user.email} student={user.role === "student"}>
      <div className="mx-auto max-w-4xl space-y-5">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-black"><Coins aria-hidden className="h-6 w-6" /> AI credits</h1>
          <p className="mt-1 text-sm text-muted">Each time you use an AI feature, credits are taken from your balance. Here is what is left and where it went.</p>
        </div>
        {!c.known || !b ? (
          <p data-testid="credits-none" className="rounded-2xl bg-white p-5 text-sm dark:bg-dark-card">There are no AI credits on this account, or they cannot be shown right now. Try again in a little while.</p>
        ) : (
          <>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4" data-testid="credits-summary">
              {[["Left", b.total], ["Used this month", c.usedThisMonth ?? 0], ["Monthly credits left", b.monthly], ["Gift and bought", b.signup + b.purchased]].map(([l, v]) => (
                <div key={l as string} className="rounded-2xl bg-white p-4 dark:bg-dark-card"><p className="text-xs font-bold text-muted">{l}</p><p className="mt-1 text-2xl font-black">{n(v as number)}</p></div>
              ))}
            </div>
            {c.plan && <p className="text-xs text-muted">Plan: {c.plan}. Monthly credits renew on the 1st of each month ({n(b.monthlyAllowance)} a month on this plan).</p>}
            <section className="rounded-2xl bg-white p-5 dark:bg-dark-card" aria-labelledby="cr-a">
              <h2 id="cr-a" className="text-base font-black">What the credits were used for this month</h2>
              {(c.actions ?? []).length === 0 ? <p className="mt-2 text-sm text-muted">No AI feature has been used this month.</p> : (
                <table className="mt-2 w-full text-left text-sm"><thead><tr className="text-xs font-bold text-muted"><th className="py-1">Feature</th><th>Credits</th><th>Times</th></tr></thead>
                  <tbody>{c.actions!.map((a) => <tr key={a.action} className="border-t border-line"><td className="py-2 font-semibold">{actionLabel(a.action)}</td><td>{n(a.credits)}</td><td>{n(a.times)}</td></tr>)}</tbody></table>
              )}
            </section>
            <section className="rounded-2xl bg-white p-5 dark:bg-dark-card" aria-labelledby="cr-r">
              <h2 id="cr-r" className="text-base font-black">Latest entries</h2>
              {(c.recent ?? []).length === 0 ? <p className="mt-2 text-sm text-muted">Nothing yet.</p> : (
                <table className="mt-2 w-full text-left text-sm"><thead><tr className="text-xs font-bold text-muted"><th className="py-1">When</th><th>What</th><th>Credits</th></tr></thead>
                  <tbody>{c.recent!.map((r, i) => (
                    <tr key={i} className="border-t border-line"><td className="py-2 whitespace-nowrap">{when(r.at)}</td>
                      <td>{r.kind === "grant" ? "Credits added" : r.kind === "refund" ? `${actionLabel(r.action)} (given back)` : actionLabel(r.action)}</td>
                      <td className="font-bold">{r.kind === "spend" ? `−${n(r.credits)}` : `+${n(Math.abs(r.credits))}`}</td></tr>
                  ))}</tbody></table>
              )}
            </section>
          </>
        )}
      </div>
    </AppShell>
  );
}
