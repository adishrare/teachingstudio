# Setting up AI syllabus structuring (free)

The **Structure with AI** button on the Syllabus screen calls a small server function in Supabase,
`syllabus-structure`. The function holds the AI keys, so they never reach the browser. It uses the
free Gemini API, with Groq as an optional backup. No billing account or card is needed or allowed
(zero-cost rules ZC-1 to ZC-4).

## 1. Get a free Gemini API key
1. Open https://aistudio.google.com and sign in with a Google account.
2. Click **Get API key → Create API key**, and create it in a **new project**.
3. Do **not** click "Set up billing". The key list should show the key as **Free tier**.
4. Copy the key.

(Optional backup: a free Groq key from https://console.groq.com → API Keys. No card needed.)

## 2. Store the key in Supabase
Supabase dashboard → **Edge Functions → Secrets** (or *Project Settings → Edge Functions*):
- Name `GEMINI_API_KEY`, value: the Gemini key → **Save**
- Optional: `GROQ_API_KEY` with the Groq key

## 3. Create the function
1. Supabase dashboard → **Edge Functions → Deploy a new function → Via Editor**.
2. Name it exactly: `syllabus-structure`
3. Delete the sample code, and paste the whole file
   `supabase/functions/syllabus-structure/index.ts` from GitHub (open it, click **Raw**, Ctrl+A, Ctrl+C).
4. Keep **Verify JWT** switched **on**, and click **Deploy**.

## 4. Use it
On a course's **Syllabus** screen: upload the PDF (or run OCR, or paste text), then click
**Structure with AI**. Check the preview (modules in order, hours, topics, Course Outcomes) and click
**Add …**. Then map each topic to its COs in the table.

If the button says that AI is not set up, step 2 or 3 is missing. If it says the service did not
answer, the free daily limit may have been reached; try later or use **Extract without AI**.

## Optional settings
- `GEMINI_MODEL` (default `gemini-flash-latest`) and `GROQ_MODEL` (default `openai/gpt-oss-120b`), if Google or Groq rename their models.

---

## Map COs to topics with AI
On the **Syllabus** screen, **Map COs with AI** proposes which COs each topic serves (you may add an
instruction, for example "Module 1 serves CO1 and CO2"). The result is applied at once; click any CO to
change it, or **Undo AI mapping**. It uses the same `syllabus-structure` function: if you deployed it
before December 2026, paste the latest `supabase/functions/syllabus-structure/index.ts` and deploy again.

# B. AI questions for Continuous Assessment (free)

The same keys (step 2) also write Continuous Assessment questions from your Study Materials. It needs a
second function, because each Supabase function is one file.

## 1. Run migration 010
See docs/SUPABASE_SETUP.md, "Applying migration 010".

## 2. Create the function
1. Supabase dashboard → **Edge Functions → Deploy a new function → Via Editor**.
2. Name it exactly: `ca-questions` (the web address must end in `/functions/v1/ca-questions`).
3. Delete the sample code, and paste the whole file `supabase/functions/ca-questions/index.ts`
   from GitHub (open it, click **Raw**, Ctrl+A, Ctrl+C).
4. Keep **Verify JWT** switched **on**, and click **Deploy**.

## 3. Use it
1. In **Study materials**, put files (text PDFs or slides), notes or links under the syllabus topics.
2. In **Continuous assessment**, click **Add Assessment**, tick the topics (topics with no material are
   greyed out), set the number of questions, the share of BL1–2 questions and the COs, and click
   **Generate questions with AI**.
3. Review each question: **Edit**, **Regenerate** (one new question of the same CO and level),
   **Delete**, or **Write a question** yourself. Then **Approve**. Students see nothing until you start
   the assessment from the projector.

## What is sent, and how tokens are saved
- Only teaching material goes to the AI: the topic's file text, notes and links. No student names,
  rolls or answers. Gemini is used first; Groq if Gemini is busy or at its limit.
- **Notes once:** the first time a topic is used, the AI writes short notes (about 1,500 tokens) from all
  its material. Later sets for that topic send these notes, not the whole slides, until a file in the
  topic is added, replaced or removed.
- **Same beginning every time:** each prompt starts with the fixed rules, then the course and its COs,
  then the notes, and only then the request. Gemini and Groq automatically reuse ("cache") a repeated
  beginning at no cost, so it is not processed again. (Gemini does this only when the beginning is long,
  over about 2,000–4,000 tokens depending on the model, so a short single-topic prompt may not qualify.)
  Gemini's paid "explicit" caching is not used, under the zero-cost rules.
- **Short answers:** the AI replies in compact JSON with one-letter keys.
- **Saved results:** an identical request (same notes, number, mix and COs) is answered from the saved set
  without calling the AI, as long as those questions are not already in use.
- **No repeats:** questions already in the bank for these topics are skipped, and their first few words
  are sent so the AI writes different ones.
- **Repairs only:** a question that fails the checks (four options, one CO, level not above its CO's
  level, and so on) is sent back alone, at most twice, instead of regenerating the whole set.
- After each generation the screen shows how many tokens were read, how many were reused from the
  cache, and how many were written.

## Links
- Web pages are read by the function (public https pages only; pages that need sign-in or JavaScript
  may give no text, and are then listed as "Not read").
- YouTube videos are read by Gemini directly. Only **Public** videos can be read: Gemini refuses Unlisted and
  Private videos (change the video's visibility to Public in YouTube Studio, or add the slides or a note instead).
- A lecture is read about 15 minutes at a time, at low resolution and one frame every 5 seconds, so each part
  stays well inside the free limits. The screen shows "part 2 of 4" and so on; finished parts are saved, so if
  anything stops, generating again continues where it left off. Up to 7 parts are read per topic (longer parts
  when a topic has many hours of video). The parts' notes are then condensed once more and reused.
- The free Gemini tier allows only a few requests a minute and has a daily limit (it resets at 1:30 pm IST).
  When the per-minute limit is reached, the app waits and continues by itself; when the daily limit is
  reached, it says so. The free tier also allows about 8 hours of YouTube video a day.
- Without a Gemini key, videos are skipped (Groq cannot watch videos).

# C. Lectures and class notes (free)

Record a lecture (with a Bluetooth or any microphone) or upload a recording; Wingfold Edu transcribes it with
**Whisper Large v3** on Groq and writes a class note in your teaching style with **Gemini**, from the
transcript and the slides you showed. Both are free, with no card.

## 1. Run migration 012
See docs/SUPABASE_SETUP.md, "Applying migration 012".

## 2. Keys
Supabase dashboard → **Edge Functions → Secrets**:
- `GROQ_API_KEY`: **needed** for transcription (https://console.groq.com → API Keys; free, no card).
- `GEMINI_API_KEY`: the same key as in part A; it writes the notes and the style card.

Optional settings (leave them out to use the defaults):
- `GROQ_STT_MODEL`: `whisper-large-v3` (default, the most accurate, best for Bengali and mixed speech) or
  `whisper-large-v3-turbo` (faster, a little less accurate). Both have the same free limits.
- `GEMINI_NOTES_MODEL`: the Gemini model for notes (default: the one in `GEMINI_MODEL`, else `gemini-flash-latest`).

## 3. Create the function
1. Supabase dashboard → **Edge Functions → Deploy a new function → Via Editor**.
2. Name it exactly: `class-notes`
3. Delete the sample code, and paste the whole file `supabase/functions/class-notes/index.ts`
   from GitHub (open it, click **Raw**, Ctrl+A, Ctrl+C).
4. Keep **Verify JWT** switched **on**, and click **Deploy**.

## 4. Use it
1. A course → **Lectures and class notes** → **Add a lecture**.
2. **Record now**: pair the Bluetooth microphone in the computer's or phone's Bluetooth settings first,
   then press **Find microphones** and pick it. Tick the topics you will teach, choose the language
   (leave "Detect" for English, Bengali or mixed speech) and **Start recording**. Keep the page open and
   the device awake. The audio is saved every 10 minutes, so a dropped connection loses nothing:
   a part that cannot be uploaded waits in the browser and is uploaded later.
   **Upload a recording** takes a file from a phone or voice recorder (MP3, M4A, WAV, OGG, WebM, FLAC);
   files over 24 MB are compressed in the browser first.
3. **Free transcription** (or **Paid transcription**, see below). It runs in the background: you can
   leave the page and keep working; a small "AI working" badge shows progress on every page, and a notice
   (and a browser notification, if you allow it) says when it is done. Then open **Transcript** and
   correct mis-heard words (above all technical terms and names; **Replace everywhere** fixes a term in
   one go). **Clean the audio before transcribing** (on by default) removes fan and mains hum, rumble and
   hiss, and evens out the volume as you move around the room, before the audio is sent.
4. **Write class note**: the slides and files on the lecture's topics are chosen for you; add an
   instruction if you like ("include all three solved problems"). The note is also written in the
   background, and the lecture is transcribed first if needed. If a topic of the lecture has no study
   material yet, the note is added under it in Study Materials as a **PDF, hidden from students**; when
   you approve the note, the PDF is replaced by the approved text and shown or hidden as you choose.
5. Review the note side by side with its preview: boxes marked **Added by AI** and **Unclear** need a
   look, and **Figure to add** marks a drawing (a circuit, say) for you to add. **Approve and publish**
   puts it in Study Materials under the lecture's topics. **PDF** prints or saves it as a PDF.
6. **My teaching style**: set your preferences, then **Draft it from my lectures**. After a few notes you
   have edited, **Suggest changes from my edits** proposes updates. Nothing changes until you save.

## Teaching a class from the app (Start presentation → End class)
1. In **Study materials**, press **Start presentation** beside a PDF or slide file. Check the date, the
   topics you will teach (the file's topics are ticked) and whether to record the lecture audio.
2. **Start presentation** starts the class. A PDF opens full screen in Wingfold Edu's presenter: → or a
   presentation clicker for the next slide, ← back, a number and Enter to jump, **B** black screen,
   **W** white screen, **L** laser pointer, a click on the slide for the next one. The class clock and
   the recording light are in the bar at the bottom (move the mouse to show it). Every slide change is
   timed, so the class note knows which slide you were talking about.
   PowerPoint and Keynote files open in the presentation app on your computer (a browser cannot run
   them); Wingfold Edu keeps the class clock, the recording and End class. Upload a PDF export to get the
   built-in presenter and the slide timing.
3. **End class** (bottom right) stops the presentation and the recording, keeps the slide timeline
   with the lecture, and marks the chosen topics as covered on that date in the lesson plan. It then
   offers **Write the class note now** (or later, from Lectures and class notes) and **Start the
   assessment**.
Run migration **018** once so the slide timeline is kept (docs/SUPABASE_SETUP.md).

## What the note contains
Title, date, topics and COs; what students should be able to do; sections in the order you taught, each
with ▶ time links into the recording and the slide it came from; equations (LaTeX); derivations step by
step; your examples and analogies; "The teacher emphasised" boxes; a summary; and 3–5 practice questions
tagged with CO and Bloom's level. Figures are added where they help: **your own slide figures**,
**graphs** of functions (drawn by the app from the formula), and **block diagrams and flowcharts**.

### Figures from your slides
Before the note is written, the app looks through the chosen slides and PDFs **in your browser** and
finds each figure on every page: pictures (photos, plots, screenshots) and drawings made of shapes
(circuits, pole-zero plots, field patterns), with their labels and any "Fig. 2 …" caption under them.
Slide backgrounds, rules, bullets and the logo or header bar repeated on every slide are left out. The
AI is told where each figure is and what its labels say, and places the figure, **cut out of its
slide**, right after the paragraph that explains it. The crop is drawn sharp enough for print and is
written into the note, so it stays the same later. A figure the AI cannot match is shown as the whole
slide; a drawing that is not on any slide is still marked **Figure to add**.
- PDFs: pictures and drawn shapes are both found. Export PowerPoint slides as PDF for the best result.
- .pptx files: the pictures on each slide are found (shapes drawn in PowerPoint are not; use a PDF).
- Only the boxes of the figures (a few numbers each) go to the server; the files stay where they are.

### The note as a book chapter
The note is set like a chapter of a textbook, on screen, in the PDF and when printed: a serif text
face, numbered sections (1, 1.1), equations numbered at the right margin (2.3), numbered figures with
captions (Figure 2.1), the learning outcomes, summary and practice questions in boxed panels. The PDF
added to Study Materials has a chapter opener (Wingfold Edu mark, course, title), a running head with the
course and title from page 2, page numbers, and the **Wingfold Edu bird watermark** on every page. Pages
break between paragraphs, never through a figure, an equation, a table row or a box, and never right
after a heading.

## Paid transcription (optional, only when you ask for it)
Free transcription uses Groq's Whisper Large v3. With a paid speech-to-text account you can transcribe
lecture by lecture with it instead. Wingfold Edu works with **ElevenLabs Scribe** (the default) or
**Sarvam AI Saaras** (strong on Indian English and Bengali–English mixed speech).
1. Run migration **015** (SQL Editor) so paid minutes are counted.
2. Create the key. For ElevenLabs: Developers → API keys → Create key, with **Speech to Text: Access**
   and every other permission on **No Access**.
3. In Supabase → **Edge Functions → Secrets**, add **PAID_TRANSCRIPTION_API_KEY** with the key.
   Optional:
   - **PAID_TRANSCRIPTION_PROVIDER**: `elevenlabs` (default) or `sarvam`.
   - **PAID_TRANSCRIPTION_MODEL**: default `scribe_v2` for ElevenLabs, `saaras:v4` for Sarvam.
   - **PAID_TRANSCRIPTION_KEYTERMS**: `off` to stop sending course and topic names as key terms
     (ElevenLabs charges about 20% more for key terms; they help with technical words).
4. Deploy the updated **class-notes** function.
The lecture page then shows "Paid transcription: set up" and the minutes used this month. Nothing is sent
to the paid service unless you press **Paid transcription** (or **Transcribe again (paid)**) for a
lecture. The app cleans the audio and cuts each 10-minute part at pauses into pieces of at most 28 s,
with your course and topic names as key terms. The key stays in Supabase; the service's name is not
shown in the app.

## Free limits, privacy and storage
- Groq Whisper (free): 20 requests a minute, 2,000 a day, 2 hours of audio per hour and 8 hours per day,
  25 MB per file. A one-hour lecture is 6 parts. When the per-minute limit is reached the app waits and
  continues; parts already transcribed are kept.
- Gemini (free) writes each note in one request; a one-hour lecture is roughly 15,000–25,000 tokens in.
  Groq is used for the note only when the whole request is small (its free limit is 8,000 tokens a minute).
- Student names from the course list are removed from the transcript before it is sent to Gemini.
  Tell the class that the lecture is being recorded.
- Audio uses about 14 MB per hour of Supabase's free 1 GB. Once a note is published you can
  **Delete audio, keep transcript** to free the space (the ▶ links then stop playing).
- Token economy: the fixed rules come first, then your style card, the course, the slides, the
  transcript and the short task, so Gemini can reuse the repeated beginning. The transcript is sent as
  30-second paragraphs with one time stamp each.

# D. Google Drive storage (free; each teacher's own Drive)

Study materials, lecture recordings and class-note PDFs can be kept in each teacher's own Google Drive
instead of Supabase's 1 GB. Wingfold Edu asks only for the **drive.file** permission: it sees and changes only
the files it creates (in a folder called **Wingfold Edu**, one sub-folder per course), nothing else.
Study materials and note PDFs are shared "anyone with the link" and students open them through Wingfold Edu
(no Google sign-in for students); lecture recordings are never shared.

## 1. Google Cloud (once, about 15 minutes)
You can use the same Google Cloud project as "Continue with institute account".
1. https://console.cloud.google.com → choose or create the project.
2. **APIs & Services → Library** → **Google Drive API** → **Enable**.
3. **APIs & Services → OAuth consent screen** (Google Auth Platform → Branding / Audience / Data access):
   app name **Wingfold Edu**, your support email; under **Data access** add the scope
   `https://www.googleapis.com/auth/drive.file`. Audience: **Internal** if your institute uses Google
   Workspace and only institute accounts will connect (no review needed); otherwise **External**.
   drive.file is a non-sensitive scope, so no security review is needed; while the app is in "Testing",
   add each teacher's Google account under **Test users**, or press **Publish app**.
4. **Credentials → Create credentials → OAuth client ID** → **Web application**:
   - Authorized JavaScript origins: `https://teachingstudio.vercel.app`
   - Authorized redirect URIs: `https://teachingstudio.vercel.app/drive-callback/` (with the last slash)
   Copy the **Client ID** and **Client secret**.
5. **Credentials → Create credentials → API key**, then **Edit**: Application restrictions → **Websites**
   → `https://teachingstudio.vercel.app/*`; API restrictions → **Google Drive API**. Copy the key.
   (This public key only lets students open files that are shared by link.)

## 2. Supabase
1. **SQL Editor**: run migration **017** (and 016 if not yet run).
2. **Edge Functions → Secrets**: add `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` and `GOOGLE_API_KEY`.
3. **Edge Functions → Deploy a new function** named exactly **drive**: paste `supabase/functions/drive/index.ts`, Deploy.
4. Paste the updated `supabase/functions/class-notes/index.ts` into **class-notes** and Deploy again
   (it reads recordings kept in Drive when it transcribes).

## 3. Each teacher
**Profile → Google Drive storage → Connect Google Drive**, allow access in the Google window, then
**Move my files to Drive**. Each file is copied to Drive, Wingfold Edu is pointed at the copy, and only then is
the Supabase copy removed; it can be stopped and run again. New uploads then go to Drive.

Notes: if your institute's Google Workspace does not allow "anyone with the link" sharing, students
cannot open materials stored in Drive; ask the Workspace administrator to allow link sharing, or keep
that teacher's materials in Wingfold Edu's storage (do not connect Drive). Disconnecting stops Wingfold Edu from
opening the files in Drive until the teacher connects again; the files stay in the teacher's Drive.

---

# E. Publications from ORCID

The Profile's **Import from ORCID** button lists the works on the teacher's ORCID record and adds the ones they tick to the List of Publications. No key or secret is needed: the ORCID public API and Crossref are free.

1. Supabase → **Edge Functions** → **Deploy a new function** → **Via editor**, named exactly `publications`.
2. Paste all of `supabase/functions/publications/index.ts` and click **Deploy**.
3. In the function's settings, turn off **Verify JWT** like the other Wingfold Edu functions (the function checks the sign-in itself).

How it works: the function reads `pub.orcid.org/v3.0/<iD>/works`; for works with a DOI it completes authors, journal and year from `api.crossref.org`; for the rest it reads the authors from ORCID's full work records. Browsers cannot call ORCID directly, so this runs on the server. Works already in the list (same DOI or title) are marked and not added twice.

Teachers whose papers are not on ORCID yet can add them at orcid.org (Works → Add → Search & link → Crossref or Scopus), then import.
