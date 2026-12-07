import Link from "next/link";

export function PublicFooter() {
  return (
    <footer className="border-t border-mist bg-mist/60 py-10 text-sm text-muted dark:border-dark-card dark:bg-dark-card/40 dark:text-dark-text/80">
      <div className="mx-auto max-w-6xl px-4 sm:px-6">
        <div className="grid gap-8 sm:grid-cols-2 lg:grid-cols-4">
          <div>
            <p className="font-bold text-ink dark:text-dark-text">The Teaching Studio</p>
            <p className="mt-1 text-xs">Let the teacher enlighten. Teach more. Document less.</p>
            <p className="mt-2 text-xs">Heritage Institute of Technology, Kolkata (Pilot Edition)</p>
          </div>

          <div>
            <p className="font-bold text-ink dark:text-dark-text">Platform</p>
            <ul className="mt-2 space-y-1.5 text-xs">
              <li><a href="/#features" className="hover:underline">Features</a></li>
              <li><a href="/#alignment" className="hover:underline">NEP 2020 · NBA · NAAC</a></li>
              <li><a href="/#tour" className="hover:underline">Product tour</a></li>
              <li><a href="/#faq" className="hover:underline">FAQ</a></li>
            </ul>
          </div>

          <div>
            <p className="font-bold text-ink dark:text-dark-text">Resources</p>
            <ul className="mt-2 space-y-1.5 text-xs">
              <li><Link href="/help/" className="hover:underline">User guide &amp; Help</Link></li>
              <li><Link href="/privacy/" className="hover:underline">Privacy notice (DPDP)</Link></li>
              <li><Link href="/terms/" className="hover:underline">Terms of use</Link></li>
            </ul>
          </div>

          <div>
            <p className="font-bold text-ink dark:text-dark-text">Governance &amp; Contact</p>
            <ul className="mt-2 space-y-1.5 text-xs">
              <li><Link href="/help/#contact" className="hover:underline">Project team contact</Link></li>
              <li><Link href="/privacy/#grievance" className="hover:underline">DPDP grievance contact</Link></li>
              <li>
                <a
                  href="https://www.heritageit.edu/"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="hover:underline"
                >
                  HITK Official Website
                </a>
              </li>
            </ul>
          </div>
        </div>

        <div className="mt-8 border-t border-mist pt-4 text-xs dark:border-dark-card">
          © {new Date().getFullYear()} The Teaching Studio — HITK Pilot. Hosted on zero-cost free-tier infrastructure.
        </div>
      </div>
    </footer>
  );
}
