# Wingfold Edu: implementation pipeline

Prepared 16 December 2026 from the DPR (`The_Teaching_Studio_HITK_Pilot_Requirements.md`), the "EduLoom: what is left to do" PDF of 13 December, and a check of the code on `main` (up to PR #108).

## 1. Where things stand today

The PDF is three days old and is out of date in places. Changes since 13 December:

| Item | PDF said | Now |
| --- | --- | --- |
| Question paper generator (QP-1 to QP-6) | Not started | Built (PR #105): format from a sample paper, whole or partial syllabus, CO and Bloom tagged questions, Word and PDF export. **Left:** QP-3 "avoid the last n papers", QP-6 "use a paper directly as a tagged test". |
| Copying check in assignments (SIM-1, 3, 4) | Not started | Built (PR #100, `similarity.ts`). **Left:** SIM-2 (scanned answers), which waits for SK-6. |
| Class average curve, zones, support notes, help requests (DA-12 to DA-19, partly) | Simplified | Built in simplified form (PRs #103, #104). The percentile and credit-weighted department lists are still to do. |
| AI routing, credits, tiers, Promoted users, free-AI capacity | Not in the PDF | Built (PRs #106 to #108). Needs your jobs (migrations, deploys, secrets) before it is live. |
| Lab syllabus and lab lesson plan, FDPs, collaborations, department admin console, teacher signup | Partly listed | Built (migrations 034 to 047). |

Everything else in the PDF is confirmed as not built. I found no code for: Ask my course, parent reports, shared question banks, NBA course file, daily planner, scan and mark, self-appraisal, student data download, phone change request, push, passkeys, year-end rollover, Excel import, surveys, gap analysis, the Programme Articulation Matrix, institute dashboards, attention cases or the remedial inbox.

## 2. Rules every stage follows

These come from DPR 5.11.11 and from how this project has been built so far.

1. Every new table ships with its row-level security policies and its access tests (SEC-19) in the same pull request.
2. Every pull request has: a numbered migration, server-side validation, unit tests, database tests, an end-to-end test where there is a screen, and a short security checklist (which SEC items it touched and how each was met).
3. CI must be green before merging. I merge once it is, under your standing permission.
4. Student-written content goes to Groq only (AI-4). Gemini sees teaching material only (AI-6). No names, roll numbers or emails reach any AI (AI-3).
5. No new package or external service without asking you first (5.11.11 rule 7). Likely asks are marked "package?" below.
6. New AI features are registered as metered operations in Wingfold Control (a task, its credits, a route per tier), so the commercial edition can charge for them. The HITK pilot keeps using the free AIs only (ZC-4).
7. After each stage I give you one list of jobs only you can do (SQL migrations, function deploys, secrets). It is kept in record mode until you say "release record".

## 3. The stages

Sizes are rough: S is about one pull request and under a day of work, M is two or three pull requests, L is four or more.

### Stage 0. Make what is built live (your jobs, then testing). Size S

**Your jobs** (the full ordered list is in the record; say "release record" to get it):
- Edu migrations 043 to 050, Control migrations 004 to 006.
- Redeploy `assignment-ai`, `ca-questions`, `class-notes`; deploy `promoted-sync`.
- Secrets: `ANTHROPIC_API_KEY`, `CONTROL_SUPABASE_URL`, `CONTROL_SERVICE_ROLE_KEY`. Control Vercel variable `NEXT_PUBLIC_EDU_FUNCTIONS_URL`.
- From the PDF: TOTP two-step on, Cloudflare Turnstile keys, sign-in emails showing the 6-digit code, provision each admin, open teacher registration when ready.

**Then** (PDF item "real browser and phone testing", DPR 5.11.10): a real-browser and Android WebView run of sign-in, registration, the admin console, class zones, question paper, Promoted sign-in (OTP then password) and a Free user hitting the "very busy" message. I can drive the browser if you connect it; otherwise you run a checklist I write and send me what fails.

**Needs from you:** Groq data-use check (blocks Stage 7), HITK templates (blocks Stages 2 and 7), institute admin and address.

### Stage 1. Finish what is half done. Size M

Small items that close gaps in screens that already exist. One pull request each, grouped by area.

| Item | DPR | Work |
| --- | --- | --- |
| Avoid the last n papers; use a paper as a tagged test | QP-3, QP-6 | Remember used questions per paper; create a tagged test from a paper so marks entry and attainment follow. |
| Speed-profile visibility switch | DA-18 | Department setting; hide FC/FW/CC/CW from course teachers when off. |
| Department settings: verb bank, band norms, CO thresholds | IA-5, 3.23 | Move from fixed values to department-editable settings. This is also the base for Stages 2 and 5. |
| Student data download, correction and deletion request | ST-8 | ZIP of own marks, submissions and attendance; a request queue the teacher or admin answers. |
| Phone change request | ST-3 | Request in the app; teacher or admin approves; old binding released. |
| Email reminders audit and gaps | ST-6 | Check which of the four emails are sent; add the missing ones as a daily digest to stay within the mail limit (5.5). |
| Home screen check | ST-4 | Compare against the DPR list and fill gaps. |
| Selfie attendance retention | 3.12 | Auto-delete stored face numbers and photos after the set period; server-side phone binding. |
| New-device alert email, verified-teacher check | Security | Email on a new device; fill the "verified" date from an institute email or an admin invitation. |

### Stage 2. Daily planner and NBA course file. Size M to L

The nearest need for NBA, and both build on data teachers already enter.

1. **Daily planner (DP-1, DP-4):** today's classes with rooms, live assessments, answers waiting to be marked, assignments due, unanswered forum posts, remedial items awaiting approval, each linking to its screen. DP-2 (Google Calendar sync) and DP-3 (weekly email) after that, because they need an extra Google permission, which I will ask you about first.
2. **Course file (CF-1 to CF-3):** a compiler that gathers each section in the default NBA order, a "missing items" check before export, and one bookmarked PDF. The department admin can reorder sections and add cover pages (the admin side comes with Stage 5). *Package?* A PDF merge library with bookmarks is likely needed.
3. Sections that do not exist yet (gap analysis, remedial results, scanned scripts) show as "not available yet" in the missing-items list and fill in automatically as later stages land.

**Needs from you:** the HITK NBA course-file template (CF-2).

### Stage 3. Institute and programme structure. Size L

The PDF puts the gap analysis before institute setup. I suggest the reverse, because the Programme Articulation Matrix (GA-26), the allocation matrix (DA-7) and the dashboards (IA-9) all need programmes, POs and PSOs, and course offerings first. Building these once avoids rework.

1. **Structure (IA-1, IA-2, GA-23):** institute name, logo, address; departments; programmes; POs and PSOs per programme; the affiliating University as a setting, with no name built in.
2. **Academic setup (IA-4, DA-7):** academic years, semesters, course offerings (code, semester, programme, section); a teacher links each course to an offering; unlinked courses are listed for the admin.
3. **Import (IA-3):** faculty and students from Excel or CSV, and the NBA and NAAC coordinator role. *Package?* a spreadsheet reader if not already present.
4. **Rollover (IA-4):** copy courses to the next academic year, with a preview and an undo window.

### Stage 4. Gap analysis and the Programme Articulation Matrix. Size L

Four pull requests, in this order:
1. **Matrix (GA-1 to GA-5):** built from each course's CO-PO mapping, coverage analysis and weak-coverage flags, missing-matrix list, versions per regulation and year, Excel and PDF export.
2. **Surveys (GA-6 to GA-10):** exit survey in the app; alumni and employer surveys by email with a single-use link; curriculum feedback entries; low-response marking under 10 responses; contact details encrypted.
3. **Gaps and register (GA-11 to GA-20):** targets, automatic candidate gaps with evidence, admin confirm or reject, curricular or delivery class, AI-drafted gap statements and actions (programme-level data only, so Gemini or Groq is allowed), the register, actions linked to collaboration records so attendance percentage is computed, the University suggestions log, and the three-year view.
4. **SAR outputs (GA-21, GA-22, GA-24, GA-25):** Word and Excel exports from editable templates, with the template version printed on each export. Layout columns are marked as needing your confirmation (DPR 6.2, NBA revises formats).

Gap analysis and actions then feed the course file (Stage 2).

### Stage 5. Admin attention, remedial inbox and teacher performance. Size L

1. **Cross-subject student record (DA-6, DA-8 to DA-11):** one identity per student, duplicate list, allocation matrix with Excel and PDF, gap and clash flags.
2. **Department lists (DA-12 to DA-17, DA-19):** within-class percentiles, credit-weighted combined score, official slow and fast lists with department thresholds, combined Bloom's profile, subject-wise response time. This replaces the simplified lists that exist today.
3. **Attention cases (DA-24 to DA-27) and the teacher's remedial inbox (DA-26, DA-28):** rule-based selection, AI-drafted suggestions using pseudonymised data to Groq only, admin approval, requests in each teacher's task list, follow-up until results recover. Students only ever see the remedial work, never a label.
4. **Teacher performance (DA-20 to DA-23):** per-course measures with context, never one league table, and each teacher sees their own figures.
5. **Research dataset (DA-29, DA-30):** built last and kept behind consent, ethics approval and identity removal (PD-5 to PD-8). I will not switch it on without your written go-ahead.

### Stage 6. Institute dashboards and operations. Size M

- **Dashboards (IA-9):** PO and PSO attainment by programme, CO status of every course, assessment balance, syllabus coverage.
- **Evidence export (IA-10):** institution-wide NBA and NAAC export.
- **AI allowance and free-limit dashboard (IA-7, IA-11):** each teacher's daily AI share, queue status, and use of every free service against its limit. For the commercial edition the same numbers come from Control's "Free AI capacity" figures, so the two do not drift apart.
- **Forum faculty channel admin (IA-8) and full institute data export (IA-12).**
- **Settings for the admin side of the course file (CF-2).**

### Stage 7. Student AI and further teacher tools. Size L

Gated on the **Groq data-use check** for the student-content items (AI-4). Until you confirm it, these are built but stay switched off.

1. **Ask my course (AK-1 to AK-6):** chat on the course page, answers only from visible materials, approved notes and the teacher's forum answers, always with a source, refusal for open tests and marks, weekly top questions for the teacher, off switch per course and during tests. Groq only, within the teacher's AI share. Registered in Control as a metered operation.
2. **Scan and mark, phase 1 (SK-1 to SK-5):** QR cover sheets, phone scanning with straightening and blur rejection, digits read from marks boxes with low-confidence highlighting, on-screen marking question by question. *Package?* an image-processing library is likely needed. Real-phone testing is essential here.
3. **Scan and mark, phase 2 (SK-6 to SK-11):** AI reading with unreadable answers sent to the teacher, proposed marks never counted until accepted, diagrams and Bengali answers routed to the teacher. This also completes SIM-2.
4. **Shared question banks (QB-1 to QB-5):** publish, search, import and re-tag, author or anonymous, import counts, previous-university-paper label, an HITK-only bank.
5. **Parent progress reports (PR-1 to PR-4):** monthly email, sent only with recorded student consent, teacher preview and bulk remark editing. Email only.
6. **Self-appraisal and promotion (SA-1 to SA-4):** built once HITK's templates are in hand. Until then a generic UGC or AICTE-style format can be offered, if you want that.

**Student practice credits (decided 2026-12-16).** (a) Practice only: paid credits never buy a retry of an official test or assignment and never change marks. (b) Students have their own wallet and ledger; a student request can only debit the student's wallet, never a teacher's or the institute's credits (database rule, not just app). (c) Free allowance: 10 practice questions per student per month, not rolled over. (d) Fresh questions are generated on free Groq only (no Claude for students); approved questions already in the bank are reused at no credit. (e) Targeted practice: sets aimed at the student's weak course outcomes, with mistake explanations (explanations send the student's answer to AI, so they stay off until the Groq data-use check). (f) Small packs, no auto-renew; payment provider still to be chosen and approved (new external service). (g) Extra free credits earned by finishing teacher-set remedial work or attendance. Every offer is shown to all students the same way: never targeted by the slow-learner label (DA-28).

### Stage 8. Phone apps and hardening. Size L

- **Store apps (1.3):** Trusted Web Activity or Capacitor packaging for Play Store (iOS later), push notifications (ST-6), native fingerprint unlock. Needs your Play developer account. In-app credit purchases go through Play Billing and are recorded as payments in Control, which is also what funds the Claude limit.
- **Face-match hardening:** final decision on the server, with a random challenge such as turn left then smile.
- **Passkeys:** if the sign-in provider supports them.
- **Release security (SEC-39, SEC-40):** an OWASP ZAP baseline scan, dependency and secret scans, the ASVS Level 2 review recorded in the repository, then the release checklist. A high or critical finding blocks release.

## 4. Suggested order

| Order | Stage | Why here |
| --- | --- | --- |
| 1 | 0. Go live and test | Nothing built since December is live until your jobs are done. |
| 2 | 1. Finish the half-done | Small, quick, and removes loose ends from pilot screens. |
| 3 | 2. Planner and course file | Nearest NBA need. |
| 4 | 3. Institute structure | Foundation for 4, 5 and 6. |
| 5 | 4. Gap analysis | Needs 3. |
| 6 | 5. Attention and remedial | Needs 3 for offerings and enrolments. |
| 7 | 6. Dashboards and operations | Needs 3 to 5 for data. |
| 8 | 7. Student AI and tools | Needs the Groq check; scan and mark needs real phones. |
| 9 | 8. Apps and hardening | Last, so the release scan covers everything. |

Stages 2, 3 and 7 can overlap if you want something visible sooner. Stage 7 items can also be pulled forward one at a time once the Groq check is done.

## 5. What I need from you

1. The Groq data-use check result (AI-4). Without it, Ask my course, AI marking and scan reading stay off.
2. HITK's NBA course-file template, self-appraisal and promotion forms (SA-2, CF-2).
3. The institute admin, which departments start first, and the start semester.
4. Address: a Vercel subdomain or an HITK subdomain.
5. The NBA and NAAC column layouts for the SAR and collaboration exports (CL-18, GA-22).
6. Approval before I add any package or Google permission (the likely ones are marked above).
7. A decision on whether the HITK pilot should be included in the free-AI capacity limit, or stay uncapped as it is now.
