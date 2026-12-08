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
