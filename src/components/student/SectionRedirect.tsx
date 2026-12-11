"use client";

/** Old section addresses keep working: they open the same section inside the course workspace. */
import { Suspense, useEffect } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { LoadingScreen } from "@/components/LoadStatus";

function Go({ section }: { section: string }) {
  const router = useRouter();
  const id = useSearchParams().get("course") ?? "";
  useEffect(() => {
    router.replace(id ? `/student/course/?id=${id}&section=${section}` : "/student/");
  }, [router, id, section]);
  return <LoadingScreen />;
}

export function SectionRedirect({ section }: { section: string }) {
  return (
    <Suspense fallback={<LoadingScreen />}>
      <Go section={section} />
    </Suspense>
  );
}
