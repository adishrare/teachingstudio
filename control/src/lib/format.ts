/** Amounts are stored in the smallest unit (paise). */
const SYMBOL: Record<string, string> = { INR: "₹", USD: "$", EUR: "€" };

export function money(minor: number, currency = "INR"): string {
  const sign = minor < 0 ? "-" : "";
  const v = Math.abs(minor) / 100;
  return `${sign}${SYMBOL[currency] ?? currency + " "}${v.toLocaleString("en-IN", { minimumFractionDigits: v % 1 ? 2 : 0, maximumFractionDigits: 2 })}`;
}

/** "499", "499.5" or "1,499.00" to paise. Returns null for anything else. */
export function toMinor(input: string): number | null {
  const s = input.replace(/[,\s₹]/g, "");
  if (!/^\d+(\.\d{1,2})?$/.test(s)) return null;
  return Math.round(parseFloat(s) * 100);
}

export const day = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" }) : "none");
export const stamp = (iso: string) => new Date(iso).toLocaleString("en-IN", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });

export const CHANNEL: Record<string, string> = { contract: "Contract", play_store: "Play Store", app_store: "App Store", razorpay: "Razorpay", manual: "Manual" };

/** Net of refunds. */
export function netMinor(rows: { kind: string; amount_minor: number; status: string }[]): number {
  return rows.filter((r) => r.status === "succeeded").reduce((a, r) => a + (r.kind === "refund" ? -r.amount_minor : r.amount_minor), 0);
}

export function csv(rows: (string | number | null)[][]): string {
  return rows.map((r) => r.map((c) => `"${String(c ?? "").replace(/"/g, '""')}"`).join(",")).join("\r\n");
}
