/** ST-10: before a live assessment, check the phone's connection is good enough to answer within the time limit. */
import { getSupabaseClient } from "./supabase";

export interface ConnectionReading { online: boolean; rttMs: number[]; effectiveType?: string; saveData?: boolean }
export type ConnectionLevel = "good" | "slow" | "offline";
export interface ConnectionVerdict { level: ConnectionLevel; medianMs: number | null; message: string }

/** Pure judgement from the readings. Over 1.5 s for a reply, or a 2G-type link, will often miss a 30-second question. */
export function judgeConnection(r: ConnectionReading): ConnectionVerdict {
  if (!r.online || r.rttMs.length === 0) return { level: "offline", medianMs: null, message: "You seem to be offline. Join a Wi-Fi or mobile network before the first question." };
  const sorted = [...r.rttMs].sort((a, b) => a - b);
  const medianMs = sorted[Math.floor(sorted.length / 2)]!;
  const poorLink = r.effectiveType === "slow-2g" || r.effectiveType === "2g";
  if (poorLink || medianMs > 1500) return { level: "slow", medianMs, message: "Your connection is slow. Answers may arrive too late. Move closer to the router, switch to Wi-Fi or mobile data, and check again." };
  if (medianMs > 800 || r.effectiveType === "3g") return { level: "slow", medianMs, message: "Your connection is a little slow. Short questions may be tight. Try a better network if you can." };
  return { level: "good", medianMs, message: "Your connection is good." };
}

/** Measures three quick round trips to the app's database service. Never throws. */
export async function measureConnection(): Promise<ConnectionVerdict> {
  const online = typeof navigator === "undefined" ? true : navigator.onLine;
  const c = typeof navigator === "undefined" ? undefined : (navigator as Navigator & { connection?: { effectiveType?: string; saveData?: boolean } }).connection;
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  const rtt: number[] = [];
  if (online && url && key && getSupabaseClient()) {
    for (let i = 0; i < 3; i++) {
      const t = performance.now();
      try {
        const r = await fetch(`${url.replace(/\/+$/, "")}/auth/v1/health`, { headers: { apikey: key }, cache: "no-store", signal: AbortSignal.timeout(6000) });
        if (r.ok) rtt.push(Math.round(performance.now() - t));
      } catch { /* a failed try counts as no reading */ }
    }
  } else if (online) {
    rtt.push(0);
  }
  return judgeConnection({ online, rttMs: rtt, effectiveType: c?.effectiveType, saveData: c?.saveData });
}
