import type { Metadata } from "next";
import { DM_Mono, Manrope } from "next/font/google";
import type { ReactNode } from "react";
import "./globals.css";

const manrope = Manrope({
  subsets: ["latin"],
  variable: "--font-manrope",
  weight: ["400", "500", "600", "700", "800"],
});

const dmMono = DM_Mono({
  subsets: ["latin"],
  variable: "--font-dm-mono",
  weight: ["400", "500"],
});

export const metadata: Metadata = {
  title: "MATRIX | Complete AI Operating System",
  description:
    "Multi-model, tool-using personal and business AI operating system for research, operations, finance, procurement, Gmail, Calendar, and guided execution.",
  icons: {
    icon: "/favicon.svg",
  },
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className={`${manrope.variable} ${dmMono.variable}`}>
      <body className="min-h-screen bg-[#080c09] text-[#eef4ec] antialiased">
        {children}
      </body>
    </html>
  );
}
