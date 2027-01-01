/**
 * Runs only on the Wingfold Edu website. When the extension asks, it lends the extension the person's current
 * short-lived sign-in (the access token), so the person does not sign in a second time. It never gives out the
 * refresh token. Only the extension itself can ask (page scripts cannot reach this listener).
 */
import { sessionFromStorage } from "./shared";

/* eslint-disable @typescript-eslint/no-explicit-any */
const api: any = (globalThis as any).browser ?? (globalThis as any).chrome;

function read() {
  const entries: [string, string | null][] = [];
  for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k) entries.push([k, localStorage.getItem(k)]); }
  return sessionFromStorage(entries);
}

api.runtime.onMessage.addListener((msg: { type?: string }, sender: { id?: string }, reply: (r: unknown) => void) => {
  if (sender.id !== api.runtime.id || msg?.type !== "wingfold:session") return undefined;
  // The page refreshes its own sign-in when it opens; wait a few seconds for it if the stored one has run out.
  let tries = 0;
  const tick = () => {
    const s = read();
    if (s || ++tries > 10) reply({ session: s });
    else setTimeout(tick, 500);
  };
  tick();
  return true;
});
