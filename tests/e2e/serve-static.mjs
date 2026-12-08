/**
 * Serves the static export (out/) with the same headers as vercel.json, so browser tests
 * see the production Content-Security-Policy. Usage: node tests/e2e/serve-static.mjs [port]
 */
import http from "node:http";
import fs from "node:fs";
import path from "node:path";

const root = path.resolve(process.argv[3] ?? "out");
const port = Number(process.argv[2] ?? 4173);
const vercel = JSON.parse(fs.readFileSync("vercel.json", "utf8"));
const types = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css",
  ".json": "application/json", ".svg": "image/svg+xml", ".wasm": "application/wasm", ".gz": "application/gzip",
  ".bcmap": "application/octet-stream", ".pfb": "application/octet-stream", ".ttf": "font/ttf", ".woff2": "font/woff2",
  ".icc": "application/octet-stream", ".png": "image/png",
};

function headersFor(url) {
  const out = {};
  for (const rule of vercel.headers ?? []) {
    const re = new RegExp("^" + rule.source.replace(/\(\.\*\)/g, ".*") + "$");
    if (re.test(url)) for (const h of rule.headers) out[h.key] = h.value;
  }
  return out;
}

http
  .createServer((req, res) => {
    const url = decodeURIComponent(req.url.split("?")[0]);
    let file = path.join(root, url);
    if (!file.startsWith(root)) return res.writeHead(403).end();
    if (fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, "index.html");
    if (!fs.existsSync(file)) return res.writeHead(404, headersFor(url)).end("not found");
    res.writeHead(200, { ...headersFor(url), "Content-Type": types[path.extname(file)] ?? "application/octet-stream" });
    fs.createReadStream(file).pipe(res);
  })
  .listen(port, () => console.log(`serving out/ on http://localhost:${port}`));
