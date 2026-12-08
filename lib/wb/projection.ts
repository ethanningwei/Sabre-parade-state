import "server-only";
import { and, eq, gt, inArray, isNull, lte, or, sql } from "drizzle-orm";
import { setCampShiftCore, setStatusCore } from "@/lib/core/attendance";
import type { Tx } from "@/lib/core/audit";
import { endDutyCore, saveDutyCore } from "@/lib/core/duties";
import { db } from "@/lib/db";
import { absence, camp, duty, person, user } from "@/lib/db/schema";
import { UserError } from "@/lib/errors";
import { isEnabled } from "@/lib/flags";
import { wbAudit } from "@/lib/wb/audit";
import { wbAssignment, wbMember, wbProjection, wbRecord, wbSetting, wbShiftEvent, wbShiftOverride, wbShiftPattern, wbStayoutNight } from "@/lib/wb/db/schema";
import { toPattern } from "@/lib/wb/domain/shifts";
import { absenceRow, dutyRow, planProjection, type Mark, type Plan, type PlanInput, type PProjection, type Write } from "@/lib/wb/domain/projection";
import { STANDING_STATES } from "@/lib/wb/domain/rules";
import { onStayout, stayoutNight } from "@/lib/wb/domain/stayout";

// The projector: the timeline into the parade state (status §3b, plan §4f).
// planNow() works out what v1 should say now (lib/wb/domain/projection.ts);
// syncProjection() writes it through v1's own cores (lib/core) as the
// "Sabre (whereabouts)" v1 user, only when FEATURE_PROJECTION is on. Off, it's
// the shadow: the same plan, reported and never written.
//
// Live only with FEATURE_WHEREABOUTS and FEATURE_PROJECTION set and the
// admins' switch (Admin › Projection, wb_setting) on. Live, Sabre owns the
// parade state: the web app can't edit statuses, shifts or Extra/RF/SOL, and
// a GC's own entries give way to the timeline (the user, 2026-11-06).
//
// It runs after every whereabouts write that touches the parade state
// (lib/wb/write.ts), before the web app loads a parade state
// (lib/data/current.ts, generateParadeState), and in the evening round. One transaction holds an advisory lock, so two syncs never race; each
// write runs in its own savepoint, so one refusal (v1 locking an off-shift
// team, say) doesn't hold up the rest.
//
// This module is the projector alone, and the one v1 imports (liveness, sync,
// LOCKED_TEXT): it doesn't depend on lib/wb/write.ts or the Mini App. Built on
// it: projection-back.ts ("Back?"), projection-status.ts (a record's "on the
// parade state yet?") and projection-admin.ts (Admin › Projection, reports).

/** The projector's v1 user. Inactive, so signing in with its name gets you nowhere. */
export const PROJECTOR_USER = { id: "wb-projector", name: "Sabre (whereabouts)" } as const;
const LOCK_KEY = 0x5ab4e6; // any constant: one projector at a time
/** A sync left idle this long (its function frozen) is ended by Postgres, releasing LOCK_KEY. A real sync never pauses this long. */
const IDLE_TIMEOUT_S = 10;

export interface SyncResult {
  live: boolean;
  /** another sync held the lock, so this one did nothing */
  busy: boolean;
  plan: Plan;
  applied: number;
  failed: { write: Write; error: string }[];
}

type Reader = Pick<Tx, "select">;

/** Is the projection live (Sabre owns the parade state)? The flags, then the admins' switch: no row is on. */
export async function projectionLive(tx: Reader = db): Promise<boolean> {
  if (!(isEnabled("WHEREABOUTS") && isEnabled("PROJECTION"))) return false;
  const [row] = await tx.select({ on: wbSetting.on }).from(wbSetting).where(eq(wbSetting.key, "PROJECTION"));
  return row?.on ?? true;
}

/** What the web app says when someone tries to edit the parade state while Sabre owns it. */
export const LOCKED_TEXT = "The parade state follows Sabre now: update statuses, Extra/RF/SOL and HOTOs in the Mini App.";

