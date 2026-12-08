import "server-only";
import { and, inArray, isNull } from "drizzle-orm";
import { db } from "@/lib/db";
import { wbProjection, wbRecord } from "@/lib/wb/db/schema";
import { v1TypeOf } from "@/lib/wb/domain/projection";
import { STANDING_STATES, type WbRecordKind, type WbRecordState } from "@/lib/wb/domain/rules";
import { projectionLive, syncedPlan } from "@/lib/wb/projection";

// The Mini App's "on the parade state yet?" for a record (the record page,
// today's Day view). The projector itself is lib/wb/projection.ts.
// ------------------------------------------------------------------ the Mini App

/** Whether a record is on the parade state, and if not, why. */
export type ParadeStatus = { on: true; note?: string; /** ended, waiting for Back: the projection to confirm */ back?: string } | { on: false; why: string };

/**
 * For the record page and today's Day view, while projection is on (an empty
 * map while it's off: nothing to say). Syncs first, so what's left in the
 * plan is what really isn't there.
 */
export async function paradeStatuses(
  records: readonly { id: string; personId: string; kind: WbRecordKind; state: WbRecordState; absent: boolean; startAt: Date; endAt: Date | null }[],
  now: Date = new Date(),
): Promise<Map<string, ParadeStatus>> {
  const out = new Map<string, ParadeStatus>();
  if (!records.length || !(await projectionLive())) return out;
  // synced first, so what's owned is read after any write it made
  const plan = await syncedPlan(now);
  const ids = records.map((r) => r.id);
  const owned = await db
    .select({ id: wbProjection.id, recordId: wbProjection.recordId, backConfirmedAt: wbProjection.backConfirmedAt })
    .from(wbProjection)
    .where(and(isNull(wbProjection.closedAt), inArray(wbProjection.recordId, ids)));
  const ownedBy = new Map(owned.map((o) => [o.recordId!, o]));
  const noteOf = new Map(plan.notes.flatMap((n) => ("recordId" in n && n.recordId ? [[n.recordId, n] as const] : [])));
  for (const r of records) {
    if (!STANDING_STATES.includes(r.state) || !v1TypeOf(r)) continue;
    const mine = ownedBy.get(r.id);
    if (mine) {
      const due = r.endAt !== null && r.endAt.getTime() <= now.getTime();
      out.set(r.id, mine.backConfirmedAt ? { on: true, note: "Back confirmed: marked present when it ends" } : due ? { on: true, note: "ended, waiting for Back", back: mine.id } : { on: true });
      continue;
    }
    const n = noteOf.get(r.id);
    if (n?.op === "agrees") out.set(r.id, { on: true, note: "as the GC typed it" });
    else if (n?.op === "conflict") out.set(r.id, { on: false, why: `the GC has him as ${n.has}` });
    else if (n?.op === "waiting") out.set(r.id, { on: false, why: n.reason });
    else if (n?.op === "closed-by-hand") out.set(r.id, { on: false, why: "a GC took it off by hand" });
    else if (r.startAt.getTime() > now.getTime()) out.set(r.id, { on: false, why: "goes on when it starts" });
    else if (r.endAt === null || r.endAt.getTime() > now.getTime()) out.set(r.id, { on: false, why: "his other record shows instead" });
  }
  return out;
}

/** paradeStatuses by record id (the Day view has ids, not rows). */
export async function paradeStatusesOf(recordIds: readonly string[], now: Date = new Date()): Promise<Map<string, ParadeStatus>> {
  if (!recordIds.length || !(await projectionLive())) return new Map();
  const rows = await db
    .select({ id: wbRecord.id, personId: wbRecord.personId, kind: wbRecord.kind, state: wbRecord.state, absent: wbRecord.absent, startAt: wbRecord.startAt, endAt: wbRecord.endAt })
    .from(wbRecord)
    .where(inArray(wbRecord.id, [...recordIds]));
  return paradeStatuses(rows, now);
}
