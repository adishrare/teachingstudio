/**
 * The teacher's own, continuing career record. These attributes belong to the teacher, never to a semester or a subject.
 * Add a new group here (invited lectures, government or consultancy projects) when its panel is built.
 */
import type { FdpKind, FdpRecord } from "./fdp";
import type { TeacherProfile } from "./store";

/** The CV fields that are filled in from the Teaching profile (one entry per line). The CV reads these same fields, so there is nothing to copy. */
export type ProfileListField = "conferencesFdps" | "patents" | "booksAndChapters" | "awardsAndHonours" | "professionalMemberships" | "invitedTalks" | "consultancyWork" | "reviewerEditorialRoles" | "adminResponsibilities" | "projectsSupervised";
export interface AttributeItem { id: string; label: string; fdp?: FdpKind; field?: ProfileListField; help?: string; example?: string }
export interface AttributeGroup { id: string; label: string; items: AttributeItem[] }

export const ATTRIBUTE_GROUPS: AttributeGroup[] = [
  {
    id: "fdp",
    label: "Faculty Development Programmes",
    items: [
      { id: "fdp-participation", label: "Participation", fdp: "participation" },
      { id: "fdp-speaker", label: "Speaker", fdp: "speaker" },
      { id: "fdp-organized", label: "Organized", fdp: "organized" },
    ],
  },
  { id: "conferences", label: "Conferences, workshops and STTPs", items: [
    { id: "conferences", label: "Conferences, workshops, STTPs", field: "conferencesFdps", help: "Conferences you attended or presented at, workshops and short-term training programmes. Your FDPs above are added to the CV by themselves, so do not type them again.", example: "IEEE Photonics Conference 2025, Kolkata (paper presented)" },
  ] },
  { id: "research", label: "Patents and books", items: [
    { id: "patents", label: "Patents (filed or granted)", field: "patents", help: "One patent per line, with its number and whether it is filed or granted.", example: "Fiber-optic NPK soil sensor, Indian patent application 2026xxxxxx (filed)" },
    { id: "books", label: "Books and book chapters", field: "booksAndChapters", help: "One book or chapter per line, with the publisher and year.", example: "Author, Chapter title, in Book title, Publisher, 2025" },
  ] },
  { id: "recognition", label: "Awards and memberships", items: [
    { id: "awards", label: "Awards and honours", field: "awardsAndHonours", help: "One award per line, with the year and the body that gave it.", example: "Best Teacher Award, HITK, 2024" },
    { id: "memberships", label: "Professional memberships", field: "professionalMemberships", help: "One per line or separated by commas, such as IEEE, IETE, OSA.", example: "IEEE Senior Member" },
  ] },
  { id: "outreach", label: "Talks, consultancy and reviewing", items: [
    { id: "talks", label: "Invited talks and keynotes", field: "invitedTalks", help: "One talk per line, with the event, place and year.", example: "Keynote on photonic crystals, NIT Durgapur, 2025" },
    { id: "consultancy", label: "Consultancy work", field: "consultancyWork", help: "One piece of consultancy or government project per line, with the organisation and year.", example: "Antenna design consultancy for XYZ Ltd, 2024" },
    { id: "reviewing", label: "Reviewer and editorial roles", field: "reviewerEditorialRoles", help: "Journals and conferences you review for or edit.", example: "Reviewer, Optics Communications" },
  ] },
  { id: "service", label: "Administration and supervision", items: [
    { id: "admin", label: "Administrative responsibilities", field: "adminResponsibilities", help: "Posts you hold or held, such as HoD, NBA or NAAC coordinator, committee member.", example: "Coordinator, NBA accreditation, ECE, 2024 to date" },
    { id: "supervised", label: "M.Tech and UG projects supervised", field: "projectsSupervised", help: "One project or group per line, with the year.", example: "Fiber-optic NPK sensor, B.Tech final year, 2026" },
  ] },
];

/** The lines of a list field, as the CV shows them (blank lines and bullets dropped). */
export const listLines = (s?: string): string[] => (s ?? "").split(/\n+/).map((x) => x.replace(/^\s*[-•*]\s*/, "").trim()).filter(Boolean);
export const fieldCount = (p: Pick<TeacherProfile, ProfileListField>, f: ProfileListField) => listLines(p[f]).length;

/** One CV line for an FDP record, e.g. "Title, organised by X, 5 to 9 Jun 2026 (5 days), Speaker". */
export function fdpCvLine(r: FdpRecord): string {
  const d = (iso: string) => (iso ? new Date(`${iso}T00:00:00`).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" }) : "");
  const when = r.startDate && r.endDate && r.startDate !== r.endDate ? `${d(r.startDate)} to ${d(r.endDate)}` : d(r.startDate);
  const role = r.kind === "speaker" ? "Speaker" : r.kind === "organized" ? r.myRole || "Organizer" : "Participant";
  return [r.title, r.organisedBy && `by ${r.organisedBy}`, when && `${when}${r.durationDays > 1 ? ` (${r.durationDays} days)` : ""}`, role].filter(Boolean).join(", ");
}
export const firstAttribute = ATTRIBUTE_GROUPS[0]!.items[0]!.id;
export const findAttribute = (id: string | null) => ATTRIBUTE_GROUPS.flatMap((g) => g.items).find((i) => i.id === id);