/** Reads at once through the pool; in turn on a transaction's one connection, where pg won't overlap queries. */
async function waves<T extends readonly unknown[]>(tx: Reader, reads: { [K in keyof T]: () => PromiseLike<T[K]> }): Promise<T> {
  if (tx === db) return (await Promise.all(reads.map((r) => r()))) as unknown as T;
  const out: unknown[] = [];
  for (const r of reads) out.push(await r());
  return out as unknown as T;
}

/** Everything the plan needs, read in one go. */
export async function loadPlanInput(tx: Reader, now: Date): Promise<PlanInput> {
  // In three waves: what the rest hangs off (the open projections, the v1
  // side, shifts, tonight's stay-outs), then the timeline rows (live, or owned
  // by an open projection), then the closed-by-hand projections of those rows.
  // Through the pool a wave's reads overlap (the read-only plan every page
  // load makes); in the sync's transaction they run in turn (waves()).
  const night = stayoutNight(now);
  const [open, shiftEvents, weeklyPatterns, overrides, camps, people, absences, duties, stayoutRows] = await waves(tx, [
    () => tx.select().from(wbProjection).where(isNull(wbProjection.closedAt)),
    () => tx
      .select({ id: wbShiftEvent.id, campId: wbShiftEvent.campId, at: wbShiftEvent.at, on: wbShiftEvent.on })
      .from(wbShiftEvent)
      .leftJoin(wbProjection, eq(wbProjection.shiftEventId, wbShiftEvent.id))
      .where(and(isNull(wbProjection.id), lte(wbShiftEvent.at, now))),
    () => tx.select().from(wbShiftPattern).where(eq(wbShiftPattern.kind, "WEEKLY")),
    // only a weekly pattern's camp uses them (below)
    () => tx
      .select({ campId: wbShiftOverride.campId, on: wbShiftOverride.on, fromAt: wbShiftOverride.fromAt, untilAt: wbShiftOverride.untilAt })
      .from(wbShiftOverride)
      .where(and(isNull(wbShiftOverride.clearedAt), gt(wbShiftOverride.untilAt, now))),
    () => tx.select({ id: camp.id, name: camp.name, post: camp.post, subunitId: camp.subunitId, onShift: camp.onShift }).from(camp),
    () => tx.select({ id: person.id, campId: person.campId }).from(person).where(eq(person.active, true)),
    () => tx
      .select({
        id: absence.id,
        personId: absence.personId,
        type: absence.type,
        otherReason: absence.otherReason,
        startDate: absence.startDate,
        startTime: absence.startTime,
        endDate: absence.endDate,
        endTime: absence.endTime,
        maTiming: absence.maTiming,
        maLocation: absence.maLocation,
        dutyId: absence.dutyId,
      })
      .from(absence)
      .innerJoin(person, eq(person.id, absence.personId))
      .where(and(isNull(absence.closedAt), eq(person.active, true))),
    () => tx
      .select({
        id: duty.id,
        personId: duty.personId,
        type: duty.type,
        campId: duty.campId,
        startDate: duty.startDate,
        startTime: duty.startTime,
        endDate: duty.endDate,
        endTime: duty.endTime,
      })
      .from(duty)
      .where(isNull(duty.closedAt)),
    // stay-out men, only between 2100 and 0600: registered, on the roster, and stay-out tonight
    () => night
      ? tx
          .select({ personId: person.id, stayout: wbMember.stayout, stayoutUntil: wbMember.stayoutUntil, tapped: wbStayoutNight.state })
          .from(wbMember)
          .innerJoin(person, and(eq(person.id, wbMember.personId), eq(person.active, true)))
          .leftJoin(wbStayoutNight, and(eq(wbStayoutNight.personId, person.id), eq(wbStayoutNight.night, night)))
          .where(and(eq(wbMember.active, true), sql`${wbMember.registeredAt} is not null`, inArray(wbMember.stayout, ["PERM", "TEMP"])))
      : Promise.resolve([]),
  ]);
  const stayouts = night ? stayoutRows.filter((m) => onStayout(m, night)).map((m) => ({ personId: m.personId, night, staysIn: m.tapped === "STAYING_IN" })) : [];

  // an open SHIFT row is a weekday camp's "what I last set it to"; HOTO rows are closed when written
  const projections = open.filter((p) => p.kind !== "SHIFT");
  const ownedRecords = projections.flatMap((p) => (p.recordId ? [p.recordId] : []));
  const ownedAssignments = projections.flatMap((p) => (p.assignmentId ? [p.assignmentId] : []));

  const [records, assignments] = await waves(tx, [
    () => tx
      .select({
        id: wbRecord.id,
        personId: wbRecord.personId,
        kind: wbRecord.kind,
        state: wbRecord.state,
        absent: wbRecord.absent,
        startAt: wbRecord.startAt,
        endAt: wbRecord.endAt,
        detail: wbRecord.detail,
        location: wbRecord.location,
        maTiming: wbRecord.maTiming,
      })
      .from(wbRecord)
      // someone off the roster is never projected, even leave approved before he went (kept as history)
      .innerJoin(person, and(eq(person.id, wbRecord.personId), eq(person.active, true)))
      .where(
        or(
          and(
            eq(wbRecord.absent, true),
            inArray(wbRecord.state, [...STANDING_STATES]),
            lte(wbRecord.startAt, now),
            or(isNull(wbRecord.endAt), gt(wbRecord.endAt, now)),
          ),
          ownedRecords.length ? inArray(wbRecord.id, ownedRecords) : sql`false`,
        ),
      ),
    () => tx
      .select({
        id: wbAssignment.id,
        personId: wbAssignment.personId,
        type: wbAssignment.type,
        campId: wbAssignment.campId,
        startAt: wbAssignment.startAt,
        endAt: wbAssignment.endAt,
        state: wbAssignment.state,
      })
      .from(wbAssignment)
      .innerJoin(person, and(eq(person.id, wbAssignment.personId), eq(person.active, true)))
      .where(
        or(
          and(eq(wbAssignment.state, "ACTIVE"), lte(wbAssignment.startAt, now), gt(wbAssignment.endAt, now)),
          ownedAssignments.length ? inArray(wbAssignment.id, ownedAssignments) : sql`false`,
        ),
      ),
  ]);

  // closed projections matter only to say "a GC closed this one: don't reopen it"
  const recordIds = records.map((r) => r.id);
  const assignmentIds = assignments.map((a) => a.id);
  const byHand =
    recordIds.length || assignmentIds.length || night
      ? await tx
          .select()
          .from(wbProjection)
          .where(
            and(
              eq(wbProjection.close, "BY_HAND"),
              or(
                recordIds.length ? inArray(wbProjection.recordId, recordIds) : sql`false`,
                assignmentIds.length ? inArray(wbProjection.assignmentId, assignmentIds) : sql`false`,
                night ? eq(wbProjection.stayoutNight, night) : sql`false`,
              ),
            ),
          )
      : [];

  const weekly = weeklyPatterns.map((r) => {
    const row = open.find((p) => p.kind === "SHIFT" && p.campId === r.campId);
    const on = (row?.wrote as { on?: unknown } | null)?.on;
    return {
      campId: r.campId,
      pattern: toPattern(r),
      overrides: overrides.filter((o) => o.campId === r.campId),
      wrote: row && typeof on === "boolean" ? { projectionId: row.id, on } : null,
    };
  });
  const asP = (p: typeof wbProjection.$inferSelect): PProjection => ({
    id: p.id,
    kind: p.kind,
    personId: p.personId,
    recordId: p.recordId,
    assignmentId: p.assignmentId,
    absenceId: p.absenceId,
    dutyId: p.dutyId,
    closedAt: p.closedAt,
    close: p.close,
    backConfirmedAt: p.backConfirmedAt,
    wrote: p.wrote,
    stayoutNight: p.stayoutNight,
  });
  return {
    now,
    records,
    assignments,
    shiftEvents,
    weekly,
    absences,
    duties,
    camps: camps.map((c) => ({ ...c, post: c.post ?? c.name })),
    homeOf: new Map(people.map((p) => [p.id, p.campId])),
    projections: [...projections, ...byHand].map(asP),
    stayouts,
    // the plan is what it would write live, and live Sabre owns the parade state
    takeOver: true,
  };
}

