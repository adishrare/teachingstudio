"use client";

/**
 * Shows a class note (SM-27): text, equations, callouts and source chips, plus the figures —
 * slide pages, function plots, block diagrams and placeholders for drawings the teacher will add.
 * Used in the teacher's editor preview, the Study Materials preview and the students' view.
 */
import "katex/dist/katex.min.css";
import { useEffect, useId, useMemo, useState } from "react";
import { renderNote } from "@/lib/note-markdown";
import { parsePlot, sample, yRange } from "@/lib/plot-expr";
import { SafeHtml } from "./SafeHtml";
import { SpiceFigure } from "./SpiceFigure";

const NOTE_HTML = { ADD_ATTR: ["target"], FORBID_TAGS: ["style", "form", "input"] };
const DIAGRAM_SVG = { USE_PROFILES: { svg: true, svgFilters: true }, ADD_TAGS: ["style"] };

/** A figure's box on its slide: [x0, y0, x1, y1] as fractions of the page, from the top-left corner. */
export type FigureBox = [number, number, number, number];

/**
 * Where a slide figure comes from: a PDF page (cropped to the figure's box when there is one), the
 * picture itself (a .pptx slide's picture), or the slide's text when there is no file to draw.
 */
export type SlideSource =
  | { kind: "pdf"; blob: Blob; page: number; title: string }
  | { kind: "image"; blob: Blob; page: number; title: string }
  | { kind: "text"; text: string; page: number; title: string }
  | null;

export type SlideResolver = (pageId: string, box?: FigureBox) => Promise<SlideSource>;

export function ClassNoteView({
  md,
  resolveSlide,
  onSeek,
  className = "",
}: {
  md: string;
  resolveSlide?: SlideResolver;
  onSeek?: (seconds: number) => void;
  className?: string;
}) {
  const parts = useMemo(() => renderNote(md), [md]);
  return (
    <div
      className={`note-prose note-book ${onSeek ? "note-can-seek" : ""} ${className}`}
      onClick={(e) => {
        const t = (e.target as HTMLElement).closest("[data-time]") as HTMLElement | null;
        if (t && onSeek) onSeek(Number(t.dataset.time));
      }}
    >
      {parts.map((p, i) =>
        p.kind === "html" ? (
          <SafeHtml key={`h${i}`} html={p.html} config={NOTE_HTML} />
        ) : p.kind === "plot" ? (
          <PlotFigure key={p.key} body={p.body} label={p.label} />
        ) : p.kind === "spice" ? (
          <SpiceFigure key={p.key} body={p.body} label={p.label} />
        ) : p.kind === "mermaid" ? (
          <MermaidFigure key={p.key} code={p.body} label={p.label} />
        ) : p.kind === "slide" ? (
          <SlideFigure key={p.key} body={p.body} resolve={resolveSlide} label={p.label} />
        ) : (
          <PlaceholderFigure key={p.key} body={p.body} />
        )
      )}
    </div>
  );
}

/** "Figure 2.1  The RC low-pass filter" — the book-style caption under every figure. */
function Caption({ label, text, source }: { label: string; text?: string; source?: string }) {
  if (!label && !text && !source) return null;
  return (
    <figcaption className="note-caption">
      {label && <span className="note-figlabel">Figure {label}</span>}
      {text ? <span>{text}</span> : null}
      {source ? <span className="note-source">Source: {source}</span> : null}
    </figcaption>
  );
}

// ---------------------------------------------------------------------------
// Plot
// ---------------------------------------------------------------------------
const CURVE = ["var(--color-cocoa)", "var(--color-clay)", "#B8875F", "#8A7F78"];
const DASH = ["", "6 4", "2 3", "10 4 2 4"];

function niceTicks(lo: number, hi: number, n = 5): number[] {
  const span = hi - lo;
  if (!(span > 0)) return [lo];
  const raw = span / n;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? 10 * mag;
  const out: number[] = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi + 1e-9; v += step) out.push(+v.toPrecision(10));
  return out;
}
const fmt = (v: number) => (Math.abs(v) >= 1e4 || (Math.abs(v) < 1e-3 && v !== 0) ? v.toExponential(1) : String(+v.toPrecision(4)));

