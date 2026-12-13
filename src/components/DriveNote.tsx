"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { HardDrive } from "lucide-react";
import { driveStatus, type DriveStatus } from "@/lib/google-drive";

/** One line on where new files are saved, with a link to connect Google Drive. */
export function DriveNote({ what }: { what: string }) {
  const [s, setS] = useState<DriveStatus | null>(null);
  useEffect(() => {
    void driveStatus().then(setS);
  }, []);
  if (!s?.configured) return null;
  return (
    <p className="flex flex-wrap items-center gap-1.5 text-xs text-muted">
      <HardDrive className="h-3.5 w-3.5" aria-hidden="true" />
      {s.connected ? (
        <>New {what} are saved in your Google Drive (Wingfold Edu folder).</>
      ) : (
        <>
          New {what} are saved in Wingfold Edu&apos;s own storage.
          <Link href="/profile/#drive" className="font-bold underline underline-offset-2">
            Connect Google Drive
          </Link>
        </>
      )}
    </p>
  );
}
