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
 * "CAA 0800H · updated 4 min ago" with a soft pulsing dot: how long ago this
 * screen was loaded, so you know the numbers are fresh before pasting them.
 * Server render shows the CAA alone (no clock), so it hydrates cleanly.
 */
export function CaaChip({ label, className }: { label: string; className?: string }) {
  const [loaded] = useState(() => clock());
  const now = useSyncExternalStore(subscribe, clock, () => null);
  return (
    <span className={cn("inline-flex items-center gap-1.5 rounded-full bg-primary/10 px-2.5 py-1 text-xs font-semibold text-primary tabular-nums", className)}>
      <span aria-hidden className="live-dot size-1.5 rounded-full bg-present" />
      <span>
        {label}
        {now !== null && <span className="font-medium text-primary/80"> · updated {ago(Math.max(0, now - loaded))}</span>}
      </span>
    </span>
  );
}