function PlotFigure({ body, label: num }: { body: string; label: string }) {
  const parsed = useMemo(() => parsePlot(body), [body]);
  if ("error" in parsed) return <FigureProblem title="Graph" message={parsed.error} code={body} />;
  const { spec, fns } = parsed;
  const W = 560;
  const H = 300;
  const L = 54;
  const R = 14;
  const T = 14;
  const B = 44;
  const series = sample(fns, spec.x.min, spec.x.max);
  const [ylo, yhi] = yRange(series, spec.y);
  const X = (x: number) => L + ((x - spec.x.min) / (spec.x.max - spec.x.min)) * (W - L - R);
  const Y = (y: number) => T + (1 - (Math.max(ylo, Math.min(yhi, y)) - ylo) / (yhi - ylo)) * (H - T - B);
  const paths = series.map((pts) => {
    let d = "";
    let pen = false;
    let prev: number | null = null;
    for (const p of pts) {
      if (p.y === null || (prev !== null && Math.abs(p.y - prev) > (yhi - ylo) * 0.6)) {
        pen = false;
        prev = p.y;
        if (p.y === null) continue;
      }
      d += `${pen ? "L" : "M"}${X(p.x).toFixed(1)},${Y(p.y).toFixed(1)} `;
      pen = true;
      prev = p.y;
    }
    return d;
  });
  const xt = niceTicks(spec.x.min, spec.x.max, 6);
  const yt = niceTicks(ylo, yhi, 5);
  const label = `${spec.title ?? "Graph"}: ${spec.curves.map((c) => c.label ?? c.expr).join(", ")} for ${spec.x.label ?? "x"} from ${spec.x.min} to ${spec.x.max}`;
  return (
    <figure className="note-figure">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={label} className="h-auto w-full max-w-[560px]">
        {yt.map((v) => (
          <g key={`y${v}`}>
            <line x1={L} x2={W - R} y1={Y(v)} y2={Y(v)} stroke="var(--color-line)" strokeWidth="1" />
            <text x={L - 6} y={Y(v) + 4} textAnchor="end" fontSize="10" fill="var(--color-muted)">
              {fmt(v)}
            </text>
          </g>
        ))}
        {xt.map((v) => (
          <text key={`x${v}`} x={X(v)} y={H - B + 15} textAnchor="middle" fontSize="10" fill="var(--color-muted)">
            {fmt(v)}
          </text>
        ))}
        {ylo < 0 && yhi > 0 && <line x1={L} x2={W - R} y1={Y(0)} y2={Y(0)} stroke="var(--color-muted)" strokeWidth="1" />}
        {spec.x.min < 0 && spec.x.max > 0 && <line x1={X(0)} x2={X(0)} y1={T} y2={H - B} stroke="var(--color-muted)" strokeWidth="1" />}
        <line x1={L} x2={L} y1={T} y2={H - B} stroke="var(--color-line)" />
        {paths.map((d, i) => (
          <path key={i} d={d} fill="none" stroke={CURVE[i]} strokeWidth="2" strokeDasharray={DASH[i]} strokeLinejoin="round" strokeLinecap="round" />
        ))}
        {spec.x.label && (
          <text x={(L + W - R) / 2} y={H - 8} textAnchor="middle" fontSize="11" fill="currentColor">
            {spec.x.label}
          </text>
        )}
        {spec.y?.label && (
          <text x={12} y={(T + H - B) / 2} textAnchor="middle" fontSize="11" fill="currentColor" transform={`rotate(-90 12 ${(T + H - B) / 2})`}>
            {spec.y.label}
          </text>
        )}
      </svg>
      {spec.curves.length > 1 && (
        <div className="note-legend">
          {spec.curves.map((c, i) => (
            <span key={i}>
              <svg width="22" height="6" aria-hidden="true">
                <line x1="0" x2="22" y1="3" y2="3" stroke={CURVE[i]} strokeWidth="2" strokeDasharray={DASH[i]} />
              </svg>
              {c.label ?? c.expr}
            </span>
          ))}
        </div>
      )}
      <Caption label={num} text={spec.title} />
    </figure>
  );
}

