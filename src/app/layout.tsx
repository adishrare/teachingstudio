import type { Metadata, Viewport } from "next";
import { Lato, Noto_Serif_Devanagari } from "next/font/google";
import "./globals.css";
import { ThemeProvider } from "@/components/ThemeProvider";

const lato = Lato({
  subsets: ["latin"],
  weight: ["400", "700", "900"],
  variable: "--font-lato",
  display: "swap",
});

const notoDevanagari = Noto_Serif_Devanagari({
  subsets: ["devanagari"],
  weight: ["400", "600"],
  variable: "--font-noto-devanagari",
  display: "swap",
});

// LP-10 & LP-17: Page title and description
export const metadata: Metadata = {
  title: "The Teaching Studio — Let the teacher enlighten",
  description:
    "Teach more. Document less. The all-in-one teaching studio for HITK faculty and students — live class assessment, AI class notes and automatic CO–PO attainment, aligned with NEP 2020, NBA and NAAC.",
  manifest: "/manifest.json",
};

export const viewport: Viewport = {
  themeColor: "#3E5570",
  width: "device-width",
  initialScale: 1,
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className={`${lato.variable} ${notoDevanagari.variable}`}>
      <body className="min-h-screen antialiased">
        <ThemeProvider>{children}</ThemeProvider>
      </body>
    </html>
  );
}
