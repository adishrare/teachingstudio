/** The origami bird, the app's logo, on a light tile so it reads in both light and dark mode. */
export function BrandMark({ size = 36, className = "" }: { size?: number; className?: string }) {
  const inner = Math.round(size * 0.84);
  return (
    <span
      className={`inline-flex shrink-0 items-center justify-center rounded-xl bg-linen ring-1 ring-stone/70 dark:ring-0 ${className}`}
      style={{ width: size, height: size }}
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/brand/bird-256.png" alt="" width={inner} height={inner} decoding="async" />
    </span>
  );
}
