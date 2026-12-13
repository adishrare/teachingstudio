"use client";

/** Opens the back camera inside the app and reads one assessment QR code from the classroom screen. */
import { useEffect, useRef, useState } from "react";
import jsQR from "jsqr";
import { X } from "lucide-react";
import { parseCaQr } from "@/lib/continuous-assessment";

export function QrScanner({ onFound, onClose }: { onFound: (code: { sessionId: string; token: string }) => void; onClose: () => void }) {
  const ref = useRef<HTMLVideoElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [wrong, setWrong] = useState(false);
  const done = useRef(false);
  const found = useRef(onFound);
  found.current = onFound;

  useEffect(() => {
    let stream: MediaStream | null = null;
    let gone = false;
    if (!navigator.mediaDevices) setError("This browser cannot open the camera.");
    navigator.mediaDevices
      ?.getUserMedia({ video: { facingMode: "environment", width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: false })
      .then((s) => {
        if (gone) return s.getTracks().forEach((t) => t.stop());
        stream = s;
        if (ref.current) {
          ref.current.srcObject = s;
          void ref.current.play().catch(() => undefined);
        }
      })
      .catch(() => setError("The camera could not be opened. Allow camera access for this site and try again."));
    // The phone's own reader (fast and sharp) where the browser has one; jsQR everywhere else.
    type Detector = { detect: (v: HTMLVideoElement) => Promise<{ rawValue: string }[]> };
    const Native = (window as unknown as { BarcodeDetector?: new (o: { formats: string[] }) => Detector }).BarcodeDetector;
    const native = Native ? new Native({ formats: ["qr_code"] }) : null;
    let busy = false;
    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    const timer = window.setInterval(() => {
      const v = ref.current;
      if (!v || !ctx || done.current || v.videoWidth === 0) return;
      const accept = (text: string) => {
        const parsed = parseCaQr(text);
        if (parsed) {
          done.current = true;
          navigator.vibrate?.(30);
          found.current(parsed);
        } else setWrong(true);
      };
      if (native) {
        if (busy) return;
        busy = true;
        native
          .detect(v)
          .then((r) => r[0] && accept(r[0].rawValue))
          .catch(() => undefined)
          .finally(() => (busy = false));
      }
      const w = Math.min(v.videoWidth, 1000);
      canvas.width = w;
      canvas.height = Math.round((v.videoHeight / v.videoWidth) * w);
      ctx.drawImage(v, 0, 0, canvas.width, canvas.height);
      const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const code = jsQR(img.data, img.width, img.height, { inversionAttempts: "attemptBoth" });
      if (code) accept(code.data);
    }, 100);
    return () => {
      gone = true;
      window.clearInterval(timer);
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, []);

  return (
    <div role="dialog" aria-label="Scan the QR code" className="fixed inset-0 z-50 flex flex-col bg-black/90 p-4">
      <div className="mx-auto flex w-full max-w-md items-center justify-between text-white">
        <p className="text-sm font-bold">Scan the QR code on the classroom screen</p>
        <button type="button" onClick={onClose} aria-label="Close scanner" className="rounded-full p-2 hover:bg-white/10">
          <X className="h-5 w-5" />
        </button>
      </div>
      <div className="mx-auto mt-3 w-full max-w-md flex-1">
        {error ? (
          <p role="alert" className="rounded-2xl bg-peach-tint px-5 py-4 text-sm font-bold text-rose">{error}</p>
        ) : (
          <div className="relative">
            <video ref={ref} playsInline muted className="aspect-[3/4] w-full rounded-2xl bg-ink object-cover" aria-label="Camera" />
            <div className="pointer-events-none absolute inset-[18%] rounded-2xl border-2 border-white/80" aria-hidden />
          </div>
        )}
        {wrong && !error && <p className="mt-3 text-center text-xs text-white/80">That is not an assessment code. Scan the one on the projector.</p>}
      </div>
    </div>
  );
}
