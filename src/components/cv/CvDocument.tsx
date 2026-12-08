/**
 * The faculty CV (3.3.2) as a printable A4 document: a classic academic layout — name and contact
 * block, then sections with dates on the left. No EduLoom header and no watermark: the CV is the
 * teacher's own document.
 */
import { computeTotalExperienceYears } from "@/lib/profile-cv";
import type { Course, TeacherProfile } from "@/lib/store";

const lines = (s?: string) =>
  (s ?? "")
    .split(/\n+/)
    .map((x) => x.replace(/^\s*[-•*]\s*/, "").trim())
    .filter(Boolean);

const monthYear = (iso: string) => {
  if (!iso) return "";
  const d = new Date(`${iso.length === 7 ? `${iso}-01` : iso}T00:00:00`);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString("en-GB", { month: "short", year: "numeric" });
};

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="cv-section">
      <h2 className="cv-h2">{title}</h2>
      {children}
    </section>
  );
}

function List({ items }: { items: string[] }) {
  return (
    <ul className="cv-list">
      {items.map((x, i) => (
        <li key={i}>{x}</li>
      ))}
    </ul>
  );
}

export function CvDocument({ profile: p, courses, id }: { profile: TeacherProfile; courses: Course[]; id?: string }) {
  const years = computeTotalExperienceYears(p.employmentHistory);
  const jobs = [...p.employmentHistory].filter((j) => j.institute).sort((a, b) => (b.startDate || "").localeCompare(a.startDate || ""));
  const current = jobs.find((j) => !j.endDate);
  const contact = [p.email, p.address].filter(Boolean);
  const links: [string, string][] = (
    [
      ["ORCID", p.orcid],
      ["Google Scholar", p.googleScholarUrl],
      ["Scopus ID", p.scopusId],
      ["Web of Science", p.webOfScienceId],
      ["Vidwan", p.vidwanId],
      ["LinkedIn", p.linkedinUrl],
      ["Website", p.personalWebsite],
    ] as [string, string][]
  ).filter(([, v]) => Boolean(v && v.trim()));
  const pubs = [...p.publications].sort((a, b) => b.year - a.year);
  const subjects = lines(p.subjectsTaught).length ? lines(p.subjectsTaught) : courses.map((c) => `${c.code}: ${c.name}`);
  const research = lines(p.researchAreas);
  const supervision = [...(p.guidingPhd ? lines(p.phdGuidanceDetails || "Guiding doctoral (PhD) scholars") : []), ...lines(p.projectsSupervised)];
  const projects = [...(p.conductingSponsoredProjects ? lines(p.sponsoredProjectsDetails) : []), ...lines(p.consultancyWork)];

  const summary = [
    years ? `${years % 1 === 0 ? years : years.toFixed(1)} years of teaching and research experience` : "",
    p.department ? `in ${p.department}` : "",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <article id={id} className="cv-doc" aria-label={`Curriculum vitae of ${p.fullName}`}>
      <header className="cv-head">
        <div className="cv-head-main">
          <h1 className="cv-name">{p.fullName || "Your name"}</h1>
          <p className="cv-role">{[p.highestDegree, p.department].filter(Boolean).join(" · ")}</p>
          {current && <p className="cv-affil">{current.institute}</p>}
        </div>
        {p.avatarUrl && /^(https:|data:image\/)/.test(p.avatarUrl) && <img src={p.avatarUrl} alt="" className="cv-photo" />}
      </header>
      <div className="cv-contact">
        {contact.map((c) => (
          <span key={c}>{c}</span>
        ))}
        {links.map(([k, v]) => (
          <span key={k}>
            <b>{k}:</b> {v}
          </span>
        ))}
      </div>

      {(summary || research.length > 0) && (
        <Section title="Profile">
          <p className="cv-p">
            {summary ? `${summary}.` : ""} {research.length ? `Research interests: ${research.join("; ")}.` : ""}
          </p>
        </Section>
      )}

      {p.highestDegree && (
        <Section title="Education">
          <p className="cv-p">{p.highestDegree}</p>
        </Section>
      )}

      {jobs.length > 0 && (
        <Section title="Professional experience">
          <table className="cv-dated">
            <tbody>
              {jobs.map((j, i) => (
                <tr key={i}>
                  <th scope="row">
                    {monthYear(j.startDate)} – {j.endDate ? monthYear(j.endDate) : "present"}
                  </th>
                  <td>{j.institute}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Section>
      )}

      {pubs.length > 0 && (
        <Section title={`Publications (${pubs.length})`}>
          <ol className="cv-pubs">
            {pubs.map((x, i) => (
              <li key={i}>
                {x.authors ? `${x.authors}, ` : ""}“{x.title}”{x.venue ? <i>, {x.venue}</i> : null}, {x.year}
                {x.doi ? `. doi: ${x.doi}` : ""}.
              </li>
            ))}
          </ol>
        </Section>
      )}

      {lines(p.booksAndChapters).length > 0 && (
        <Section title="Books and book chapters">
          <List items={lines(p.booksAndChapters)} />
        </Section>
      )}
      {lines(p.patents).length > 0 && (
        <Section title="Patents">
          <List items={lines(p.patents)} />
        </Section>
      )}
      {supervision.length > 0 && (
        <Section title="Research supervision">
          <List items={supervision} />
        </Section>
      )}
      {projects.length > 0 && (
        <Section title="Sponsored projects and consultancy">
          <List items={projects} />
        </Section>
      )}
      {p.designedOnlineCourses && lines(p.onlineCoursesDetails).length > 0 && (
        <Section title="Online courses developed">
          <List items={lines(p.onlineCoursesDetails)} />
        </Section>
      )}
      {lines(p.awardsAndHonours).length > 0 && (
        <Section title="Awards and honours">
          <List items={lines(p.awardsAndHonours)} />
        </Section>
      )}
      {lines(p.invitedTalks).length > 0 && (
        <Section title="Invited talks">
          <List items={lines(p.invitedTalks)} />
        </Section>
      )}
      {lines(p.conferencesFdps).length > 0 && (
        <Section title="Conferences, FDPs and workshops">
          <List items={lines(p.conferencesFdps)} />
        </Section>
      )}
      {subjects.length > 0 && (
        <Section title={`Courses taught${p.subjectsTaughtCount ? ` (${p.subjectsTaughtCount})` : ""}`}>
          <p className="cv-p">{subjects.join(" · ")}</p>
        </Section>
      )}
      {lines(p.adminResponsibilities).length > 0 && (
        <Section title="Administrative responsibilities">
          <List items={lines(p.adminResponsibilities)} />
        </Section>
      )}
      {lines(p.reviewerEditorialRoles).length > 0 && (
        <Section title="Reviewer and editorial roles">
          <List items={lines(p.reviewerEditorialRoles)} />
        </Section>
      )}
      {lines(p.professionalMemberships).length > 0 && (
        <Section title="Professional memberships">
          <p className="cv-p">{lines(p.professionalMemberships).join(" · ")}</p>
        </Section>
      )}
      {lines(p.softwareKnowledge).length > 0 && (
        <Section title="Software and technical skills">
          <p className="cv-p">{lines(p.softwareKnowledge).join(" · ")}</p>
        </Section>
      )}

      <footer className="cv-foot">
        {p.dateOfBirth ? `Date of birth: ${new Date(`${p.dateOfBirth}T00:00:00`).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" })} · ` : ""}
        Updated {new Date().toLocaleDateString("en-GB", { month: "long", year: "numeric" })}
      </footer>
    </article>
  );
}
