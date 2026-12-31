"use client";

/** Library reader page: /library/read/?id=<item>. */
import { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { AppShell } from "@/components/AppShell";
import { LoadingScreen } from "@/components/LoadStatus";
import { Reader } from "@/components/library/Reader";
import { getLibraryStore, type LibraryItem } from "@/lib/library";
import { libraryFileBlob } from "@/lib/library-files";
import { canTeach, getCurrentUser, type CurrentUser } from "@/lib/workspace";

function Inner() {
  const router = useRouter();
  const id = useSearchParams().get("id") ?? "";
  const [user, setUser] = useState<CurrentUser | null>(null);
  const [item, setItem] = useState<LibraryItem | null>(null);
  const [blob, setBlob] = useState<Blob | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    void (async () => {
      const u = await getCurrentUser();
      if (!u) return router.push("/login/");
      setUser(u);
      try {
        const found = (await getLibraryStore().list()).find((i) => i.id === id);
        if (!found) return setError("This book is not in your library.");
        setItem(found);
        setBlob(await libraryFileBlob(found.filePath));
      } catch (e) {
        setError(e instanceof Error ? e.message : "Could not open this book.");
      }
    })();
  }, [id, router]);
  if (!user) return <LoadingScreen />;
  return (
    <AppShell title="Library" userName={user.fullName || user.email} student={!canTeach(user)}>
      {error ? <p role="alert" className="rounded-xl bg-rose/10 p-4 text-sm font-semibold text-rose">{error} <Link href="/library/" className="underline">Back to the library</Link></p>
        : item && blob ? <Reader item={item} blob={blob} /> : <p role="status" className="p-6 text-sm text-muted">Opening your book…</p>}
    </AppShell>
  );
}

export default function ReadPage() {
  return <Suspense fallback={<LoadingScreen />}><Inner /></Suspense>;
}
