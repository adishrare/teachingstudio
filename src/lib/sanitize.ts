import DOMPurify from "dompurify";

// SEC-24: Sanitise user-provided or AI-generated text before rendering.
// Raw HTML injection and eval on user content are strictly forbidden.
export function sanitizePlainText(input: string): string {
  const trimmed = input.trim();
  if (typeof window !== "undefined") {
    // Strip all markup but return plain text: "&" stays "&" (not "&amp;"). React escapes on render.
    const frag = DOMPurify.sanitize(trimmed, { ALLOWED_TAGS: [], ALLOWED_ATTR: [], RETURN_DOM_FRAGMENT: true });
    return (frag?.textContent ?? "").trim();
  }
  return trimmed.replace(/[<>]/g, "");
}

export function sanitizeCsvCell(value: string): string {
  const cleaned = sanitizePlainText(value);
  // Prevent CSV formula injection in Excel exports
  if (/^[=+\-@]/.test(cleaned)) {
    return `'${cleaned}`;
  }
  return cleaned;
}
