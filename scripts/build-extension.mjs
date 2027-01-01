/**
 * Builds the browser extension "Wingfold Edu: Add to my library" for Chrome and Edge (one folder) and for Firefox.
 *   node scripts/build-extension.mjs            -> extension-dist/chrome and extension-dist/firefox, plus .zip files
 * EXT_APP_URL sets the website address (default: the pilot's https://teachingstudio.vercel.app).
 * The build tool (esbuild) is the one already installed with the test tools; nothing new is added to the project.
 */
import { build } from "esbuild";
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const out = path.join(root, "extension-dist");
const APP_URL = (process.env.EXT_APP_URL || "https://teachingstudio.vercel.app").replace(/\/+$/, "");
const version = JSON.parse(readFileSync(path.join(root, "extension/version.json"), "utf8")).version;
rmSync(out, { recursive: true, force: true });

// Inside the extension, the library code uses the sign-in lent by the website instead of its own.
const shim = {
  name: "supabase-shim",
  setup(b) {
    b.onResolve({ filter: /(^|\/)supabase$/ }, (a) => (a.importer.includes(`${path.sep}src${path.sep}lib${path.sep}`) ? { path: path.join(root, "extension/src/supabase-shim.ts") } : null));
  },
};

const common = { bundle: true, format: "iife", target: ["chrome110", "firefox115"], platform: "browser", minify: true, legalComments: "none", plugins: [shim], define: { __APP_URL__: JSON.stringify(APP_URL), "process.env.NODE_ENV": '"production"' }, logLevel: "error" };

const manifest = (browser) => {
  const m = {
    manifest_version: 3,
    name: "Wingfold Edu: Add to my library",
    short_name: "Add to library",
    version,
    description: "Adds the PDF paper or book you are reading to your Wingfold Edu library, with its details found automatically.",
    icons: { 16: "icons/icon-16.png", 32: "icons/icon-32.png", 48: "icons/icon-48.png", 128: "icons/icon-128.png" },
    permissions: ["webRequest", "storage"],
    host_permissions: ["<all_urls>"],
    action: { default_title: "Add this PDF to my Wingfold Edu library", default_icon: { 16: "icons/icon-16.png", 32: "icons/icon-32.png" } },
    content_scripts: [{ matches: [`${APP_URL}/*`], js: ["content-app.js"], run_at: "document_idle" }],
    content_security_policy: { extension_pages: "script-src 'self' 'wasm-unsafe-eval'; object-src 'self'" },
  };
  if (browser === "firefox") {
    m.background = { scripts: ["background.js"] };
    m.browser_specific_settings = { gecko: { id: "library@wingfold-edu.app", strict_min_version: "115.0" } };
  } else m.background = { service_worker: "background.js" };
  return m;
};

for (const browser of ["chrome", "firefox"]) {
  const dir = path.join(out, browser);
  mkdirSync(dir, { recursive: true });
  await build({ ...common, entryPoints: { background: "extension/src/background.ts", "content-app": "extension/src/content-app.ts", add: "extension/src/add.ts" }, outdir: dir });
  cpSync(path.join(root, "extension/add.html"), path.join(dir, "add.html"));
  cpSync(path.join(root, "extension/add.css"), path.join(dir, "add.css"));
  cpSync(path.join(root, "extension/icons"), path.join(dir, "icons"), { recursive: true });
  cpSync(path.join(root, "public/pdfjs"), path.join(dir, "pdfjs"), { recursive: true });
  writeFileSync(path.join(dir, "manifest.json"), JSON.stringify(manifest(browser), null, 2));
  const zip = path.join(out, `wingfold-library-${browser === "chrome" ? "chrome-edge" : "firefox"}-${version}.zip`);
  try { execFileSync("zip", ["-qr", zip, "."], { cwd: dir }); } catch { console.warn("zip is not installed; the folder was built without a zip."); }
}
console.log(`Built extension ${version} for ${APP_URL}:`, existsSync(out) ? out : "");
