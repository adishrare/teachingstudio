/**
 * Workspace persistence.
 *
 * - With Supabase configured and a signed-in user: the workspace is loaded from the
 *   database (only the signed-in teacher's own data) and every change is saved back,
 *   row by row, by comparing the new workspace with the last saved one.
 * - Without Supabase (local development only): the browser's storage is used.
 *
 * Pages keep their existing pattern: load once, then call persistWorkspace(next)
 * after every change. Saving is queued and serialised; status is reported to
 * subscribers (see SaveStatus) so the UI can show "Saving… / Saved / Not saved".
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  SPECS_IN_ORDER,
  profileFromRow,
  profileToRow,
  type Row,
  type SyncContext,
  type TableSpec,
} from "./mappers";
import type { StudentRecord, WorkspaceState } from "../store";

export type SaveStatus =
  | { kind: "idle" }
  | { kind: "saving" }
  | { kind: "saved"; at: number }
  | { kind: "error"; message: string };

export const EMPTY_WORKSPACE: WorkspaceState = {
  trash: [],
  academicYears: [],
  semesters: [],
  courses: [],
  students: [],
  courseOutcomes: [],
  syllabusDocs: [],
  topics: [],
  attendanceSessions: [],
  attendanceEntries: [],
  studentGroups: [],
  questions: [],
  caSessions: [],
  caParticipants: [],
  caResponses: [],
  tests: [],
  testMarks: [],
  assignments: [],
  assignmentSubmissions: [],
  assignmentEvaluations: [],
  assignmentTargets: [],
  programOutcomes: [],
  coPoMappings: [],
  rubrics: [],
  rubricMarks: [],
  attainmentSettings: [],
  attainmentActions: [],
  qpTemplates: [],
  questionPapers: [],
  materialTopics: [],
  materials: [],
  materialTexts: [],
  topicNotes: [],
  materialViews: [],
  profile: {
    fullName: "",
    email: "",
    dateOfBirth: "",
    highestDegree: "",
    department: "",
    employmentHistory: [],
    researchAreas: "",
    publications: [],
    subjectsTaughtCount: 0,
    subjectsTaught: "",
    softwareKnowledge: "",
    guidingPhd: false,
    phdGuidanceDetails: "",
    conductingSponsoredProjects: false,
    sponsoredProjectsDetails: "",
    designedOnlineCourses: false,
    onlineCoursesDetails: "",
    orcid: "",
    googleScholarUrl: "",
    scopusId: "",
    webOfScienceId: "",
    vidwanId: "",
    patents: "",
    booksAndChapters: "",
    awardsAndHonours: "",
    professionalMemberships: "",
    conferencesFdps: "",
    invitedTalks: "",
    adminResponsibilities: "",
    consultancyWork: "",
    reviewerEditorialRoles: "",
    projectsSupervised: "",
    address: "",
    linkedinUrl: "",
    personalWebsite: "",
  },
};

const PAGE = 1000;
const IN_CHUNK = 150;
const WRITE_CHUNK = 500;

/** Fetch every row of a query, page by page (Supabase returns at most 1000 rows per request). */
async function fetchAll(build: () => any): Promise<Row[]> {
  const out: Row[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await build().range(from, from + PAGE - 1);
    if (error) throw new Error(error.message);
    out.push(...((data as Row[]) ?? []));
    if (!data || data.length < PAGE) break;
  }
  return out;
}

/** Rows whose column is in ids, chunked to keep URLs short. */
async function fetchIn(client: SupabaseClient, table: string, column: string, ids: string[]): Promise<Row[]> {
  const out: Row[] = [];
  const unique = [...new Set(ids)].filter(Boolean);
  for (let i = 0; i < unique.length; i += IN_CHUNK) {
    const chunk = unique.slice(i, i + IN_CHUNK);
    out.push(...(await fetchAll(() => client.from(table).select("*").in(column, chunk).order(column))));
  }
  return out;
}

const ids = (rows: Row[]) => rows.map((r) => String(r.id));