// ---------------------------------------------------------------------------
// Mermaid diagram (loaded only when a note has one)
// ---------------------------------------------------------------------------
let mermaidReady: Promise<typeof import("mermaid").default> | null = null;
function loadMermaid() {
  mermaidReady ??= import("mermaid").then((m) => {
    const dark = document.documentElement.classList.contains("dark");
    m.default.initialize({
      startOnLoad: false,
      securityLevel: "strict",
      // Labels as SVG text, not HTML inside the SVG: they survive sanitising and print sharply.
      htmlLabels: false,
      flowchart: { htmlLabels: false, curve: "basis" },
      theme: "base",
      fontFamily: "inherit",
      themeVariables: {
        primaryColor: dark ? "#272322" : "#F2F1EF",
        primaryBorderColor: "#A67564",
        primaryTextColor: dark ? "#F2F1EF" : "#723E31",
        lineColor: dark ? "#D9B18E" : "#723E31",
        secondaryColor: dark ? "#3a3230" : "#E4CEBA",
        tertiaryColor: dark ? "#1E1B1A" : "#FAF9F9",
        fontSize: "14px",
      },
    });
    return m.default;
  });
  return mermaidReady;
}

function MermaidFigure({ code, label }: { code: string; label: string }) {
  const id = useId().replace(/[^a-zA-Z0-9]/g, "");
  const [svg, setSvg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    setError(null);
    loadMermaid()
      .then((m) => m.render(`mmd${id}${Math.random().toString(36).slice(2, 7)}`, code))
      .then((r) => live && setSvg(r.svg))
      .catch((e) => live && setError(e instanceof Error ? e.message.split("\n")[0]!.slice(0, 200) : "The diagram could not be drawn."));
    return () => {
      live = false;
    };
  }, [code, id]);
  if (error) return <FigureProblem title="Diagram" message={`The diagram could not be drawn: ${error}`} code={code} />;
  return (
    <figure className="note-figure note-diagram" aria-label="Diagram">
      {svg ? <SafeHtml html={svg} config={DIAGRAM_SVG} /> : <p className="text-xs text-muted">Drawing the diagram…</p>}
      <Caption label={label} />
    </figure>
  );
}

