"use client";

/** Library: every person's own books, papers and journals. Outside any course, for teachers and students alike. */
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { AppShell } from "@/components/AppShell";
import { LoadingScreen } from "@/components/LoadStatus";
import { LibraryApp } from "@/components/library/LibraryApp";
import { canTeach, getCurrentUser, type CurrentUser } from "@/lib/workspace";

export default function LibraryPage() {
  const router = useRouter();
  const [user, setUser] = useState<CurrentUser | null>(null);
  useEffect(() => {
    void (async () => {
      const u = await getCurrentUser();
      if (!u) return router.push("/login/");
      setUser(u);
    })();
  }, [router]);
  if (!user) return <LoadingScreen />;
  return (
    <AppShell title="Library" userName={user.fullName || user.email} student={!canTeach(user)}>
      <LibraryApp email={user.email} />
    </AppShell>
  );
}
