import Link from "next/link";

export function PublicFooter() {
  return (
    <footer className="bg-linen text-sm text-muted dark:bg-dark-bg dark:text-stone">
      <div className="mx-auto flex max-w-6xl flex-col gap-6 px-5 py-10 sm:px-8 md:flex-row md:items-center md:justify-between">
        <div>
          <p className="font-heading font-bold text-cocoa dark:text-linen">The Teaching Studio</p>
          <p className="mt-1 text-xs">Pilot at Heritage Institute of Technology, Kolkata</p>
        </div>
        <nav aria-label="Footer" className="flex flex-wrap gap-x-6 gap-y-2 text-xs font-medium">
          <Link href="/help/" className="hover:text-cocoa dark:hover:text-linen">Help</Link>
          <Link href="/privacy/" className="hover:text-cocoa dark:hover:text-linen">Privacy notice</Link>
          <Link href="/privacy/#grievance" className="hover:text-cocoa dark:hover:text-linen">Grievance contact</Link>
          <Link href="/terms/" className="hover:text-cocoa dark:hover:text-linen">Terms of use</Link>
          <a href="https://www.heritageit.edu/" target="_blank" rel="noopener noreferrer" className="hover:text-cocoa dark:hover:text-linen">
            HITK website
          </a>
        </nav>
      </div>
    </footer>
  );
}
