import { describe, expect, it } from "vitest";
import { cleanTabTitle, isPdfResponse, looksLikePdf, pdfFileName } from "../../extension/src/shared";

const h = (type: string, extra: Record<string, string> = {}) => [{ name: "Content-Type", value: type }, ...Object.entries(extra).map(([name, value]) => ({ name, value }))];

describe("extension: finding a PDF", () => {
  it("knows a PDF by its content type", () => {
    expect(isPdfResponse(h("application/pdf"), "https://x.org/a")).toBe(true);
    expect(isPdfResponse(h("application/pdf; charset=binary"), "https://x.org/a")).toBe(true);
    expect(isPdfResponse(h("text/html"), "https://x.org/a.pdf")).toBe(false);
  });
  it("knows a PDF sent as a download or as plain bytes", () => {
    expect(isPdfResponse(h("application/octet-stream", { "Content-Disposition": 'attachment; filename="paper.PDF"' }), "https://x.org/d")).toBe(true);
    expect(isPdfResponse(h("application/octet-stream"), "https://x.org/files/paper.pdf?dl=1")).toBe(true);
    expect(isPdfResponse(h("application/octet-stream"), "https://x.org/files/archive.zip")).toBe(false);
    expect(isPdfResponse(undefined, "https://x.org/a.pdf")).toBe(false);
  });
  it("checks that bytes are really a PDF", () => {
    expect(looksLikePdf(new TextEncoder().encode("%PDF-1.7\nrest of file"))).toBe(true);
    expect(looksLikePdf(new TextEncoder().encode("<html>please sign in</html>"))).toBe(false);
  });
});

describe("extension: names", () => {
  it("cleans a tab title", () => {
    expect(cleanTabTitle("Bends in waveguides.pdf - Google Chrome", "https://x.org/p.pdf")).toBe("Bends in waveguides");
    expect(cleanTabTitle("https://x.org/p.pdf", "https://x.org/p.pdf")).toBe("");
  });
  it("makes a safe file name", () => {
    expect(pdfFileName('Bends: in "valley" waveguides / 2022?')).toBe("Bends in valley waveguides 2022.pdf");
    expect(pdfFileName("")).toBe("paper.pdf");
  });
});
