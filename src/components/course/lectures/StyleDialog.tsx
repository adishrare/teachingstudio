"use client";

/**
 * The teacher's teaching-style card (SM-24 to SM-26): a short description in plain language, used in
 * every class-note request so the notes sound like the teacher. The AI can draft it from the teacher's
 * transcripts or propose changes from their edits; nothing changes until the teacher saves.
 */
import { X } from "lucide-react";
import { useEffect, useState } from "react";
import { DEFAULT_PREFS, getStyle, NoteAiError, proposeStyle, saveStyle, type NoteStage, type StylePrefs, type TeachingStyle } from "@/lib/class-notes";
import { stageText } from "./NoteEditor";
import { inputCls, primaryBtn, secondaryBtn } from "../ui";

export function StyleDialog({ courseId, onClose }: { courseId: string; onClose: () => void }) {
  const [style, setStyle] = useState<TeachingStyle | null>(null);
  const [stage, setStage] = useState<NoteStage | null>(null);
  const [proposal, setProposal] = useState<{ card: string; changes: string[] } | null>(null);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    getStyle()
      .then(setStyle)
      .catch((e) => {
        setStyle({ card: "", prefs: DEFAULT_PREFS });
        setMessage({ ok: false, text: e instanceof Error ? e.message : String(e) });
      });
  }, []);

  if (!style) return null;
  const words = style.card.trim() ? style.card.trim().split(/\s+/).length : 0;
  const set = (p: Partial<StylePrefs>) => setStyle({ ...style, prefs: { ...style.prefs, ...p } });

  async function ask(mode: "draft" | "update") {
    setMessage(null);
    try {
      const r = await proposeStyle(courseId, mode, setStage);
      if (r.nothing) setMessage({ ok: true, text: "No edits to learn from yet: approve a few notes after editing them, then try again." });
      else setProposal({ card: r.card, changes: r.changes });
    } catch (e) {
      setMessage({ ok: false, text: e instanceof NoteAiError || e instanceof Error ? e.message : String(e) });
    } finally {
      setStage(null);
    }
  }

  async function save() {
    try {
      await saveStyle(style!);
      setMessage({ ok: true, text: "Saved. Every new note will follow it." });
    } catch (e) {
      setMessage({ ok: false, text: e instanceof Error ? e.message : String(e) });
    }
  }

  const yesNo = (key: "derivations" | "examples" | "diagrams" | "practice", label: string) => (
    <label className="flex items-center gap-2 text-sm">
      <input type="checkbox" checked={style.prefs[key] !== false} onChange={(e) => set({ [key]: e.target.checked })} />
      {label}
    </label>
  );

  return (
    <div role="dialog" aria-modal="true" aria-labelledby="style-title" className="fixed inset-0 z-50 flex items-center justify-center bg-ink/50 p-3">
      <div className="max-h-[92vh] w-full max-w-2xl overflow-auto rounded-2xl bg-white p-6 shadow-xl dark:bg-dark-card">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 id="style-title" className="text-lg font-bold">
              My teaching style
            </h2>
            <p className="text-xs text-muted">Every class note follows this card, so the notes read like your own. It is yours alone and used for all your courses.</p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="rounded-lg p-1 text-muted hover:bg-mist">
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="mt-5 grid gap-3 sm:grid-cols-4">
          <label className="flex flex-col gap-1 text-xs font-medium">
            Depth
            <select value={style.prefs.depth} onChange={(e) => set({ depth: e.target.value as StylePrefs["depth"] })} className={inputCls}>
              <option value="brief">Brief</option>
              <option value="standard">Standard</option>
              <option value="detailed">Detailed</option>
            </select>
          </label>
          <label className="flex flex-col gap-1 text-xs font-medium">
            Tone
            <select value={style.prefs.tone} onChange={(e) => set({ tone: e.target.value as StylePrefs["tone"] })} className={inputCls}>
              <option value="friendly">Friendly</option>
              <option value="formal">Formal</option>
            </select>
          </label>
          <label className="flex flex-col gap-1 text-xs font-medium">
            Length
            <select value={style.prefs.length} onChange={(e) => set({ length: e.target.value as StylePrefs["length"] })} className={inputCls}>
              <option value="short">Short (2–3 pages)</option>
              <option value="medium">Medium (4–6 pages)</option>
              <option value="long">Long (everything said)</option>
            </select>
          </label>
          <label className="flex flex-col gap-1 text-xs font-medium">
            Note language
            <select value={style.prefs.language} onChange={(e) => set({ language: e.target.value as StylePrefs["language"] })} className={inputCls}>
              <option value="en">English</option>
              <option value="bn">Bengali</option>
              <option value="as spoken">As spoken in class</option>
            </select>
          </label>
        </div>
        <div className="mt-3 flex flex-wrap gap-x-5 gap-y-2">
          {yesNo("derivations", "Full derivations")}
          {yesNo("examples", "Solved examples")}
          {yesNo("diagrams", "Diagrams and graphs")}
          {yesNo("practice", "Practice questions")}
        </div>

        <label className="mt-5 flex flex-col gap-1 text-sm font-medium">
          Style card
          <textarea
            value={style.card}
            onChange={(e) => setStyle({ ...style, card: e.target.value.slice(0, 4000) })}
            rows={10}
            className={`${inputCls} text-[13.5px] leading-6`}
            placeholder="How you introduce a topic (intuition first or definition first), how you explain derivations, the analogies and everyday examples you use, phrases you use for emphasis, your notation and units, your mix of English and Bengali, how you like a note laid out."
          />
          <span className="text-xs font-normal text-muted">{words} words (300–400 is enough)</span>
        </label>

        <div className="mt-3 flex flex-wrap gap-2">
          <button type="button" onClick={() => ask("draft")} disabled={stage !== null} className={secondaryBtn}>
            Draft it from my lectures
          </button>
          <button type="button" onClick={() => ask("update")} disabled={stage !== null} className={secondaryBtn}>
            Suggest changes from my edits
          </button>
        </div>

        {(stage || message) && (
          <p role="status" className={`mt-3 rounded-lg p-3 text-sm ${message && !message.ok ? "bg-peach-tint text-rose" : "bg-sky-tint"}`}>
            {stage ? stageText(stage) : message?.text}
          </p>
        )}

        {proposal && (
          <div className="mt-4 space-y-2 rounded-xl border border-sand p-4">
            <p className="text-sm font-bold">Proposed style card</p>
            {proposal.changes.length > 0 && (
              <ul className="list-disc pl-5 text-sm">
                {proposal.changes.map((c) => (
                  <li key={c}>{c}</li>
                ))}
              </ul>
            )}
            <p className="whitespace-pre-wrap rounded-lg bg-mist/60 p-3 text-[13px] leading-6 dark:bg-dark-bg">{proposal.card}</p>
            <div className="flex gap-2">
              <button
                type="button"
                className={primaryBtn}
                onClick={() => {
                  setStyle({ ...style, card: proposal.card });
                  setProposal(null);
                  setMessage({ ok: true, text: "Copied into the card. Edit it if you like, then Save." });
                }}
              >
                Use this
              </button>
              <button type="button" className={secondaryBtn} onClick={() => setProposal(null)}>
                Keep mine
              </button>
            </div>
          </div>
        )}

        <div className="mt-6 flex gap-2">
          <button type="button" onClick={save} className={primaryBtn}>
            Save
          </button>
          <button type="button" onClick={onClose} className={secondaryBtn}>
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
