/**
 * The faculty CV (3.3.2), laid out like a modern two-column résumé: a dark sidebar with the photo,
 * contact details, researcher IDs, skills, research interests, languages and memberships; the main
 * column with the name, designation, summary, experience, education, publications and the rest.
 * EduLoom's colours (cocoa, clay, sand, linen). No EduLoom header and no watermark: the CV is the
 * teacher's own document.
 */
import { Globe, Link2, Mail, MapPin, Phone } from "lucide-react";
import { computeTotalExperienceYears } from "@/lib/profile-cv";
import type { Course, TeacherProfile } from "@/lib/store";

/** One item per line (for long entries such as publications, awards and talks). */
const lines = (s?: string) =>
  (s ?? "")
    .split(/\n+/)
    .map((x) => x.replace(/^\s*[-•*]\s*/, "").trim())
    .filter(Boolean);

/** Short items, one per line or separated by commas or semicolons (skills, languages, areas). */
const items = (s?: string) =>
  (s ?? "")
    .split(/\n+|;|,(?![^(]*\))/)
    .map((x) => x.replace(/^\s*[-•*]\s*/, "").trim())
    .filter(Boolean);

const monthYear = (iso: string) => {
  if (!iso) return "";
  const d = new Date(`${iso.length === 7 ? `${iso}-01` : iso}T00:00:00`);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString("en-GB", { month: "2-digit", year: "numeric" });
};

const bare = (url: string) => url.replace(/^https?:\/\/(www\.)?/i, "").replace(/\/$/, "");

function Side({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="cvx-side-sec">
      <h2 className="cvx-side-h">{title}</h2>
      {children}
    </section>
  );
}

function Main({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="cvx-sec">
      <h2 className="cvx-h">{title}</h2>
      {children}
    </section>
  );
}

function Bullets({ list }: { list: string[] }) {
  return (
    <ul className="cvx-bullets">
      {list.map((x, i) => (
        <li key={i}>{x}</li>
      ))}
    </ul>
  );
}

