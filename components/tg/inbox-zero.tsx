import { cn } from "cn";
import { ChevronRight } from "lucide-react";
import Link from "next/link";
import { Group } from "@/components/tg/ui";
import { KIND_LABEL } from "@/lib/wb/domain/describe";
import type { RecordView } from "@/lib/wb/records";

/** Inbox with nothing waiting: a small reward, and what he decided today. */
export function InboxZero({ decided }: { decided: readonly RecordView[] }) {
  return (
    <>
      <section className="tg-enter flex flex-col items-center gap-2 rounded-2xl bg-card px-6 pt-9 pb-7 text-center" aria-live="polite">
        <svg width="96" height="96" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="mb-2 text-present" aria-hidden>
          <circle className="ring-in" cx="12" cy="12" r="10" opacity=".3" />
          <path className="tick-draw" pathLength={24} d="M7 12.5l3.5 3.5L17 9" />
        </svg>
        <h2 className="text-[1.375rem] font-semibold tracking-tight">All clear</h2>
        <p className="text-sm text-muted-foreground">0 awaiting your decision</p>
        {decided.length > 0 && <p className="mt-2 rounded-full bg-muted px-3 py-1 text-sm font-medium tabular-nums">Decided today: {decided.length}</p>}
      </section>
      {decided.length > 0 && (
        <Group title="Decided today" rows className="tg-enter">
          {decided.map((r) => (
            <Link key={r.id} href={`/tg/records/${r.id}`} className="flex min-h-13 items-center gap-3 px-4 py-2.5 transition-colors duration-150 active:bg-muted">
              <span className="min-w-0 flex-1 text-sm">
                <span className="font-medium">
                  {r.rank} {r.name}
                </span>{" "}
                <span className="text-muted-foreground">· {KIND_LABEL[r.kind]}</span>
              </span>
              <span className={cn("text-xs font-semibold", r.state === "REJECTED" ? "text-destructive" : "text-success-foreground")}>
                {r.state === "REJECTED" ? "Rejected" : "Approved"}
              </span>
              <ChevronRight className="size-4 shrink-0 text-muted-foreground/70" aria-hidden />
            </Link>
          ))}
        </Group>
      )}
    </>
  );
}
