"use client";
import { type ReactNode, createContext, useContext } from "react";
import { AuthGate, type Me } from "./AuthGate";
import { AppShell } from "./Shell";

const Ctx = createContext<Me | null>(null);
export const useMe = () => { const m = useContext(Ctx); if (!m) throw new Error("No session"); return m; };

/** What each role may do, mirrored from the database so buttons are hidden, not just refused. */
export const can = {
  editCustomers: (r: string) => ["owner", "developer", "support"].includes(r),
  statusChange: (r: string) => ["owner", "developer"].includes(r),
  plans: (r: string) => ["owner", "developer"].includes(r),
  subscriptions: (r: string) => ["owner", "developer", "finance"].includes(r),
  payments: (r: string) => ["owner", "finance"].includes(r),
  staff: (r: string) => r === "owner",
};

export function Session({ children }: { children: ReactNode }) {
  return (
    <AuthGate>
      {(me, signOut) => (
        <Ctx.Provider value={me}>
          <AppShell me={me} onSignOut={signOut}>{children}</AppShell>
        </Ctx.Provider>
      )}
    </AuthGate>
  );
}
