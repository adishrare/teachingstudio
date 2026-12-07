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
