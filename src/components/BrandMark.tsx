/**
 * The EduLoom mark: an origami bird whose wing is woven from threads —
 * weaving intelligence into education. The artwork is a transparent PNG in /public/brand.
 */
const BIRD_SRC = "/brand/eduloom-bird.webp";

export function BrandMark({ size = 36, className = "" }: { size?: number; className?: string }) {
  return (
    // eslint-disable-next-line @next/next/no-img-element -- static export, no image optimiser
    <img
      src={BIRD_SRC}
      width={size}
      height={size}
      alt=""
      aria-hidden="true"
      decoding="async"
      className={`shrink-0 select-none object-contain ${className}`}
    />
  );
}

/**
 * The full lockup: bird | EduLoom, with EDUCATION · INTEGRATION underneath.
 * The large size also carries the brand line, "Weaving Intelligence into Education".
 */
export function BrandLockup({ size = "sm", className = "" }: { size?: "sm" | "lg"; className?: string }) {
  const lg = size === "lg";
  return (
    <span className={`${lg ? "flex w-fit gap-3 sm:gap-6" : "inline-flex gap-2.5"} items-center ${className}`}>
      <BrandMark size={lg ? 76 : 40} className={lg ? "sm:h-[132px] sm:w-[132px]" : ""} />
      <span aria-hidden="true" className={`self-stretch bg-sand ${lg ? "my-2 w-[2px]" : "my-1 w-px"}`} />
      <span className="leading-none">
        <span
          className={`block font-heading font-semibold tracking-[-0.02em] ${lg ? "text-[40px] sm:text-[60px]" : "text-[18px]"}`}
        >
          <span className="text-cocoa dark:text-linen">Edu</span>
          <span className="text-clay dark:text-sand">Loom</span>
        </span>
        <span
          className={`block whitespace-nowrap font-semibold uppercase text-cocoa/80 dark:text-stone ${lg ? "mt-2.5 text-[10.5px] tracking-[0.24em] sm:text-[13px] sm:tracking-[0.32em]" : "mt-1 text-[8.5px] tracking-[0.18em]"}`}
        >
          Education · Integration
        </span>
        {lg && (
          <span className="mt-2 block whitespace-nowrap font-heading text-[13px] font-medium italic text-clay dark:text-sand sm:text-[17px]">
            Weaving Intelligence into Education
          </span>
        )}
      </span>
    </span>
  );
}
