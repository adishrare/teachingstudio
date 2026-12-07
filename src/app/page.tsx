"use client";

import { useState } from "react";
import Link from "next/link";
import {
  Award,
  BarChart3,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  FileCheck2,
  QrCode,
  ShieldCheck,
  Sparkles,
  Users,
} from "lucide-react";
import { PublicHeader } from "@/components/PublicHeader";
import { PublicFooter } from "@/components/PublicFooter";
import { HOME_CONTENT } from "@/content/home";

const TINT_CLASSES: Record<string, string> = {
  sky: "bg-sky-tint text-ink dark:bg-dark-card dark:text-dark-text",
  sage: "bg-sage-tint text-ink dark:bg-dark-card dark:text-dark-text",
  lavender: "bg-lavender-tint text-ink dark:bg-dark-card dark:text-dark-text",
  peach: "bg-peach-tint text-ink dark:bg-dark-card dark:text-dark-text",
  butter: "bg-butter-tint text-ink dark:bg-dark-card dark:text-dark-text",
};

const ICON_CIRCLE_CLASSES: Record<string, string> = {
  sky: "bg-sky/40 text-ink",
  sage: "bg-sage/40 text-ink",
  lavender: "bg-lavender/50 text-ink",
  peach: "bg-peach/50 text-ink",
  butter: "bg-butter/60 text-ink",
};

const STRENGTH_ICONS = [QrCode, CheckCircle2, Sparkles, Users, FileCheck2, ShieldCheck];

