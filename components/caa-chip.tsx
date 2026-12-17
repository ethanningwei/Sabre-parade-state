"use client";

import { useState, useSyncExternalStore } from "react";
import { cn } from "@/lib/utils";

const TICK_MS = 30_000;

function subscribe(onChange: () => void) {
  const id = setInterval(onChange, TICK_MS);
  return () => clearInterval(id);
}
// whole 30s steps, so the snapshot is stable between ticks
const clock = () => Math.floor(Date.now() / TICK_MS) * TICK_MS;

/** "just now", "4 min ago", "2 h ago" */
function ago(ms: number): string {
  const m = Math.floor(ms / 60_000);
  if (m < 1) return "just now";
  if (m < 60) return `${m} min ago`;
  return `${Math.floor(m / 60)} h ago`;
}

/**
 * "CAA 0800H ● updated 4 min ago", the dot softly pulsing: how long ago this screen was
 * loaded, so you know the numbers are fresh before pasting them. The server has
 * no clock to share, but a page is always "just now" as it loads, so the chip is
 * full width from the first paint and nothing moves when it hydrates.
 */
export function CaaChip({ label, className }: { label: string; className?: string }) {
  const [loaded] = useState(() => clock());
  const now = useSyncExternalStore(subscribe, clock, () => loaded);
  return (
    <span className={cn("inline-flex shrink-0 items-center gap-1.5 rounded-full bg-primary/10 px-2.5 py-1 text-xs font-semibold text-primary whitespace-nowrap tabular-nums", className)}>
      {label}
      <span aria-hidden className="live-dot size-1.5 rounded-full bg-present" />
      <span className="font-medium text-primary/80">updated {ago(Math.max(0, now - loaded))}</span>
    </span>
  );
}
