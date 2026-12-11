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
        <span className="matrix-brand-wordmark text-[23px] font-extrabold leading-none tracking-[-0.045em]">
          matrix<span className="matrix-brand-dot">.</span>
        </span>
      )}
    </Link>
  );
}

export function MatrixOrb({
  size = 32,
  active = false,
  className = "",
}: {
  size?: number;
  active?: boolean;
  className?: string;
}) {
  return (
    <span
      style={{ width: size, height: size }}
      className={`matrix-orb relative inline-flex shrink-0 items-center justify-center rounded-full select-none ${
        active ? "matrix-orb-active" : ""
      } ${className}`}
      aria-hidden="true"
    >
      <span className="matrix-orb-glass" />
      <svg
        viewBox="0 0 64 64"
        fill="none"
        className="relative z-10 h-full w-full p-[10%]"
      >
        <defs>
          <radialGradient id="matrixOrbGlow" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="rgba(198, 248, 121, 0.28)" />
            <stop offset="65%" stopColor="rgba(198, 248, 121, 0.06)" />
            <stop offset="100%" stopColor="rgba(198, 248, 121, 0)" />
          </radialGradient>
        </defs>
        <circle cx="32" cy="32" r="28" fill="url(#matrixOrbGlow)" />
        {/* Outer rotating segmented ring */}
        <circle
          cx="32"
          cy="32"
          r="25"
          stroke="#c6f879"
          strokeOpacity="0.82"
          strokeWidth="2.1"
          strokeDasharray="118 22"
          strokeLinecap="round"
          className="matrix-orb-ring-outer"
        />
        {/* Middle counter-rotating orbital ring */}
        <circle
          cx="32"
          cy="32"
          r="18"
          stroke="#b8f46a"
          strokeOpacity="0.65"
          strokeWidth="1.9"
          strokeDasharray="76 18"
          strokeLinecap="round"
          className="matrix-orb-ring-mid"
        />
        {/* Inner glowing concentric ring */}
        <circle
          cx="32"
          cy="32"
          r="11.5"
          stroke="#d9ff9e"
          strokeOpacity="0.9"
          strokeWidth="1.75"
          className="matrix-orb-ring-inner"
        />
        <circle
          cx="32"
          cy="32"
          r="3.2"
          fill="#c6f879"
          className="matrix-orb-core"
        />
      </svg>
    </span>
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
