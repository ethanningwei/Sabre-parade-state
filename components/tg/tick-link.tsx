"use client";

import Link from "next/link";
import { tick } from "./webapp";

/** A link that ticks (selection haptic) instead of tapping: for switching between views. Telegram only. */
export function TickLink(props: React.ComponentProps<typeof Link>) {
  return <Link data-haptic="own" {...props} onClick={(e) => {
        if (!props["aria-current"]) tick(); // not when it's the view already open
        props.onClick?.(e);
      }} />;
}
