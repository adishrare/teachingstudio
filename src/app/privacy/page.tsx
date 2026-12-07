import { PublicHeader } from "@/components/PublicHeader";
import { PublicFooter } from "@/components/PublicFooter";

export default function PrivacyPage() {
  return (
    <div className="min-h-screen flex flex-col bg-white text-ink dark:bg-dark-bg dark:text-dark-text">
      <PublicHeader />
      <main className="mx-auto w-full max-w-4xl flex-1 px-4 py-12 sm:px-6 space-y-6">
        <h1 className="text-3xl font-black">Privacy Notice (DPDP Rules 2025)</h1>
        <p className="text-sm text-muted dark:text-dark-text/80">
          Effective for the Heritage Institute of Technology, Kolkata (HITK) Pilot Edition.
        </p>

        <section className="rounded-xl bg-mist/60 p-5 dark:bg-dark-card space-y-2 text-sm">
          <h2 className="font-bold text-base">1. Purpose &amp; Data Collected</h2>
          <p>
            We collect only the academic and profile data necessary for teaching, continuous assessment,
            assignments, CO–PO attainment and accreditation reporting (NBA/NAAC) at HITK.
          </p>
        </section>

        <section className="rounded-xl bg-mist/60 p-5 dark:bg-dark-card space-y-2 text-sm">
          <h2 className="font-bold text-base">2. Data Residency &amp; Encryption</h2>
          <p>
            Structured records are stored in PostgreSQL (Supabase Mumbai region, India) with AES-256 encryption at rest,
            TLS 1.2+ in transit, and row-level security on every table. Teaching materials and recordings stay in the
            teacher’s own Google Drive.
          </p>
        </section>

        <section className="rounded-xl bg-mist/60 p-5 dark:bg-dark-card space-y-2 text-sm">
          <h2 className="font-bold text-base">3. AI Data Protection</h2>
          <p>
            Student personal identifiers (names, roll numbers, emails) are never sent to AI providers.
            Student-written content is never sent to Google Gemini.
          </p>
        </section>

        <section id="grievance" className="rounded-xl bg-butter-tint p-5 dark:bg-dark-card space-y-2 text-sm">
          <h2 className="font-bold text-base">4. Rights &amp; Grievance Contact</h2>
          <p>
            Users may review, correct or request deletion/export of their personal data in accordance with HITK’s
            retention policy and India’s Digital Personal Data Protection Rules, 2025. Contact the HITK Institute Admin
            or Project Team via the Help page for grievance redressal.
          </p>
        </section>
      </main>
      <PublicFooter />
    </div>
  );
}
