"use client";

import type { ReactNode } from "react";

/**
 * Lightweight page wrapper. Persistent navigation, authentication, caching,
 * and command palette live in apps/web/app/workspace/layout.tsx so switching
 * workspace modules never unmounts the shell or re-fetches auth.
 */
export function WorkspaceShell({
  children,
  fillHeight = false,
}: {
  title?: string;
  subtitle?: string;
  fillHeight?: boolean;
  children: ReactNode;
}) {
  return (
    <div
      className={`matrix-page-enter w-full ${
        fillHeight ? "h-full min-h-0" : "min-h-full"
      }`}
    >
      {children}
    </div>
  );
}
