"use client";

import { useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { myCourses, type StudentCourse } from "@/lib/student-data";
import { canTeach, getCurrentUser, type CurrentUser } from "@/lib/workspace";

/** The signed-in student and the course named by `?course=`. Sends others where they belong. */
export function useStudentCourse(): {
  user: CurrentUser | null;
  courseId: string;
  course: StudentCourse | undefined;
  courses: StudentCourse[];
  ready: boolean;
} {
  const router = useRouter();
  const sp = useSearchParams();
  const courseId = sp.get("id") ?? sp.get("course") ?? "";
  const [user, setUser] = useState<CurrentUser | null>(null);
  const [courses, setCourses] = useState<StudentCourse[]>([]);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    void (async () => {
      const u = await getCurrentUser();
      if (!u) return router.push("/login/");
      if (canTeach(u)) return router.push(courseId ? `/course/?id=${courseId}` : "/dashboard/");
      setUser(u);
      setCourses(await myCourses().catch(() => []));
      setReady(true);
    })();
  }, [router, courseId]);

  return { user, courseId, courses, course: courses.find((c) => c.id === courseId), ready };
}
