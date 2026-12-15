/** One outcome per line, "PO1: statement". Blank lines are ignored; a line without a code is an error. */
export function parseOutcomes(text: string): { code: string; statement: string }[] {
  return text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).map((l) => {
    const m = l.match(/^(PSO|PO|P)\s*(\d{1,2})\s*[:.\-)]\s*(.+)$/i);
    if (!m) throw new Error(`"${l.slice(0, 40)}" needs a code first, like PO1: statement`);
    return { code: `${m[1]!.toUpperCase() === "PSO" ? "PSO" : "PO"}${Number(m[2])}`, statement: m[3]!.trim() };
  });
}

