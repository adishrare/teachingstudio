import DOMPurify from "dompurify";

// SEC-24: Sanitise user-provided or AI-generated text before rendering.
// Raw HTML injection and eval on user content are strictly forbidden.
export function sanitizePlainText(input: string): string {
  const trimmed = input.trim();
  if (typeof window !== "undefined") {
    return DOMPurify.sanitize(trimmed, { ALLOWED_TAGS: [], ALLOWED_ATTR: [] });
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