// ---------------------------------------------------------------------------
// Slide page
// ---------------------------------------------------------------------------
function SlideFigure({ body, resolve, label }: { body: string; resolve?: SlideResolver; label: string }) {
  const spec = useMemo(() => {
    try {
      const d = JSON.parse(body) as { page?: string; caption?: string; box?: unknown };
      const b = Array.isArray(d.box) ? d.box.map(Number) : [];
      const box = b.length === 4 && b.every((v) => Number.isFinite(v) && v >= 0 && v <= 1) && b[2]! > b[0]! && b[3]! > b[1]! ? (b as FigureBox) : undefined;
      return { page: String(d.page ?? ""), caption: String(d.caption ?? "").slice(0, 300), box };
    } catch {
      return null;
    }
  }, [body]);
  const [img, setImg] = useState<string | null>(null);
  const [text, setText] = useState<{ title: string; text: string; page: number } | null>(null);
  const [state, setState] = useState<"loading" | "done" | "missing">("loading");
  const boxKey = spec?.box?.join(",") ?? "";

  useEffect(() => {
    let live = true;
    let url: string | null = null;
    if (!spec?.page || !resolve) {
      setState("missing");
      return;
    }
    setState("loading");
    resolve(spec.page, spec.box)
      .then(async (src) => {
        if (!live) return;
        if (!src) return setState("missing");
        if (src.kind === "text") {
          setText({ title: src.title, text: src.text, page: src.page });
          return setState("done");
        }
        if (src.kind === "image") {
          url = URL.createObjectURL(src.blob);
          setImg(url);
          setText({ title: src.title, text: "", page: src.page });
          return setState("done");
        }
        setImg(await renderPdfFigure(src.blob, src.page, spec.box));
        if (!live) return;
        setText({ title: src.title, text: "", page: src.page });
        setState("done");
      })
      .catch(() => live && setState("missing"));
    return () => {
      live = false;
      if (url) URL.revokeObjectURL(url);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [spec?.page, boxKey, resolve]);

  if (!spec) return <FigureProblem title="Slide" message="The slide reference could not be read." code={body} />;
  const cropped = Boolean(spec.box);
  return (
    <figure className={`note-figure note-slide ${cropped ? "note-slide-crop" : "note-slide-page"}`} data-loading={state === "loading" ? "true" : undefined}>
      {state === "loading" && <p className="text-xs text-muted">Loading the slide…</p>}
      {img && <img src={img} alt={spec.caption || `Slide ${text?.page ?? ""}`} className="note-slide-img" />}
      {!img && text?.text && (
        <div className="rounded-lg border border-line bg-mist/50 p-4 text-sm whitespace-pre-wrap dark:bg-dark-bg">
          <p className="mb-2 text-xs font-semibold text-muted">
            {text.title}, slide {text.page} (text)
          </p>
          {text.text.slice(0, 1500)}
        </div>
      )}
      {state === "missing" && <p className="rounded-lg border border-dashed border-line p-3 text-xs text-muted">Slide {spec.page} is not available here.</p>}
      <Caption label={label} text={spec.caption || undefined} source={text?.title ? `${text.title}, slide ${text.page}` : undefined} />
    </figure>
  );
}

/**
 * A PDF page as a picture, or only the figure's box cut out of it. The crop is drawn at a resolution
 * that keeps about 1,600 pixels across the figure, so lines and labels stay sharp in print.
 */
async function renderPdfFigure(blob: Blob, pageNo: number, box?: FigureBox): Promise<string> {
  const pdfjs = await import("pdfjs-dist");
  pdfjs.GlobalWorkerOptions.workerSrc = "/pdfjs/pdf.worker.min.mjs";
  const doc = await pdfjs.getDocument({ data: new Uint8Array(await blob.arrayBuffer()) }).promise;
  try {
    const page = await doc.getPage(Math.min(Math.max(1, pageNo), doc.numPages));
    const vp1 = page.getViewport({ scale: 1 });
    const frac = box ? Math.max(0.05, box[2] - box[0]) : 1;
    const scale = Math.min(box ? 5 : 2, Math.max(1, (box ? 1600 : 1100) / (vp1.width * frac)));
    const vp = page.getViewport({ scale });
    const c = document.createElement("canvas");
    c.width = Math.ceil(vp.width);
    c.height = Math.ceil(vp.height);
    await page.render({ canvas: c, canvasContext: c.getContext("2d")!, viewport: vp }).promise;
    if (!box) return c.toDataURL("image/png");
    const x = Math.floor(box[0] * c.width);
    const y = Math.floor(box[1] * c.height);
    const w = Math.max(1, Math.ceil((box[2] - box[0]) * c.width));
    const h = Math.max(1, Math.ceil((box[3] - box[1]) * c.height));
    const out = document.createElement("canvas");
    out.width = w;
    out.height = h;
    const ctx = out.getContext("2d")!;
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(c, x, y, w, h, 0, 0, w, h);
    return out.toDataURL("image/png");
  } finally {
    void doc.cleanup?.();
  }
}

// ---------------------------------------------------------------------------
// Placeholders and problems
// ---------------------------------------------------------------------------
function PlaceholderFigure({ body }: { body: string }) {
  let d: { description?: string; source?: string } = {};
  try {
    d = JSON.parse(body);
  } catch {
    d = { description: body };
  }
  return (
    <figure className="note-figure note-placeholder">
      <p className="note-callout-title">Figure to add</p>
      <p>{String(d.description ?? "").slice(0, 500)}</p>
      {d.source && <p className="text-xs text-muted">From {String(d.source).slice(0, 60)}</p>}
    </figure>
  );
}

function FigureProblem({ title, message, code }: { title: string; message: string; code: string }) {
  return (
    <figure className="note-figure note-placeholder">
      <p className="note-callout-title">{title} not shown</p>
      <p className="text-sm">{message}</p>
      <details className="mt-1 text-xs">
        <summary className="cursor-pointer text-muted">Show what was written</summary>
        <pre className="mt-1 overflow-auto whitespace-pre-wrap">{code.slice(0, 2000)}</pre>
      </details>
    </figure>
  );
}
