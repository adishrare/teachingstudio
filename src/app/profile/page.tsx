"use client";

import { OrcidImport } from "@/components/OrcidImport";
import { DriveCard } from "@/components/DriveCard";
import { useEffect, useState } from "react";
import { Eye, X } from "lucide-react";
import { CV_THEMES, CvDocument, cvTheme } from "@/components/cv/CvDocument";
import { printReport } from "@/components/reports/print";
import { useRouter } from "next/navigation";
import { Download, Plus, Printer, Trash2, Upload } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { LoadErrorScreen, LoadingScreen } from "@/components/LoadStatus";
import { canTeach, getCurrentUser, loadWorkspace, persistWorkspace, useWorkspaceHolder } from "@/lib/workspace";
import {
  cleanText,
  type WorkspaceState,
} from "@/lib/store";
import {
  buildCvMarkdown,
  computeTotalExperienceYears,
  parsePublicationsFile,
} from "@/lib/profile-cv";

export default function ProfilePage() {
  const router = useRouter();
  const [state, setState] = useState<WorkspaceState | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [savedBanner, setSavedBanner] = useState(false);
  const [pubMsg, setPubMsg] = useState<string | null>(null);
  const [preview, setPreview] = useState(false);

  useEffect(() => {
    async function init() {
      const user = await getCurrentUser();
      if (!user) {
        router.push("/login/");
        return;
      }
      if (!canTeach(user)) {
        router.push("/student/");
        return;
      }
      let loaded: WorkspaceState;
      try {
        loaded = await loadWorkspace(user);
      } catch (e) {
        setLoadError(e instanceof Error ? e.message : String(e));
        return;
      }
      setState(loaded);
    }
    init();
  }, [router]);

  useWorkspaceHolder(state, (next) => {
    setState(next);
    persistWorkspace(next);
  });

  if (loadError) return <LoadErrorScreen message={loadError} />;
  if (!state) return <LoadingScreen />;

  const p = state.profile;
  const totalYearsExp = computeTotalExperienceYears(p.employmentHistory);

  function updateField<K extends keyof WorkspaceState["profile"]>(
    key: K,
    value: WorkspaceState["profile"][K]
  ) {
    setState((prev) => (prev ? { ...prev, profile: { ...prev.profile, [key]: value } } : prev));
  }

  /** Choose the CV colour scheme; saved with the profile at once. */
  function chooseCvTheme(id: string) {
    if (!state) return;
    const next = { ...state, profile: { ...state.profile, cvTheme: id } };
    persistWorkspace(next);
    setState(next);
  }

  function handleSave(e?: React.FormEvent) {
    e?.preventDefault();
    if (!state) return;
    const cleaned: WorkspaceState = {
      ...state,
      profile: {
        ...state.profile,
        fullName: cleanText(state.profile.fullName),
        highestDegree: cleanText(state.profile.highestDegree),
        department: cleanText(state.profile.department),
        researchAreas: cleanText(state.profile.researchAreas),
        subjectsTaught: cleanText(state.profile.subjectsTaught),
        softwareKnowledge: cleanText(state.profile.softwareKnowledge),
        address: cleanText(state.profile.address),
      },
    };
    persistWorkspace(cleaned);
    setState(cleaned);
    setSavedBanner(true);
    setTimeout(() => setSavedBanner(false), 3000);
  }

  function goBack() {
    if (window.history.length > 1) {
      router.back();
    } else {
      router.push("/dashboard/");
    }
  }

  async function handlePublicationsUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setPubMsg(null);
    try {
      const text = await file.text();
      const parsed = parsePublicationsFile(text, file.name);
      updateField("publications", parsed);
      setPubMsg(`Loaded ${parsed.length} publication(s), sorted newest first.`);
    } catch {
      setPubMsg("Could not parse file. Upload a valid .bib or .json file.");
    }
    e.target.value = "";
  }

  function handleDownloadCv() {
    const md = buildCvMarkdown(p, state!.courses);
    const blob = new Blob([md], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${p.fullName.replace(/\s+/g, "_")}_CV.md`;
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <AppShell title="Faculty Profile & CV" userName={p.fullName}>
      <div className="hidden" aria-hidden="true">
        <CvDocument id="cv-print-source" profile={p} courses={state.courses} theme={p.cvTheme} />
      </div>
      {preview && (
        <div role="dialog" aria-modal="true" aria-label="CV preview" className="fixed inset-0 z-50 overflow-auto bg-ink/60 p-3 sm:p-8">
          <div className="mx-auto max-w-[860px]">
            <div className="mb-3 flex flex-wrap items-center justify-end gap-2">
              <div className="mr-auto">
                <CvThemePicker value={p.cvTheme ?? ""} onChange={chooseCvTheme} dark />
              </div>
              <button
                type="button"
                onClick={() => printReport("cv-print-source", { watermark: false, header: false, title: `CV ${p.fullName}` })}
                className="inline-flex items-center gap-1.5 rounded-xl bg-white px-3.5 py-2 text-xs font-bold text-ink"
              >
                <Printer className="h-3.5 w-3.5" /> Print / Save PDF
              </button>
              <button type="button" onClick={() => setPreview(false)} aria-label="Close preview" className="rounded-xl bg-white p-2 text-ink">
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="rounded-xl bg-white shadow-2xl">
              <CvDocument profile={p} courses={state.courses} theme={p.cvTheme} />
            </div>
          </div>
        </div>
      )}
      <div className="mx-auto max-w-5xl rounded-2xl border border-ink/10 bg-white p-6 shadow-xs dark:border-dark-card dark:bg-dark-card space-y-8">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-mist pb-4 dark:border-dark-bg">
          <div>
            <h1 className="text-2xl font-black">User Profile &amp; Academic CV</h1>
            <p className="text-xs text-muted">
              All 24 faculty profile fields used to compile your CV / résumé and accreditation reports.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => setPreview(true)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-mist bg-mist/60 px-3.5 py-2 text-xs font-bold text-ink hover:bg-mist dark:border-dark-bg dark:bg-dark-bg dark:text-dark-text"
            >
              <Eye className="h-3.5 w-3.5" /> Preview CV
            </button>
            <button
              type="button"
              onClick={() => printReport("cv-print-source", { watermark: false, header: false, title: `CV ${p.fullName}` })}
              className="inline-flex items-center gap-1.5 rounded-xl border border-mist bg-mist/60 px-3.5 py-2 text-xs font-bold text-ink hover:bg-mist dark:border-dark-bg dark:bg-dark-bg dark:text-dark-text"
            >
              <Printer className="h-3.5 w-3.5" /> Print / Save PDF CV
            </button>
            <button
              type="button"
              onClick={handleDownloadCv}
              className="inline-flex items-center gap-1.5 rounded-xl bg-sage px-4 py-2 text-xs font-bold text-white"
            >
              <Download className="h-3.5 w-3.5" /> Generate CV / Résumé
            </button>
          </div>
        </div>

        <form onSubmit={handleSave} className="space-y-8">
          {/* 1. Identity & Experience */}
          <section className="space-y-4">
            <h2 className="text-sm font-black uppercase tracking-wider text-slate dark:text-sky">
              1. Personal &amp; Academic Identity
            </h2>
            <div className="grid gap-4 sm:grid-cols-3">
              <div>
                <label className="block text-xs font-bold mb-1">Full Name</label>
                <input type="text" value={p.fullName} onChange={(e) => updateField("fullName", e.target.value)} className="w-full rounded-xl border border-mist bg-mist/30 px-3 py-2 text-sm dark:border-dark-bg dark:bg-dark-bg" />
              </div>
              <div>
                <label className="block text-xs font-bold mb-1">Date of Birth</label>
                <input type="date" value={p.dateOfBirth} onChange={(e) => updateField("dateOfBirth", e.target.value)} className="w-full rounded-xl border border-mist bg-mist/30 px-3 py-2 text-sm dark:border-dark-bg dark:bg-dark-bg" />
              </div>
              <div>
                <label className="block text-xs font-bold mb-1">Highest Degree</label>
                <input type="text" value={p.highestDegree} onChange={(e) => updateField("highestDegree", e.target.value)} className="w-full rounded-xl border border-mist bg-mist/30 px-3 py-2 text-sm dark:border-dark-bg dark:bg-dark-bg" />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs font-bold mb-1">Department</label>
                <input type="text" value={p.department} onChange={(e) => updateField("department", e.target.value)} className="w-full rounded-xl border border-mist bg-mist/30 px-3 py-2 text-sm dark:border-dark-bg dark:bg-dark-bg" />
              </div>
              <div className="rounded-xl bg-sky-tint px-4 py-2 dark:bg-dark-bg">
                <span className="block text-[11px] font-bold text-muted">Total Years of Experience (Auto)</span>
                <span className="text-lg font-black text-slate dark:text-sky">{totalYearsExp} years</span>
              </div>
            </div>
          </section>

          {/* 2. Employment History */}
          <section className="space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-black uppercase tracking-wider text-slate dark:text-sky">
                2. Employment History
              </h2>
              <button
                type="button"
                onClick={() =>
                  updateField("employmentHistory", [
                    ...p.employmentHistory,
                    { institute: "", startDate: "", endDate: "" },
                  ])
                }
                className="inline-flex items-center gap-1 rounded-lg bg-sage-tint px-3 py-1 text-xs font-bold text-deep-sage"
              >
                <Plus className="h-3.5 w-3.5" /> Add next Institute
              </button>
            </div>
            <div className="space-y-2">
              {p.employmentHistory.map((eh, idx) => (
                <div key={idx} className="grid gap-2 sm:grid-cols-12 items-center">
                  <input
                    type="text"
                    placeholder="Institute Name"
                    value={eh.institute}
                    onChange={(e) =>
                      updateField(
                        "employmentHistory",
                        p.employmentHistory.map((row, i) => (i === idx ? { ...row, institute: e.target.value } : row))
                      )
                    }
                    className="sm:col-span-6 rounded-xl border border-mist bg-mist/30 px-3 py-2 text-xs dark:border-dark-bg dark:bg-dark-bg"
                  />
                  <input
                    type="date"
                    value={eh.startDate}
                    onChange={(e) =>
                      updateField(
                        "employmentHistory",
                        p.employmentHistory.map((row, i) => (i === idx ? { ...row, startDate: e.target.value } : row))
                      )
                    }
                    className="sm:col-span-2 rounded-xl border border-mist bg-mist/30 px-2.5 py-2 text-xs dark:border-dark-bg dark:bg-dark-bg"
                  />
                  <input
                    type="date"
                    value={eh.endDate}
                    title="Leave blank if current"
                    onChange={(e) =>
                      updateField(
                        "employmentHistory",
                        p.employmentHistory.map((row, i) => (i === idx ? { ...row, endDate: e.target.value } : row))
                      )
                    }
                    className="sm:col-span-3 rounded-xl border border-mist bg-mist/30 px-2.5 py-2 text-xs dark:border-dark-bg dark:bg-dark-bg"
                  />
                  {p.employmentHistory.length > 1 && (
                    <button
                      type="button"
                      onClick={() =>
                        updateField(
                          "employmentHistory",
                          p.employmentHistory.filter((_, i) => i !== idx)
                        )
                      }
                      className="sm:col-span-1 flex justify-center rounded-lg p-1.5 text-rose hover:bg-peach-tint"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  )}
                </div>
              ))}
            </div>
          </section>

          {/* 3. Teaching, Research & Publications */}
          <section className="space-y-4">
            <h2 className="text-sm font-black uppercase tracking-wider text-slate dark:text-sky">
              3. Teaching, Research &amp; Publications
            </h2>
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label className="block text-xs font-bold mb-1">Research Areas</label>
                <input type="text" value={p.researchAreas} onChange={(e) => updateField("researchAreas", e.target.value)} className="w-full rounded-xl border border-mist bg-mist/30 px-3 py-2 text-xs dark:border-dark-bg dark:bg-dark-bg" />
              </div>
              <div>
                <label className="block text-xs font-bold mb-1">Software Knowledge</label>
                <input type="text" value={p.softwareKnowledge} onChange={(e) => updateField("softwareKnowledge", e.target.value)} className="w-full rounded-xl border border-mist bg-mist/30 px-3 py-2 text-xs dark:border-dark-bg dark:bg-dark-bg" />
              </div>
              <div>
                <label className="block text-xs font-bold mb-1">Number of Subjects Taught</label>
                <input type="number" min={0} value={p.subjectsTaughtCount} onChange={(e) => updateField("subjectsTaughtCount", Number(e.target.value))} className="w-full rounded-xl border border-mist bg-mist/30 px-3 py-2 text-xs dark:border-dark-bg dark:bg-dark-bg" />
              </div>
              <div>
                <label className="block text-xs font-bold mb-1">Names of Subjects Taught</label>
                <input type="text" value={p.subjectsTaught} onChange={(e) => updateField("subjectsTaught", e.target.value)} className="w-full rounded-xl border border-mist bg-mist/30 px-3 py-2 text-xs dark:border-dark-bg dark:bg-dark-bg" />
              </div>
            </div>

            {/* Publications (.bib / .json) */}
            <div className="rounded-xl border border-mist bg-mist/40 p-4 dark:border-dark-bg dark:bg-dark-bg space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="text-xs font-bold">List of Publications ({p.publications.length})</p>
                  <p className="text-[11px] text-muted">Import from your ORCID record, or upload a .bib (LaTeX bibliography) or .json file; sorted newest first.</p>
                </div>
                <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-slate px-3 py-1.5 text-xs font-bold text-white">
                  <Upload className="h-3.5 w-3.5" /> Import .bib / .json
                  <input type="file" accept=".bib,.json" onChange={handlePublicationsUpload} className="hidden" />
                </label>
              </div>
              <OrcidImport orcid={p.orcid} publications={p.publications} onChange={(next) => updateField("publications", next)} />
              {pubMsg && <p className="text-xs font-semibold text-deep-sage">{pubMsg}</p>}
              {p.publications.length > 0 && (
                <ul className="max-h-32 overflow-y-auto space-y-1 text-xs text-muted">
                  {p.publications.map((pub, i) => (
                    <li key={i}>
                      <strong>[{pub.year}]</strong> {pub.title} {pub.venue ? `— ${pub.venue}` : ""}
                    </li>
                  ))}
                </ul>
              )}
            </div>

            {/* PhD Guidance, Sponsored Projects, Online Courses */}
            <div className="grid gap-4 sm:grid-cols-3">
              <div className="rounded-xl border border-mist p-3 dark:border-dark-bg space-y-2">
                <label className="flex items-center gap-2 text-xs font-bold">
                  <input type="checkbox" checked={p.guidingPhd} onChange={(e) => updateField("guidingPhd", e.target.checked)} />
                  Guiding PhD Students?
                </label>
                {p.guidingPhd && (
                  <textarea rows={2} placeholder="PhD guidance details..." value={p.phdGuidanceDetails} onChange={(e) => updateField("phdGuidanceDetails", e.target.value)} className="w-full rounded-lg bg-mist/40 p-2 text-xs dark:bg-dark-bg" />
                )}
              </div>
              <div className="rounded-xl border border-mist p-3 dark:border-dark-bg space-y-2">
                <label className="flex items-center gap-2 text-xs font-bold">
                  <input type="checkbox" checked={p.conductingSponsoredProjects} onChange={(e) => updateField("conductingSponsoredProjects", e.target.checked)} />
                  Sponsored Projects?
                </label>
                {p.conductingSponsoredProjects && (
                  <textarea rows={2} placeholder="Funding agency, grant, title..." value={p.sponsoredProjectsDetails} onChange={(e) => updateField("sponsoredProjectsDetails", e.target.value)} className="w-full rounded-lg bg-mist/40 p-2 text-xs dark:bg-dark-bg" />
                )}
              </div>
              <div className="rounded-xl border border-mist p-3 dark:border-dark-bg space-y-2">
                <label className="flex items-center gap-2 text-xs font-bold">
                  <input type="checkbox" checked={p.designedOnlineCourses} onChange={(e) => updateField("designedOnlineCourses", e.target.checked)} />
                  Online Courses Designed?
                </label>
                {p.designedOnlineCourses && (
                  <textarea rows={2} placeholder="NPTEL / SWAYAM / Coursera details..." value={p.onlineCoursesDetails} onChange={(e) => updateField("onlineCoursesDetails", e.target.value)} className="w-full rounded-lg bg-mist/40 p-2 text-xs dark:bg-dark-bg" />
                )}
              </div>
            </div>
          </section>

          {/* 4. Researcher IDs & Academic Contributions */}
          <section className="space-y-4">
            <h2 className="text-sm font-black uppercase tracking-wider text-slate dark:text-sky">
              4. Researcher IDs &amp; Academic Contributions
            </h2>
            <div className="grid gap-3 sm:grid-cols-5">
              <input type="text" placeholder="ORCID" aria-label="ORCID iD" value={p.orcid} onChange={(e) => updateField("orcid", e.target.value)} className="rounded-xl border border-mist bg-mist/30 px-3 py-2 text-xs dark:border-dark-bg dark:bg-dark-bg" />
              <input type="text" placeholder="Google Scholar URL" value={p.googleScholarUrl} onChange={(e) => updateField("googleScholarUrl", e.target.value)} className="rounded-xl border border-mist bg-mist/30 px-3 py-2 text-xs dark:border-dark-bg dark:bg-dark-bg" />
              <input type="text" placeholder="Scopus ID" value={p.scopusId} onChange={(e) => updateField("scopusId", e.target.value)} className="rounded-xl border border-mist bg-mist/30 px-3 py-2 text-xs dark:border-dark-bg dark:bg-dark-bg" />
              <input type="text" placeholder="Web of Science ID" value={p.webOfScienceId} onChange={(e) => updateField("webOfScienceId", e.target.value)} className="rounded-xl border border-mist bg-mist/30 px-3 py-2 text-xs dark:border-dark-bg dark:bg-dark-bg" />
              <input type="text" placeholder="Vidwan ID" value={p.vidwanId} onChange={(e) => updateField("vidwanId", e.target.value)} className="rounded-xl border border-mist bg-mist/30 px-3 py-2 text-xs dark:border-dark-bg dark:bg-dark-bg" />
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label className="block text-xs font-bold mb-1">Patents (Filed / Granted)</label>
                <textarea rows={2} value={p.patents} onChange={(e) => updateField("patents", e.target.value)} className="w-full rounded-xl border border-mist bg-mist/30 p-2.5 text-xs dark:border-dark-bg dark:bg-dark-bg" />
              </div>
              <div>
                <label className="block text-xs font-bold mb-1">Books &amp; Book Chapters</label>
                <textarea rows={2} value={p.booksAndChapters} onChange={(e) => updateField("booksAndChapters", e.target.value)} className="w-full rounded-xl border border-mist bg-mist/30 p-2.5 text-xs dark:border-dark-bg dark:bg-dark-bg" />
              </div>
              <div>
                <label className="block text-xs font-bold mb-1">Awards &amp; Honours</label>
                <textarea rows={2} value={p.awardsAndHonours} onChange={(e) => updateField("awardsAndHonours", e.target.value)} className="w-full rounded-xl border border-mist bg-mist/30 p-2.5 text-xs dark:border-dark-bg dark:bg-dark-bg" />
              </div>
              <div>
                <label className="block text-xs font-bold mb-1">Professional Memberships (IEEE, IETE, etc.)</label>
                <textarea rows={2} value={p.professionalMemberships} onChange={(e) => updateField("professionalMemberships", e.target.value)} className="w-full rounded-xl border border-mist bg-mist/30 p-2.5 text-xs dark:border-dark-bg dark:bg-dark-bg" />
              </div>
              <div>
                <label className="block text-xs font-bold mb-1">Conferences, FDPs, Workshops, STTPs</label>
                <textarea rows={2} value={p.conferencesFdps} onChange={(e) => updateField("conferencesFdps", e.target.value)} className="w-full rounded-xl border border-mist bg-mist/30 p-2.5 text-xs dark:border-dark-bg dark:bg-dark-bg" />
              </div>
              <div>
                <label className="block text-xs font-bold mb-1">Invited Talks &amp; Keynote Lectures</label>
                <textarea rows={2} value={p.invitedTalks} onChange={(e) => updateField("invitedTalks", e.target.value)} className="w-full rounded-xl border border-mist bg-mist/30 p-2.5 text-xs dark:border-dark-bg dark:bg-dark-bg" />
              </div>
              <div>
                <label className="block text-xs font-bold mb-1">Administrative Responsibilities (HoD, NBA/NAAC, etc.)</label>
                <textarea rows={2} value={p.adminResponsibilities} onChange={(e) => updateField("adminResponsibilities", e.target.value)} className="w-full rounded-xl border border-mist bg-mist/30 p-2.5 text-xs dark:border-dark-bg dark:bg-dark-bg" />
              </div>
              <div>
                <label className="block text-xs font-bold mb-1">Consultancy Work</label>
                <textarea rows={2} value={p.consultancyWork} onChange={(e) => updateField("consultancyWork", e.target.value)} className="w-full rounded-xl border border-mist bg-mist/30 p-2.5 text-xs dark:border-dark-bg dark:bg-dark-bg" />
              </div>
              <div>
                <label className="block text-xs font-bold mb-1">Reviewer / Editorial Board Roles</label>
                <textarea rows={2} value={p.reviewerEditorialRoles} onChange={(e) => updateField("reviewerEditorialRoles", e.target.value)} className="w-full rounded-xl border border-mist bg-mist/30 p-2.5 text-xs dark:border-dark-bg dark:bg-dark-bg" />
              </div>
              <div>
                <label className="block text-xs font-bold mb-1">M.Tech / UG Projects Supervised</label>
                <textarea rows={2} value={p.projectsSupervised} onChange={(e) => updateField("projectsSupervised", e.target.value)} className="w-full rounded-xl border border-mist bg-mist/30 p-2.5 text-xs dark:border-dark-bg dark:bg-dark-bg" />
              </div>
            </div>
          </section>

          {/* 5. Contact Details for CV */}
          <section className="space-y-4">
            <h2 className="text-sm font-black uppercase tracking-wider text-slate dark:text-sky">
              5. Contact Details for CV
            </h2>
            <div className="grid gap-4 sm:grid-cols-3">
              <div>
                <label className="block text-xs font-bold mb-1" htmlFor="cv-designation">Designation</label>
                <input id="cv-designation" type="text" placeholder="Assistant Professor" value={p.designation ?? ""} onChange={(e) => updateField("designation", e.target.value)} className="w-full rounded-xl border border-mist bg-mist/30 px-3 py-2 text-xs dark:border-dark-bg dark:bg-dark-bg" />
              </div>
              <div>
                <label className="block text-xs font-bold mb-1" htmlFor="cv-phone">Phone</label>
                <input id="cv-phone" type="tel" placeholder="+91 …" value={p.phone ?? ""} onChange={(e) => updateField("phone", e.target.value)} className="w-full rounded-xl border border-mist bg-mist/30 px-3 py-2 text-xs dark:border-dark-bg dark:bg-dark-bg" />
              </div>
              <div>
                <label className="block text-xs font-bold mb-1" htmlFor="cv-languages">Languages</label>
                <input id="cv-languages" type="text" placeholder="English (fluent), Bengali (native), Hindi" value={p.languages ?? ""} onChange={(e) => updateField("languages", e.target.value)} className="w-full rounded-xl border border-mist bg-mist/30 px-3 py-2 text-xs dark:border-dark-bg dark:bg-dark-bg" />
              </div>
              <div className="sm:col-span-3">
                <p className="mb-1 text-xs font-bold">CV colour scheme</p>
                <CvThemePicker value={p.cvTheme ?? ""} onChange={chooseCvTheme} />
              </div>
              <div className="sm:col-span-3">
                <label className="block text-xs font-bold mb-1" htmlFor="cv-summary">Professional summary (2–3 sentences at the top of the CV)</label>
                <textarea id="cv-summary" rows={3} maxLength={800} value={p.summary ?? ""} onChange={(e) => updateField("summary", e.target.value)} className="w-full rounded-xl border border-mist bg-mist/30 px-3 py-2 text-xs dark:border-dark-bg dark:bg-dark-bg" placeholder="Leave empty to have one written from your experience and research areas." />
              </div>
              <div>
                <label className="block text-xs font-bold mb-1">Address</label>
                <input type="text" value={p.address} onChange={(e) => updateField("address", e.target.value)} className="w-full rounded-xl border border-mist bg-mist/30 px-3 py-2 text-xs dark:border-dark-bg dark:bg-dark-bg" />
              </div>
              <div>
                <label className="block text-xs font-bold mb-1">LinkedIn URL</label>
                <input type="url" placeholder="https://linkedin.com/in/..." value={p.linkedinUrl} onChange={(e) => updateField("linkedinUrl", e.target.value)} className="w-full rounded-xl border border-mist bg-mist/30 px-3 py-2 text-xs dark:border-dark-bg dark:bg-dark-bg" />
              </div>
              <div>
                <label className="block text-xs font-bold mb-1">Personal Website</label>
                <input type="url" placeholder="https://..." value={p.personalWebsite} onChange={(e) => updateField("personalWebsite", e.target.value)} className="w-full rounded-xl border border-mist bg-mist/30 px-3 py-2 text-xs dark:border-dark-bg dark:bg-dark-bg" />
              </div>
            </div>
          </section>

          {savedBanner && (
            <div className="rounded-xl bg-sage-tint px-4 py-2 text-xs font-bold text-deep-sage">
              Profile saved.
            </div>
          )}

          <div className="flex flex-wrap items-center gap-3 border-t border-mist pt-4 dark:border-dark-bg">
            <button type="submit" className="rounded-xl bg-slate px-5 py-2.5 text-sm font-bold text-white">
              Save Profile
            </button>
            <button
              type="button"
              onClick={() => {
                handleSave();
                goBack();
              }}
              className="rounded-xl bg-sage px-5 py-2.5 text-sm font-bold text-white"
            >
              OK
            </button>
            <button
              type="button"
              onClick={goBack}
              className="rounded-xl border border-mist bg-mist/60 px-5 py-2.5 text-sm font-bold text-muted hover:bg-mist dark:border-dark-bg dark:bg-dark-bg dark:text-dark-text"
            >
              Cancel
            </button>
          </div>
        </form>

        <DriveCard state={state} email={state.profile.email ?? ""} />
      </div>
    </AppShell>
  );
}

function CvThemePicker({ value, onChange, dark = false }: { value: string; onChange: (id: string) => void; dark?: boolean }) {
  return (
    <div role="radiogroup" aria-label="CV colour scheme" className="flex flex-wrap gap-2">
      {CV_THEMES.map((t) => {
        const on = cvTheme(value) === t.id;
        return (
          <button
            key={t.id}
            type="button"
            role="radio"
            aria-checked={on}
            onClick={() => onChange(t.id)}
            title={t.note}
            className={`inline-flex items-center gap-2 rounded-xl border px-3 py-2 text-xs font-bold transition-colors ${
              on ? "border-cocoa bg-white text-ink ring-2 ring-cocoa/40" : dark ? "border-white/40 bg-white/90 text-ink hover:bg-white" : "border-mist bg-white text-ink hover:border-clay dark:bg-dark-card dark:text-dark-text"
            }`}
          >
            <span aria-hidden="true" className="flex overflow-hidden rounded-md border border-black/10">
              {t.swatch.map((c) => (
                <span key={c} className="h-5 w-3.5" style={{ background: c }} />
              ))}
            </span>
            {t.name}
          </button>
        );
      })}
    </div>
  );
}
