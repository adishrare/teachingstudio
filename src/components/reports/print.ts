/**
 * Printing a report as PDF (the browser's Print → Save as PDF).
 *
 * The report's element is copied into a print-only page with the Wingfold Edu header (bird, name, report
 * title, course, date), a footer with page numbers, and — for every report except the CV — the
 * origami-bird watermark in the middle of each page. Everything else on screen is hidden while printing.
 */
const BIRD = "/brand/eduloom-bird.webp";

export interface PrintOptions {
  /** Shown in the header; defaults to the element's data-report-title. */
  title?: string;
  /** A second header line, e.g. the course. */
  subtitle?: string;
  /** The CV prints without the watermark or the Wingfold Edu header. */
  watermark?: boolean;
  header?: boolean;
  /** "Prepared by" line under the title: the teacher who prints the report (see preparedBy). */
  preparedBy?: string;
}

/**
 * The "Prepared by" line for a teacher's report: name, designation and department from the Profile,
 * so a course shared by two or three teachers shows whose plan or report it is. Empty when the
 * Profile has no name yet.
 */
export function preparedBy(profile?: { fullName?: string; designation?: string; department?: string }): string {
  const name = profile?.fullName?.trim();
  if (!name) return "";
  return [name, profile?.designation?.trim(), profile?.department?.trim()].filter(Boolean).join(", ");
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  e.className = cls;
  if (text) e.textContent = text;
  return e;
}

/** Copy form values into the copy, so dates and selections print as they look. */
function freezeInputs(src: HTMLElement, copy: HTMLElement) {
  const a = src.querySelectorAll("input, select, textarea");
  const b = copy.querySelectorAll("input, select, textarea");
  a.forEach((node, i) => {
    const target = b[i] as HTMLElement | undefined;
    if (!target) return;
    const value =
      node instanceof HTMLSelectElement ? (node.selectedOptions[0]?.textContent ?? "") : node instanceof HTMLInputElement && (node.type === "checkbox" || node.type === "radio") ? (node.checked ? "✓" : "") : (node as HTMLInputElement).value;
    target.replaceWith(el("span", "print-value", value || "—"));
  });
}

export function printReport(target: string | HTMLElement, opts: PrintOptions = {}) {
  const src = typeof target === "string" ? document.getElementById(target) : target;
  if (!src) return;
  document.getElementById("print-root")?.remove();

  const root = el("div", "print-root");
  root.id = "print-root";
  const watermark = opts.watermark !== false;
  if (watermark) {
    const wm = el("img", "print-watermark");
    wm.src = BIRD;
    wm.alt = "";
    root.appendChild(wm);
  }

  if (opts.header !== false) {
    const head = el("header", "print-head");
    const brand = el("div", "print-brand");
    const logo = el("img", "print-logo");
    logo.src = BIRD;
    logo.alt = "";
    const words = el("div", "");
    const name = el("p", "print-name");
    name.append(el("span", "print-edu", "Wingfold"), el("span", "print-loom", " Edu"));
    words.append(name, el("p", "print-tag", "Teach · Learn · Grow"));
    brand.append(logo, words);
    const meta = el("div", "print-meta");
    meta.append(el("p", "print-title", opts.title ?? src.dataset.reportTitle ?? document.title));
    if (opts.subtitle ?? src.dataset.reportSubtitle) meta.append(el("p", "print-sub", opts.subtitle ?? src.dataset.reportSubtitle));
    const by = opts.preparedBy ?? src.dataset.reportBy;
    if (by) {
      const line = el("p", "print-by", "Prepared by ");
      line.append(el("strong", "", by));
      meta.append(line);
    }
    meta.append(el("p", "print-date", `Generated ${new Date().toLocaleDateString("en-IN", { day: "numeric", month: "long", year: "numeric" })}`));
    head.append(brand, meta);
    root.appendChild(head);
  }

  const body = el("main", "print-body");
  const copy = src.cloneNode(true) as HTMLElement;
  copy.removeAttribute("id");
  copy.hidden = false;
  copy.classList.remove("hidden", "sr-only");
  copy.querySelectorAll("[data-print-hide]").forEach((n) => n.remove());
  freezeInputs(src, copy);
  // Canvases (charts drawn by code) are copied as pictures.
  src.querySelectorAll("canvas").forEach((c, i) => {
    const img = el("img", "");
    try {
      img.src = (c as HTMLCanvasElement).toDataURL("image/png");
      copy.querySelectorAll("canvas")[i]?.replaceWith(img);
    } catch {
      /* tainted canvas: leave it */
    }
  });
  body.appendChild(copy);
  root.appendChild(body);
  if (opts.header !== false) root.appendChild(el("footer", "print-foot", "Wingfold Edu · Where teaching takes flight"));

  document.body.appendChild(root);
  document.body.classList.add("printing-report");
  const done = () => {
    document.body.classList.remove("printing-report");
    root.remove();
    window.removeEventListener("afterprint", done);
  };
  window.addEventListener("afterprint", done);
  // Let the logo load before the print dialog takes its snapshot.
  const imgs = Array.from(root.querySelectorAll("img"));
  Promise.all(imgs.map((i) => (i.complete ? Promise.resolve() : new Promise((r) => ((i.onload = r), (i.onerror = r)))))).then(() => {
    window.print();
  });
}
