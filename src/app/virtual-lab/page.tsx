"use client";

/** Virtual lab: interactive experiments for school and college. Open to every signed-in student and teacher who may use the app. */
import { Suspense, useEffect, useState, type ComponentType } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { AppShell } from "@/components/AppShell";
import { LoadingScreen } from "@/components/LoadStatus";
import { ParticleSizeLab } from "@/components/lab/virtual/ParticleSizeLab";
import { ParticleSpacesLab } from "@/components/lab/virtual/ParticleSpacesLab";
import { canOpenApp } from "@/lib/app-store";
import { EXPERIMENTS, LEVEL_NAMES, type LabLevel } from "@/lib/virtual-labs";
import { canTeach, getCurrentUser, type CurrentUser } from "@/lib/workspace";

const EXPERIMENT_VIEWS: Record<string, ComponentType> = {
  "particles-small": ParticleSizeLab,
  "particles-spaces": ParticleSpacesLab,
};

function Inner() {
  const router = useRouter();
  const params = useSearchParams();
  const course = params.get("course") ?? undefined;
  const expId = params.get("exp");
  const [user, setUser] = useState<CurrentUser | null>(null);
  const [allowed, setAllowed] = useState<boolean | null>(null);
  const [level, setLevel] = useState<LabLevel | "all">("all");
  useEffect(() => {
    void (async () => {
      const u = await getCurrentUser();
      if (!u) return router.push("/login/");
      setUser(u);
      setAllowed(await canOpenApp("virtual_lab", course));
    })();
  }, [router, course]);
  if (!user || allowed === null) return <LoadingScreen />;

  const exp = EXPERIMENTS.find((e) => e.id === expId);
  const View = exp ? EXPERIMENT_VIEWS[exp.id] : undefined;
  const q = course ? `&course=${encodeURIComponent(course)}` : "";
  const list = EXPERIMENTS.filter((e) => level === "all" || e.levels.includes(level));
  const groups = Array.from(new Set(list.map((e) => e.group))).map((g) => [g, list.filter((e) => e.group === g).sort((a, b) => a.order - b.order)] as const);
  const levels = Array.from(new Set(EXPERIMENTS.flatMap((e) => e.levels)));

  return (
    <AppShell title="Virtual lab" userName={user.fullName || user.email} student={!canTeach(user)}>
      <div className="mx-auto max-w-5xl space-y-4">
        {!allowed ? (
          <p className="rounded-xl border border-line bg-white p-4 text-sm dark:bg-dark-card">This app is not available to you right now. Open the App Store to get it.</p>
        ) : exp && View ? (
          <>
            <div>
              <Link href={`/virtual-lab/${course ? `?course=${encodeURIComponent(course)}` : ""}`} className="text-sm font-semibold text-slate underline">All experiments</Link>
              <h1 className="mt-1 text-2xl font-black">{exp.title}</h1>
              <p className="text-sm text-muted">Experiment {exp.order} of {EXPERIMENTS.filter((x) => x.group === exp.group).length}. {exp.subject}: {exp.topic}. {exp.levels.map((l) => LEVEL_NAMES[l]).join(", ")}.</p>
            </div>
            <View />
          </>
        ) : (
          <>
            <div>
              <h1 className="text-2xl font-black">Virtual lab</h1>
              <p className="text-sm text-muted">Try experiments on screen. Everything runs on your own device and nothing you do here is saved or sent.</p>
            </div>
            <div className="flex flex-wrap gap-2" role="group" aria-label="Class or level">
              {(["all", ...levels] as const).map((l) => (
                <button key={l} type="button" aria-pressed={level === l} onClick={() => setLevel(l)}
                  className={`rounded-full border px-3 py-1 text-sm font-semibold ${level === l ? "border-slate bg-slate text-white" : "border-line"}`}>
                  {l === "all" ? "All" : LEVEL_NAMES[l]}
                </button>
              ))}
            </div>
            {groups.map(([group, items]) => (
              <section key={group} aria-label={group} className="space-y-2">
                <h2 className="text-lg font-black">{group}</h2>
                <ul className="grid gap-3 sm:grid-cols-2">
                  {items.map((e) => (
                    <li key={e.id} className={`rounded-xl border border-line bg-white p-4 dark:bg-dark-card ${e.soon ? "opacity-60" : ""}`} data-testid={`exp-${e.id}`}>
                      <p className="text-xs font-semibold text-muted">Experiment {e.order} of {items.length} · {e.subject} · {e.levels.map((l) => LEVEL_NAMES[l]).join(", ")}</p>
                      <h3 className="mt-1 text-base font-bold">{e.title}</h3>
                      <p className="mt-1 text-sm text-muted">{e.summary}</p>
                      {e.soon ? (
                        <span className="mt-3 inline-flex rounded-lg border border-line px-4 py-2 text-sm font-semibold text-muted">Coming soon</span>
                      ) : (
                        <Link href={`/virtual-lab/?exp=${e.id}${q}`} aria-label={`Open experiment: ${e.title}`} className="mt-3 inline-flex rounded-lg bg-slate px-4 py-2 text-sm font-semibold text-white hover:opacity-90">Open experiment</Link>
                      )}
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </>
        )}
      </div>
    </AppShell>
  );
}

export default function VirtualLabPage() {
  return <Suspense fallback={<LoadingScreen />}><Inner /></Suspense>;
}