/** Load the signed-in teacher's workspace from Supabase. */
export async function loadWorkspaceFromSupabase(client: SupabaseClient, userId: string): Promise<WorkspaceState> {
  const own = (table: string) =>
    fetchAll(() => client.from(table).select("*").eq("teacher_id", userId).order("created_at"));

  const [profileRes, yearRows, semRows, courseRows] = await Promise.all([
    client.from("profiles").select("*").eq("id", userId).maybeSingle(),
    own("academic_years"),
    own("semesters"),
    own("courses"),
  ]);
  if (profileRes.error) throw new Error(profileRes.error.message);
  const courseIds = ids(courseRows);

  const [
    enrolRows, coRows, docRows, topicRows, attSessRows, groupRows, qRows, caSessRows, testRows, asgRows,
    poRows, mapRows, rubricRows, settingsRows, actionRows, matTopicRows, materialRows,
  ] = await Promise.all([
      fetchIn(client, "course_enrollments", "course_id", courseIds),
      fetchIn(client, "course_outcomes", "course_id", courseIds),
      fetchIn(client, "syllabus_documents", "course_id", courseIds),
      fetchIn(client, "topics", "course_id", courseIds),
      fetchIn(client, "attendance_sessions", "course_id", courseIds),
      fetchIn(client, "student_groups", "course_id", courseIds),
      fetchIn(client, "questions", "course_id", courseIds),
      fetchIn(client, "ca_sessions", "course_id", courseIds),
      fetchIn(client, "tests", "course_id", courseIds),
      fetchIn(client, "assignments", "course_id", courseIds),
      fetchIn(client, "program_outcomes", "course_id", courseIds),
      fetchIn(client, "co_po_maps", "course_id", courseIds),
      fetchIn(client, "rubrics", "course_id", courseIds),
      fetchIn(client, "attainment_settings", "course_id", courseIds),
      fetchIn(client, "attainment_actions", "course_id", courseIds),
      fetchIn(client, "material_topics", "course_id", courseIds),
      fetchIn(client, "materials", "course_id", courseIds),
    ]);

  const [studentRows, entryRows, partRows, respRows, markRows, subRows] = await Promise.all([
    fetchIn(client, "students", "id", enrolRows.map((e) => String(e.student_id))),
    fetchIn(client, "attendance_entries", "session_id", ids(attSessRows)),
    fetchIn(client, "ca_participants", "session_id", ids(caSessRows)),
    fetchIn(client, "ca_responses", "session_id", ids(caSessRows)),
    fetchIn(client, "test_marks", "test_id", ids(testRows)),
    fetchIn(client, "assignment_submissions", "assignment_id", ids(asgRows)),
  ]);
  const [evalRows, rubricMarkRows, matTextRows, matViewRows, noteRows] = await Promise.all([
    fetchIn(client, "assignment_evaluations", "submission_id", ids(subRows)),
    fetchIn(client, "rubric_marks", "rubric_id", ids(rubricRows)),
    fetchIn(client, "material_texts", "material_id", ids(materialRows)),
    fetchIn(client, "material_views", "material_id", ids(materialRows)),
    // Added by migration 010: a project that has not run it yet still loads.
    fetchIn(client, "topic_notes", "course_id", courseIds).catch(() => [] as Row[]),
  ]);
  // Added by migration 014: without it the Trash simply starts empty.
  const trashRows = await fetchIn(client, "trash_items", "course_id", courseIds).catch(() => [] as Row[]);

  const rowsByTable: Record<string, Row[]> = {
    academic_years: yearRows,
    semesters: semRows,
    courses: courseRows,
    course_outcomes: coRows,
    syllabus_documents: docRows,
    topics: topicRows.sort((a, b) => Number(a.sort_order) - Number(b.sort_order)),
    attendance_sessions: attSessRows,
    attendance_entries: entryRows,
    student_groups: groupRows,
    questions: qRows,
    ca_sessions: caSessRows,
    ca_participants: partRows,
    ca_responses: respRows,
    tests: testRows,
    test_marks: markRows,
    assignments: asgRows,
    assignment_submissions: subRows,
    assignment_evaluations: evalRows,
    program_outcomes: poRows,
    co_po_maps: mapRows,
    rubrics: rubricRows,
    rubric_marks: rubricMarkRows,
    attainment_settings: settingsRows,
    attainment_actions: actionRows,
    material_topics: matTopicRows,
    materials: materialRows,
    material_texts: matTextRows,
    material_views: matViewRows,
    topic_notes: noteRows,
    trash_items: trashRows.sort((a, b) => String(b.deleted_at).localeCompare(String(a.deleted_at))),
  };

  const state: WorkspaceState = { ...EMPTY_WORKSPACE };
  for (const spec of SPECS_IN_ORDER) {
    (state as any)[spec.collection] = (rowsByTable[spec.table] ?? []).map((r) => spec.fromRow(r));
  }

  const studentById = new Map(studentRows.map((s) => [String(s.id), s]));
  state.students = enrolRows
    .map((e) => {
      const s = studentById.get(String(e.student_id));
      if (!s) return null;
      const rec: StudentRecord = {
        id: String(s.id),
        courseId: String(e.course_id),
        name: String(s.name ?? ""),
        instituteRollNo: String(s.institute_roll_no ?? ""),
        universityRollNo: String(s.university_roll_no ?? ""),
        email: String(s.email ?? ""),
        contactNumber: s.contact_number ? String(s.contact_number) : undefined,
        parentEmail: s.parent_email ? String(s.parent_email) : undefined,
      };
      ownStudent.set(rec.id, String(s.created_by) === userId);
      return rec;
    })
    .filter((x): x is StudentRecord => x !== null);

  state.profile = profileRes.data ? profileFromRow(profileRes.data as Row) : { ...EMPTY_WORKSPACE.profile };
  return state;
}

