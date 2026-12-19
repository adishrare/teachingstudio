"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { PublicHeader } from "@/components/PublicHeader";
import { PublicFooter } from "@/components/PublicFooter";
import { BrandLockup } from "@/components/BrandMark";
import { StrengthsHub } from "@/components/StrengthsHub";
import { HOME_CONTENT } from "@/content/home";
import { authErrorQuery } from "@/lib/auth-errors";
import { BookOpenCheck, FlaskConical, Lightbulb, MessagesSquare, ShieldCheck, Sparkles, type LucideIcon } from "lucide-react";

const HIGHLIGHT_ICONS: Record<string, LucideIcon> = { learning: Sparkles, assessment: BookOpenCheck, apps: FlaskConical, privacy: ShieldCheck, forum: MessagesSquare, creative: Lightbulb };

/** The one visual: what a live assessment looks like on the classroom screen. */
function LiveAssessmentScreen() {
  const options = [
    { key: "A", text: "Inside a circle of radius r", share: 9 },
    { key: "B", text: "Outside a circle of radius r", share: 71, correct: true },
    { key: "C", text: "A ring between two circles", share: 14 },
    { key: "D", text: "The whole z-plane", share: 6 },
  ];
  return (
    <figure
      aria-label="A live assessment on the classroom screen: a question tagged CO2 and Bloom's level 3, its QR code, and students' answers arriving"
      className="rounded-[28px] bg-cocoa p-3 shadow-[0_30px_60px_-30px_rgba(114,62,49,0.55)]"
    >
      <div className="rounded-[20px] bg-linen p-6 text-cocoa sm:p-7">
        <div className="flex items-center justify-between text-xs font-semibold">
          <span>EC501, question 3 of 5</span>
          <span className="rounded-full bg-sand px-3 py-1 tabular-nums">00:18</span>
        </div>

        <div className="mt-5 flex gap-5">
          <p className="flex-1 font-heading text-lg font-bold leading-snug sm:text-xl">
            The ROC of a right-sided sequence lies…
          </p>
          <div aria-hidden="true" className="grid h-20 w-20 shrink-0 grid-cols-5 gap-[3px] rounded-lg border border-stone bg-linen p-2">
            {"1110110101011101010111011".split("").map((c, i) => (
              <span key={i} className={c === "1" ? "rounded-[1px] bg-cocoa" : ""} />
            ))}
          </div>
        </div>

        <div className="mt-2 flex gap-2 text-[11px] font-semibold">
          <span className="rounded-md bg-stone px-2 py-0.5">CO2</span>
          <span className="rounded-md bg-stone px-2 py-0.5">Bloom’s level 3, Apply</span>
        </div>

        <ul className="mt-5 space-y-2">
          {options.map((o) => (
            <li key={o.key} className="relative overflow-hidden rounded-xl border border-stone bg-linen">
              <span
                aria-hidden="true"
                className={`absolute inset-y-0 left-0 ${o.correct ? "bg-sand" : "bg-stone/70"}`}
                style={{ width: `${o.share}%` }}
              />
              <span className="relative flex items-center justify-between gap-3 px-3 py-2 text-sm">
                <span>
                  <b className="mr-2">{o.key}</b>
                  {o.text}
                </span>
                <span className="tabular-nums font-semibold">{o.share}%</span>
              </span>
            </li>
          ))}
        </ul>

        <p className="mt-4 text-xs font-semibold text-cocoa/80">58 of 62 students have answered, median time 11 seconds</p>
      </div>
    </figure>
  );
}

