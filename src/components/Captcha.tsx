"use client";

/** The bot check (Cloudflare Turnstile). Shows nothing when no site key is set. `onToken(null)` means the token expired or failed. */
import { useEffect, useRef } from "react";
import { CAPTCHA_SITE_KEY, captchaEnabled } from "@/lib/captcha";

interface TurnstileApi {
  render: (el: HTMLElement, o: Record<string, unknown>) => string;
  reset: (id?: string) => void;
  remove: (id?: string) => void;
}
declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

const SRC = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
let loading: Promise<void> | null = null;
function loadScript(): Promise<void> {
  if (window.turnstile) return Promise.resolve();
  loading ??= new Promise<void>((resolve, reject) => {
    const s = document.createElement("script");
    s.src = SRC;
    s.async = true;
    s.onload = () => resolve();
    s.onerror = () => {
      loading = null;
      reject(new Error("captcha script"));
    };
    document.head.appendChild(s);
  });
  return loading;
}

export function Captcha({ onToken, resetKey = 0 }: { onToken: (t: string | null) => void; resetKey?: number }) {
  const box = useRef<HTMLDivElement>(null);
  const id = useRef<string | null>(null);
  const cb = useRef(onToken);
  cb.current = onToken;

  useEffect(() => {
    if (!captchaEnabled || !box.current) return;
    let gone = false;
    void loadScript()
      .then(() => {
        if (gone || !box.current || !window.turnstile) return;
        id.current = window.turnstile.render(box.current, {
          sitekey: CAPTCHA_SITE_KEY,
          callback: (t: string) => cb.current(t),
          "expired-callback": () => cb.current(null),
          "error-callback": () => cb.current(null),
          theme: "auto",
        });
      })
      .catch(() => cb.current(null));
    return () => {
      gone = true;
      if (id.current) window.turnstile?.remove(id.current);
      id.current = null;
    };
  }, []);

  // A token works once: ask for a fresh one after each attempt.
  useEffect(() => {
    if (resetKey > 0 && id.current) {
      cb.current(null);
      window.turnstile?.reset(id.current);
    }
  }, [resetKey]);

  if (!captchaEnabled) return null;
  return <div ref={box} className="min-h-[65px]" aria-label="Security check" />;
}