/** The plan for now, read-only: the shadow diff and the Mini App's "on the parade state yet?". */
export async function planNow(now: Date = new Date()): Promise<Plan> {
  return planProjection(await loadPlanInput(db, now));
}

/** The projector's v1 user, created on first use; also the v1 author of the Mini App's roster changes. */
export async function ensureProjectorUser(tx: Tx) {
  await tx
    .insert(user)
    .values({ ...PROJECTOR_USER, role: "pending", active: false })
    .onConflictDoNothing();
  const [row] = await tx.select({ id: user.id }).from(user).where(eq(user.id, PROJECTOR_USER.id));
  if (!row) throw new Error(`Can't create the projector's v1 user: is someone already called "${PROJECTOR_USER.name}"?`);
}

const ME = PROJECTOR_USER.id;

async function closeProjection(tx: Tx, id: string, close: NonNullable<PProjection["close"]>, now: Date) {
  await tx.update(wbProjection).set({ closedAt: now, close, updatedAt: now }).where(eq(wbProjection.id, id));
}

async function apply(tx: Tx, w: Write, now: Date) {
  switch (w.op) {
    case "absence": {
      const [res] = await setStatusCore(tx, ME, { personIds: [w.personId], ...w.values });
      const wrote = absenceRow(w.values);
      if (w.replaces && res.after?.id === w.replaces.absenceId) {
        // a new end (an MC extended) needs a new "Back"
        await tx
          .update(wbProjection)
          .set({ recordId: w.recordId, stayoutNight: w.stayoutNight ?? null, wrote, updatedAt: now, backConfirmedAt: null, backConfirmedBy: null })
          .where(eq(wbProjection.id, w.replaces.id));
        return;
      }
      if (w.replaces) await closeProjection(tx, w.replaces.id, "REPLACED", now);
      await tx.insert(wbProjection).values({ kind: "ABSENCE", personId: w.personId, recordId: w.recordId, stayoutNight: w.stayoutNight ?? null, absenceId: res.after!.id, wrote, wroteAt: now, updatedAt: now });
      return;
    }
    case "close-absence": {
      await setStatusCore(tx, ME, { personIds: [w.personId], status: "PRESENT", otherReason: "", startDate: null, startTime: null, endDate: null, endTime: null, maTiming: "", maLocation: "" });
      await closeProjection(tx, w.projection.id, w.why, now);
      return;
    }
    case "duty": {
      for (const id of w.ends ?? []) await endDutyCore(tx, ME, id);
      const saved = await saveDutyCore(tx, ME, { ...w.values, id: w.projection?.dutyId ?? undefined });
      const wrote = dutyRow(w.values);
      if (w.projection) await tx.update(wbProjection).set({ wrote, updatedAt: now, backConfirmedAt: null, backConfirmedBy: null }).where(eq(wbProjection.id, w.projection.id));
      else await tx.insert(wbProjection).values({ kind: "DUTY", personId: w.personId, assignmentId: w.assignmentId, dutyId: saved.id, wrote, wroteAt: now, updatedAt: now });
      return;
    }
    case "end-duty": {
      await endDutyCore(tx, ME, w.projection.dutyId!);
      await closeProjection(tx, w.projection.id, w.why, now);
      return;
    }
    case "shift": {
      await setCampShiftCore(tx, ME, w.campId, w.onShift);
      if (w.events.length) await markShifts(tx, w.events, w.campId, now);
      if (w.weekly) {
        await weeklyWrote(tx, w.campId, w.onShift, w.weekly.projectionId, now);
        // a GC toggled a weekday camp in the web app: switched back, and the admins hear about it in the evening
        if (w.weekly.why === "undo-hand") {
          await wbAudit(tx, { memberId: null, via: "SYSTEM", action: "revert-shift", entity: "camp", entityId: w.campId, before: { onShift: !w.onShift }, after: { onShift: w.onShift } });
        }
      }
      return;
    }
  }
}

