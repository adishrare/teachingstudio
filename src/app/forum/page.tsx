"use client";

/** The faculty forum (3.22, FD-3): faculty and admins; students never. */
import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { ForumView } from "@/components/ForumView";
import { LoadingScreen } from "@/components/LoadStatus";
import { forumBackend } from "@/lib/forum-backend";
import { canTeach, getCurrentUser, type CurrentUser } from "@/lib/workspace";

export default function FacultyForumPage() {
  const router = useRouter();
  const [user, setUser] = useState<CurrentUser | null>(null);
  useEffect(() => {
    void getCurrentUser().then((u) => {
      if (!u) return router.push("/login/");
      if (!canTeach(u)) return router.push("/student/");
      setUser(u);
    });
  }, [router]);
  if (!user) return <LoadingScreen />;
  return (
    <AppShell title="Faculty forum" userName={user.fullName || user.email}>
      <div className="mx-auto max-w-3xl space-y-6">
        <Link href="/dashboard/" className="inline-flex items-center gap-1.5 text-xs font-bold text-slate hover:underline dark:text-sky">
          <ArrowLeft className="h-3.5 w-3.5" /> Academic workspace
        </Link>
        <ForumView ctx={{ channel: "FACULTY" }} title="Faculty forum" backend={forumBackend()} />
      </div>
    </AppShell>
  );
}
