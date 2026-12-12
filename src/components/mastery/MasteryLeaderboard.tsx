"use client";

/** Student dashboard: my rank, everyone's completion bars, and the badges. */
import { useEffect, useState } from "react";
import { Award, Gem, Medal, Star, Trophy } from "lucide-react";
import { BADGE_INFO, masteryLeaderboard, type BoardRow, type Leaderboard } from "@/lib/mastery";

function Badges({ row }: { row: Pick<BoardRow, "gold" | "diamond" | "mastery"> }) {
  return (
    <span className="inline-flex items-center gap-1">
      {row.gold > 0 && (
        <span title={`${BADGE_INFO.gold.label}: ${BADGE_INFO.gold.note}`} className="inline-flex items-center text-amber-600">
          <Medal className="h-4 w-4" aria-label="Gold badge" />
          {row.gold > 1 && <span className="text-[10px] font-bold">×{row.gold}</span>}
        </span>
      )}
      {row.diamond > 0 && (
        <span title={`${BADGE_INFO.diamond.label}: ${BADGE_INFO.diamond.note}`} className="inline-flex items-center text-sky-600">
          <Gem className="h-4 w-4" aria-label="Diamond badge" />
          {row.diamond > 1 && <span className="text-[10px] font-bold">×{row.diamond}</span>}
        </span>
      )}
      {row.mastery > 0 && (
        <span title={`${BADGE_INFO.mastery.label}: ${BADGE_INFO.mastery.note}`} className="inline-flex items-center text-clay">
          <Award className="h-4 w-4" aria-label="Mastery badge" />
          {row.mastery > 1 && <span className="text-[10px] font-bold">×{row.mastery}</span>}
        </span>
      )}
    </span>
  );
}

/** Awards from guest collaborators, beside the student's name: a star and the title, with who gave it on hover. */
function GuestAwards({ row, compact }: { row: BoardRow; compact: boolean }) {
  const list = row.awards ?? [];
  if (list.length === 0) return null;
  const tip = list.map((a) => `${a.title}: ${a.by}${a.org ? `, ${a.org}` : ""}`).join("\n");
  return (
    <span title={tip} className="inline-flex shrink-0 items-center gap-1 rounded-full bg-sand/60 px-1.5 py-0.5 text-[11px] font-semibold text-clay">
      <Star className="h-3 w-3" aria-hidden />
      <span className="sr-only">Awards: {tip}</span>
      {compact || list.length > 1 ? list.length : <span className="max-w-[7rem] truncate">{list[0]!.title}</span>}
    </span>
  );
}

export function MasteryLeaderboard({ courseId, courseCode, compact = false }: { courseId: string; courseCode: string; compact?: boolean }) {
  const [board, setBoard] = useState<Leaderboard | null>(null);
  const [all, setAll] = useState(false);

  useEffect(() => {
    void masteryLeaderboard(courseId).then(setBoard).catch(() => setBoard(null));
  }, [courseId]);

  if (!board || (board.totalSets === 0 && !board.rows.some((r) => (r.awards ?? []).length > 0))) return null;
  const me = board.rows.find((r) => r.me);
  const shown = all ? board.rows : board.rows.filter((r, i) => i < 5 || r.me);
  const ranked = board.rows.filter((r) => r.rank !== null).length;
  const days = board.leaderSince ? Math.floor((Date.now() - new Date(board.leaderSince).getTime()) / 86400000) : 0;

  return (
    <section aria-label={`Mastery ranking for ${courseCode}`} data-compact={compact ? "true" : undefined} className={`rounded-2xl border border-line bg-white dark:bg-dark-card ${compact ? "p-4" : "p-5"}`}>
      <div className="flex flex-wrap items-center gap-3">
        <Trophy className="h-5 w-5 text-clay" aria-hidden />
        <h2 className="text-base font-bold">{compact ? "Leaderboard" : "Mastery ranking"} · {courseCode}</h2>
        {me && (
          <p className={`text-sm ${compact ? "w-full" : "ml-auto"}`}>
            {me.rank ? (
              <>
                You are <strong>#{me.rank}</strong> of {ranked} · {me.points} points
              </>
            ) : (
              <span className="text-muted">Answer a Mastery check question to get on the board.</span>
            )}
          </p>
        )}
      </div>
      {board.leaderSince && days >= 1 && <p className="mt-1 text-xs text-muted">The student in first place has held it for {days} {days === 1 ? "day" : "days"}. A week earns a gold badge, two weeks a diamond, a month a mastery badge.</p>}
      <ol className="mt-4 space-y-2">
        {shown.map((r, i) => (
          <li key={`${r.label}-${i}`} className={`flex items-center ${compact ? "gap-2" : "gap-3"} rounded-lg px-2 py-1.5 ${r.me ? "bg-sand/40 ring-1 ring-clay/40" : ""}`}>
            <span className="w-7 shrink-0 text-right text-sm font-bold tabular-nums">{r.rank ?? "–"}</span>
            <span className={`${compact ? "w-24" : "w-32"} shrink-0 truncate text-sm font-medium`}>
              {r.label}
              {r.me && <span className="ml-1 text-xs text-clay"> (you)</span>}
            </span>
            <GuestAwards row={r} compact={compact} />
            <div className="h-2.5 min-w-0 flex-1 overflow-hidden rounded-full bg-mist" role="progressbar" aria-valuenow={r.progress} aria-valuemin={0} aria-valuemax={100} aria-label={`${r.label} completion`}>
              <div className="h-full rounded-full bg-slate" style={{ width: `${r.progress}%` }} />
            </div>
            {!compact && <span className="w-10 shrink-0 text-right text-xs tabular-nums text-muted">{r.progress}%</span>}
            <span className={`${compact ? "w-12" : "w-14"} shrink-0 text-right text-xs font-semibold tabular-nums`}>{r.points} pts</span>
            {!compact && <Badges row={r} />}
          </li>
        ))}
      </ol>
      {board.rows.length > shown.length && (
        <button type="button" onClick={() => setAll(true)} className="mt-3 text-xs font-bold text-slate underline dark:text-sky">
          Show all {board.rows.length}
        </button>
      )}
      {board.myBadges.length > 0 && (
        <ul className="mt-4 space-y-1 border-t border-line pt-3 text-sm">
          {board.myBadges.map((b, i) => (
            <li key={i}>
              <strong>{BADGE_INFO[b.kind].label} badge</strong> · {BADGE_INFO[b.kind].note}
              {b.kind === "mastery" && b.topics.length > 0 && <span className="text-muted"> · {b.topics.join(", ")}</span>}
            </li>
          ))}
        </ul>
      )}
      <details className="mt-4 text-xs text-muted">
        <summary className="cursor-pointer font-semibold">How points work</summary>
        <p className="mt-2">
          No marks are given. For each finished check: 10 points per right answer; for a pass, 100 for the first round, 60 for the second, 40 for the third and 20 after that; up to 100 more for working fast; 50 more if you finish within a day of release (25 within three days).
          Ending a check early keeps only the points for right answers. Ties go to the less working time.
        </p>
      </details>
    </section>
  );
}
