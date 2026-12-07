/**
 * Copies the files that PDF reading and OCR need into public/, from the installed
 * package versions, so the browser loads them from this site only (SEC-25, no CDNs)
 * and the versions always match the libraries. Runs after npm install and before build.
 */
import fs from "node:fs";
import path from "node:path";

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const nm = (...p) => path.join(root, "node_modules", ...p);
const pub = (...p) => path.join(root, "public", ...p);

function copyDir(from, to) {
  fs.rmSync(to, { recursive: true, force: true });
  fs.cpSync(from, to, { recursive: true });
}

// pdf.js: worker, character maps (CMaps), standard fonts, image decoders, colour profiles
fs.mkdirSync(pub("pdfjs"), { recursive: true });
fs.copyFileSync(nm("pdfjs-dist", "build", "pdf.worker.min.mjs"), pub("pdfjs", "pdf.worker.min.mjs"));
for (const dir of ["cmaps", "standard_fonts", "wasm", "iccs"]) {
  if (fs.existsSync(nm("pdfjs-dist", dir))) copyDir(nm("pdfjs-dist", dir), pub("pdfjs", dir));
}

// Tesseract.js: worker, every core variant (lstm, simd, relaxed-simd), English language data
fs.rmSync(pub("tesseract"), { recursive: true, force: true });
fs.mkdirSync(pub("tesseract", "lang"), { recursive: true });
fs.copyFileSync(nm("tesseract.js", "dist", "worker.min.js"), pub("tesseract", "worker.min.js"));
for (const f of fs.readdirSync(nm("tesseract.js-core"))) {
  // OCR uses the LSTM engine only (createWorker(…, 1)), so only the -lstm cores are needed.
  if (/^tesseract-core.*-lstm\.(js|wasm|wasm\.js)$/.test(f)) fs.copyFileSync(nm("tesseract.js-core", f), pub("tesseract", f));
}
fs.copyFileSync(
  nm("@tesseract.js-data", "eng", "4.0.0_best_int", "eng.traineddata.gz"),
  pub("tesseract", "lang", "eng.traineddata.gz")
);

// Old location used before this script existed
fs.rmSync(pub("pdf.worker.min.mjs"), { force: true });
console.log("Browser assets for PDF reading and OCR copied to public/pdfjs and public/tesseract.");
