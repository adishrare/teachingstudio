"use client";

/** Full-screen lock that asks for the phone's fingerprint, face or screen lock when Wingfold Edu is opened or comes back after a break. */
import { useCallback, useEffect, useRef, useState } from "react";
import { Fingerprint } from "lucide-react";
import { getSupabaseClient } from "@/lib/supabase";
import { lockDue, lockEnabled, unlock } from "@/lib/app-lock";

export function AppLock({ onSignOut }: { onSignOut: () => void }) {
  const [uid, setUid] = useState<string | null>(null);
  const [locked, setLocked] = useState(false);
  const [failed, setFailed] = useState(false);
  const unlockedAt = useRef<number | null>(null);
  const hiddenAt = useRef<number | null>(null);

  const attempt = useCallback(
    async (id: string) => {
      setFailed(false);
      const ok = await unlock(id);
      if (ok) {
        unlockedAt.current = Date.now();
        hiddenAt.current = null;
        setLocked(false);
      } else setFailed(true);
    },
    [],
  );

  useEffect(() => {
    const sb = getSupabaseClient();
    if (!sb) return;
    void sb.auth.getUser().then(({ data }) => {
      const id = data.user?.id;
      if (!id) return;
      setUid(id);
      if (lockDue({ enabled: lockEnabled(id), unlockedAt: null, hiddenAt: null, now: Date.now() })) {
        setLocked(true);
        void attempt(id);
      }
    });
  }, [attempt]);

  useEffect(() => {
    if (!uid) return;
    function onVisibility() {
      if (document.visibilityState === "hidden") hiddenAt.current = Date.now();
      else if (lockDue({ enabled: lockEnabled(uid!), unlockedAt: unlockedAt.current ?? 0, hiddenAt: hiddenAt.current, now: Date.now() })) {
        setLocked(true);
        void attempt(uid!);
      } else hiddenAt.current = null;
    }
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, [uid, attempt]);

  if (!locked || !uid) return null;
  return (
    <div role="dialog" aria-modal="true" aria-label="Wingfold Edu is locked" className="fixed inset-0 z-[100] flex items-center justify-center bg-mist p-6 dark:bg-dark-bg">
      <div className="w-full max-w-sm rounded-2xl bg-white p-7 text-center shadow-xs dark:bg-dark-card">
        <Fingerprint className="mx-auto h-10 w-10 text-slate dark:text-sky" aria-hidden />
        <h1 className="mt-3 text-xl font-black">Wingfold Edu is locked</h1>
        <p className="mt-1 text-xs text-muted">Use your fingerprint, face or phone screen lock to open it.</p>
        {failed && <p role="alert" className="mt-3 rounded-xl bg-peach-tint px-3 py-2 text-xs font-medium text-rose">The phone could not confirm it is you. Try again.</p>}
        <button type="button" onClick={() => void attempt(uid)} className="mt-5 w-full rounded-xl bg-sage px-4 py-2.5 text-sm font-bold text-ink">Unlock</button>
        <button type="button" onClick={onSignOut} className="mt-3 w-full text-xs font-bold text-muted underline">Sign out instead</button>
      </div>
    </div>
  );
}
