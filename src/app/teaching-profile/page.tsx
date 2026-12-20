"use client";

/** Teaching profile: the teacher's continuing career record (FDP now; invited lectures and projects later). Not tied to any semester or subject. */
import { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { LoadingScreen } from "@/components/LoadStatus";
import { FdpPanel } from "@/components/teacher/FdpPanel";
import { ATTRIBUTE_GROUPS, findAttribute, firstAttribute } from "@/lib/teaching-profile";
import { canTeach, getCurrentUser, type CurrentUser } from "@/lib/workspace";

function Body({ user }: { user: CurrentUser }) {
  const params = useSearchParams();
  const [active, setActive] = useState(findAttribute(params.get("section"))?.id ?? firstAttribute);
  const item = findAttribute(active);
  return (
    <AppShell title="Teaching profile" userName={user.fullName || user.email}>
      <div className="mx-auto max-w-5xl space-y-5">
        <Link href="/dashboard/" className="inline-flex items-center gap-1.5 text-xs font-bold text-slate hover:underline dark:text-sky"><ArrowLeft className="h-3.5 w-3.5" /> Academic workspace</Link>
        <div>
          <h1 className="text-2xl font-black">Teaching profile</h1>
          <p className="mt-1 max-w-2xl text-sm text-muted">Your own continuing record as a teacher. It belongs to you, not to any semester or subject, and stays with you year after year.</p>
        </div>
        <div className="grid gap-6 lg:grid-cols-[15rem_1fr]">
          <nav aria-label="Teaching attributes" className="side-panel h-fit space-y-4 rounded-2xl bg-white p-3 dark:bg-dark-card" data-testid="attr-nav">
            {ATTRIBUTE_GROUPS.map((g) => (
              <div key={g.id}>
                <p className="px-2 pb-1 text-xs font-black text-muted">{g.label}</p>
                <ul className="space-y-0.5">
                  {g.items.map((i) => (
                    <li key={i.id}>
                      <button type="button" aria-current={active === i.id ? "page" : undefined} onClick={() => setActive(i.id)} data-testid={`attr-${i.id}`}
                        className={`min-h-10 w-full rounded-lg px-3 py-2 text-left text-sm font-semibold ${active === i.id ? "bg-slate text-white" : "hover:bg-mist dark:hover:bg-dark-bg"}`}>{i.label}</button>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </nav>
          <div className="min-w-0 rounded-2xl bg-white p-5 dark:bg-dark-card">{item?.fdp && <FdpPanel kind={item.fdp} />}</div>
        </div>
      </div>
    </AppShell>
  );
}

export default function TeachingProfilePage() {
  const router = useRouter();
  const [user, setUser] = useState<CurrentUser | null>(null);
  useEffect(() => {
    void getCurrentUser().then((u) => {
      if (!u) return router.push("/login/");
      if (!canTeach(u)) return router.push("/student/");
      setUser(u);
    });
  }, [router]);
  if (!user) return <LoadingScreen />;
  return <Suspense fallback={null}><Body user={user} /></Suspense>;
}
