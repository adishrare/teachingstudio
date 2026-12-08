"use client";

/**
 * In-app viewer for study materials (SM-11, SM-18): PDFs and images are shown in the page;
 * other files can be downloaded where the teacher allows it.
 */
import { useEffect, useRef, useState } from "react";
import { Download, X } from "lucide-react";
import { saveBlob } from "@/lib/material-storage";

export interface ViewerFile {
  title: string;
  fileName: string;
  mimeType: string;
  blob: Blob;
  allowDownload: boolean;
}

export function MaterialViewer({ file, onClose }: { file: ViewerFile; onClose: () => void }) {
  const [url, setUrl] = useState<string | null>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const isPdf = file.mimeType === "application/pdf" || file.fileName.toLowerCase().endsWith(".pdf");
  const isImage = file.mimeType.startsWith("image/");

  useEffect(() => {
    // A typed blob, so the browser's PDF viewer opens it inline.
    const typed = isPdf ? new Blob([file.blob], { type: "application/pdf" }) : file.blob;
    const u = URL.createObjectURL(typed);
    setUrl(u);
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => {
      URL.revokeObjectURL(u);
      window.removeEventListener("keydown", onKey);
    };
  }, [file, isPdf, onClose]);

  return (
    <div role="dialog" aria-modal="true" aria-label={file.title} className="fixed inset-0 z-50 flex flex-col bg-ink/70 p-2 sm:p-6 dark:bg-black/70">
      <div className="mx-auto flex h-full w-full max-w-6xl flex-col overflow-hidden rounded-xl bg-white shadow-xl dark:bg-dark-card">
        <div className="flex items-center justify-between gap-3 border-b border-line px-4 py-3">
          <p className="min-w-0 truncate font-semibold">{file.title}</p>
          <div className="flex shrink-0 items-center gap-2">
            {file.allowDownload && (
              <button
                type="button"
                onClick={() => saveBlob(file.blob, file.fileName)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-line px-3 py-1.5 text-sm font-semibold hover:border-clay"
              >
                <Download className="h-4 w-4" /> Download
              </button>
            )}
            <button ref={closeRef} type="button" onClick={onClose} aria-label="Close" className="rounded-lg p-2 text-muted hover:bg-mist hover:text-ink">
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>
        <div className="min-h-0 flex-1 bg-mist/40" onContextMenu={file.allowDownload ? undefined : (e) => e.preventDefault()}>
          {url && isPdf && (
            <iframe
              title={file.title}
              src={file.allowDownload ? url : `${url}#toolbar=0&navpanes=0`}
              className="h-full w-full"
            />
          )}
          {url && isImage && (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={url} alt={file.title} className="mx-auto h-full max-h-full w-auto object-contain" draggable={false} />
          )}
          {!isPdf && !isImage && (
            <div className="flex h-full items-center justify-center p-8 text-center text-sm text-muted">
              {file.allowDownload
                ? "This file type opens in its own app. Use Download to open it."
                : "This file type cannot be shown here, and your teacher has turned off downloads for it. Ask your teacher for a PDF version."}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
