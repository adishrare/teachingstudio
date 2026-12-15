import JSZip from "jszip";
import { describe, expect, it } from "vitest";
import { FACULTY_FIELDS, STUDENT_FIELDS, mapColumns, parseCsv, parseXlsx } from "../../src/lib/spreadsheet";

describe("CSV", () => {
  it("handles quotes, doubled quotes, line breaks in cells, CRLF and a byte-order mark", () => {
    expect(parseCsv('﻿Name,Note\r\n"Das, Asha","said ""hi"""\r\n"Two\nlines",x\r\n')).toEqual([["Name", "Note"], ["Das, Asha", 'said "hi"'], ["Two\nlines", "x"]]);
  });
  it("detects semicolons and tabs, and skips empty rows", () => {
    expect(parseCsv("a;b\n1;2\n\n3;4")).toEqual([["a", "b"], ["1", "2"], ["3", "4"]]);
    expect(parseCsv("a\tb\n1\t2")).toEqual([["a", "b"], ["1", "2"]]);
  });
});

describe("xlsx", () => {
  it("reads shared strings, inline strings, numbers, gaps between cells and XML entities", async () => {
    const zip = new JSZip();
    zip.file("xl/sharedStrings.xml", '<sst><si><t>Name</t></si><si><t>Email</t></si><si><t>Das &amp; Co</t></si><si><r><t>a</t></r><r><t>sha</t></r></si></sst>');
    zip.file("xl/worksheets/sheet1.xml", '<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="D1" t="inlineStr"><is><t>Sem</t></is></c></row>'
      + '<row r="2"><c r="A2" t="s"><v>2</v></c><c r="B2" t="s"><v>3</v></c><c r="D2"><v>5</v></c></row><row r="3"><c r="A3"/></row></sheetData></worksheet>');
    const rows = await parseXlsx(await zip.generateAsync({ type: "uint8array" }));
    expect(rows).toEqual([["Name", "Email", "", "Sem"], ["Das & Co", "asha", "", "5"]]);
  });
  it("says so when there is no sheet", async () => {
    const zip = new JSZip(); zip.file("x.txt", "hi");
    await expect(parseXlsx(await zip.generateAsync({ type: "uint8array" }))).rejects.toThrow(/no sheet/);
  });
});

describe("column matching", () => {
  it("matches common header spellings and reports missing required columns", () => {
    const t = [["Faculty Name", "E-mail", "Dept.", "Post"], ["Dr A", "a@i.edu", "ECE", "Professor"]];
    expect(mapColumns(t, FACULTY_FIELDS)).toMatchObject({ missing: [], rows: [{ name: "Dr A", email: "a@i.edu", department: "ECE", designation: "Professor" }] });
    const s = mapColumns([["Name", "Sem"], ["Ravi", "5"]], STUDENT_FIELDS);
    expect(s.missing).toEqual(["Institute roll number"]);
    expect(s.found).toEqual(["Name", "Semester"]);
  });
});
