import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(__dirname, "../..");
const MIGRATIONS_DIR = path.join(ROOT, "supabase/migrations");

describe("SEC-16, SEC-17, SEC-19, SEC-30 Security Verification (All Migrations)", () => {
  const migrationFiles = fs
    .readdirSync(MIGRATIONS_DIR)
    .filter((f) => f.endsWith(".sql"))
    .sort();
  const combinedSql = migrationFiles
    .map((f) => fs.readFileSync(path.join(MIGRATIONS_DIR, f), "utf8"))
    .join("\n");

  it("SEC-16: enables Row-Level Security on every table across all migrations", () => {
    const tableMatches = [...combinedSql.matchAll(/create table if not exists public\.([a-z_]+)/g)].map(
      (m) => m[1]!
    );
    expect(tableMatches.length).toBeGreaterThanOrEqual(14);

    for (const table of tableMatches) {
      const rlsRegex = new RegExp(`alter table public\\.${table} enable row level security;`, "i");
      expect(combinedSql, `Missing RLS on table public.${table}`).toMatch(rlsRegex);
    }
  });

  it("SEC-16/18: defines explicit RLS policies for every table", () => {
    const tableMatches = [...combinedSql.matchAll(/create table if not exists public\.([a-z_]+)/g)].map(
      (m) => m[1]!
    );
    // Server-only tables: RLS on, no policies, no grants — reachable only through SECURITY DEFINER functions.
    const FORUM = ["forum_posts", "forum_replies", "forum_reactions", "forum_markups", "forum_reports", "forum_deletions", "forum_reads"];
    // Face data and selfie rounds are never readable by a client: only the guarded functions of migration 032.
    const FACE = ["teacher_registrations", "face_enrolments", "selfie_rounds", "selfie_checkins", "campus_networks", "course_collaborators", "student_awards", "admin_assignments", "admin_audit_log", "admin_settings", "student_requests", "institute_profile", "programmes", "programme_outcomes", "course_offerings", "faculty_roster", "student_roster", "gap_settings", "matrix_versions", "survey_key", "surveys", "survey_invites", "survey_responses", "survey_exit_done", "curriculum_feedback", "gap_rules", "course_po_attainment", "gap_targets", "gaps", "gap_actions", "university_suggestions", "sar_templates", "attention_cases", "remedial_requests", "identity_resolutions", "ai_allowance", "free_limits", "course_ask_settings", "ask_log", "ask_usage", "wallet_settings", "student_wallet_ledger", "practice_sets", "credit_packs", "wallet_orders", "shared_questions", "shared_question_imports", "question_calibration", "academic_calendars", "calendar_events", "calendar_reviews", "course_objectives", "store_apps", "app_orders", "app_entitlements", "app_installs", "course_apps", "creative_projects", "creative_members", "creative_supervisors", "creative_needs", "creative_notes", "online_tests", "online_test_questions", "online_test_attempts", "online_test_answers", "online_test_events", "research_settings", "research_aliases"];
    const SERVER_ONLY = new Set(["ca_secrets", ...FORUM, ...FACE]);
    for (const t of FACE) {
      expect(combinedSql, `RLS must be on for public.${t}`).toMatch(new RegExp(`alter table public\\.${t} enable row level security`, "i"));
      expect(combinedSql).toMatch(new RegExp(`revoke all on public\\.${t} from anon, authenticated`, "i"));
    }
    // The forum is reached only through its guarded functions (FD-1): direct access must be revoked.
    for (const t of FORUM) {
      expect(combinedSql, `RLS must be on for public.${t}`).toMatch(new RegExp(`alter table public\\.${t} enable row level security`, "i"));
      expect(combinedSql).toMatch(new RegExp(`revoke all on[^;]*public\\.${t}[^;]*from anon, authenticated`, "i"));
    }
    for (const table of tableMatches.filter((t) => !SERVER_ONLY.has(t))) {
      const policyRegex = new RegExp(`on public\\.${table}\\s+for\\s+`, "i");
      expect(combinedSql, `Missing RLS policy on table public.${table}`).toMatch(policyRegex);
    }
  });

  it("SEC-17: uses UUID primary keys (no serial/sequential IDs)", () => {
    expect(combinedSql.toLowerCase()).not.toContain("serial primary key");
    expect(combinedSql.toLowerCase()).not.toContain("bigserial primary key");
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
      expect(content, `raw HTML injection is forbidden (SEC-24) in ${file}`).not.toContain(
        ["dangerously", "SetInnerHTML"].join("")
      );
    }
  });
});
