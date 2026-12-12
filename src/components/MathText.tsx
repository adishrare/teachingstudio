"use client";

/** Text with LaTeX between $…$ (or $$…$$, \\(…\\), \\[…\\]) shown as typeset math; everything else stays plain text. */
import "katex/dist/katex.min.css";
import { SafeHtml } from "@/components/notes/SafeHtml";
import { mathHtml } from "@/lib/math-html";

export function MathText({ text, className }: { text: string; className?: string }) {
  if (!/[$\\]/.test(text)) return <span className={className}>{text}</span>;
  return <SafeHtml html={mathHtml(text)} className={`inline ${className ?? ""}`} />;
}
