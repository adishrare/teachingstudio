import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(__dirname, "../..");

describe("SEC-16, SEC-17, SEC-19, SEC-30 Security Verification", () => {
  const migrationPath = path.join(ROOT, "supabase/migrations/001_phase1_foundation.sql");
  const sql = fs.readFileSync(migrationPath, "utf8");

  it("SEC-16: enables Row-Level Security on every table created in Phase 1", () => {
    const tableMatches = [...sql.matchAll(/create table if not exists public\.([a-z_]+)/g)].map((m) => m[1]!);
    expect(tableMatches.length).toBeGreaterThanOrEqual(10);

    for (const table of tableMatches) {
      const rlsRegex = new RegExp(`alter table public\\.${table} enable row level security;`, "i");
      expect(sql, `Missing RLS on table public.${table}`).toMatch(rlsRegex);
    }
  });

  it("SEC-16/18: defines explicit RLS policies for every table", () => {
    const tableMatches = [...sql.matchAll(/create table if not exists public\.([a-z_]+)/g)].map((m) => m[1]!);
    for (const table of tableMatches) {
      const policyRegex = new RegExp(`on public\\.${table}\\s+for\\s+`, "i");
      expect(sql, `Missing RLS policy on table public.${table}`).toMatch(policyRegex);
    }
  });

  it("SEC-17: uses UUID primary keys (no serial/sequential IDs)", () => {
    expect(sql.toLowerCase()).not.toContain("serial primary key");
    expect(sql.toLowerCase()).not.toContain("bigserial primary key");
  });

  it("SEC-30: no secret keys or service_role references in client src/ or .env.example", () => {
    const envExample = fs.readFileSync(path.join(ROOT, ".env.example"), "utf8");
    expect(envExample).not.toMatch(/NEXT_PUBLIC_.*(SECRET|SERVICE_ROLE|GROQ|GEMINI|SMTP_PASS)/i);

    const srcDir = path.join(ROOT, "src");
    const walk = (dir: string): string[] =>
      fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
        const full = path.join(dir, entry.name);
        return entry.isDirectory() ? walk(full) : [full];
      });

    for (const file of walk(srcDir)) {
      const content = fs.readFileSync(file, "utf8");
      expect(content, `Potential service_role reference in ${file}`).not.toMatch(/service_role/i);
      expect(content, `dangerouslySetInnerHTML is forbidden (SEC-24) in ${file}`).not.toContain(
        "dangerouslySetInnerHTML"
      );
    }
  });
});
