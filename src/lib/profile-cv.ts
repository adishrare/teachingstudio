import type { Course, PublicationEntry, TeacherProfile } from "./store";
import { sanitizePlainText } from "./sanitize";

/**
 * 3.3.1: Calculates total years of experience automatically from employment history.
 */
export function computeTotalExperienceYears(
  history: { institute: string; startDate: string; endDate: string }[],
  now = new Date()
): number {
  let totalMonths = 0;
  for (const row of history) {
    if (!row.startDate) continue;
    const start = new Date(`${row.startDate}T00:00:00`);
    const end = row.endDate ? new Date(`${row.endDate}T00:00:00`) : now;
    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end < start) continue;
    const months =
      (end.getFullYear() - start.getFullYear()) * 12 + (end.getMonth() - start.getMonth());
    totalMonths += Math.max(0, months);
  }
  return Math.round((totalMonths / 12) * 10) / 10;
}

/**
 * 3.3.1: Parses .bib (LaTeX bibliography) or .json publication files, sorted newest first.
 */
export function parsePublicationsFile(content: string, fileName: string): PublicationEntry[] {
  const lower = fileName.toLowerCase();
  const entries: PublicationEntry[] = [];

  if (lower.endsWith(".json")) {
    const parsed = JSON.parse(content) as unknown;
    const arr = Array.isArray(parsed) ? parsed : [];
    for (const item of arr) {
      if (item && typeof item === "object") {
        const rec = item as Record<string, unknown>;
        const title = sanitizePlainText(String(rec.title ?? ""));
        if (!title) continue;
        entries.push({
          title,
          authors: rec.authors ? sanitizePlainText(String(rec.authors)) : undefined,
          venue: rec.venue ? sanitizePlainText(String(rec.venue)) : rec.journal ? sanitizePlainText(String(rec.journal)) : undefined,
          year: Number(rec.year) || new Date().getFullYear(),
          doi: rec.doi ? sanitizePlainText(String(rec.doi)) : undefined,
        });
      }
    }
  } else {
    // Parse BibTeX entries (@article{...}, @inproceedings{...}, etc.)
    const blocks = content.split(/@\w+\s*\{/).slice(1);
    for (const block of blocks) {
      const getField = (name: string) => {
        const m = block.match(new RegExp(`${name}\\s*=\\s*[{\"']([^}\"']+)[}\"']`, "i"));
        return m ? sanitizePlainText(m[1]!) : "";
      };
      const title = getField("title");
      if (!title) continue;
      const year = Number(getField("year")) || new Date().getFullYear();
      entries.push({
        title,
        authors: getField("author") || undefined,
        venue: getField("journal") || getField("booktitle") || undefined,
        year,
        doi: getField("doi") || undefined,
      });
    }
  }

  return entries.sort((a, b) => b.year - a.year);
}

/**
 * 3.3.2: Compiles all 24 profile fields into a structured CV / Résumé.
 */
export function buildCvMarkdown(p: TeacherProfile, courses: Course[]): string {
  const expYears = computeTotalExperienceYears(p.employmentHistory);
  const lines: string[] = [
    `# ${p.fullName}`,
    `${p.highestDegree} | ${p.department}`,
    `Total Experience: ${expYears} years${p.dateOfBirth ? ` | DOB: ${p.dateOfBirth}` : ""}`,
    `Email: ${p.email}${p.address ? ` | ${p.address}` : ""}`,
  ];

  const ids = [
    p.orcid && `ORCID: ${p.orcid}`,
    p.googleScholarUrl && `Google Scholar: ${p.googleScholarUrl}`,
    p.scopusId && `Scopus: ${p.scopusId}`,
    p.webOfScienceId && `Web of Science: ${p.webOfScienceId}`,
    p.vidwanId && `Vidwan: ${p.vidwanId}`,
    p.linkedinUrl && `LinkedIn: ${p.linkedinUrl}`,
    p.personalWebsite && `Website: ${p.personalWebsite}`,
  ].filter(Boolean);
  if (ids.length > 0) lines.push(ids.join(" | "));

  const addSection = (heading: string, body: string | undefined) => {
    if (body && body.trim()) {
      lines.push("", `## ${heading}`, body.trim());
    }
  };

  if (p.employmentHistory.length > 0) {
    lines.push(
      "",
      "## Employment History",
      ...p.employmentHistory.map(
        (eh) => `- ${eh.institute} (${eh.startDate || "?"} – ${eh.endDate || "Present"})`
      )
    );
  }

  addSection("Research Areas", p.researchAreas);
  addSection(
    `Subjects Taught (${p.subjectsTaughtCount || courses.length})`,
    p.subjectsTaught || courses.map((c) => `${c.code}: ${c.name}`).join(", ")
  );
  addSection("Software & Technical Knowledge", p.softwareKnowledge);

  if (p.publications.length > 0) {
    lines.push(
      "",
      "## Publications (Newest First)",
      ...p.publications.map(
        (pub, idx) =>
          `${idx + 1}. ${pub.authors ? `${pub.authors}, ` : ""}"${pub.title}"${pub.venue ? `, ${pub.venue}` : ""}, ${pub.year}${pub.doi ? ` (DOI: ${pub.doi})` : ""}.`
      )
    );
  }

  if (p.guidingPhd) addSection("PhD Guidance", p.phdGuidanceDetails || "Guiding PhD scholars");
  if (p.conductingSponsoredProjects) addSection("Sponsored Projects", p.sponsoredProjectsDetails);
  if (p.designedOnlineCourses) addSection("Online Courses Designed", p.onlineCoursesDetails);
  addSection("Patents (Filed / Granted)", p.patents);
  addSection("Books & Book Chapters", p.booksAndChapters);
  addSection("Awards & Honours", p.awardsAndHonours);
  addSection("Professional Memberships", p.professionalMemberships);
  addSection("Conferences, FDPs, Workshops & STTPs", p.conferencesFdps);
  addSection("Invited Talks & Keynote Lectures", p.invitedTalks);
  addSection("Administrative Responsibilities", p.adminResponsibilities);
  addSection("Consultancy Work", p.consultancyWork);
  addSection("Reviewer / Editorial Board Roles", p.reviewerEditorialRoles);
  addSection("M.Tech / UG Projects Supervised", p.projectsSupervised);

  return lines.join("\n");
}
