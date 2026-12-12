/** Text with LaTeX between $…$ turned into safe-to-sanitise HTML (KaTeX output; everything else escaped). */
import katex from "katex";

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** The HTML for a piece of text: math rendered by KaTeX (never trusted input), the rest escaped. Exported for tests. */
export function mathHtml(text: string): string {
  const re = /\$\$([\s\S]+?)\$\$|\\\[([\s\S]+?)\\\]|\\\(([\s\S]+?)\\\)|\$([^$\n]+?)\$/g;
  let out = "";
  let last = 0;
  for (const m of text.matchAll(re)) {
    out += esc(text.slice(last, m.index));
    const display = m[1] !== undefined || m[2] !== undefined;
    const src = (m[1] ?? m[2] ?? m[3] ?? m[4] ?? "").trim();
    try {
      out += katex.renderToString(src, { displayMode: display, throwOnError: false, strict: "ignore", trust: false, output: "htmlAndMathml" });
    } catch {
      out += `<code>${esc(src)}</code>`;
    }
    last = (m.index ?? 0) + m[0].length;
  }
  return (out + esc(text.slice(last))).replace(/\n/g, "<br/>");
}

