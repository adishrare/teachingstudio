"use client";

/**
 * Google returns here after the teacher allows (or refuses) Drive access. The one-time code goes back
 * to the Wingfold Edu window that opened this one (same origin only), and this window closes.
 */
import { useEffect, useState } from "react";
import { DRIVE_MESSAGE } from "@/lib/google-drive";

export default function DriveCallbackPage() {
  const [text, setText] = useState("Connecting Google Drive…");
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const msg = { type: DRIVE_MESSAGE, code: q.get("code"), state: q.get("state"), error: q.get("error") };
    if (window.opener && !window.opener.closed) {
      window.opener.postMessage(msg, window.location.origin);
      setText(msg.error ? "Google Drive was not connected. You can close this window." : "Done. You can close this window.");
      setTimeout(() => window.close(), 300);
    } else {
      setText("Open Wingfold Edu and use “Connect Google Drive” on your Profile page.");
    }
  }, []);
  return (
    <main className="flex min-h-screen items-center justify-center p-6 text-sm">
      <p role="status">{text}</p>
    </main>
  );
}
