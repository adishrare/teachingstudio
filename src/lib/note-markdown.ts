/**
 * Class note Markdown → parts to render (SM-27, SM-29).
 *
 * Ordinary Markdown (with tables) becomes HTML; $…$ and $$…$$ become KaTeX; boxes written as
 * "> [!emphasis]", "> [!ai]", "> [!unclear 12:34]" … become labelled callouts; a heading's source tag
 * "{src: m3fa2c-p4; 12:34}" becomes small chips (slide and time). Figure blocks (```slide, ```plot,
 * ```mermaid, ```figure) are returned as their own parts for the viewer to draw.
 *
 * The HTML is not yet sanitised: the viewer runs it through DOMPurify before showing it.
 */
import katex from "katex";
import { Marked, type Tokens } from "marked";
import { CLASS_NOTE_MARK } from "./class-notes";

export type FigureKind = "slide" | "plot" | "mermaid" | "figure";
export type NotePart = { kind: "html"; html: string } | { kind: FigureKind; body: string; key: string };

export const CALLOUTS: Record<string, string> = {
  emphasis: "The teacher emphasised",
  important: "The teacher emphasised",
  example: "Solved example",
  analogy: "In the teacher's words",
  ai: "Added by AI: check this",
  unclear: "Unclear in the recording",
  summary: "Summary",
  note: "Note",
  tip: "Tip",
  warning: "Common mistake",
  mistake: "Common mistake",
};

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

function tex(src: string, display: boolean): string {
  try {
    return katex.renderToString(src, { displayMode: display, throwOnError: false, strict: "ignore", output: "htmlAndMathml", trust: false });
  } catch {
    return `<code>${esc(src)}</code>`;
  }
}

const toSeconds = (t: string) => t.split(":").reduce((n, x) => n * 60 + Number(x), 0);

/** "{src: m3fa2c-p4, m3fa2c-p5; 12:34}" → chips. Exported for tests. */
export function sourceChips(inner: string): string {
  const chips: string[] = [];
  for (const part of inner.split(/[;,]/).map((x) => x.trim()).filter(Boolean)) {
    const time = part.match(/^(\d{1,2}(?::\d{2}){1,2})$/);
    if (time) {
      chips.push(`<button type="button" class="note-chip note-chip-time" data-time="${toSeconds(time[1]!)}" title="Play the lecture from ${time[1]}">▶ ${time[1]}</button>`);
      continue;
    }
    const page = part.match(/^(m[0-9a-f]{5})(?:-p(\d{1,4}))?$/i);
    if (page) {
      chips.push(`<span class="note-chip" data-page="${esc(part.toLowerCase())}" title="Source: ${esc(part)}">Slide ${page[2] ?? 1}</span>`);
      continue;
    }
    if (/^board$/i.test(part)) chips.push(`<span class="note-chip">Board</span>`);
  }
  return chips.length ? ` <span class="note-src">${chips.join("")}</span>` : "";
}