async function markShifts(tx: Tx, events: string[], campId: string | null, now: Date) {
  await tx.insert(wbProjection).values(events.map((shiftEventId) => ({ kind: "SHIFT" as const, shiftEventId, campId, wroteAt: now, updatedAt: now, closedAt: now, close: "DONE" as const })));
}

/** Remember what a weekday camp was set to (one open SHIFT row per camp), so a GC's toggle can be told from a switch-over. */
async function weeklyWrote(tx: Tx, campId: string, on: boolean, projectionId: string | null, now: Date) {
  if (projectionId) await tx.update(wbProjection).set({ wrote: { on }, updatedAt: now }).where(eq(wbProjection.id, projectionId));
  else await tx.insert(wbProjection).values({ kind: "SHIFT", campId, wrote: { on }, wroteAt: now, updatedAt: now });
}

async function applyMark(tx: Tx, m: Mark, now: Date) {
  if (m.op === "by-hand") await closeProjection(tx, m.projection.id, "BY_HAND", now);
  else if (m.op === "weekly-seen") await weeklyWrote(tx, m.campId, m.on, m.projectionId, now);
  else await markShifts(tx, m.events, null, now);
}

/**
 * Bring the parade state in line with the timeline. Off (shadow), it only
 * returns the plan. A write v1 refuses is reported in `failed` and tried again
 * next time; anything else unexpected is reported the same way, never thrown,
 * so a caller in the web app can't be broken by the projector.
 */
