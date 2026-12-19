import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import "./globals.css";
import { ThemeProvider } from "@/components/ThemeProvider";

// Fonts are bundled from npm (@fontsource) instead of fetched from Google at build time:
// builds no longer depend on Google's servers, and visitors' browsers never contact Google (privacy).
const inter = localFont({
  src: [
    { path: "../../node_modules/@fontsource/inter/files/inter-latin-400-normal.woff2", weight: "400", style: "normal" },
    { path: "../../node_modules/@fontsource/inter/files/inter-latin-500-normal.woff2", weight: "500", style: "normal" },
    { path: "../../node_modules/@fontsource/inter/files/inter-latin-600-normal.woff2", weight: "600", style: "normal" },
    { path: "../../node_modules/@fontsource/inter/files/inter-latin-700-normal.woff2", weight: "700", style: "normal" },
  ],
  variable: "--font-inter",
  display: "swap",
});

const jakarta = localFont({
  src: [
    { path: "../../node_modules/@fontsource/plus-jakarta-sans/files/plus-jakarta-sans-latin-600-normal.woff2", weight: "600", style: "normal" },
    { path: "../../node_modules/@fontsource/plus-jakarta-sans/files/plus-jakarta-sans-latin-700-normal.woff2", weight: "700", style: "normal" },
    { path: "../../node_modules/@fontsource/plus-jakarta-sans/files/plus-jakarta-sans-latin-800-normal.woff2", weight: "800", style: "normal" },
  ],
  variable: "--font-jakarta",
  display: "swap",
});

const notoDevanagari = localFont({
  src: [
    { path: "../../node_modules/@fontsource/noto-serif-devanagari/files/noto-serif-devanagari-devanagari-400-normal.woff2", weight: "400", style: "normal" },
    { path: "../../node_modules/@fontsource/noto-serif-devanagari/files/noto-serif-devanagari-devanagari-600-normal.woff2", weight: "600", style: "normal" },
  ],
  variable: "--font-noto-devanagari",
  display: "swap",
  preload: false,
});

// Class notes are set like a textbook chapter: a book serif for the text (with italics for emphasis).
const bookSerif = localFont({
  src: [
    { path: "../../node_modules/@fontsource/source-serif-4/files/source-serif-4-latin-400-normal.woff2", weight: "400", style: "normal" },
    { path: "../../node_modules/@fontsource/source-serif-4/files/source-serif-4-latin-400-italic.woff2", weight: "400", style: "italic" },
    { path: "../../node_modules/@fontsource/source-serif-4/files/source-serif-4-latin-600-normal.woff2", weight: "600", style: "normal" },
    { path: "../../node_modules/@fontsource/source-serif-4/files/source-serif-4-latin-700-normal.woff2", weight: "700", style: "normal" },
    { path: "../../node_modules/@fontsource/source-serif-4/files/source-serif-4-latin-700-italic.woff2", weight: "700", style: "italic" },
  ],
  variable: "--font-book-serif",
  display: "swap",
  preload: false,
});

// LP-10 & LP-17: Page title and description
export const metadata: Metadata = {
  title: "Wingfold Edu — Where teaching takes flight",
  description:
    "Wingfold Edu — Teach · Learn · Grow. Teach more. Document less. Live class assessment, AI questions from your study materials and automatic CO–PO attainment for colleges and universities, aligned with NEP 2020, NBA and NAAC.",
  manifest: "/manifest.json",
  icons: {
    icon: [
      { url: "/brand/favicon-32.png", sizes: "32x32", type: "image/png" },
      { url: "/brand/icon-192.png", sizes: "192x192", type: "image/png" },
    ],
    apple: "/brand/apple-touch-icon.png",
  },
};

export const viewport: Viewport = {
  themeColor: "#723E31",
  width: "device-width",
  initialScale: 1,
};

const THEME_BOOT = `(function(){try{var d=document.documentElement,l=localStorage;if(l.getItem("ts_palette")==="classic")d.classList.remove("theme-simple");if(l.getItem("ts_theme")==="dark")d.classList.add("dark");var t=l.getItem("ts_text_size");if(t==="large")d.style.fontSize="115%";else if(t==="larger")d.style.fontSize="130%";}catch(e){}})();`;

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" suppressHydrationWarning className={`theme-simple ${inter.variable} ${jakarta.variable} ${notoDevanagari.variable} ${bookSerif.variable}`}>
      <head>
        {/* Runs before the first paint: the page starts in the Simple palette, and a saved choice (Classic, dark, text size) is applied at once, so nothing flashes. */}
        <script dangerouslySetInnerHTML={{ __html: THEME_BOOT }} />
      </head>
      <body className="min-h-screen antialiased">
        <ThemeProvider>{children}</ThemeProvider>
      </body>
    </html>
  );
}
