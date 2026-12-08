"use client";

/**
 * Shows trusted-shape HTML (a class note's Markdown, KaTeX equations, a Mermaid diagram) without raw
 * HTML injection (SEC-24): DOMPurify sanitises it into a DOM fragment, and the fragment is rebuilt as
 * React elements — tags and attributes only, never event handlers or script URLs.
 */
import DOMPurify, { type Config } from "dompurify";
import { createElement, useMemo, type ReactNode } from "react";

const VOID = new Set(["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "source", "track", "wbr"]);
const RENAME: Record<string, string> = {
  class: "className",
  for: "htmlFor",
  tabindex: "tabIndex",
  colspan: "colSpan",
  rowspan: "rowSpan",
  "xlink:href": "xlinkHref",
  "xml:space": "xmlSpace",
  "xml:lang": "xmlLang",
  "xmlns:xlink": "xmlnsXlink",
  srcset: "srcSet",
  crossorigin: "crossOrigin",
  readonly: "readOnly",
  maxlength: "maxLength",
};

const camel = (s: string) => s.replace(/-([a-z])/g, (_, c: string) => c.toUpperCase());

function propName(name: string): string {
  if (RENAME[name]) return RENAME[name];
  if (name.startsWith("data-") || name.startsWith("aria-")) return name;
  return name.includes("-") ? camel(name) : name;
}

/** "margin-right: 0.05em; --x: 1" → { marginRight: "0.05em", "--x": "1" } */
export function styleObject(css: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const decl of css.split(";")) {
    const i = decl.indexOf(":");
    if (i < 0) continue;
    const k = decl.slice(0, i).trim();
    const v = decl.slice(i + 1).trim();
    if (!k || !v || /expression\(|url\(\s*['"]?\s*javascript:/i.test(v)) continue;
    out[k.startsWith("--") ? k : camel(k.toLowerCase())] = v;
  }
  return out;
}

function safeHref(v: string): string | null {
  return /^(https?:\/\/|#|mailto:)/i.test(v.trim()) ? v : null;
}

function toReact(node: Node, key: string | number): ReactNode {
  if (node.nodeType === Node.TEXT_NODE) return node.textContent;
  if (node.nodeType !== Node.ELEMENT_NODE) return null;
  const el = node as Element;
  const tag = el.localName;
  if (tag === "script" || tag === "iframe" || tag === "object") return null;
  const props: Record<string, unknown> = { key };
  for (const a of Array.from(el.attributes)) {
    const n = a.name.toLowerCase();
    if (n.startsWith("on")) continue;
    if ((n === "href" || n === "xlink:href" || n === "src") && !(n === "src" ? /^data:image\//.test(a.value) || /^blob:/.test(a.value) : safeHref(a.value))) continue;
    if (n === "style") {
      props.style = styleObject(a.value);
      continue;
    }
    props[propName(a.name)] = a.value;
  }
  if (VOID.has(tag)) return createElement(tag, props);
  if (tag === "style") return createElement("style", props, el.textContent ?? "");
  return createElement(tag, props, ...Array.from(el.childNodes).map((c, i) => toReact(c, i)));
}

export function SafeHtml({ html, config, className }: { html: string; config?: Config; className?: string }) {
  const nodes = useMemo(() => {
    const frag = DOMPurify.sanitize(html, { ...(config ?? {}), RETURN_DOM_FRAGMENT: true }) as unknown as DocumentFragment;
    return Array.from(frag.childNodes).map((n, i) => toReact(n, i));
  }, [html, config]);
  return <div className={className}>{nodes}</div>;
}
