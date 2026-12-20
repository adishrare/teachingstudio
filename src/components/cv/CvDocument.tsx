/**
 * The faculty CV (3.3.2) on the teacher's chosen template: a cap behind a framed portrait, a rounded
 * sidebar card running to the foot of the page (contact, researcher IDs, skills, languages,
 * interests, memberships), and a main column (name, designation, summary, experience, education,
 * publications and the rest of the profile).
 * Four colour schemes, all shades of the Wingfold Edu palette. No Wingfold Edu header and no watermark.
 */
import type { FdpRecord } from "@/lib/fdp";
import { fdpCvLine } from "@/lib/teaching-profile";
import { computeTotalExperienceYears } from "@/lib/profile-cv";
import type { Course, TeacherProfile } from "@/lib/store";

export type CvTheme = "cocoa" | "espresso" | "terracotta" | "sandstone";

/** The schemes offered to the teacher: name, a one-line note and swatch colours. */
export const CV_THEMES: { id: CvTheme; name: string; note: string; swatch: [string, string, string] }[] = [
  { id: "cocoa", name: "Cocoa", note: "The brand brown", swatch: ["#723E31", "#A67564", "#D9B18E"] },
  { id: "espresso", name: "Espresso", note: "Deepest, most formal", swatch: ["#3E241D", "#8A5A4A", "#D9B18E"] },
  { id: "terracotta", name: "Terracotta", note: "Warmer, lighter brown", swatch: ["#8C5444", "#B5866C", "#EBCFB3"] },
  { id: "sandstone", name: "Sandstone", note: "Light sidebar, cocoa text", swatch: ["#E8DDD3", "#723E31", "#A67564"] },
];

export const cvTheme = (t?: string): CvTheme => (CV_THEMES.some((x) => x.id === t) ? (t as CvTheme) : "cocoa");

/** One item per line (publications, awards, talks). */
const lines = (s?: string) =>
  (s ?? "")
    .split(/\n+/)
    .map((x) => x.replace(/^\s*[-•*]\s*/, "").trim())
    .filter(Boolean);

/** Short items: one per line, or separated by commas or semicolons outside brackets. */
const items = (s?: string) =>
  (s ?? "")
    .split(/\n+|;|,(?![^(]*\))/)
    .map((x) => x.replace(/^\s*[-•*]\s*/, "").trim())
    .filter(Boolean);

const monthYear = (iso: string) => {
  if (!iso) return "";
  const d = new Date(`${iso.length === 7 ? `${iso}-01` : iso}T00:00:00`);
  return Number.isNaN(d.getTime()) ? iso : `${String(d.getMonth() + 1).padStart(2, "0")}/${d.getFullYear()}`;
};
const bare = (url: string) => url.replace(/^https?:\/\/(www\.)?/i, "").replace(/\/$/, "");
/** "PhD (Optics), Jadavpur University, 2018" → ["PhD (Optics)", "Jadavpur University, 2018"] */
const splitDegree = (d: string): [string, string] => {
  const i = d.search(/,(?![^(]*\))/);
  return i < 0 ? [d.trim(), ""] : [d.slice(0, i).trim(), d.slice(i + 1).trim()];
};

type IconKind = "phone" | "mail" | "pin" | "linkedin" | "globe" | "cap";

function Icon({ kind }: { kind: IconKind }) {
  if (kind === "linkedin")
    return (
      <svg className="cvt-icon" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
        <path d="M4.98 3.5C4.98 4.88 3.87 6 2.5 6S0 4.88 0 3.5 1.12 1 2.5 1s2.48 1.12 2.48 2.5zM.5 8h4V23h-4V8zm7.5 0h3.8v2.05h.05c.53-1 1.83-2.05 3.77-2.05 4.03 0 4.78 2.65 4.78 6.1V23h-4v-7.9c0-1.88-.03-4.3-2.62-4.3-2.62 0-3.02 2.05-3.02 4.16V23h-4V8z" />
      </svg>
    );
  return (
    <svg className="cvt-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {kind === "phone" && (
        <path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z" />
      )}
      {kind === "mail" && (
        <>
          <path d="M4 4h16c1.1 0 2 .9 2 2v12c0 1.1-.9 2-2 2H4c-1.1 0-2-.9-2-2V6c0-1.1.9-2 2-2z" />
          <polyline points="22,6 12,13 2,6" />
        </>
      )}
      {kind === "pin" && (
        <>
          <path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z" />
          <circle cx="12" cy="10" r="3" />
        </>
      )}
      {kind === "globe" && (
        <>
          <circle cx="12" cy="12" r="10" />
          <path d="M2 12h20M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z" />
        </>
      )}
      {kind === "cap" && <path d="M22 10 12 5 2 10l10 5 10-5zM6 12v5c3 2 9 2 12 0v-5" />}
    </svg>
  );
}

function Side({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="cvt-side-section">
      <h2 className="cvt-side-heading">{title}</h2>
      {children}
    </section>
  );
}

