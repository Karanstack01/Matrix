import type { Metadata } from "next";
import { JetBrains_Mono, Plus_Jakarta_Sans } from "next/font/google";
import type { ReactNode } from "react";
import "./globals.css";

const plusJakartaSans = Plus_Jakarta_Sans({
  subsets: ["latin"],
  variable: "--font-manrope",
  weight: ["400", "500", "600", "700", "800"],
});

const jetBrainsMono = JetBrains_Mono({
  subsets: ["latin"],
  variable: "--font-dm-mono",
  weight: ["400", "500", "600", "700"],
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
    <html lang="en" className={`${plusJakartaSans.variable} ${jetBrainsMono.variable}`}>
      <body className="min-h-screen bg-[#080c09] text-[#eef4ec] antialiased">
        {children}
      </body>
    </html>
  );
}