/** Whether each loaded student record was created by the signed-in teacher (others are read-only). */
const ownStudent = new Map<string, boolean>();

// ---------------------------------------------------------------------------
// Saving: compare with the last saved workspace and write only what changed.
// ---------------------------------------------------------------------------
function stable(v: unknown): string {
  return JSON.stringify(v, (_k, val) =>
    val && typeof val === "object" && !Array.isArray(val)
      ? Object.fromEntries(Object.entries(val).sort(([a], [b]) => a.localeCompare(b)))
      : val
  );
}

export interface TableChanges {
  upserts: Row[];
  deletes: Row[];
}

export function diffCollection<T>(spec: TableSpec<T>, prev: T[], next: T[], ctx: SyncContext): TableChanges {
  if (spec.readOnly) return { upserts: [], deletes: [] };
  const before = new Map(prev.map((x) => [spec.key(x), x]));
  const after = new Map(next.map((x) => [spec.key(x), x]));
  const upserts: Row[] = [];
  const deletes: Row[] = [];
  for (const [k, item] of after) {
    const old = before.get(k);
    const row = spec.toRow(item, ctx);
    if (!old || stable(spec.toRow(old, ctx)) !== stable(row)) upserts.push(row);
  }
  if (!spec.noDelete) {
    for (const [k, item] of before) {
      if (!after.has(k)) deletes.push(spec.deleteMatch(item));
    }
  }
  return { upserts, deletes };
}

function studentRow(s: StudentRecord, ctx: SyncContext): Row {
  return {
    id: s.id,
    name: s.name,
    institute_roll_no: s.instituteRollNo,
    university_roll_no: s.universityRollNo || s.instituteRollNo,
    email: s.email.trim().toLowerCase(),
    contact_number: s.contactNumber || null,
    parent_email: s.parentEmail || null,
    created_by: ctx.userId,
  };
}

async function upsertRows(client: SupabaseClient, table: string, rows: Row[], onConflict = "id") {
  for (let i = 0; i < rows.length; i += WRITE_CHUNK) {
    const { error } = await client.from(table).upsert(rows.slice(i, i + WRITE_CHUNK), { onConflict });
    if (error && table === "attendance_sessions" && /topic_ids/.test(error.message)) {
      throw new Error("To save the topics taught in a class, run migration 013 in the Supabase SQL Editor (docs/SUPABASE_SETUP.md).");
    }
    if (error) throw new Error(`${table}: ${error.message}`);
  }
}

/** A table from a later migration that has not been run yet: skip it so the rest still saves. */
async function optional(spec: { table: string; optionalTable?: boolean }, write: () => Promise<void>) {
  try {
    await write();
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    if (spec.optionalTable && /does not exist|schema cache|PGRST205|42P01/i.test(msg)) {
      console.warn(`${spec.table} is not in the database yet (run the latest migration); skipped.`);
      return;
    }
    throw e;
  }
}

async function deleteRows(client: SupabaseClient, table: string, matches: Row[]) {
  const byId = matches.filter((m) => Object.keys(m).length === 1 && "id" in m).map((m) => String(m.id));
  for (let i = 0; i < byId.length; i += IN_CHUNK) {
    const { error } = await client.from(table).delete().in("id", byId.slice(i, i + IN_CHUNK));
    if (error) throw new Error(`${table}: ${error.message}`);
  }
  for (const m of matches.filter((x) => !(Object.keys(x).length === 1 && "id" in x))) {
    const { error } = await client.from(table).delete().match(m as Record<string, string>);
    if (error) throw new Error(`${table}: ${error.message}`);
  }
}

