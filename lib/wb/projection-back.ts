import "server-only";
import { and, eq, inArray, isNull, lte } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { db } from "@/lib/db";
import { absence, camp, person } from "@/lib/db/schema";
import { Refusal } from "@/lib/wb/core";
import { wbAssignment, wbProjection, wbRecord } from "@/lib/wb/db/schema";
import { manAccess } from "@/lib/wb/domain/access";
import { STANDING_STATES } from "@/lib/wb/domain/rules";
import { projectionLive } from "@/lib/wb/projection";
import { write, type Acting, type Outcome } from "@/lib/wb/write";

// "Back?" (plan §4f): a projected absence or duty that has ended stays on the
// parade state until his GC, PC or PS says he's back. The projector itself is
// lib/wb/projection.ts.
// ------------------------------------------------------------------ "Back?"

export interface DueBack {
  projectionId: string;
  personId: string;
  rank: string;
  name: string;
  campId: string;
  campName: string;
  subunitId: string;
  /** "MC", "RF @ BDK", … */
  what: string;
  endAt: Date;
}

/**
 * Projected absences and duties that have ended, or end before `until`, with
 * no "Back" yet: the evening round asks about them the night before, so the
 * projector can close each the moment it ends (a page load syncs).
 */
export async function dueBack(until: Date): Promise<DueBack[]> {
  const who = { rank: person.rank, name: person.name, campId: person.campId, campName: camp.name, subunitId: camp.subunitId };
  const absences = await db
    .select({ projectionId: wbProjection.id, personId: person.id, ...who, type: absence.type, reason: absence.otherReason, endAt: wbRecord.endAt })
    .from(wbProjection)
    .innerJoin(wbRecord, eq(wbRecord.id, wbProjection.recordId))
    .innerJoin(absence, eq(absence.id, wbProjection.absenceId))
    .innerJoin(person, eq(person.id, wbProjection.personId))
    .innerJoin(camp, eq(camp.id, person.campId))
    .where(
      and(
        eq(wbProjection.kind, "ABSENCE"),
        isNull(wbProjection.closedAt),
        isNull(wbProjection.backConfirmedAt),
        inArray(wbRecord.state, [...STANDING_STATES]),
        lte(wbRecord.endAt, until),
      ),
    );
  const serving = alias(camp, "serving");
  const duties = await db
    .select({ projectionId: wbProjection.id, personId: person.id, ...who, type: wbAssignment.type, at: serving.name, endAt: wbAssignment.endAt })
    .from(wbProjection)
    .innerJoin(wbAssignment, eq(wbAssignment.id, wbProjection.assignmentId))
    .innerJoin(serving, eq(serving.id, wbAssignment.campId))
    .innerJoin(person, eq(person.id, wbProjection.personId))
    .innerJoin(camp, eq(camp.id, person.campId))
    .where(
      and(
        eq(wbProjection.kind, "DUTY"),
        isNull(wbProjection.closedAt),
        isNull(wbProjection.backConfirmedAt),
        eq(wbAssignment.state, "ACTIVE"),
        lte(wbAssignment.endAt, until),
      ),
    );
  return [
    ...absences.map(({ type, reason, endAt, ...r }) => ({ ...r, what: type === "OTHERS" ? reason : type, endAt: endAt! })),
    ...duties.map(({ type, at, ...r }) => ({ ...r, what: `${type} @ ${at}` })),
  ].sort((a, b) => a.endAt.getTime() - b.endAt.getTime());
}

/** What has ended and waits for this member to say he's back (his GC, PC or PS), while Sabre owns the parade state. */
export async function backFor(member: Parameters<typeof manAccess>[0], now: Date = new Date()): Promise<DueBack[]> {
  if (!(await projectionLive())) return [];
  return (await dueBack(now)).filter((d) => manAccess(member, d).confirmsBack);
}

/** "✅ Back" from the evening message: noted now, and the parade state marks him present once it has ended. */
export async function confirmBack(by: Acting, projectionId: string): Promise<Outcome<{ label: string; closed: boolean }>> {
  const res = await write(null, by, {
    parade: true,
    async change({ tx, audit }) {
      const [row] = await tx
        .select({ p: wbProjection, rank: person.rank, name: person.name, campId: camp.id, subunitId: camp.subunitId })
        .from(wbProjection)
        .innerJoin(person, eq(person.id, wbProjection.personId))
        .innerJoin(camp, eq(camp.id, person.campId))
        .where(eq(wbProjection.id, projectionId))
        .for("update", { of: wbProjection });
      if (!row) throw new Refusal("That's no longer on the parade state.");
      const label = `${row.rank} ${row.name}`;
      if (!manAccess(by.actor, { subunitId: row.subunitId, campId: row.campId }).confirmsBack) throw new Refusal(`Only ${label}'s GC, PC or PS can say he's back.`);
      if (row.p.closedAt) return label;
      const now = new Date();
      await tx.update(wbProjection).set({ backConfirmedAt: now, backConfirmedBy: by.actor.id, updatedAt: now }).where(eq(wbProjection.id, projectionId));
      await audit({ action: "confirm-back", entity: "wb_projection", entityId: projectionId });
      return label;
    },
  });
  if (!res.ok) return res;
  // the write's sync has run: closed by now if it has already ended
  const [after] = await db.select({ closedAt: wbProjection.closedAt }).from(wbProjection).where(eq(wbProjection.id, projectionId));
  return { ok: true, value: { label: res.value, closed: !!after?.closedAt } };
}