export default function HomePage() {
  const [showMeaning, setShowMeaning] = useState(false);
  const router = useRouter();

  // If Supabase falls back to the site's home page after a failed sign-in, pass the reason on.
  useEffect(() => {
    const q = authErrorQuery(window.location.href);
    if (q) router.replace(`/login/${q}`);
  }, [router]);
  const { hero, nep, hub, strengths, highlights, flow, alignment, closing } = HOME_CONTENT;

  return (
    <div className="flex min-h-screen flex-col bg-linen text-cocoa dark:bg-dark-bg dark:text-dark-text">
      <PublicHeader />

      <main className="flex-1">
        {/* Hero */}
        <section className="mx-auto grid max-w-6xl items-center gap-14 px-5 pb-20 pt-14 sm:px-8 lg:grid-cols-[1.05fr_1fr] lg:pb-28 lg:pt-20">
          <div>
            <div lang="sa" className="font-devanagari text-[17px] leading-8 text-muted dark:text-sand">
              <p>{hero.shlokaLine1}</p>
              <p>{hero.shlokaLine2}</p>
            </div>
            <button
              type="button"
              aria-expanded={showMeaning}
              onClick={() => setShowMeaning((v) => !v)}
              className="mt-1 text-xs font-medium text-muted underline decoration-stone underline-offset-4 hover:decoration-clay dark:text-stone"
            >
              {showMeaning ? "Hide meaning" : "Meaning"}
            </button>
            {showMeaning && <p className="mt-2 max-w-md text-sm leading-6 text-muted dark:text-stone">{hero.shlokaMeaning}</p>}

            <BrandLockup size="lg" className="mt-9" />
            <h1 className="mt-8 font-heading text-[34px] font-extrabold leading-[1.08] tracking-[-0.025em] sm:text-[44px]">
              {hero.headline}
            </h1>
            <p className="mt-3 font-heading text-xl font-semibold tracking-[-0.01em] text-clay dark:text-sand sm:text-2xl">{hero.subline}</p>
            <p className="mt-6 max-w-[46ch] text-[17px] leading-7 text-muted dark:text-stone">{hero.description}</p>

            <div className="mt-9 flex flex-wrap items-center gap-5">
              <Link
                href="/login/"
                className="rounded-full bg-cocoa px-7 py-3.5 text-sm font-semibold text-linen transition-colors hover:opacity-90 dark:bg-sand dark:text-cocoa"
              >
                Log in with your institute account
              </Link>
              <a href="#strengths" className="text-sm font-semibold underline decoration-sand decoration-2 underline-offset-[6px]">
                See what it does
              </a>
            </div>
          </div>

          <LiveAssessmentScreen />
        </section>

        {/* NEP 2020, Part II, 10.4: the policy this product answers */}
        <section aria-labelledby="nep-heading" className="bg-sand/35 dark:bg-dark-card">
          <figure className="mx-auto grid max-w-6xl gap-10 px-5 py-16 sm:px-8 lg:grid-cols-[1.45fr_1fr] lg:items-end lg:py-20">
            <div>
              <h2 id="nep-heading" className="text-sm font-semibold text-clay dark:text-sand">
                {nep.source} · {nep.reference}
              </h2>
              <blockquote cite={nep.sourceUrl} className="relative mt-5">
                <span aria-hidden="true" className="absolute -left-1 -top-9 font-heading text-[96px] leading-none text-clay/40 dark:text-sand/40 sm:-left-8 sm:-top-8">
                  “
                </span>
                <p className="relative font-heading text-[26px] font-bold leading-[1.25] tracking-[-0.015em] sm:text-[34px] lg:text-[40px]">
                  {nep.quote}
                  <span aria-hidden="true" className="relative top-[0.42em] ml-1 inline-block font-heading text-[2.4em] leading-[0] text-clay/40 dark:text-sand/40">
                    ”
                  </span>
                </p>
              </blockquote>
              <figcaption className="mt-5 text-sm text-muted dark:text-stone">
                Ministry of Education, Government of India.{" "}
                <a href={nep.sourceUrl} target="_blank" rel="noopener noreferrer" className="font-semibold underline decoration-clay/50 underline-offset-4 hover:decoration-clay">
                  Read the policy (PDF)
                </a>
              </figcaption>
            </div>
            <div className="border-l-2 border-cocoa pl-6 dark:border-sand">
              <p className="text-[17px] leading-7">{nep.point}</p>
              <a href="#accreditation" className="mt-4 inline-block text-sm font-semibold underline decoration-sand decoration-2 underline-offset-[6px]">
                How it fits NEP, NBA and NAAC
              </a>
            </div>
          </figure>
        </section>

        {/* The six strengths on the left, what changes in the semester on the right: the whole offer at a glance */}
        <section id="strengths" aria-labelledby="highlights-heading" className="border-t border-stone dark:border-dark-card">
          <div className="mx-auto grid max-w-6xl gap-14 px-5 py-20 sm:px-8 lg:grid-cols-[1.15fr_0.85fr] lg:gap-12 lg:py-24">
            <div>
              <h2 id="highlights-heading" className="max-w-xl font-heading text-3xl font-bold leading-tight tracking-[-0.02em] sm:text-4xl">
                Six things Wingfold Edu does for your college
              </h2>
              <ul className="mt-10 grid gap-4 sm:grid-cols-2" data-testid="home-highlights">
                {highlights.map((h) => {
                  const Icon = HIGHLIGHT_ICONS[h.key] ?? Sparkles;
                  const special = h.key === "apps" || h.key === "creative";
                  return (
                    <li key={h.key} data-testid={`highlight-${h.key}`} data-special={special ? "yes" : undefined}
                      className={`rounded-3xl border p-5 ${special ? "border-clay/50 bg-sand/45 dark:border-sand/40 dark:bg-sand/10" : "border-sand bg-linen dark:border-dark-card dark:bg-dark-card"}`}>
                      <div className="flex items-start justify-between gap-3">
                        <span className="flex h-11 w-11 items-center justify-center rounded-2xl bg-cocoa text-linen dark:bg-sand dark:text-cocoa"><Icon aria-hidden className="h-5 w-5" /></span>
                        {h.isNew && <span className="rounded-full bg-clay px-3 py-1 text-xs font-bold text-linen">New</span>}
                      </div>
                      <h3 className="mt-4 font-heading text-lg font-bold tracking-[-0.01em]">{h.title}</h3>
                      <p className="mt-1.5 text-[14.5px] leading-6 text-muted dark:text-stone">{h.text}</p>
                    </li>
                  );
                })}
              </ul>
            </div>
            <div id="strengths-hub" className="lg:border-l lg:border-stone lg:pl-12 dark:lg:border-dark-card">
              <h2 className="font-heading text-3xl font-bold leading-tight tracking-[-0.02em] sm:text-4xl">What changes in your semester</h2>
              <div className="mt-10">
                <StrengthsHub hub={hub} strengths={strengths} compact />
              </div>
            </div>
          </div>
        </section>

        {/* Semester flow — a real sequence */}
        <section className="bg-stone/45 dark:bg-dark-card/60">
          <div className="mx-auto max-w-6xl px-5 py-20 sm:px-8 lg:py-24">
            <h2 className="font-heading text-3xl font-bold tracking-[-0.02em] sm:text-4xl">One loop, start to finish</h2>
            <ol className="mt-12 grid gap-8 sm:grid-cols-2 lg:grid-cols-5 lg:gap-6">
              {flow.map((f, i) => (
                <li key={f.step} className="relative">
                  <span className="font-heading text-sm font-bold tabular-nums text-clay dark:text-sand">{i + 1}</span>
                  <div className="mt-2 h-[2px] w-full bg-cocoa/15 dark:bg-linen/15">
                    <div className="h-full bg-cocoa dark:bg-sand" style={{ width: `${(i + 1) * 20}%` }} />
                  </div>
                  <p className="mt-4 font-heading text-lg font-bold">{f.step}</p>
                  <p className="mt-1 text-sm leading-6 text-muted dark:text-stone">{f.text}</p>
                </li>
              ))}
            </ol>
          </div>
        </section>

        {/* Accreditation fit */}
        <section id="accreditation">
          <div className="mx-auto max-w-6xl px-5 py-20 sm:px-8 lg:py-24">
            <div className="grid gap-12 lg:grid-cols-[0.8fr_1.2fr]">
              <h2 className="font-heading text-3xl font-bold leading-tight tracking-[-0.02em] sm:text-4xl">
                Evidence for NEP, NBA and NAAC, from the same records
              </h2>
              <dl className="divide-y divide-stone border-y border-stone dark:divide-dark-card dark:border-dark-card">
                {alignment.map((a) => (
                  <div key={a.name} className="grid grid-cols-[7rem_1fr] gap-6 py-5">
                    <dt className="font-heading text-lg font-bold">{a.name}</dt>
                    <dd className="text-[15px] leading-7 text-muted dark:text-stone">{a.text}</dd>
                  </div>
                ))}
              </dl>
            </div>
            <p className="mt-6 text-xs text-muted dark:text-stone">
              Aligned with these frameworks; not approved or certified by any regulator.
            </p>
          </div>
        </section>

        {/* Closing */}
        <section className="bg-cocoa text-linen">
          <div className="mx-auto flex max-w-6xl flex-col items-start justify-between gap-8 px-5 py-16 sm:px-8 md:flex-row md:items-center">
            <p className="max-w-xl font-heading text-3xl font-bold leading-tight tracking-[-0.02em]">{closing.title}</p>
            <Link
              href="/login/"
              className="shrink-0 rounded-full bg-sand px-7 py-3.5 text-sm font-semibold text-cocoa transition-colors hover:bg-linen"
            >
              {closing.action}
            </Link>
          </div>
        </section>
      </main>

      <PublicFooter />
    </div>
  );
}
