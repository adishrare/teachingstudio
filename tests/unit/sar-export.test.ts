import { describe, expect, it } from "vitest";
import JSZip from "jszip";
import { buildSar, fillProcessText, sarDocx, sarSheets, sarXlsx } from "../../src/lib/sar-export";
import type { Gap, SarFacts, SarTemplate } from "../../src/lib/gaps";

const template: SarTemplate = {
  version: 3,
  headings: { process: "Process", gaps: "Curricular gaps", content: "Content beyond the syllabus", mapping: "Mapping", university: "To the University", attainment: "Attainment" },
  processText: "{programme}: {surveys}. {feedback} {candidates} candidates, {gaps} gaps, {targetRule}, {university}, {unknown}.",
  columns: [{ key: "sno", label: "S.No.", show: true }, { key: "gap", label: "Gap", show: true }, { key: "action", label: "Action", show: true }, { key: "date", label: "Date", show: false }, { key: "present", label: "% present", show: true }, { key: "relevance", label: "POs", show: true }],
};
const facts: SarFacts = {
  ok: true, year: "2026-2027", programme: { name: "B.Tech ECE", code: "BTECE", department: "ECE", regulation: "R22" }, university: { name: "Example University", short: "EU", autonomous: false }, institute: { name: "HITK", address: "" },
  weakOutcomes: 2, surveys: [{ kind: "exit", status: "closed", invited: 0, responses: 12 }, { kind: "alumni", status: "closed", invited: 20, responses: 1 }], feedback: [{ heldOn: "2026-11-20", forum: "Board of Studies" }],
  matrixVersions: [], targetRule: { rule: "mean_cap", cap: 2 }, candidates: 5,
};
const gap = (seq: number, year: string, type: "curricular" | "delivery", po: string[], actions: Gap["actions"] = []): Gap => ({
  id: `g${seq}`, seq, year, statement: `Gap ${seq} =danger`, type, poCodes: po, evidence: {}, source: "manual", decision: "confirmed", reason: "", status: "open", owner: "", targetDate: null, actions,
  impact: { year: "x", outcomes: [], targetMet: null },
});
const action = (kind: "workshop" | "mooc", pct: number | null): Gap["actions"][number] => ({ id: "a", kind, description: "Hold it", onDate: "2027-01-15", resourcePerson: "Dr R", designation: "Professor", poCodes: ["PO2"], semester: 5, attendees: 2, attendance: { present: 2, total: 4, percent: pct } });

const input = () => ({
  facts, template, years: ["2026-2027", "2025-2026", "2024-2025"], generatedOn: new Date("2026-12-16"),
  gaps: [gap(1, "2026-2027", "curricular", ["PO2"], [action("workshop", 50)]), gap(2, "2025-2026", "delivery", ["PO1"], [action("mooc", null)])],
  attainment: [{ ok: true, year: "2026-2027", rule: "mean_cap" as const, cap: 2, rules: { surveyThreshold: 2, wDirect: 70, wExit: 10, wAlumni: 10, wEmployer: 10 }, outcomes: [{ code: "PO1", kind: "PO" as const, statement: "a", direct: 2.5, courses: 2, combined: 2.5, target: 2, below: false }, { code: "PO2", kind: "PO" as const, statement: "b", direct: 1.3, courses: 2, combined: 1.3, target: 2, below: true }] }, null, null],
  university: [{ id: "u", sentOn: "2026-12-01", kind: "letter" as const, referenceNo: "REF1", summary: "Add an elective", attachment: "", response: "", responseOn: null }],
  outcomes: [{ code: "PO1", kind: "PO", statement: "a" }, { code: "PO2", kind: "PO", statement: "b" }],
});

describe("SAR export", () => {
  it("fills the process text with the department's own numbers and leaves unknown placeholders alone", () => {
    const t = fillProcessText(template.processText, facts, input().gaps, "2026-2027");
    expect(t).toContain("B.Tech ECE (BTECE): exit survey: 12 responses; alumni survey: 1 response from 20 invited");
    expect(t).toContain("recorded from 1 meeting (Board of Studies, 20 Nov 2026)");
    expect(t).toContain("5 candidates, 1 gaps, target = the mean attainment of all POs and PSOs, capped at 2, Example University, {unknown}.");
  });
  it("lists the curricular gaps and the content table per year, with the template's columns and attendance from the register", () => {
    const d = buildSar(input());
    expect(d.sections.map((s) => s.heading)).toEqual(["Process", "Curricular gaps", "Content beyond the syllabus", "Mapping", "To the University", "Attainment"]);
    expect(d.sections[1]!.tables[0]!.table.rows).toHaveLength(1);                     // only the curricular one
    const content = d.sections[2]!.tables;
    expect(content.map((t) => t.caption)).toEqual(["CAY (2026-2027)", "CAYm1 (2025-2026)", "CAYm2 (2024-2025)"]);
    expect(content[0]!.table.columns).toEqual(["S.No.", "Gap", "Action", "% present", "POs"]);   // the date column is hidden by the template
    expect(content[0]!.table.rows[0]).toEqual([1, "GAP-001: Gap 1 =danger", "Workshop: Hold it", "50", "PO2"]);
    expect(content[1]!.table.rows[0]![3]).toBe("");                                   // no attendance recorded: left empty, never invented
    expect(content[2]!.table.rows).toEqual([]);
    expect(d.sections[3]!.tables[0]!.table.rows[0]).toEqual([1, "Workshop: Hold it", "", "✓"]);
    expect(d.sections[5]!.tables[0]!.table.rows[1]).toEqual(["PO2", 1.3, null, null, 2, "Below target. GAP-001: 1 action recorded."]);
    expect(d.templateLine).toContain("SAR template version 3");
  });
  it("prints the template version in the Word file and on every Excel sheet; text that looks like a formula stays text", async () => {
    const d = buildSar(input());
    const docx = await JSZip.loadAsync(await (await sarDocx(d)).arrayBuffer());
    const doc = await docx.file("word/document.xml")!.async("string");
    expect(doc).toContain("SAR template version 3");
    expect(doc).toContain("Content beyond the syllabus");
    expect(await docx.file("word/footer1.xml")!.async("string")).toContain("SAR template version 3");
    for (const s of sarSheets(d)) expect(String(s.rows[1]![0])).toContain("SAR template version 3");
    const x = await JSZip.loadAsync(await (await sarXlsx(d)).arrayBuffer());
    expect(Object.keys(x.files).filter((f) => f.startsWith("xl/worksheets/sheet"))).toHaveLength(8);
    expect(await x.file("xl/worksheets/sheet3.xml")!.async("string")).not.toContain("<f>");
  });
  it("an unset default template prints as version 1 (default)", () => {
    expect(buildSar({ ...input(), template: { ...template, version: 0 } }).templateLine).toContain("version 1 (default)");
  });
});
