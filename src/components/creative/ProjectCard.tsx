import Link from "next/link";
import { roleText, sponsorText, statusText, type ProjectRow } from "@/lib/creative-design";

export function ProjectCard({ p }: { p: ProjectRow }) {
  const tone = p.status === "completed" ? "bg-green-100 text-green-900" : p.status === "closed" ? "bg-mist text-muted" : p.status === "active" ? "bg-sky/30 text-slate" : "bg-sand/50 text-ink";
  return (
    <li className="rounded-2xl border border-line bg-white p-4 dark:bg-dark-card" data-testid="creative-card">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <Link href={`/creative/project/?id=${p.id}`} className="text-base font-black hover:underline">{p.title}</Link>
        <span className="flex flex-wrap gap-1.5">
          {p.myRole && <span className="rounded-full border border-line px-2.5 py-0.5 text-xs font-bold">{roleText(p.myRole)}</span>}
          <span className={`rounded-full px-2.5 py-0.5 text-xs font-bold ${tone}`}>{statusText(p.status)}</span>
        </span>
      </div>
      {p.summary && <p className="mt-1.5 text-sm text-muted">{p.summary}</p>}
      <dl className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-xs text-muted">
        {p.field && <div><dt className="inline font-bold">Field: </dt><dd className="inline">{p.field}</dd></div>}
        {p.department && <div><dt className="inline font-bold">Department: </dt><dd className="inline">{p.department}</dd></div>}
        <div><dt className="inline font-bold">Funding: </dt><dd className="inline">{sponsorText(p.sponsorType, p.sponsorName)}</dd></div>
        <div><dt className="inline font-bold">Group: </dt><dd className="inline">{p.memberCount} {p.memberCount === 1 ? "student" : "students"}</dd></div>
        <div><dt className="inline font-bold">Supervisor: </dt><dd className="inline">{p.supervisors.length ? p.supervisors.join(", ") : "None yet"}</dd></div>
      </dl>
    </li>
  );
}
