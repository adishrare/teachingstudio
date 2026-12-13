import { PublicHeader } from "@/components/PublicHeader";
import { PublicFooter } from "@/components/PublicFooter";

export default function PrivacyPage() {
  return (
    <div className="min-h-screen flex flex-col bg-white text-ink dark:bg-dark-bg dark:text-dark-text">
      <PublicHeader />
      <main className="mx-auto w-full max-w-4xl flex-1 px-4 py-12 sm:px-6 space-y-6">
        <h1 className="text-3xl font-black">Privacy Notice (DPDP Rules 2025)</h1>
        <p className="text-sm text-muted dark:text-dark-text/80">
          Effective for this Wingfold Edu deployment, operated by your institute.
        </p>

        <section className="rounded-xl bg-mist/60 p-5 dark:bg-dark-card space-y-2 text-sm">
          <h2 className="font-bold text-base">1. Purpose &amp; Data Collected</h2>
          <p>
            We collect only the academic and profile data necessary for teaching, continuous assessment,
            assignments, CO–PO attainment and accreditation reporting (NBA/NAAC) at your institute.
          </p>
        </section>

        <section className="rounded-xl bg-mist/60 p-5 dark:bg-dark-card space-y-2 text-sm">
          <h2 className="font-bold text-base">2. Data Residency &amp; Encryption</h2>
          <p>
            Structured records are stored in PostgreSQL (Supabase Mumbai region, India) with AES-256 encryption at rest,
            TLS 1.2+ in transit, and row-level security on every table. Teaching materials and lecture recordings are kept
            in private storage that only the course’s teacher can open; students see a class note only after the teacher
            approves and publishes it.
          </p>
        </section>

        <section className="rounded-xl bg-mist/60 p-5 dark:bg-dark-card space-y-2 text-sm">
          <h2 className="font-bold text-base">3. AI Data Protection</h2>
          <p>
            Student personal identifiers (names, roll numbers, emails) are never sent to AI providers.
            Student-written content is never sent to Google Gemini.
          </p>
          <p>
            Lectures may be recorded by the teacher to prepare class notes. The audio is transcribed by Groq (Whisper);
            student names heard in the recording are removed from the transcript before it is sent to Google Gemini to
            draft the note, which the teacher then checks.
          </p>
        </section>

        <section id="grievance" className="rounded-xl bg-butter-tint p-5 dark:bg-dark-card space-y-2 text-sm">
          <h2 className="font-bold text-base">4. Rights &amp; Grievance Contact</h2>
          <p>
            Users may review, correct or request deletion/export of their personal data in accordance with the institute’s
            retention policy and India’s Digital Personal Data Protection Rules, 2025. Contact your Institute Admin
            or Project Team via the Help page for grievance redressal.
          </p>
        </section>
      </main>
      <PublicFooter />
    </div>
  );
}
