"use client";

import { useState } from "react";
import { KIND_LABEL, type LibraryKind } from "@/lib/library";

const hueOf = (s: string) => {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) % 360;
  return h;
};

/** The cover picture, or a coloured cover made from the title when there is none (or it will not load). */
export function Cover({ title, coverUrl, kind, className = "" }: { title: string; coverUrl?: string; kind: LibraryKind; className?: string }) {
  const [broken, setBroken] = useState(false);
  if (coverUrl && !broken) {
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={coverUrl} alt={`Cover of ${title}`} loading="lazy" referrerPolicy="no-referrer" onError={() => setBroken(true)} className={`aspect-[2/3] w-full rounded-lg bg-mist object-cover shadow-sm ${className}`} />;
  }
  const h = hueOf(title);
  return (
    <div role="img" aria-label={`Cover of ${title} (made from the title)`} className={`flex aspect-[2/3] w-full flex-col justify-between overflow-hidden rounded-lg p-2 text-white shadow-sm ${className}`}
      style={{ background: `linear-gradient(150deg,hsl(${h} 65% 42%),hsl(${(h + 50) % 360} 70% 30%))` }}>
      <span className="text-[10px] font-black uppercase tracking-wide opacity-80">{KIND_LABEL[kind]}</span>
      <span className="line-clamp-5 text-xs font-black leading-tight">{title}</span>
    </div>
  );
}
