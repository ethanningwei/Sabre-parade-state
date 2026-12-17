"use client";

import { useEffect, useState } from "react";

// lives as long as the loaded page: reset by reopening the app, kept across tabs
let played = false;

/** An SVG group that fades in the first time it shows after the app opens, and never again. */
export function FirstOpenFade({ children }: { children: React.ReactNode }) {
  const [first] = useState(() => !played);
  useEffect(() => {
    played = true;
  }, []);
  return <g className={first ? "first-open" : undefined}>{children}</g>;
}
