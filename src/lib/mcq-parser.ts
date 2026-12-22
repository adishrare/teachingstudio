/**
 * Reads multiple-choice questions out of plain text (typed with LaTeX, or taken from a Word or PDF file):
 *
 *   1. What is the unit of capacitance, $C$?
 *   A) Henry   B) Farad   C) Ohm   D) Siemens
 *   Answer: B
 *   Explanation: $C = Q/V$ is measured in farads.      (optional)
 *   Level: 2                                           (optional, Bloom 1 to 6)
 *
 * A question number may be "1.", "1)", "Q1." or "Q.1"; options "A)", "A.", "(A)" or "a)", each on its own line
 * or several on one line; the answer "Answer", "Ans", "Correct answer", "Key" or "Correct" followed by a letter
 * (a letter in brackets, or the option text, also works). Lines that belong to none of these continue the part
 * above them, so a long question or option can run over several lines.
 */

export interface ParsedQuestion {
  /** The number written in the source, for messages. */
  number: number;
  text: string;
  options: string[];
  correct: number;
  explanation: string;
  bloom: number;
}

export interface ParseResult {
  questions: ParsedQuestion[];
  /** One plain sentence per question that could not be used, naming its number. */
  problems: string[];
}

const QUESTION_START = /^\s*(?:Q(?:uestion)?\.?\s*)?(\d{1,3})\s*[.):]\s*(.*)$/i;
const OPTION_START = /^\s*\(?([A-Da-d])\s*[.)]\s+(\S.*)?$/;
const ANSWER = /^\s*(?:correct\s+answer|correct\s+option|correct|answer|ans|key)\s*[:=\-.]?\s*\(?\s*([A-Da-d])\s*\)?(?:\s*[.)]|\s|$)(.*)$/i;
const EXPLANATION = /^\s*(?:explanation|solution|reason|why)\s*[:\-]\s*(.*)$/i;
const LEVEL = /^\s*(?:bloom(?:'s)?(?:\s+level)?|level)\s*[:=\-]\s*([1-6])\b/i;

const clean = (s: string) => s.replace(/[ \t]+/g, " ").replace(/\s*\n\s*/g, " ").trim();

/** "A) x  B) y  C) z" on one line → separate options. */
function splitInlineOptions(line: string): { letter: string; text: string }[] | null {
  const m = [...line.matchAll(/(?:^|\s)\(?([A-Da-d])\s*[.)]\s+/g)];
  if (m.length < 2 || m[0]!.index! > 0 && line.slice(0, m[0]!.index).trim() !== "") return null;
  const out: { letter: string; text: string }[] = [];
  m.forEach((x, i) => {
    const start = x.index! + x[0].length;
    const end = i + 1 < m.length ? m[i + 1]!.index! : line.length;
    out.push({ letter: x[1]!.toUpperCase(), text: line.slice(start, end).trim() });
  });
  // The letters must run A, B, C, … in order, or this was not an option line.
  return out.every((o, i) => o.letter === String.fromCharCode(65 + i)) ? out : null;
}

interface Draft {
  number: number;
  text: string[];
  options: string[][];
  answer: number | null;
  explanation: string[];
  bloom: number;
  part: "text" | "option" | "explanation";
}

export function parseQuestions(raw: string, defaultBloom = 2): ParseResult {
  const lines = raw.replace(/\r/g, "").replace(/ /g, " ").split("\n");
  const drafts: Draft[] = [];
  let cur: Draft | null = null;

  for (const line of lines) {
    if (!line.trim()) continue;
    // Inside a question, "A) …" and "Answer: …" lines belong to it; a numbered line starts the next question only
    // when it is not itself an option or answer line.
    const ans = cur ? line.match(ANSWER) : null;
    const lvl = cur ? line.match(LEVEL) : null;
    const exp = cur ? line.match(EXPLANATION) : null;
    const inline = cur ? splitInlineOptions(line) : null;
    const opt = cur ? line.match(OPTION_START) : null;
    const start = line.match(QUESTION_START);

    if (cur && ans) {
      cur.answer = ans[1]!.toUpperCase().charCodeAt(0) - 65;
      cur.part = "text";
      const rest = (ans[2] ?? "").trim();
      if (rest && /^(explanation|solution|reason)/i.test(rest)) {
        cur.explanation.push(rest.replace(/^[a-z]+\s*[:\-]\s*/i, ""));
        cur.part = "explanation";
      }
    } else if (cur && lvl) {
      cur.bloom = Number(lvl[1]);
    } else if (cur && exp) {
      cur.explanation.push(exp[1] ?? "");
      cur.part = "explanation";
    } else if (cur && inline) {
      cur.options = inline.map((o) => [o.text]);
      cur.part = "option";
    } else if (cur && opt && cur.options.length < 4 && opt[1]!.toUpperCase().charCodeAt(0) - 65 === cur.options.length) {
      cur.options.push([opt[2] ?? ""]);
      cur.part = "option";
    } else if (start && !(cur && cur.part === "option" && /^\d/.test(line.trim()) && false)) {
      cur = { number: Number(start[1]), text: [start[2] ?? ""], options: [], answer: null, explanation: [], bloom: defaultBloom, part: "text" };
      drafts.push(cur);
    } else if (cur) {
      if (cur.part === "text") cur.text.push(line);
      else if (cur.part === "explanation") cur.explanation.push(line);
      else cur.options[cur.options.length - 1]!.push(line);
    }
  }

  const questions: ParsedQuestion[] = [];
  const problems: string[] = [];
  for (const d of drafts) {
    const text = clean(d.text.join("\n"));
    const options = d.options.map((o) => clean(o.join("\n")));
    const label = `Question ${d.number}`;
    if (text.length < 5) problems.push(`${label}: the question text is missing or too short.`);
    else if (options.length !== 4 || options.some((o) => !o)) problems.push(`${label}: it needs four options, A to D (found ${options.filter(Boolean).length}).`);
    else if (d.answer === null) problems.push(`${label}: no answer line. Add "Answer: B" under it.`);
    else if (d.answer < 0 || d.answer > 3) problems.push(`${label}: the answer must be A, B, C or D.`);
    else questions.push({ number: d.number, text, options, correct: d.answer, explanation: clean(d.explanation.join("\n")), bloom: d.bloom });
  }
  if (drafts.length === 0) problems.push("No numbered questions were found. Start each question with a number, like 1. or Q1.");
  return { questions, problems };
}

/** The question as the typed format (so a parsed set can be shown, corrected and parsed again). */
export function questionsToText(qs: Pick<ParsedQuestion, "text" | "options" | "correct" | "explanation" | "bloom">[]): string {
  return qs
    .map((q, i) => [`${i + 1}. ${q.text}`, ...q.options.map((o, j) => `${String.fromCharCode(65 + j)}) ${o}`), `Answer: ${String.fromCharCode(65 + q.correct)}`, q.explanation ? `Explanation: ${q.explanation}` : "", `Level: ${q.bloom}`].filter(Boolean).join("\n"))
    .join("\n\n");
}