/** Write every difference between prev and next to Supabase, parents first. */
export async function saveWorkspaceDiff(
  client: SupabaseClient,
  prev: WorkspaceState,
  next: WorkspaceState,
  ctx: SyncContext
): Promise<void> {
  const changes = SPECS_IN_ORDER.map((spec) => ({
    spec,
    ...diffCollection(spec, (prev as any)[spec.collection] ?? [], (next as any)[spec.collection] ?? [], ctx),
  }));

  // Students: one students row per record + one enrolment per (course, student).
  const sKey = (s: StudentRecord) => `${s.id}|${s.courseId}`;
  const prevS = new Map(prev.students.map((s) => [sKey(s), s]));
  const nextS = new Map(next.students.map((s) => [sKey(s), s]));
  const studentUpserts: Row[] = [];
  const enrolUpserts: Row[] = [];
  const enrolDeletes: Row[] = [];
  const seen = new Set<string>();
  for (const [k, s] of nextS) {
    const old = prevS.get(k);
    const editable = ownStudent.get(s.id) !== false;
    if (editable && !seen.has(s.id) && (!old || stable(studentRow(old, ctx)) !== stable(studentRow(s, ctx)))) {
      studentUpserts.push(studentRow(s, ctx));
      seen.add(s.id);
    }
    if (!old) enrolUpserts.push({ course_id: s.courseId, student_id: s.id });
  }
  for (const [k, s] of prevS) {
    if (!nextS.has(k)) enrolDeletes.push({ course_id: s.courseId, student_id: s.id });
  }

  // academic_years, semesters, courses come first in SPECS_IN_ORDER
  const parents = changes.slice(0, 3);
  const rest = changes.slice(3);
  for (const c of parents) {
    if (c.upserts.length) await upsertRows(client, c.spec.table, c.upserts, c.spec.onConflict);
  }
  if (studentUpserts.length) await upsertRows(client, "students", studentUpserts);
  if (enrolUpserts.length) await upsertRows(client, "course_enrollments", enrolUpserts, "course_id,student_id");
  for (const c of rest) {
    if (c.upserts.length) await optional(c.spec, () => upsertRows(client, c.spec.table, c.upserts, c.spec.onConflict));
  }

  for (const c of [...changes].reverse()) {
    if (c.deletes.length) await optional(c.spec, () => deleteRows(client, c.spec.table, c.deletes));
  }
  for (const m of enrolDeletes) {
    const { error } = await client.from("course_enrollments").delete().match(m as Record<string, string>);
    if (error) throw new Error(`course_enrollments: ${error.message}`);
  }
  // Remove student rows that are no longer enrolled anywhere and that this teacher created.
  const stillUsed = new Set(next.students.map((s) => s.id));
  const orphanIds = [...new Set(enrolDeletes.map((e) => String(e.student_id)))].filter(
    (id) => !stillUsed.has(id) && ownStudent.get(id) !== false
  );
  if (orphanIds.length) await deleteRows(client, "students", orphanIds.map((id) => ({ id })));

  if (stable(profileToRow(prev.profile)) !== stable(profileToRow(next.profile))) {
    const { error } = await client.from("profiles").update(profileToRow(next.profile)).eq("id", ctx.userId);
    if (error) throw new Error(`profiles: ${error.message}`);
  }
}

// ---------------------------------------------------------------------------
// Queue used by the pages
// ---------------------------------------------------------------------------
type Listener = (s: SaveStatus) => void;

export class WorkspaceSyncer {
  private lastSaved: WorkspaceState;
  private pending: WorkspaceState | null = null;
  private running = false;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private listeners = new Set<Listener>();
  status: SaveStatus = { kind: "idle" };

  constructor(
    private client: SupabaseClient,
    private ctx: SyncContext,
    initial: WorkspaceState,
    private delayMs = 400
  ) {
    this.lastSaved = initial;
  }

  subscribe(fn: Listener): () => void {
    this.listeners.add(fn);
    fn(this.status);
    return () => this.listeners.delete(fn);
  }

  private emit(s: SaveStatus) {
    this.status = s;
    this.listeners.forEach((fn) => fn(s));
  }

  /** Queue a save of the whole workspace; only differences are written. */
  persist(next: WorkspaceState) {
    this.pending = next;
    this.emit({ kind: "saving" });
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.flush(), this.delayMs);
  }

  /** After a full reload from the database. */
  resetBaseline(state: WorkspaceState) {
    this.lastSaved = state;
  }

  /**
   * Live data from the server (participants and answers of one CA session): record it as
   * already saved, without touching any other unsaved change.
   */
  mergeRemote(update: (prev: WorkspaceState) => WorkspaceState) {
    this.lastSaved = update(this.lastSaved);
    if (this.pending) this.pending = update(this.pending);
  }

  async flush(): Promise<void> {
    if (this.running) return;
    this.running = true;
    let target: WorkspaceState | null = null;
    try {
      while (this.pending) {
        target = this.pending;
        this.pending = null;
        await saveWorkspaceDiff(this.client, this.lastSaved, target, this.ctx);
        this.lastSaved = target;
        target = null;
      }
      this.emit({ kind: "saved", at: Date.now() });
    } catch (e) {
      // Keep the unsaved workspace so that retry() (or the next change) writes it again.
      if (!this.pending && target) this.pending = target;
      this.emit({ kind: "error", message: e instanceof Error ? e.message : String(e) });
    } finally {
      this.running = false;
    }
  }

  retry() {
    if (this.pending) void this.flush();
  }

  hasPending(): boolean {
    return this.pending !== null;
  }

  hasUnsavedChanges(): boolean {
    return this.running || this.pending !== null || this.status.kind === "error";
  }
}