function makeMarked(): Marked {
  const m = new Marked({ gfm: true, breaks: false });
  m.use({
    extensions: [
      {
        name: "mathBlock",
        level: "block",
        start: (src: string) => src.match(/\$\$|\\\[/)?.index,
        tokenizer(src: string) {
          const r = src.match(/^\$\$([\s\S]+?)\$\$[^\S\n]*(?:\n|$)/) ?? src.match(/^\\\[([\s\S]+?)\\\][^\S\n]*(?:\n|$)/);
          if (r) return { type: "mathBlock", raw: r[0], text: r[1]!.trim() };
          return undefined;
        },
        renderer: (t) => `<div class="note-math">${tex((t as unknown as { text: string }).text, true)}</div>\n`,
      },
      {
        name: "mathInline",
        level: "inline",
        start: (src: string) => src.match(/\$|\\\(/)?.index,
        tokenizer(src: string) {
          const d = src.match(/^\$\$([^$]+?)\$\$/);
          if (d) return { type: "mathInline", raw: d[0], text: d[1]!.trim(), display: true };
          const r = src.match(/^\$(?![\s$])((?:\\.|[^\\$\n])+?)(?<!\s)\$(?![0-9])/) ?? src.match(/^\\\(([\s\S]+?)\\\)/);
          if (r) return { type: "mathInline", raw: r[0], text: r[1]!, display: false };
          return undefined;
        },
        renderer: (t) => {
          const x = t as unknown as { text: string; display: boolean };
          return tex(x.text, x.display);
        },
      },
    ],
    renderer: {
      blockquote(this: { parser: { parse(t: Tokens.Generic[]): string } }, token: Tokens.Blockquote) {
        const body = this.parser.parse(token.tokens as Tokens.Generic[]);
        const m = body.match(/^\s*<p>\s*\[!([a-z]+)(?:\s+([0-9:]+))?\]\s*(?:<br\s*\/?>)?\s*/i);
        if (!m) return `<blockquote>${body}</blockquote>\n`;
        const kind = m[1]!.toLowerCase();
        const label = CALLOUTS[kind] ?? kind;
        const time = m[2] ? ` <button type="button" class="note-chip note-chip-time" data-time="${toSeconds(m[2])}">▶ ${m[2]}</button>` : "";
        let rest = body.slice(m[0].length);
        rest = rest.startsWith("</p>") ? rest.slice(4) : `<p>${rest}`;
        return `<aside class="note-callout note-callout-${esc(kind)}"><p class="note-callout-title">${esc(label)}${time}</p>${rest}</aside>\n`;
      },
      link(token: Tokens.Link) {
        const href = /^https?:\/\//i.test(token.href) ? token.href : "#";
        return `<a href="${esc(href)}" target="_blank" rel="noopener noreferrer">${esc(token.text)}</a>`;
      },
      image(token: Tokens.Image) {
        // Only images already in the note's own text are shown; no remote fetches from AI output.
        return /^data:image\//.test(token.href) ? `<img src="${esc(token.href)}" alt="${esc(token.text)}">` : `<em>[image: ${esc(token.text || "figure")}]</em>`;
      },
    },
  });
  return m;
}

let marked: Marked | null = null;

const FIG = /^```(slide|plot|mermaid|figure)[^\n]*\n([\s\S]*?)^```[ \t]*$/gm;

/** Split and render a note. Pure apart from KaTeX, so it is unit-tested. */
export function renderNote(raw: string): NotePart[] {
  marked ??= makeMarked();
  const md = (raw.startsWith(CLASS_NOTE_MARK) ? raw.slice(CLASS_NOTE_MARK.length) : raw).replace(/\r\n/g, "\n");
  const parts: NotePart[] = [];
  let last = 0;
  let n = 0;
  const pushMd = (text: string) => {
    if (!text.trim()) return;
    // Source tags at the end of headings become chips.
    const withChips = text.replace(/^(#{1,6}\s.*?)\s*\{src:\s*([^}]*)\}\s*$/gm, (_all, head: string, inner: string) => `${head}${sourceChips(inner)}`);
    parts.push({ kind: "html", html: marked!.parse(withChips, { async: false }) as string });
  };
  for (const m of md.matchAll(FIG)) {
    pushMd(md.slice(last, m.index));
    parts.push({ kind: m[1] as FigureKind, body: m[2]!.trim(), key: `${m[1]}-${n++}` });
    last = m.index! + m[0].length;
  }
  pushMd(md.slice(last));
  return parts;
}

/** Plain text of a note (for search and word counts). */
export function noteWords(md: string): number {
  return md
    .replace(FIG, " ")
    .replace(/\$\$[\s\S]*?\$\$|\$[^$\n]*\$/g, " x ")
    .replace(/[#>*_`[\]{}()|-]/g, " ")
    .split(/\s+/)
    .filter(Boolean).length;
}