function Main({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="cvt-main-section">
      <h2 className="cvt-main-heading">{title}</h2>
      {children}
    </section>
  );
}

function Bullets({ list }: { list: string[] }) {
  return (
    <ul className="cvt-bullets">
      {list.map((x, i) => (
        <li key={i}>{x}</li>
      ))}
    </ul>
  );
}

const Pipe = () => <span className="cvt-pipe">|</span>;

export function CvDocument({ profile: p, courses, id, theme, fdps }: { profile: TeacherProfile; courses: Course[]; id?: string; theme?: string; fdps?: FdpRecord[] }) {
  // FDPs recorded in the Teaching profile go into "Conferences & FDPs" by themselves, newest first, after the lines typed there.
  const conferenceLines = [...lines(p.conferencesFdps), ...[...(fdps ?? [])].sort((a, b) => b.startDate.localeCompare(a.startDate)).map(fdpCvLine)];
  const years = computeTotalExperienceYears(p.employmentHistory);
  const jobs = [...p.employmentHistory].filter((j) => j.institute).sort((a, b) => (b.startDate || "").localeCompare(a.startDate || ""));
  const pubs = [...p.publications].sort((a, b) => b.year - a.year);
  const subjects = items(p.subjectsTaught).length ? items(p.subjectsTaught) : courses.map((c) => `${c.code} ${c.name}`);
  const research = items(p.researchAreas);
  const skills = items(p.softwareKnowledge);
  const languages = items(p.languages);
  const memberships = items(p.professionalMemberships);
  const supervision = [...(p.guidingPhd ? lines(p.phdGuidanceDetails || "Guiding doctoral (PhD) scholars") : []), ...lines(p.projectsSupervised)];
  const projects = [...(p.conductingSponsoredProjects ? lines(p.sponsoredProjectsDetails) : []), ...lines(p.consultancyWork)];
  const ids = (
    [
      ["ORCID", p.orcid],
      ["Scopus", p.scopusId],
      ["Web of Science", p.webOfScienceId],
      ["Vidwan", p.vidwanId],
    ] as [string, string][]
  ).filter(([, v]) => Boolean(v && v.trim()));

  const nameParts = (p.fullName || "Your Name").trim().split(/\s+/);
  const last = nameParts.length > 1 ? nameParts.pop()! : "";
  const first = nameParts.join(" ");
  const yearsText = years >= 1 ? `${Math.floor(years)}${years % 1 ? "+" : ""} years` : "";
  const summary =
    p.summary?.trim() ||
    [
      `${p.designation || "Academic"}${p.department ? ` in ${p.department}` : ""}${yearsText ? ` with ${yearsText} of teaching and research experience` : ""}.`,
      research.length ? `Research interests include ${research.slice(0, 4).join(", ")}.` : "",
      pubs.length ? `Author of ${pubs.length} publication${pubs.length === 1 ? "" : "s"}.` : "",
    ]
      .filter(Boolean)
      .join(" ");
  const initials =
    (p.fullName || "")
      .split(/\s+/)
      .filter((w) => /^[A-Za-z]/.test(w) && !/^(dr|prof|mr|mrs|ms)\.?$/i.test(w))
      .map((w) => w[0])
      .slice(0, 2)
      .join("")
      .toUpperCase() || "CV";
  const photo = p.avatarUrl && /^(https:|data:image\/)/.test(p.avatarUrl) ? p.avatarUrl : null;
  const [degree, university] = splitDegree(p.highestDegree || "");
  const admin = lines(p.adminResponsibilities);

  return (
    <article id={id} className={`cvt cvt-${cvTheme(theme)}`} aria-label={`Curriculum vitae of ${p.fullName}`}>
      <aside className="cvt-left">
        <div className="cvt-top">
          <div className="cvt-cap" aria-hidden="true" />
          <div className="cvt-photo">
            {photo ? (
              <img src={photo} alt={`Portrait of ${p.fullName}`} />
            ) : (
              <svg viewBox="0 0 170 184" xmlns="http://www.w3.org/2000/svg" role="img" aria-label={`Initials ${initials}`}>
                <rect width="170" height="184" className="cvt-ph-bg" />
                <circle cx="85" cy="66" r="32" className="cvt-ph-head" />
                <path d="M28 184 C32 136, 56 116, 85 116 C114 116, 138 136, 142 184 Z" className="cvt-ph-body" />
                <text x="85" y="102" textAnchor="middle" fontFamily="Georgia, serif" fontSize="36" fontWeight="700" letterSpacing="2" className="cvt-ph-text">
                  {initials}
                </text>
              </svg>
            )}
          </div>
        </div>

        <div className="cvt-card">
          <ul className="cvt-contact">
            {(
              [
                ["phone", p.phone],
                ["mail", p.email],
                ["pin", p.address],
                ["linkedin", p.linkedinUrl && bare(p.linkedinUrl)],
                ["globe", p.personalWebsite && bare(p.personalWebsite)],
                ["cap", p.googleScholarUrl && (/^https?:/.test(p.googleScholarUrl) ? "Google Scholar profile" : p.googleScholarUrl)],
              ] as [IconKind, string | undefined][]
            )
              .filter(([, v]) => Boolean(v))
              .map(([k, v]) => (
                <li key={k}>
                  <Icon kind={k} />
                  <span>{v}</span>
                </li>
              ))}
          </ul>

          {ids.length > 0 && (
            <Side title="Researcher IDs">
              <ul className="cvt-side-list">
                {ids.map(([k, v]) => (
                  <li key={k} className="cvt-lang">
                    <span className="cvt-lang-name">{k}</span>
                    <span className="cvt-lang-level cvt-break">{v}</span>
                  </li>
                ))}
              </ul>
            </Side>
          )}
          {skills.length > 0 && (
            <Side title="Skills">
              <ul className="cvt-side-list">
                {skills.map((x) => (
                  <li key={x}>{x}</li>
                ))}
              </ul>
            </Side>
          )}
          {languages.length > 0 && (
            <Side title="Languages">
              <ul className="cvt-side-list">
                {languages.map((x) => {
                  const m = x.match(/^(.*?)\s*\((.*)\)$/);
                  const level = m?.[2] ? m[2][0]!.toUpperCase() + m[2].slice(1) : "";
                  return (
                    <li key={x} className="cvt-lang">
                      <span className="cvt-lang-name">{m ? m[1] : x}</span>
                      {level && <span className="cvt-lang-level">{level}</span>}
                    </li>
                  );
                })}
              </ul>
            </Side>
          )}
          {research.length > 0 && (
            <Side title="Interests">
              <ul className="cvt-side-list">
                {research.map((x) => (
                  <li key={x}>{x}</li>
                ))}
              </ul>
            </Side>
          )}
          {memberships.length > 0 && (
            <Side title="Memberships">
              <ul className="cvt-side-list">
                {memberships.map((x) => (
                  <li key={x}>{x}</li>
                ))}
              </ul>
            </Side>
          )}
        </div>
      </aside>

      <div className="cvt-main">
        <header>
          <h1 className="cvt-name">
            <span className="cvt-first">{first}</span> {last && <span className="cvt-last">{last}</span>}
          </h1>
          {(p.designation || p.department) && <p className="cvt-role">{[p.designation, p.department].filter(Boolean).join(", ")}</p>}
          {summary && <p className="cvt-summary">{summary}</p>}
        </header>

        {jobs.length > 0 && (
          <Main title="Experience">
            {jobs.map((j, i) => {
              const current = !j.endDate;
              return (
                <div key={i} className="cvt-entry">
                  <p className="cvt-entry-head">
                    <strong>{current && p.designation ? p.designation : j.institute}</strong>
                    <Pipe />
                    {monthYear(j.startDate)} – {j.endDate ? monthYear(j.endDate) : "Present"}
                  </p>
                  {current && p.designation && <p className="cvt-entry-sub">{j.institute}</p>}
                  {current && admin.length > 0 && <Bullets list={admin} />}
                </div>
              );
            })}
          </Main>
        )}

        {degree && (
          <Main title="Education">
            <div className="cvt-entry">
              <p className="cvt-entry-head">
                <strong>{degree}</strong>
              </p>
              {university && <p className="cvt-entry-sub">{university}</p>}
            </div>
          </Main>
        )}

        {pubs.length > 0 && (
          <Main title={`Publications (${pubs.length})`}>
            <ol className="cvt-pubs">
              {pubs.map((x, i) => (
                <li key={i}>
                  {x.authors ? `${x.authors}, ` : ""}“{x.title}”{x.venue ? <i>, {x.venue}</i> : null}, {x.year}
                  {x.doi ? `, doi: ${x.doi}` : ""}.
                </li>
              ))}
            </ol>
          </Main>
        )}
        {(
          [
            ["Research Supervision", supervision],
            ["Projects & Consultancy", projects],
            ["Books & Chapters", lines(p.booksAndChapters)],
            ["Patents", lines(p.patents)],
            ["Online Courses", p.designedOnlineCourses ? lines(p.onlineCoursesDetails) : []],
            ["Awards & Certificates", lines(p.awardsAndHonours)],
            ["Invited Talks", lines(p.invitedTalks)],
            ["Conferences & FDPs", conferenceLines],
            ["Reviewer & Editorial Roles", lines(p.reviewerEditorialRoles)],
          ] as [string, string[]][]
        )
          .filter(([, list]) => list.length > 0)
          .map(([title, list]) => (
            <Main key={title} title={title}>
              <Bullets list={list} />
            </Main>
          ))}
        {subjects.length > 0 && (
          <Main title={`Courses Taught${p.subjectsTaughtCount ? ` (${p.subjectsTaughtCount})` : ""}`}>
            <p className="cvt-p">{subjects.join(" · ")}</p>
          </Main>
        )}
        {p.dateOfBirth && (
          <p className="cvt-foot">Date of birth: {new Date(`${p.dateOfBirth}T00:00:00`).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" })}</p>
        )}
      </div>
    </article>
  );
}