export async function syncProjection(now: Date = new Date()): Promise<SyncResult> {
  return (await projectionLive()) ? syncLive(now) : { live: false, busy: false, plan: await planNow(now), applied: 0, failed: [] };
}

/**
 * The sync, already known to be live. It plans first without the lock: when
 * the parade state already says what the timeline says (nearly every page
 * load), there's nothing to write, so no transaction and no lock. Otherwise it
 * takes the lock and plans again inside it, as what it writes must be read
 * under the lock. A write landing in between is no loss: its own Write syncs
 * once it commits (lib/wb/write.ts).
 */
async function syncLive(now: Date): Promise<SyncResult> {
  const first = planProjection(await loadPlanInput(db, now));
  if (!first.writes.length && !first.marks.length) return { live: true, busy: false, plan: first, applied: 0, failed: [] };

  return db.transaction(async (tx) => {
    // A serverless function can be frozen mid-sync (a page whose response has
    // already gone), leaving this transaction open and the lock held, so every
    // later sync would be "busy" for good. Postgres never times an idle
    // transaction out by default: this one ends itself, lock and all.
    await tx.execute(sql.raw(`set local idle_in_transaction_session_timeout = '${IDLE_TIMEOUT_S}s'`));
    const [{ locked }] = (await tx.execute(sql`select pg_try_advisory_xact_lock(${LOCK_KEY}) as locked`)).rows as { locked: boolean }[];
    if (!locked) return { live: true, busy: true, plan: { writes: [], marks: [], notes: [] }, applied: 0, failed: [] };
    await ensureProjectorUser(tx);
    const plan = planProjection(await loadPlanInput(tx, now));
    for (const m of plan.marks) await applyMark(tx, m, now);
    let applied = 0;
    const failed: SyncResult["failed"] = [];
    for (const w of plan.writes) {
      try {
        await tx.transaction((sp) => apply(sp, w, now));
        applied++;
      } catch (e) {
        if (!(e instanceof UserError)) console.error("projection write failed", w.op, e);
        failed.push({ write: w, error: e instanceof Error ? e.message : String(e) });
      }
    }
    return { live: true, busy: false, plan, applied, failed };
  });
}

/** For callers that mustn't fail because of the projector: v1 page loads and whereabouts writes. */
export async function syncQuietly(): Promise<void> {
  try {
    if (await projectionLive()) await syncLive(new Date());
  } catch (e) {
    console.error("projection sync failed", e);
  }
}

/**
 * Live only (check projectionLive first): sync quietly, then the plan as it
 * stands now. A sync that had nothing to write already holds it, so it isn't
 * read twice (the Mini App's "on the parade state yet?").
 */
export async function syncedPlan(now: Date = new Date()): Promise<Plan> {
  try {
    const res = await syncLive(now);
    if (!res.busy && !res.plan.writes.length && !res.plan.marks.length) return res.plan;
  } catch (e) {
    console.error("projection sync failed", e);
  }
  return planNow(now);
}
