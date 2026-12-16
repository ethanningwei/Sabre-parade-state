import "server-only";
import { and, eq, inArray, isNull, max } from "drizzle-orm";
import { writeAudit } from "@/lib/core/audit";
import { db } from "@/lib/db";
import { absence, auditLog } from "@/lib/db/schema";
import { sgtToInstant, toSgt } from "@/lib/parade/time";
import { paradeOnly } from "@/lib/flags";
import { STAYOUT_FROM, STAYOUT_UNTIL } from "./domain/stayout";
import { addDays } from "./domain/timeline";

// Parade-only mode: stay-outs end by themselves (the user, 2026-12-17). A GC
// marks a man OTHERS (STAYOUT), as on the Sheet, and nobody has to mark him
// back: at 0600 the morning after, the same end the full app uses, he's present
// again. Done when the parade state is next read, so there's no cron, and the
// closed absence stays as history. Everything else that has ended (MC, leave,
// courses) still waits for a person, as an issue on the parade state.

/**
 * STAYOUT, STAY OUT, Stay-out. Only when that's the whole reason: anything more
 * ("STAYOUT TILL 201226") says something this can't read, so it's left alone.
 */
export const isStayout = (a: { type: string; otherReason: string }) => a.type === "OTHERS" && /^\W*stay[\s-]*out\W*$/i.test(a.otherReason);

/**
 * When a stay-out is over. With an end typed: then (a date alone lasts the whole
 * day, as everywhere in v1). Otherwise the first 0600 after it was last saved,
 * or after the night it starts if that's later.
 */
export function stayoutEnds(a: { startDate: string | null; startTime: string | null; endDate: string | null; endTime: string | null }, savedAt: Date): Date {
  if (a.endDate) return a.endTime ? sgtToInstant({ date: a.endDate, time: a.endTime }) : sgtToInstant({ date: addDays(a.endDate, 1), time: "0000" });
  const starts = a.startDate ? sgtToInstant({ date: a.startDate, time: a.startTime ?? STAYOUT_FROM }) : savedAt;
  const from = toSgt(starts > savedAt ? starts : savedAt);
  return sgtToInstant({ date: from.time < STAYOUT_UNTIL ? from.date : addDays(from.date, 1), time: STAYOUT_UNTIL });
}

/** Marks present everyone whose stay-out is over. Returns how many. */
export async function endStayouts(now: Date = new Date()): Promise<number> {
  const open = (await db.select().from(absence).where(and(eq(absence.type, "OTHERS"), isNull(absence.closedAt)))).filter(isStayout);
  if (!open.length) return 0;
  // an open OTHERS is edited in place, so "last saved" is its newest audit row
  const edits = await db
    .select({ id: auditLog.entityId, at: max(auditLog.at) })
    .from(auditLog)
    .where(and(eq(auditLog.entity, "absence"), inArray(auditLog.entityId, open.map((a) => a.id))))
    .groupBy(auditLog.entityId);
  const editedAt = new Map(edits.map((e) => [e.id, e.at]));
  const over = open.filter((a) => {
    const edited = editedAt.get(a.id);
    return stayoutEnds(a, edited && edited > a.createdAt ? edited : a.createdAt) <= now;
  });
  if (!over.length) return 0;
  return db.transaction(async (tx) => {
    let ended = 0;
    for (const a of over) {
      // two people opening it at once: only one of them closes it. Changed to
      // another reason meanwhile: not a stay-out any more, so left alone.
      const closed = await tx
        .update(absence)
        .set({ closedAt: now })
        .where(and(eq(absence.id, a.id), isNull(absence.closedAt), eq(absence.type, "OTHERS"), eq(absence.otherReason, a.otherReason)))
        .returning({ id: absence.id });
      if (!closed.length) continue;
      await writeAudit(tx, null, "stayout-over", "absence", a.id, a, null);
      ended++;
    }
    return ended;
  });
}

/** For page loads and generating: only in parade-only mode, and never a reason for them to fail. */
export async function endStayoutsQuietly(): Promise<void> {
  if (!paradeOnly()) return;
  try {
    await endStayouts();
  } catch (e) {
    console.error("ending stay-outs failed", e);
  }
}