export default function HomePage() {
  const [showMeaning, setShowMeaning] = useState(false);
  const [activeTab, setActiveTab] = useState<"teacher" | "student" | "institute">("teacher");
  const [tourIndex, setTourIndex] = useState(0);
  const [openFaq, setOpenFaq] = useState<number | null>(0);

  const tourSlides = [
    {
      title: "1. Course Dashboard & Academic Setup",
      caption: "Organise Academic Years, Semesters, Courses, Weekly Schedules and Student Rosters in one workspace.",
      tag: "Plan",
    },
    {
      title: "2. Shared Assessment Framework (CO × Bloom’s)",
      caption: "Every question is tagged to one CO and BL1–BL6, with automatic LOCQ/IOCQ/HOCQ band derivation and AICTE 40% cap checks.",
      tag: "Assess",
    },
    {
      title: "3. Live Continuous Assessment with Rotating QR",
      caption: "Projector-ready large-type view with rotating signed QR codes and instant response-time analytics.",
      tag: "Live",
    },
    {
      title: "4. Automatic CO, PO & PSO Attainment",
      caption: "Question-wise marks flow directly into NBA SAR attainment tables and NAAC 2.6.1 / 2.6.2 evidence.",
      tag: "Analyse",
    },
    {
      title: "5. Learner Profiles & Targeted Remedies",
      caption: "Identify FC, FW, CC, CW response profiles and assign CO-matched remedial practice sets.",
      tag: "Improve",
    },
  ];

  return (
    <div className="min-h-screen flex flex-col bg-mist text-ink dark:bg-dark-bg dark:text-dark-text">
      <PublicHeader />

      <main className="flex-1">
        {/* 1. Hero (LP-17 exact order) */}
        <section className="bg-white border-b border-ink/10 dark:bg-dark-bg dark:border-dark-card">
          <div className="mx-auto max-w-6xl px-4 py-12 sm:px-6 lg:py-16">
          <div className="grid items-center gap-10 lg:grid-cols-12">
            <div className="lg:col-span-7">
              {/* (a) Sanskrit shloka in Devanagari */}
              <div className="mb-4">
                <p
                  lang="sa"
                  className="font-devanagari text-lg leading-relaxed text-slate dark:text-sky sm:text-xl"
                >
                  {HOME_CONTENT.hero.shlokaLine1}
                  <br />
                  {HOME_CONTENT.hero.shlokaLine2}
                </p>
                <button
                  type="button"
                  onClick={() => setShowMeaning((v) => !v)}
                  className="mt-1 text-xs font-medium text-muted underline-offset-2 hover:underline dark:text-sky/80"
                >
                  {showMeaning ? "Hide meaning" : "Meaning"}
                </button>
                {showMeaning && (
                  <p className="mt-2 rounded-xl bg-mist p-3 text-xs leading-relaxed text-ink dark:bg-dark-card dark:text-dark-text">
                    {HOME_CONTENT.hero.shlokaMeaning}
                  </p>
                )}
              </div>

              {/* (b) Headline */}
              <h1 className="text-4xl font-black tracking-tight text-ink dark:text-dark-text sm:text-5xl">
                {HOME_CONTENT.hero.headline}
              </h1>

              {/* (c) Sub-line */}
              <p className="mt-2 text-2xl font-bold text-slate dark:text-sage sm:text-3xl">
                {HOME_CONTENT.hero.subline}
              </p>

              {/* (d) One-line description */}
              <p className="mt-4 max-w-2xl text-base leading-relaxed text-muted dark:text-dark-text/85">
                {HOME_CONTENT.hero.description}
              </p>

              {/* (e) Buttons */}
              <div className="mt-7 flex flex-wrap items-center gap-3">
                <Link
                  href="/login/"
                  className="rounded-xl bg-slate px-6 py-3 text-sm font-bold text-white shadow-xs transition hover:opacity-95"
                >
                  Log in with HITK account
                </Link>
                <a
                  href="#tour"
                  className="rounded-xl border border-mist bg-mist/60 px-5 py-3 text-sm font-bold text-ink transition hover:bg-mist dark:border-dark-card dark:bg-dark-card dark:text-dark-text"
                >
                  Take the tour
                </a>
              </div>
            </div>

            {/* Classroom SVG illustration in EC corporate palette */}
            <div className="lg:col-span-5">
              <div className="rounded-2xl border border-ink/10 bg-mist p-5 shadow-xs dark:border-dark-card dark:bg-dark-card">
                <svg
                  viewBox="0 0 400 280"
                  role="img"
                  aria-label="Illustration of an engineering classroom with a projected question, QR code, and students answering on phones"
                  className="w-full h-auto"
                >
                  <rect width="400" height="280" rx="16" fill="#FFFFFF" />
                  {/* Projector screen */}
                  <rect x="28" y="24" width="240" height="130" rx="10" fill="#F8FAFC" stroke="#0F172A" strokeWidth="2" />
                  <rect x="44" y="42" width="130" height="14" rx="4" fill="#0F172A" />
                  <rect x="44" y="66" width="110" height="10" rx="4" fill="#0E7490" />
                  <rect x="44" y="84" width="95" height="10" rx="4" fill="#059669" />
                  <rect x="44" y="102" width="118" height="10" rx="4" fill="#7C3AED" />
                  {/* QR block on screen */}
                  <rect x="192" y="42" width="60" height="60" rx="8" fill="#FFFFFF" stroke="#0E7490" strokeWidth="2" />
                  <rect x="202" y="52" width="16" height="16" rx="2" fill="#0F172A" />
                  <rect x="226" y="52" width="16" height="16" rx="2" fill="#0F172A" />
                  <rect x="202" y="76" width="16" height="16" rx="2" fill="#0F172A" />
                  <rect x="226" y="76" width="16" height="16" rx="2" fill="#059669" />
                  <rect x="192" y="112" width="60" height="24" rx="12" fill="#F0F9FF" />
                  <text x="222" y="128" textAnchor="middle" fontSize="11" fontWeight="bold" fill="#0E7490">00:25</text>

                  {/* Teacher figure */}
                  <circle cx="322" cy="72" r="20" fill="#D97706" opacity="0.85" />
                  <path d="M292 145c0-20 13-34 30-34s30 14 30 34" fill="#0F172A" />
                  <rect x="280" y="96" width="24" height="6" rx="3" fill="#0E7490" />

                  {/* Students with phones */}
                  <g>
                    <circle cx="80" cy="204" r="16" fill="#0284C7" opacity="0.85" />
                    <path d="M56 256c0-15 11-26 24-26s24 11 24 26" fill="#059669" />
                    <rect x="74" y="218" width="16" height="26" rx="3" fill="#0F172A" />
                    <rect x="77" y="222" width="10" height="16" rx="1" fill="#ECFDF5" />
                  </g>
                  <g>
                    <circle cx="170" cy="204" r="16" fill="#7C3AED" opacity="0.85" />
                    <path d="M146 256c0-15 11-26 24-26s24 11 24 26" fill="#0E7490" />
                    <rect x="164" y="218" width="16" height="26" rx="3" fill="#0F172A" />
                    <rect x="167" y="222" width="10" height="16" rx="1" fill="#F0F9FF" />
                  </g>
                  <g>
                    <circle cx="260" cy="204" r="16" fill="#D97706" opacity="0.85" />
                    <path d="M236 256c0-15 11-26 24-26s24 11 24 26" fill="#0284C7" />
                    <rect x="254" y="218" width="16" height="26" rx="3" fill="#0F172A" />
                    <rect x="257" y="222" width="10" height="16" rx="1" fill="#FFFBEB" />
                  </g>
                </svg>
              </div>
            </div>
          </div>
          </div>
        </section>

        {/* 2. Alignment Strip (LP-14: text badges only, no regulator logos) */}
        <section className="border-y border-mist bg-mist/50 py-5 dark:border-dark-card dark:bg-dark-card/40">
          <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-center gap-3 px-4 sm:px-6">
            {HOME_CONTENT.alignmentBadges.map((badge, idx) => (
              <span
                key={badge}
                className="inline-flex items-center gap-2 rounded-full bg-white px-4 py-1.5 text-xs font-bold text-ink shadow-2xs dark:bg-dark-card dark:text-dark-text"
              >
                <span className={`h-2.5 w-2.5 rounded-full ${idx % 2 === 0 ? "bg-sage" : "bg-sky"}`} />
                {badge}
              </span>
            ))}
          </div>
        </section>

        {/* 3. Strengths (6 cards) */}
        <section id="features" className="mx-auto max-w-6xl px-4 py-14 sm:px-6">
          <h2 className="text-2xl font-black text-ink dark:text-dark-text sm:text-3xl">
            Built for real classrooms at HITK
          </h2>
          <p className="mt-2 text-sm text-muted dark:text-dark-text/80">
            Every feature works together so teaching generates your accreditation evidence automatically.
          </p>

          <div className="mt-8 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {HOME_CONTENT.strengths.map((item, idx) => {
              const Icon = STRENGTH_ICONS[idx] ?? Sparkles;
              return (
                <div
                  key={item.title}
                  className={`rounded-xl p-6 transition hover:-translate-y-0.5 ${TINT_CLASSES[item.tint]}`}
                >
                  <div className={`mb-4 inline-flex h-10 w-10 items-center justify-center rounded-full ${ICON_CIRCLE_CLASSES[item.tint]}`}>
                    <Icon className="h-5 w-5" />
                  </div>
                  <h3 className="text-base font-bold">{item.title}</h3>
                  <p className="mt-2 text-sm leading-relaxed text-muted dark:text-dark-text/80">
                    {item.summary}
                  </p>
                </div>
              );
            })}
          </div>
        </section>

        {/* 4. How it works (5-step loop) */}
        <section className="bg-mist/50 py-14 dark:bg-dark-card/30">
          <div className="mx-auto max-w-6xl px-4 sm:px-6">
            <h2 className="text-2xl font-black text-ink dark:text-dark-text sm:text-3xl">
              How it works: Plan → Teach → Assess → Analyse → Improve
            </h2>
            <div className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
              {HOME_CONTENT.howItWorks.map((s) => (
                <div key={s.step} className="rounded-xl bg-white p-5 dark:bg-dark-card">
                  <p className="text-sm font-black text-slate dark:text-sage">{s.step}</p>
                  <p className="mt-2 text-xs leading-relaxed text-muted dark:text-dark-text/80">{s.text}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* 5 & 6. NEP 2020, NBA and NAAC Alignment */}
        <section id="alignment" className="mx-auto max-w-6xl px-4 py-14 sm:px-6">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div>
              <h2 className="text-2xl font-black text-ink dark:text-dark-text sm:text-3xl">
                Aligned with NEP 2020, NBA SAR &amp; NAAC
              </h2>
              <p className="mt-2 text-sm text-muted dark:text-dark-text/80">
                Supports outcome-based education and AICTE examination reforms without duplicate paperwork.
              </p>
            </div>
            <div className="inline-flex items-center gap-2 rounded-xl bg-sage-tint px-3.5 py-2 text-xs font-bold text-deep-sage">
              <BarChart3 className="h-4 w-4" />
              LOCQ ≤ 40% enforced automatically (AF-4)
            </div>
          </div>

          <div className="mt-6 overflow-x-auto rounded-xl border border-mist dark:border-dark-card">
            <table className="w-full text-left text-sm">
              <thead className="bg-mist text-xs uppercase text-muted dark:bg-dark-card dark:text-dark-text/80">
                <tr>
                  <th className="px-4 py-3 font-bold">Framework</th>
                  <th className="px-4 py-3 font-bold">What it asks for</th>
                  <th className="px-4 py-3 font-bold">How The Teaching Studio supports it</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-mist dark:divide-dark-card">
                {HOME_CONTENT.alignmentTable.map((row, idx) => (
                  <tr key={idx} className="bg-white dark:bg-dark-bg">
                    <td className="px-4 py-3 font-bold text-slate dark:text-sky whitespace-nowrap">
                      {row.framework}
                    </td>
                    <td className="px-4 py-3 text-muted dark:text-dark-text/80">{row.asksFor}</td>
                    <td className="px-4 py-3 text-ink dark:text-dark-text">{row.howSupported}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        {/* 7. Holistic development of students */}
        <section id="students" className="bg-sky-tint/40 py-14 dark:bg-dark-card/30">
          <div className="mx-auto max-w-6xl px-4 sm:px-6">
            <h2 className="text-2xl font-black text-ink dark:text-dark-text sm:text-3xl">
              Holistic development of students
            </h2>
            <p className="mt-2 text-sm text-muted dark:text-dark-text/80">
              Regular feedback, higher-order thinking skills and targeted help when falling behind.
            </p>

            <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {HOME_CONTENT.holisticStudents.map((item) => (
                <div key={item.area} className="rounded-xl bg-white p-5 dark:bg-dark-card">
                  <div className="flex items-center gap-2 text-sm font-bold text-slate dark:text-sky">
                    <Award className="h-4 w-4 text-sage" />
                    {item.area}
                  </div>
                  <p className="mt-2 text-xs text-muted dark:text-dark-text/80">{item.help}</p>
                  <p className="mt-2 rounded-lg bg-mist px-3 py-2 text-xs font-medium text-ink dark:bg-dark-bg dark:text-dark-text">
                    Student sees: {item.gain}
                  </p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* 8. For teachers, students and institutes */}
        <section className="mx-auto max-w-6xl px-4 py-14 sm:px-6">
          <h2 className="text-2xl font-black text-ink dark:text-dark-text sm:text-3xl">
            Designed for every role at HITK
          </h2>

          <div className="mt-6 flex flex-wrap gap-2">
            {(["teacher", "student", "institute"] as const).map((key) => (
              <button
                key={key}
                type="button"
                onClick={() => setActiveTab(key)}
                className={`rounded-xl px-4 py-2 text-sm font-bold transition ${
                  activeTab === key
                    ? "bg-slate text-white"
                    : "bg-mist text-ink hover:bg-sky-tint dark:bg-dark-card dark:text-dark-text"
                }`}
              >
                {HOME_CONTENT.roleTabs[key].label}
              </button>
            ))}
          </div>

          <div className="mt-5 rounded-xl bg-mist/70 p-6 dark:bg-dark-card">
            <ul className="space-y-3">
              {HOME_CONTENT.roleTabs[activeTab].benefits.map((b) => (
                <li key={b} className="flex items-start gap-3 text-sm">
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-deep-sage" />
                  <span>{b}</span>
                </li>
              ))}
            </ul>
          </div>
        </section>

        {/* 9. Product tour */}
        <section id="tour" className="bg-mist/50 py-14 dark:bg-dark-card/30">
          <div className="mx-auto max-w-6xl px-4 sm:px-6">
            <h2 className="text-2xl font-black text-ink dark:text-dark-text sm:text-3xl">
              Product tour
            </h2>
            <div className="mt-6 rounded-2xl bg-white p-6 dark:bg-dark-card">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <span className="rounded-full bg-sage-tint px-3 py-1 text-xs font-bold text-deep-sage">
                  {tourSlides[tourIndex]?.tag}
                </span>
                <div className="flex gap-2">
                  {tourSlides.map((_, idx) => (
                    <button
                      key={idx}
                      type="button"
                      onClick={() => setTourIndex(idx)}
                      aria-label={`Tour slide ${idx + 1}`}
                      className={`h-2.5 w-7 rounded-full transition ${
                        idx === tourIndex ? "bg-slate" : "bg-mist dark:bg-dark-bg"
                      }`}
                    />
                  ))}
                </div>
              </div>
              <h3 className="mt-4 text-lg font-bold">{tourSlides[tourIndex]?.title}</h3>
              <p className="mt-2 text-sm text-muted dark:text-dark-text/80">{tourSlides[tourIndex]?.caption}</p>
            </div>
          </div>
        </section>

        {/* 11. FAQ */}
        <section id="faq" className="mx-auto max-w-4xl px-4 py-14 sm:px-6">
          <h2 className="text-2xl font-black text-ink dark:text-dark-text sm:text-3xl">
            Frequently asked questions
          </h2>
          <div className="mt-6 space-y-3">
            {HOME_CONTENT.faqs.map((item, idx) => (
              <div key={item.q} className="rounded-xl border border-mist bg-white dark:border-dark-card dark:bg-dark-card">
                <button
                  type="button"
                  onClick={() => setOpenFaq(openFaq === idx ? null : idx)}
                  className="flex w-full items-center justify-between px-5 py-4 text-left text-sm font-bold"
                >
                  <span>{item.q}</span>
                  <ChevronDown
                    className={`h-4 w-4 shrink-0 transition-transform ${openFaq === idx ? "rotate-180" : ""}`}
                  />
                </button>
                {openFaq === idx && (
                  <p className="border-t border-mist px-5 py-3 text-sm text-muted dark:border-dark-bg dark:text-dark-text/80">
                    {item.a}
                  </p>
                )}
              </div>
            ))}
          </div>
        </section>

        {/* 12. Closing CTA */}
        <section className="bg-sage-tint/60 py-12 dark:bg-dark-card">
          <div className="mx-auto flex max-w-6xl flex-col items-start justify-between gap-6 px-4 sm:flex-row sm:items-center sm:px-6">
            <div>
              <h2 className="text-2xl font-black text-ink dark:text-dark-text">
                Ready to start your semester at HITK?
              </h2>
              <p className="mt-1 text-sm text-muted dark:text-dark-text/80">
                Sign in with your HITK account or read the quick-start guide.
              </p>
            </div>
            <div className="flex flex-wrap gap-3">
              <Link
                href="/login/"
                className="rounded-xl bg-slate px-5 py-3 text-sm font-bold text-white"
              >
                Log in with your HITK account
              </Link>
              <Link
                href="/help/"
                className="inline-flex items-center gap-2 rounded-xl bg-white px-5 py-3 text-sm font-bold text-ink dark:bg-dark-bg dark:text-dark-text"
              >
                <BookOpen className="h-4 w-4" />
                Read the user guide
              </Link>
            </div>
          </div>
        </section>
      </main>

      <PublicFooter />
    </div>
  );
}
