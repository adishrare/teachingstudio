"use client";

/** Holds back a page until the authenticator code is entered, when the account has two-step sign-in and this session has not used it. */
import { useEffect, useState } from "react";
import { getSupabaseClient } from "@/lib/supabase";
import { needsCode } from "@/lib/teacher-auth";
import { CodeStep } from "./CodeStep";

export function MfaGuard({ children, onSignOut }: { children: React.ReactNode; onSignOut: () => void }) {
  const [state, setState] = useState<"checking" | "code" | "ok">("checking");
  useEffect(() => {
    const sb = getSupabaseClient();
    if (!sb) return setState("ok");
    void sb.auth.mfa.getAuthenticatorAssuranceLevel().then(({ data }) => setState(needsCode(data) ? "code" : "ok"));
  }, []);
  if (state === "ok") return <>{children}</>;
  if (state === "checking") return null;
  return (
    <div className="mx-auto max-w-sm rounded-2xl bg-white p-7 shadow-xs dark:bg-dark-card">
      <CodeStep onDone={() => window.location.reload()} onCancel={onSignOut} />
    </div>
  );
}
