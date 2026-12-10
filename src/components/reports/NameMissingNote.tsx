import Link from "next/link";
import { preparedBy } from "./print";

/**
 * Shown beside a Print button when the Profile has no name, so the printout cannot say who prepared
 * it: points the teacher to the Profile page instead of printing a report without a name silently.
 */
export function NameMissingNote({ profile }: { profile?: { fullName?: string; designation?: string; department?: string } }) {
  if (preparedBy(profile)) return null;
  return (
    <p role="note" className="rounded-xl bg-peach-tint px-3 py-2 text-xs text-ink dark:bg-dark-bg dark:text-dark-text">
      Your name is not on your Profile yet, so the printout cannot show who prepared it.{" "}
      <Link href="/profile/" className="font-bold underline">
        Add your name on the Profile page
      </Link>{" "}
      (with your designation and department), then print again.
    </p>
  );
}