export function CvDocument({ profile: p, courses, id }: { profile: TeacherProfile; courses: Course[]; id?: string }) {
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
  const initials = (p.fullName || "?")
    .split(/\s+/)
    .filter((w) => /^[A-Za-z]/.test(w) && !/^(dr|prof|mr|mrs|ms)\.?$/i.test(w))
    .map((w) => w[0])
    .slice(0, 2)
    .join("")
    .toUpperCase();
  const photo = p.avatarUrl && /^(https:|data:image\/)/.test(p.avatarUrl) ? p.avatarUrl : null;

  return (
    <article id={id} className="cvx" aria-label={`Curriculum vitae of ${p.fullName}`}>
      <div className="cvx-strip" aria-hidden="true" />
      <aside className="cvx-side">
        <div className="cvx-photo-wrap">{photo ? <img src={photo} alt="" className="cvx-photo" /> : <div className="cvx-initials">{initials || "CV"}</div>}</div>

        <Side title="Contact">
          <ul className="cvx-contact">
            {p.phone && (
              <li>
                <Phone aria-hidden="true" /> {p.phone}
              </li>
            )}
            {p.email && (
              <li>
                <Mail aria-hidden="true" /> {p.email}
              </li>
            )}
            {p.address && (
              <li>
                <MapPin aria-hidden="true" /> {p.address}
              </li>
            )}
            {p.linkedinUrl && (
              <li>
                <Link2 aria-hidden="true" /> {bare(p.linkedinUrl)}
              </li>
            )}
            {p.personalWebsite && (
              <li>
                <Globe aria-hidden="true" /> {bare(p.personalWebsite)}
              </li>
            )}
            {p.googleScholarUrl && (
              <li>
                <Globe aria-hidden="true" /> Google Scholar
              </li>
            )}
          </ul>
        </Side>

        {ids.length > 0 && (
          <Side title="Researcher IDs">
            <dl className="cvx-ids">
              {ids.map(([k, v]) => (
                <div key={k}>
                  <dt>{k}</dt>
                  <dd>{v}</dd>
                </div>
              ))}
            </dl>
          </Side>
        )}
        {skills.length > 0 && (
          <Side title="Skills">
            <ul className="cvx-side-list">
              {skills.map((x) => (
                <li key={x}>{x}</li>
              ))}
            </ul>
          </Side>
        )}
        {research.length > 0 && (
          <Side title="Research interests">
            <ul className="cvx-side-list">
              {research.map((x) => (
                <li key={x}>{x}</li>
              ))}
            </ul>
          </Side>
        )}
        {languages.length > 0 && (
          <Side title="Languages">
            <ul className="cvx-langs">
              {languages.map((x) => {
                const m = x.match(/^(.*?)\s*\((.*)\)$/);
                return (
                  <li key={x}>
                    <b>{m ? m[1] : x}</b>
                    {m && <span>{m[2]}</span>}
                  </li>
                );
              })}
            </ul>
          </Side>
        )}
        {memberships.length > 0 && (
          <Side title="Memberships">
            <ul className="cvx-side-list">
              {memberships.map((x) => (
                <li key={x}>{x}</li>
              ))}
            </ul>
          </Side>
        )}
      </aside>

      <div className="cvx-main">
        <header className="cvx-head">
          <h1 className="cvx-name">
            <span className="cvx-first">{first}</span> {last && <span className="cvx-last">{last}</span>}
          </h1>
          {(p.designation || p.department) && <p className="cvx-title">{[p.designation, p.department].filter(Boolean).join(", ")}</p>}
          {summary && <p className="cvx-summary">{summary}</p>}
        </header>

        {jobs.length > 0 && (
          <Main title="Experience">
            {jobs.map((j, i) => {
              const current = !j.endDate;
              return (
                <div key={i} className="cvx-item">
                  <p className="cvx-item-head">
                    <b>{current && p.designation ? p.designation : j.institute}</b> | {monthYear(j.startDate)} – {j.endDate ? monthYear(j.endDate) : "Present"}
                  </p>
                  {current && p.designation && <p className="cvx-item-sub">{j.institute}</p>}
                  {current && lines(p.adminResponsibilities).length > 0 && <Bullets list={lines(p.adminResponsibilities)} />}
                </div>
              );
            })}
          </Main>
        )}

        {p.highestDegree && (
          <Main title="Education">
            <div className="cvx-item">
              <p className="cvx-item-head">
                <b>{p.highestDegree.split(/,\s*(?=[^,]*$)/)[0]}</b>
              </p>
              {p.highestDegree.includes(",") && <p className="cvx-item-sub">{p.highestDegree.split(/,\s*(?=[^,]*$)/)[1]}</p>}
            </div>
          </Main>
        )}

        {pubs.length > 0 && (
          <Main title={`Publications (${pubs.length})`}>
            <ol className="cvx-pubs">
              {pubs.map((x, i) => (
                <li key={i}>
                  {x.authors ? `${x.authors}, ` : ""}“{x.title}”{x.venue ? <i>, {x.venue}</i> : null}, {x.year}
                  {x.doi ? `, doi: ${x.doi}` : ""}.
                </li>
              ))}
            </ol>
          </Main>
        )}
        {supervision.length > 0 && (
          <Main title="Research supervision">
            <Bullets list={supervision} />
          </Main>
        )}
        {projects.length > 0 && (
          <Main title="Projects and consultancy">
            <Bullets list={projects} />
          </Main>
        )}
        {lines(p.booksAndChapters).length > 0 && (
          <Main title="Books and chapters">
            <Bullets list={lines(p.booksAndChapters)} />
          </Main>
        )}
        {lines(p.patents).length > 0 && (
          <Main title="Patents">
            <Bullets list={lines(p.patents)} />
          </Main>
        )}
        {p.designedOnlineCourses && lines(p.onlineCoursesDetails).length > 0 && (
          <Main title="Online courses">
            <Bullets list={lines(p.onlineCoursesDetails)} />
          </Main>
        )}
        {lines(p.awardsAndHonours).length > 0 && (
          <Main title="Awards and certificates">
            <Bullets list={lines(p.awardsAndHonours)} />
          </Main>
        )}
        {lines(p.invitedTalks).length > 0 && (
          <Main title="Invited talks">
            <Bullets list={lines(p.invitedTalks)} />
          </Main>
        )}
        {lines(p.conferencesFdps).length > 0 && (
          <Main title="Conferences and FDPs">
            <Bullets list={lines(p.conferencesFdps)} />
          </Main>
        )}
        {lines(p.reviewerEditorialRoles).length > 0 && (
          <Main title="Reviewer and editorial roles">
            <Bullets list={lines(p.reviewerEditorialRoles)} />
          </Main>
        )}
        {subjects.length > 0 && (
          <Main title="Courses taught">
            <p className="cvx-p">{subjects.join(" · ")}</p>
          </Main>
        )}
      </div>
    </article>
  );
}
