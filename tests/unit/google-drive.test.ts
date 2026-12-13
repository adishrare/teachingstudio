import { describe, expect, it } from "vitest";
import { consentUrl, driveCourse, driveIdOf, folderQuery, isDrivePath, DRIVE_SCOPE } from "../../src/lib/google-drive";
import { materialsToMove, withMaterialPath } from "../../src/lib/drive-move";
import { emailFromIdToken, validRedirect } from "../../supabase/functions/drive/index";
import type { WorkspaceState } from "../../src/lib/store";

describe("Google Drive storage", () => {
  it("recognises Drive paths", () => {
    expect(isDrivePath("gdrive:1AbC")).toBe(true);
    expect(isDrivePath("c1/m1/v1-notes.pdf")).toBe(false);
    expect(isDrivePath(null)).toBe(false);
    expect(driveIdOf("gdrive:1AbC")).toBe("1AbC");
  });

  it("asks Google only for the drive.file permission, offline, with the state", () => {
    const u = new URL(consentUrl("cid.apps.googleusercontent.com", "https://teachingstudio.vercel.app/drive-callback/", "st-1", "t@institute.edu.in"));
    expect(u.origin + u.pathname).toBe("https://accounts.google.com/o/oauth2/v2/auth");
    expect(u.searchParams.get("scope")).toBe(DRIVE_SCOPE);
    expect(DRIVE_SCOPE).toBe("https://www.googleapis.com/auth/drive.file");
    expect(u.searchParams.get("access_type")).toBe("offline");
    expect(u.searchParams.get("response_type")).toBe("code");
    expect(u.searchParams.get("state")).toBe("st-1");
    expect(u.searchParams.get("login_hint")).toBe("t@institute.edu.in");
  });

  it("finds Wingfold Edu's own folders by key, and cannot be tricked by quotes", () => {
    expect(folderQuery("course:c1:materials")).toBe(
      "appProperties has { key='eduloom' and value='course:c1:materials' } and mimeType='application/vnd.google-apps.folder' and trashed=false"
    );
    expect(folderQuery("x' or name contains 'y")).not.toContain("x' or");
  });

  it("names a course folder by code and name", () => {
    expect(driveCourse({ id: "c1", code: "EC501", name: "Digital Signal Processing" })).toEqual({ id: "c1", label: "EC501 Digital Signal Processing" });
  });

  it("accepts only Wingfold Edu's own callback as the return address", () => {
    expect(validRedirect("https://teachingstudio.vercel.app/drive-callback/")).toBe(true);
    expect(validRedirect("http://localhost:3000/drive-callback/")).toBe(true);
    expect(validRedirect("http://evil.example/drive-callback/")).toBe(false);
    expect(validRedirect("https://teachingstudio.vercel.app/other/")).toBe(false);
    expect(validRedirect("https://teachingstudio.vercel.app/drive-callback/?x=1")).toBe(false);
    expect(validRedirect("not a url")).toBe(false);
  });

  it("reads the account email from Google's id token", () => {
    const payload = Buffer.from(JSON.stringify({ email: "t@institute.edu.in" })).toString("base64url");
    expect(emailFromIdToken(`h.${payload}.s`)).toBe("t@institute.edu.in");
    expect(emailFromIdToken(undefined)).toBe("");
  });

  it("lists only app-storage files of the teacher's courses, and repoints one version", () => {
    const v = (version: number, storagePath: string, fileName = "notes.pdf") => ({ version, storagePath, fileName, mimeType: "application/pdf", size: 1, uploadedAt: "", scanned: false, pageCount: 1 });
    const state = {
      courses: [{ id: "c1" }],
      materials: [
        { id: "m1", courseId: "c1", title: "Notes", versions: [v(1, "c1/m1/v1-notes.pdf"), v(2, "gdrive:abc")] },
        { id: "m2", courseId: "c1", title: "Class note: ROC", versions: [v(1, "c1/m2/v1.pdf", "Class note - ROC (1a2b3c4d).pdf")] },
        { id: "m3", courseId: "other", title: "Not mine", versions: [v(1, "o/m3/v1.pdf")] },
      ],
    } as unknown as WorkspaceState;
    const items = materialsToMove(state);
    expect(items.map((i) => [i.ref.id, i.ref.version, i.isClassNote])).toEqual([
      ["m1", 1, false],
      ["m2", 1, true],
    ]);
    const next = withMaterialPath(state, "m1", 1, "c1/m1/v1-notes.pdf", "gdrive:new");
    expect(next.materials[0]!.versions.map((x) => x.storagePath)).toEqual(["gdrive:new", "gdrive:abc"]);
    // A version that changed meanwhile is left alone
    expect(withMaterialPath(state, "m1", 1, "something-else", "gdrive:z").materials[0]!.versions[0]!.storagePath).toBe("c1/m1/v1-notes.pdf");
  });
});
