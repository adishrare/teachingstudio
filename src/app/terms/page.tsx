import { PublicHeader } from "@/components/PublicHeader";
import { PublicFooter } from "@/components/PublicFooter";

export default function TermsPage() {
  return (
    <div className="min-h-screen flex flex-col bg-white text-ink dark:bg-dark-bg dark:text-dark-text">
      <PublicHeader />
      <main className="mx-auto w-full max-w-4xl flex-1 px-4 py-12 sm:px-6 space-y-6">
        <h1 className="text-3xl font-black">Terms of Use — HITK Pilot</h1>
        <section className="rounded-xl bg-mist/60 p-5 dark:bg-dark-card space-y-2 text-sm">
          <h2 className="font-bold text-base">1. Institutional Use</h2>
          <p>
            The Teaching Studio (HITK Pilot Edition) is provided exclusively for authorised faculty, students and
            administrators of Heritage Institute of Technology, Kolkata for academic teaching and accreditation workflows.
          </p>
        </section>
        <section className="rounded-xl bg-mist/60 p-5 dark:bg-dark-card space-y-2 text-sm">
          <h2 className="font-bold text-base">2. Academic Integrity</h2>
          <p>
            Students must not share rotating assessment QR codes, bypass device binding, or submit work that violates
            HITK academic honesty rules. Teachers remain the final authority on all marks and AI-assisted drafts.
          </p>
        </section>
        <section className="rounded-xl bg-mist/60 p-5 dark:bg-dark-card space-y-2 text-sm">
          <h2 className="font-bold text-base">3. Zero-Cost Pilot &amp; Backups</h2>
          <p>
            This pilot operates on free-tier cloud services. Encrypted daily backups are maintained, and users can
            export their course files and marks at any time.
          </p>
        </section>
      </main>
      <PublicFooter />
    </div>
  );
}
