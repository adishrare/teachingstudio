import Link from "next/link";

export function PublicFooter() {
  return (
    <footer className="bg-linen text-sm text-muted dark:bg-dark-bg dark:text-stone">
      <div className="mx-auto flex max-w-6xl flex-col gap-6 px-5 py-10 sm:px-8 md:flex-row md:items-center md:justify-between">
        <div>
          <p className="font-heading font-bold text-cocoa dark:text-linen">Wingfold Edu</p>
          <p className="mt-1 text-xs">Where teaching takes flight</p>
        </div>
        <nav aria-label="Footer" className="flex flex-wrap gap-x-6 gap-y-2 text-xs font-medium">
          <Link href="/store/" className="hover:text-cocoa dark:hover:text-linen">App Store</Link>
          <Link href="/help/" className="hover:text-cocoa dark:hover:text-linen">Help</Link>
          <Link href="/privacy/" className="hover:text-cocoa dark:hover:text-linen">Privacy notice</Link>
          <Link href="/privacy/#grievance" className="hover:text-cocoa dark:hover:text-linen">Grievance contact</Link>
          <Link href="/terms/" className="hover:text-cocoa dark:hover:text-linen">Terms of use</Link>
        </nav>
      </div>
    </footer>
  );
}
