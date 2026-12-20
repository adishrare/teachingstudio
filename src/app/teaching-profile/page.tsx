"use client";

/** Teaching profile: the teacher's continuing career record (FDPs, conferences, patents, books, awards, talks, consultancy, administration; the CV reads from it). Not tied to any semester or subject. */
import { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { ArrowLeft, ChevronDown } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { LoadingScreen } from "@/components/LoadStatus";
import { FdpPanel } from "@/components/teacher/FdpPanel";
import { ProfileTextPanel } from "@/components/teacher/ProfileTextPanel";
import { ATTRIBUTE_GROUPS, findAttribute, firstAttribute } from "@/lib/teaching-profile";
import { canTeach, getCurrentUser, type CurrentUser } from "@/lib/workspace";

function Body({ user }: { user: CurrentUser }) {
  const params = useSearchParams();
  const [active, setActive] = useState(findAttribute(params.get("section"))?.id ?? firstAttribute);
  const item = findAttribute(active);
  const [open, setOpen] = useState<string | null>(ATTRIBUTE_GROUPS.find((g) => g.items.some((i) => i.id === active))?.id ?? null);
  return (
    <AppShell title="Teaching profile" userName={user.fullName || user.email}>
      <div className="mx-auto max-w-5xl space-y-5">
        <Link href="/dashboard/" className="inline-flex items-center gap-1.5 text-xs font-bold text-slate hover:underline dark:text-sky"><ArrowLeft className="h-3.5 w-3.5" /> Academic workspace</Link>
        <div>
          <h1 className="text-2xl font-black">Teaching profile</h1>
          <p className="mt-1 max-w-2xl text-sm text-muted">Your own continuing record as a teacher. It belongs to you, not to any semester or subject, and stays with you year after year.</p>
        </div>
        <div className="grid gap-6 lg:grid-cols-[15rem_1fr]">
          <nav aria-label="Teaching attributes" className="side-panel h-fit space-y-1 rounded-2xl bg-white p-3 dark:bg-dark-card" data-testid="attr-nav">
            {ATTRIBUTE_GROUPS.map((g) => {
              const isOpen = open === g.id;
              return (
                <div key={g.id}>
                  <button type="button" aria-expanded={isOpen} aria-controls={`attr-group-${g.id}`} onClick={() => setOpen(isOpen ? null : g.id)} data-testid={`attr-group-${g.id}`}
                    className="flex min-h-10 w-full items-center justify-between gap-2 rounded-lg px-3 py-2 text-left text-sm font-black hover:bg-mist dark:hover:bg-dark-bg">
                    <span>{g.label}</span><ChevronDown aria-hidden className={`h-4 w-4 transition-transform ${isOpen ? "rotate-180" : ""}`} />
                  </button>
                  {isOpen && (
                    <ul id={`attr-group-${g.id}`} className="mt-0.5 space-y-0.5 pl-2">
                      {g.items.map((i) => (
                        <li key={i.id}>
                          <button type="button" aria-current={active === i.id ? "page" : undefined} onClick={() => setActive(i.id)} data-testid={`attr-${i.id}`}
                            className={`min-h-10 w-full rounded-lg px-3 py-2 text-left text-sm font-semibold ${active === i.id ? "bg-slate text-white" : "hover:bg-mist dark:hover:bg-dark-bg"}`}>{i.label}</button>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              );
            })}
          </nav>
          <div className="min-w-0 rounded-2xl bg-white p-5 dark:bg-dark-card">{item?.fdp && <FdpPanel kind={item.fdp} />}{item?.field && <ProfileTextPanel item={item} />}</div>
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
