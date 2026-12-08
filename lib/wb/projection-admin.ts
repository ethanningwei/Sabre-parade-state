import "server-only";
import { and, eq, gt, isNull, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { setStatusCore } from "@/lib/core/attendance";
import { endDutyCore } from "@/lib/core/duties";
import { db } from "@/lib/db";
import { absence, camp, duty, person, subunit } from "@/lib/db/schema";
import { isEnabled } from "@/lib/flags";
import { Refusal } from "@/lib/wb/core";
import { wbAudit as wbAuditTable, wbProjection, wbSetting } from "@/lib/wb/db/schema";
import { screens } from "@/lib/wb/domain/access";
import { formatProjection, type Who } from "@/lib/wb/domain/projection-report";
import { ensureProjectorUser, PROJECTOR_USER, projectionLive, planNow, type SyncResult } from "@/lib/wb/projection";
import { write, type Acting } from "@/lib/wb/write";

// Admin › Projection and the evening's report (status §3b): the shadow diff
// in words, what the projector owns, the admins' switch, and the entries the
// GCs typed in the web app. The projector itself is lib/wb/projection.ts.

const ME = PROJECTOR_USER.id;
// ------------------------------------------------------------------ reporting

/** Rank, name and camp of everyone on the roster, and camp names in roster order, for the report. */
async function reportNames(): Promise<{ people: Map<string, Who>; camps: Map<string, string> }> {
  const [people, camps] = await Promise.all([
    db.select({ id: person.id, rank: person.rank, name: person.name, campId: person.campId }).from(person).where(eq(person.active, true)),
    db.select({ id: camp.id, name: camp.name }).from(camp).innerJoin(subunit, eq(subunit.id, camp.subunitId)).orderBy(subunit.sortOrder, camp.sortOrder),
  ]);
  return { people: new Map(people.map((p) => [p.id, p])), camps: new Map(camps.map((c) => [c.id, c.name])) };
}

/** Weekday camps the projector switched back after a GC toggled them in the web app, since `since`. */
export async function revertedSince(since: Date): Promise<{ campId: string; on: boolean; at: Date }[]> {
  const rows = await db
    .select({ campId: wbAuditTable.entityId, after: wbAuditTable.after, at: wbAuditTable.at })
    .from(wbAuditTable)
    .where(and(eq(wbAuditTable.action, "revert-shift"), gt(wbAuditTable.at, since)))
    .orderBy(wbAuditTable.at);
  return rows.map((r) => ({ campId: r.campId ?? "", on: !!(r.after as { onShift?: boolean } | null)?.onShift, at: r.at }));
}

/** A sync's result in words: the admin's "🔍 Shadow diff" or "🔁 Projection", with the weekday camps switched back since `since`. */
export async function projectionReport(res: Pick<SyncResult, "plan" | "live" | "applied" | "failed">, since?: Date): Promise<string> {
  const reverted = since ? await revertedSince(since) : [];
  return formatProjection({ ...res, mode: res.live ? "applied" : "shadow", reverted, ...(await reportNames()) });
}

/** The report for now without writing anything (`wb:setup -- diff`, Admin › Projection). */
export async function diffNow(now: Date = new Date()): Promise<string> {
  const plan = await planNow(now);
  const live = await projectionLive();
  return formatProjection({ plan, mode: live ? "pending" : "shadow", ...(await reportNames()) });
}

/** How many v1 absences and duties the projector owns now (Admin › Projection). */
export async function projectedCounts(): Promise<{ absences: number; duties: number }> {
  const rows = await db
    .select({ kind: wbProjection.kind, n: sql<number>`count(*)::int` })
    .from(wbProjection)
    .where(isNull(wbProjection.closedAt))
    .groupBy(wbProjection.kind);
  const n = (k: string) => rows.find((r) => r.kind === k)?.n ?? 0;
  return { absences: n("ABSENCE"), duties: n("DUTY") };
}

// ------------------------------------------------------------------ the admins' switch and hand-typed entries

/** Admin › Projection's switch: Sabre owns the parade state, or the web app edits it as before. */
export async function setProjection(by: Acting, on: boolean, now: Date = new Date()) {
  return write(null, by, {
    // turned on: the sync runs once it commits
    parade: true,
    async change({ tx, audit }) {
      if (!screens(by.actor).admin) throw new Refusal("Only an admin can switch projection on or off.");
      if (!(isEnabled("WHEREABOUTS") && isEnabled("PROJECTION"))) throw new Refusal("FEATURE_PROJECTION isn't set on Vercel, so it stays off.");
      const [before] = await tx.select({ on: wbSetting.on }).from(wbSetting).where(eq(wbSetting.key, "PROJECTION"));
      await tx
        .insert(wbSetting)
        .values({ key: "PROJECTION", on, updatedAt: now, updatedBy: by.actor.id })
        .onConflictDoUpdate({ target: wbSetting.key, set: { on, updatedAt: now, updatedBy: by.actor.id } });
      await audit({ action: on ? "projection-on" : "projection-off", entity: "wb_setting", entityId: null, before: { on: before?.on ?? true }, after: { on } });
    },
  });
}

/** An absence or Extra/RF/SOL on the parade state that Sabre didn't write: typed in the web app. */
export interface HandTyped {
  kind: "ABSENCE" | "DUTY";
  id: string;
  /** "PTE TAN (BDK)" */
  who: string;
  /** "MC 05/11–07/11", "RF @ SLR" */
  what: string;
}

const ddmm = (d: string | null) => (d ? `${d.slice(8, 10)}/${d.slice(5, 7)}` : "");
const span = (a: string | null, b: string | null) => (a || b ? ` ${ddmm(a) || "?"}–${ddmm(b) || "?"}` : "");

/**
 * Open v1 absences and duties no projection owns, in roster order (Admin ›
 * Projection, while Sabre owns the parade state). A duty's "RF @ X" home
 * absence goes with its duty, so it isn't listed on its own.
 */
export async function handTyped(): Promise<HandTyped[]> {
  const ownedAbsence = alias(wbProjection, "owned_absence");
  const ownedDuty = alias(wbProjection, "owned_duty");
  const serving = alias(camp, "serving");
  const [absences, duties] = await Promise.all([
    db
      .select({ id: absence.id, rank: person.rank, name: person.name, campName: camp.name, type: absence.type, otherReason: absence.otherReason, startDate: absence.startDate, endDate: absence.endDate })
      .from(absence)
      .innerJoin(person, and(eq(person.id, absence.personId), eq(person.active, true)))
      .innerJoin(camp, eq(camp.id, person.campId))
      .innerJoin(subunit, eq(subunit.id, camp.subunitId))
      .leftJoin(ownedAbsence, and(eq(ownedAbsence.absenceId, absence.id), isNull(ownedAbsence.closedAt)))
      .where(and(isNull(absence.closedAt), isNull(absence.dutyId), isNull(ownedAbsence.id)))
      .orderBy(subunit.sortOrder, camp.sortOrder, person.sortOrder),
    db
      .select({ id: duty.id, rank: duty.rank, name: duty.name, type: duty.type, campName: serving.name, startDate: duty.startDate, endDate: duty.endDate })
      .from(duty)
      .innerJoin(serving, eq(serving.id, duty.campId))
      .innerJoin(subunit, eq(subunit.id, serving.subunitId))
      .leftJoin(ownedDuty, and(eq(ownedDuty.dutyId, duty.id), isNull(ownedDuty.closedAt)))
      .where(and(isNull(duty.closedAt), isNull(ownedDuty.id)))
      .orderBy(subunit.sortOrder, serving.sortOrder, duty.name),
  ]);
  return [
    ...absences.map((a) => ({
      kind: "ABSENCE" as const,
      id: a.id,
      who: `${a.rank} ${a.name} (${a.campName})`,
      what: `${a.type === "OTHERS" ? a.otherReason || "OTHERS" : a.type}${span(a.startDate, a.endDate)}`,
    })),
    ...duties.map((d) => ({ kind: "DUTY" as const, id: d.id, who: `${d.rank} ${d.name}`.trim(), what: `${d.type} @ ${d.campName}${span(d.startDate, d.endDate)}` })),
  ];
}

/** "Take off" a hand-typed entry (admins): he's present, or the duty ends, written by the projector's v1 user. */
export async function takeOffHandTyped(by: Acting, kind: HandTyped["kind"], id: string) {
  return write(null, by, {
    parade: true,
    async change({ tx: t, audit }) {
      const tx = t;
      if (!screens(by.actor).admin) throw new Refusal("Only an admin can take an entry off the parade state.");
      await ensureProjectorUser(tx);
      if (kind === "ABSENCE") {
        const [a] = await tx.select().from(absence).where(and(eq(absence.id, id), isNull(absence.closedAt))).for("update");
        if (!a) throw new Refusal("That's already off the parade state.");
        const [owner] = await tx.select({ id: wbProjection.id }).from(wbProjection).where(and(eq(wbProjection.absenceId, id), isNull(wbProjection.closedAt)));
        if (owner || a.dutyId) throw new Refusal("Sabre wrote that one: change its record instead.");
        await setStatusCore(tx, ME, { personIds: [a.personId], status: "PRESENT", otherReason: "", startDate: null, startTime: null, endDate: null, endTime: null, maTiming: "", maLocation: "" });
        await audit({ action: "take-off", entity: "absence", entityId: id, before: { personId: a.personId, type: a.type, otherReason: a.otherReason, startDate: a.startDate, endDate: a.endDate } });
      } else {
        const [d] = await tx.select().from(duty).where(and(eq(duty.id, id), isNull(duty.closedAt))).for("update");
        if (!d) throw new Refusal("That's already off the parade state.");
        const [owner] = await tx.select({ id: wbProjection.id }).from(wbProjection).where(and(eq(wbProjection.dutyId, id), isNull(wbProjection.closedAt)));
        if (owner) throw new Refusal("Sabre wrote that one: stand him down instead.");
        await endDutyCore(tx, ME, id);
        await audit({ action: "take-off", entity: "duty", entityId: id, before: { personId: d.personId, type: d.type, campId: d.campId, startDate: d.startDate, endDate: d.endDate } });
      }
    },
  });
}
