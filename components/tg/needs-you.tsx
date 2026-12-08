import { cn } from "cn";
import { ChevronRight } from "lucide-react";
import Link from "next/link";
import { ParadeStateLink } from "@/components/tg/parade-state-tile";
import { Group } from "@/components/tg/ui";
import type { NeedLine } from "@/lib/wb/domain/needs-you";

const TONE: Record<NeedLine["kind"], string> = { short: "text-destructive", back: "text-destructive", parade: "text-destructive", strength: "text-warning-foreground", names: "text-warning-foreground", soon: "text-warning-foreground", approve: "text-foreground" };
const GLYPH: Record<NeedLine["kind"], string> = { short: "!", back: "!", parade: "!", strength: "!", names: "!", soon: "!", approve: "!" };
const TILE = "press flex min-h-[4.5rem] items-center gap-3 px-4 py-2.5";

/** The count the line already opens with ("3 requests to approve"); a "!" when it's a sentence. */
const lead = (l: NeedLine) => /^\d+(?=\s)/.exec(l.text)?.[0] ?? GLYPH[l.kind];

/** Home's "Needs you": at most one tile per kind of problem; nothing at all when nothing's due. */
export function NeedsYou({ lines }: { lines: readonly NeedLine[] }) {
  if (!lines.length) return null;
  return (
    <Group title="Needs you" rows className="tg-enter">
      {lines.map((l) => {
        const text = (
          <>
            <span aria-hidden className={cn("w-10 shrink-0 text-center text-3xl leading-none font-semibold tabular-nums", TONE[l.kind])}>
              {lead(l)}
            </span>
            <span className={cn("min-w-0 flex-1 text-sm leading-snug", l.kind === "short" ? "font-medium text-destructive" : "font-medium")}>
              {l.text.replace(/^\d+\s+/, "")}
            </span>
          </>
        );
        // v1's screens need a v1 sign-in first, so that one is a button
        return l.kind === "parade" ? (
          <ParadeStateLink key={l.kind} to={l.href} className={`${TILE} w-full`}>
            {text}
          </ParadeStateLink>
        ) : (
          <Link key={l.kind} href={l.href} className={TILE}>
            {text}
            <ChevronRight className="size-4 shrink-0 text-muted-foreground/70" aria-hidden />
          </Link>
        );
      })}
    </Group>
  );
}
