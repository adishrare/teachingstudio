// SEC-39: secret scan of every tracked file. Fails (exit 1) if a key, token or private key is found. Vendored browser bundles are skipped.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

const SKIP = /^(package-lock\.json|public\/(pdfjs|tesseract|face-models|mediapipe)\/|out\.keep\/|control\/package-lock\.json)/;
const RULES = [
  ["Groq key", /gsk_[A-Za-z0-9]{30,}/],
  ["Anthropic key", /sk-ant-[A-Za-z0-9_-]{30,}/],
  ["OpenAI-style key", /\bsk-(proj-)?[A-Za-z0-9]{40,}/],
  ["Google API key", /AIza[0-9A-Za-z_-]{35}(?![0-9A-Za-z_-])/],
  ["Private key", /-----BEGIN (RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----/],
  ["Supabase JWT (service or anon key pasted in code)", /eyJhbGciOi[A-Za-z0-9_-]{20,}\.eyJ[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,}/],
  ["Stripe/Razorpay secret", /\b(sk_live|rk_live|rzp_live)_[A-Za-z0-9]{16,}/],
];
const files = execFileSync("git", ["ls-files", "-z"], { encoding: "utf8", maxBuffer: 1 << 28 }).split("\0").filter(Boolean);
const hits = [];
for (const f of files) {
  if (SKIP.test(f) || /\.(png|jpg|jpeg|gif|ico|woff2?|ttf|wasm|pdf|zip|bin|onnx|tflite|task)$/i.test(f)) continue;
  let text;
  try { text = readFileSync(f, "utf8"); } catch { continue; }
  if (text.length > 2_000_000) continue;
  for (const [name, re] of RULES) if (re.test(text)) hits.push(`${f}: ${name}`);
}
if (hits.length) { console.error("Possible secrets found:\n" + hits.join("\n")); process.exit(1); }
console.log(`Secret scan clean (${files.length} tracked files checked).`);
