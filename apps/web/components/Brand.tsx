"use client";

import Link from "next/link";

export function MatrixLogo({
  href = "/",
  compact = false,
  onClick,
}: {
  href?: string;
  compact?: boolean;
  onClick?: () => void;
}) {
  return (
    <Link
      href={href}
      onClick={onClick}
      className={`matrix-brand-link group inline-flex w-fit items-center whitespace-nowrap select-none ${
        compact ? "justify-center gap-0" : "gap-2.5"
      }`}
      aria-label="Matrix home"
      title="MATRIX"
    >
      <span
        className="matrix-brand-badge relative inline-flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-[10px]"
        aria-hidden="true"
      >
        <svg
          viewBox="0 0 40 40"
          fill="none"
          className="matrix-brand-svg relative z-10 h-5 w-5"
        >
          <path
            d="M4 30V10L14 22L20 14L26 22L36 10V30"
            stroke="#c6f879"
            strokeWidth="3.8"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </span>

      {!compact && (
        <span className="matrix-brand-wordmark text-[23px] font-extrabold leading-none tracking-[-0.08em]">
          matrix<span className="matrix-brand-dot">.</span>
        </span>
      )}
    </Link>
  );
}

export function SectionLabel({
  children,
  light = false,
}: {
  children: React.ReactNode;
  light?: boolean;
}) {
  return (
    <div
      className={`font-mono-label flex items-center gap-3 text-[11px] font-medium uppercase tracking-[0.13em] ${
        light ? "text-[#4a7650]" : "text-[#c6f879]"
      }`}
    >
      <span className="h-[1px] w-[22px] flex-none bg-current" />
      <span>{children}</span>
    </div>
  );
}
