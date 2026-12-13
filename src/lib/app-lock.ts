/**
 * App lock: the phone's own fingerprint, face or screen-lock check before Wingfold Edu opens again on this device.
 * It uses the browser's built-in device authenticator (WebAuthn). It protects an unlocked, borrowed or lost phone;
 * it is not a sign-in factor and is never sent to the server. The native app package may later replace the
 * `unlock` call with the platform's own biometric prompt without changing the rest.
 */

export const LOCK_AFTER_MS = 2 * 60 * 1000; // away from the app for two minutes
const KEY = (uid: string) => `ts_applock:${uid}`;

/** Pure rule: must the lock screen show now? */
export function lockDue(o: { enabled: boolean; unlockedAt: number | null; hiddenAt: number | null; now: number }): boolean {
  if (!o.enabled) return false;
  if (o.unlockedAt === null) return true; // fresh start of the app
  if (o.hiddenAt !== null && o.now - o.hiddenAt >= LOCK_AFTER_MS) return true;
  return false;
}

function bytesToB64(b: ArrayBuffer): string {
  return btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
function b64ToBytes(s: string): Uint8Array {
  const pad = s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4);
  return Uint8Array.from(atob(pad), (c) => c.charCodeAt(0));
}

export async function lockSupported(): Promise<boolean> {
  try {
    if (typeof window === "undefined" || !window.PublicKeyCredential || !navigator.credentials) return false;
    return await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable();
  } catch {
    return false;
  }
}

export function lockEnabled(uid: string): boolean {
  try {
    return !!localStorage.getItem(KEY(uid));
  } catch {
    return false;
  }
}

/** Ask the device to create a lock key for this person (this shows the fingerprint/face/PIN prompt once). */
export async function enableLock(uid: string, email: string): Promise<boolean> {
  try {
    const cred = (await navigator.credentials.create({
      publicKey: {
        challenge: crypto.getRandomValues(new Uint8Array(32)),
        rp: { name: "Wingfold Edu" },
        user: { id: new TextEncoder().encode(uid).slice(0, 64), name: email || "Wingfold Edu user", displayName: email || "Wingfold Edu user" },
        pubKeyCredParams: [{ type: "public-key", alg: -7 }, { type: "public-key", alg: -257 }],
        authenticatorSelection: { authenticatorAttachment: "platform", userVerification: "required", residentKey: "discouraged" },
        timeout: 60000,
      },
    })) as PublicKeyCredential | null;
    if (!cred) return false;
    localStorage.setItem(KEY(uid), bytesToB64(cred.rawId));
    return true;
  } catch {
    return false;
  }
}

export function disableLock(uid: string): void {
  try {
    localStorage.removeItem(KEY(uid));
  } catch {
    /* storage unavailable */
  }
}

/** Ask the device to confirm it is the owner. True only when the device check passed. */
export async function unlock(uid: string): Promise<boolean> {
  try {
    const id = localStorage.getItem(KEY(uid));
    if (!id) return true;
    const a = await navigator.credentials.get({
      publicKey: {
        challenge: crypto.getRandomValues(new Uint8Array(32)),
        allowCredentials: [{ type: "public-key", id: b64ToBytes(id) as BufferSource }],
        userVerification: "required",
        timeout: 60000,
      },
    });
    return !!a;
  } catch {
    return false;
  }
}
