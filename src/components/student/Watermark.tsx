"use client";

/** A faint, repeated line over what a student reads: the teacher's name and the date the material was uploaded or published. It never takes clicks. */
export function Watermark({ label }: { label: string }) {
  const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  const text = label.slice(0, 70);
  const svg = `<svg xmlns='http://www.w3.org/2000/svg' width='360' height='220'><text x='20' y='120' transform='rotate(-24 180 110)' font-family='sans-serif' font-size='17' font-weight='600' fill='rgba(60,40,35,0.10)'>${esc(text)}</text></svg>`;
  return (
    <div
      aria-hidden="true"
      data-watermark
      className="pointer-events-none absolute inset-0 z-10 select-none"
      style={{ backgroundImage: `url("data:image/svg+xml;utf8,${encodeURIComponent(svg)}")`, backgroundRepeat: "repeat" }}
    />
  );
}
