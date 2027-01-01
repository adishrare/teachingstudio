import { describe, expect, it } from "vitest";
import { cleanTabTitle, isPdfResponse, looksLikePdf, pdfFileName, sessionFromStorage } from "../../extension/src/shared";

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

describe("extension: the sign-in lent by the website", () => {
  const future = Math.floor(Date.now() / 1000) + 3000;
  const stored = (o: object) => [["other", "x"], ["sb-abc123-auth-token", JSON.stringify(o)]] as [string, string][];
  it("reads the access token and e-mail, and never the refresh token", () => {
    const s = sessionFromStorage(stored({ access_token: "a.b.c", refresh_token: "R", expires_at: future, user: { email: "t@x.in" } }));
    expect(s).toMatchObject({ accessToken: "a.b.c", email: "t@x.in" });
    expect(JSON.stringify(s)).not.toContain("refresh");
  });
  it("ignores an expired, malformed or unrelated value", () => {
    expect(sessionFromStorage(stored({ access_token: "a.b.c", expires_at: Math.floor(Date.now() / 1000) - 10 }))).toBeNull();
    expect(sessionFromStorage(stored({ access_token: "notajwt", expires_at: future }))).toBeNull();
    expect(sessionFromStorage([["sb-abc-auth-token", "{broken"]])).toBeNull();
    expect(sessionFromStorage([["random-key", JSON.stringify({ access_token: "a.b.c", expires_at: future })]])).toBeNull();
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
