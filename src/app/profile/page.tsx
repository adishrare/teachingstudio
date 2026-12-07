"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Download } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import {
  cleanText,
  getDemoSession,
  loadWorkspaceState,
  saveWorkspaceState,
  type WorkspaceState,
} from "@/lib/store";

import { isSupabaseConfigured, getSupabaseClient } from "@/lib/supabase";

export default function ProfilePage() {
  const router = useRouter();
  const [state, setState] = useState<WorkspaceState | null>(null);
  const [savedBanner, setSavedBanner] = useState(false);

  useEffect(() => {
    async function init() {
      const demo = getDemoSession();
      if (!demo && isSupabaseConfigured) {
        const supabase = getSupabaseClient();
        const { data } = await supabase!.auth.getSession();
        if (!data.session) {
          router.push("/login/");
          return;
        }
      } else if (!demo && !isSupabaseConfigured) {
        router.push("/login/");
        return;
      }
      setState(loadWorkspaceState());
    }
    init();
  }, [router]);

  if (!state) return null;

  const p = state.profile;

  function updateField<K extends keyof WorkspaceState["profile"]>(key: K, value: WorkspaceState["profile"][K]) {
    setState((prev) => (prev ? { ...prev, profile: { ...prev.profile, [key]: value } } : prev));
  }

  function handleSave(e: React.FormEvent) {
    e.preventDefault();
    if (!state) return;
    const cleaned: WorkspaceState = {
      ...state,
      profile: {
        ...state.profile,
        fullName: cleanText(state.profile.fullName),
        highestDegree: cleanText(state.profile.highestDegree),
        department: cleanText(state.profile.department),
        researchAreas: cleanText(state.profile.researchAreas),
        softwareKnowledge: cleanText(state.profile.softwareKnowledge),
      },
    };
    saveWorkspaceState(cleaned);
    setState(cleaned);
    setSavedBanner(true);
    setTimeout(() => setSavedBanner(false), 3000);
  }

  // 3.3.2 Generate CV / Resume (Markdown / LinkedIn-friendly text export)
  function handleDownloadCv() {
    const lines = [
      `# ${p.fullName}`,
      `${p.highestDegree} | ${p.department}`,
      `Email: ${p.email}${p.orcid ? ` | ORCID: ${p.orcid}` : ""}${p.linkedinUrl ? ` | LinkedIn: ${p.linkedinUrl}` : ""}`,
      "",
      "## Research Areas",
      p.researchAreas || "—",
      "",
      "## Software & Technical Skills",
      p.softwareKnowledge || "—",
      "",
      "## Employment History",
      ...p.employmentHistory.map((eh) => `- ${eh.institute} (${eh.startDate} – ${eh.endDate || "Present"})`),
      "",
      "## Courses Taught in The Teaching Studio",
      ...state!.courses.map((c) => `- ${c.code}: ${c.name} (Sem ${c.semesterNumber})`),
    ];
    const blob = new Blob([lines.join("\n")], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${p.fullName.replace(/\s+/g, "_")}_CV.md`;
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <AppShell title="Faculty Profile & CV" userName={p.fullName}>
      <div className="mx-auto max-w-4xl rounded-2xl bg-white p-6 dark:bg-dark-card">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-black">User Profile</h1>
            <p className="text-xs text-muted">Used to compile your academic CV / résumé.</p>
          </div>
          <button
            type="button"
            onClick={handleDownloadCv}
            className="inline-flex items-center gap-2 rounded-xl bg-sage px-4 py-2 text-xs font-bold text-ink"
          >
            <Download className="h-4 w-4" />
            Generate CV / Résumé
          </button>
        </div>

        <form onSubmit={handleSave} className="mt-6 grid gap-4 sm:grid-cols-2">
          <div>
            <label className="block text-xs font-bold mb-1">Full Name</label>
            <input
              type="text"
              value={p.fullName}
              onChange={(e) => updateField("fullName", e.target.value)}
              className="w-full rounded-xl border border-mist bg-mist/30 px-3 py-2 text-sm dark:border-dark-bg dark:bg-dark-bg"
            />
          </div>
          <div>
            <label className="block text-xs font-bold mb-1">Highest Degree</label>
            <input
              type="text"
              value={p.highestDegree}
              onChange={(e) => updateField("highestDegree", e.target.value)}
              className="w-full rounded-xl border border-mist bg-mist/30 px-3 py-2 text-sm dark:border-dark-bg dark:bg-dark-bg"
            />
          </div>
          <div>
            <label className="block text-xs font-bold mb-1">Department</label>
            <input
              type="text"
              value={p.department}
              onChange={(e) => updateField("department", e.target.value)}
              className="w-full rounded-xl border border-mist bg-mist/30 px-3 py-2 text-sm dark:border-dark-bg dark:bg-dark-bg"
            />
          </div>
          <div>
            <label className="block text-xs font-bold mb-1">ORCID / Researcher ID</label>
            <input
              type="text"
              placeholder="0000-0000-0000-0000"
              value={p.orcid}
              onChange={(e) => updateField("orcid", e.target.value)}
              className="w-full rounded-xl border border-mist bg-mist/30 px-3 py-2 text-sm dark:border-dark-bg dark:bg-dark-bg"
            />
          </div>
          <div className="sm:col-span-2">
            <label className="block text-xs font-bold mb-1">Research Areas</label>
            <input
              type="text"
              value={p.researchAreas}
              onChange={(e) => updateField("researchAreas", e.target.value)}
              className="w-full rounded-xl border border-mist bg-mist/30 px-3 py-2 text-sm dark:border-dark-bg dark:bg-dark-bg"
            />
          </div>
          <div className="sm:col-span-2">
            <label className="block text-xs font-bold mb-1">Software Knowledge</label>
            <input
              type="text"
              value={p.softwareKnowledge}
              onChange={(e) => updateField("softwareKnowledge", e.target.value)}
              className="w-full rounded-xl border border-mist bg-mist/30 px-3 py-2 text-sm dark:border-dark-bg dark:bg-dark-bg"
            />
          </div>

          {savedBanner && (
            <div className="sm:col-span-2 rounded-xl bg-sage-tint px-4 py-2 text-xs font-bold text-deep-sage">
              Profile saved.
            </div>
          )}

          <div className="sm:col-span-2 flex flex-wrap items-center gap-3">
            <button type="submit" className="rounded-xl bg-slate px-5 py-2.5 text-sm font-bold text-white">
              Save Profile
            </button>
            <button
              type="button"
              onClick={(e) => {
                handleSave(e as unknown as React.FormEvent);
                if (window.history.length > 1) {
                  router.back();
                } else {
                  router.push("/dashboard/");
                }
              }}
              className="rounded-xl bg-sage px-5 py-2.5 text-sm font-bold text-white"
            >
              OK
            </button>
            <button
              type="button"
              onClick={() => {
                if (window.history.length > 1) {
                  router.back();
                } else {
                  router.push("/dashboard/");
                }
              }}
              className="rounded-xl border border-mist bg-mist/60 px-5 py-2.5 text-sm font-bold text-muted hover:bg-mist dark:border-dark-bg dark:bg-dark-bg dark:text-dark-text"
            >
              Cancel
            </button>
          </div>
        </form>
      </div>
    </AppShell>
  );
}
