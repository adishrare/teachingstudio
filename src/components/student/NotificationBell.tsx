"use client";

/** The student's bell: new work, results and Mastery checks since they last looked. */
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Bell } from "lucide-react";
import { markNotificationsSeen, myNotifications, type Notice } from "@/lib/student-data";

export function NotificationBell() {
  const [items, setItems] = useState<Notice[]>([]);
  const [unread, setUnread] = useState(0);
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    void myNotifications().then((n) => {
      setItems(n.items.slice(0, 12));
      setUnread(n.unread);
    });
  }, []);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", esc);
    };
  }, [open]);

  function toggle() {
    const next = !open;
    setOpen(next);
    if (next && unread > 0) {
      void markNotificationsSeen();
      // Keep the dots in the list for this visit; clear the count.
      setTimeout(() => setUnread(0), 0);
    }
  }

  return (
    <div ref={box} className="relative">
      <button type="button" onClick={toggle} aria-label={unread > 0 ? `Notifications, ${unread} new` : "Notifications"} aria-expanded={open} className="relative rounded-lg p-2 text-muted hover:bg-mist hover:text-ink dark:text-dark-text dark:hover:bg-dark-bg">
        <Bell className="h-4 w-4" />
        {unread > 0 && <span className="absolute right-0.5 top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-clay px-1 text-[10px] font-bold text-white">{unread > 9 ? "9+" : unread}</span>}
      </button>
      {open && (
        <div role="dialog" aria-label="Notifications" className="absolute right-0 z-50 mt-2 w-80 max-w-[90vw] rounded-2xl border border-line bg-white p-2 shadow-lg dark:bg-dark-card">
          {items.length === 0 ? (
            <p className="px-3 py-6 text-center text-sm text-muted">Nothing new. Notices about new work and results appear here.</p>
          ) : (
            <ul className="max-h-96 overflow-auto">
              {items.map((n, i) => (
                <li key={i}>
                  <Link href={`/student/course/?id=${n.courseId}&section=${n.section}`} onClick={() => setOpen(false)} className="block rounded-xl px-3 py-2 hover:bg-sand/30">
                    <span className="block text-sm font-bold">{n.title}</span>
                    <span className="block text-xs text-muted">
                      {n.code} · {new Date(n.at).toLocaleDateString()}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
