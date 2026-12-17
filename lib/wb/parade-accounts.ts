import "server-only";
import { and, asc, desc, eq, inArray, ne, sql } from "drizzle-orm";
import { writeAudit, type Tx } from "@/lib/core/audit";
import { db } from "@/lib/db";
import { camp, person, user } from "@/lib/db/schema";
import { isUniqueViolation, UserError } from "@/lib/errors";
import { bootstrapAdminIds } from "./admin-ids";
import { wbAudit, wbMember } from "./db/schema";
import { accountLabel, nameOf } from "./parade-only";

// Admin › Telegram accounts, in parade-only mode (the user, 2026-12-17): an ASA
// says which man on the roster a Telegram account is, so his changes are
// recorded under his rank and name. It only names him: what he may do is still
// the GC group and the ASA list (docs/parade-only.md).

/** How nameOf ends an unlinked account's name: (@USERNAME) or (TG 123). */
const TELEGRAM_NAME = String.raw`\((@[^()]+|TG [0-9]+)\)$`;

export interface ParadeAccount {
  memberId: string;
  /** as Telegram has him, e.g. "John Tan (@johntan)" */
  telegram: string;
  person: { id: string; label: string; camp: string; active: boolean } | null;
  isAsa: boolean;
  lastOpened: Date;
}

/** Everyone who has opened the app: those still to be linked first, then the latest. */
export async function paradeAccounts(): Promise<ParadeAccount[]> {
  const rows = await db
    .select({ m: wbMember, p: person, camp: camp.name })
    .from(wbMember)
    .leftJoin(person, eq(person.id, wbMember.personId))
    .leftJoin(camp, eq(camp.id, person.campId))
    .orderBy(asc(sql`${wbMember.personId} is not null`), desc(wbMember.lastSeenAt));
  const asas = bootstrapAdminIds();
  return rows.map(({ m, p, camp }) => ({
    memberId: m.id,
    telegram: accountLabel(m),
    person: p && { id: p.id, label: `${p.rank} ${p.name}`.trim(), camp: camp ?? "", active: p.active },
    isAsa: asas.includes(m.telegramUserId),
    lastOpened: m.lastSeenAt,
  }));
}

/**
 * The v1 user his changes are under, if it's his alone: the one he last opened
 * the app as, provided it began as his Telegram name. One that began as a roster
 * name may hold what someone else did under it (the shared password, the full
 * app, a wrong link), so it keeps its name; so does one two accounts have used.
 */
async function ownUser(tx: Tx, memberId: string): Promise<string | null> {
  const opened = and(eq(wbAudit.entity, "user"), inArray(wbAudit.action, ["open-parade-only", "open-parade-state"]));
  const [last] = await tx
    .select({ userId: wbAudit.entityId })
    .from(wbAudit)
    .where(and(opened, eq(wbAudit.memberId, memberId)))
    .orderBy(desc(wbAudit.at))
    .limit(1);
  if (!last?.userId) return null;
  const [his] = await tx
    .select({ id: wbAudit.id })
    .from(wbAudit)
    .where(and(opened, eq(wbAudit.entityId, last.userId), eq(wbAudit.memberId, memberId), sql`${wbAudit.after}->>'name' ~ ${TELEGRAM_NAME}`))
    .limit(1);
  if (!his) return null;
  const [other] = await tx
    .select({ id: wbAudit.id })
    .from(wbAudit)
    .where(and(opened, eq(wbAudit.entityId, last.userId), ne(wbAudit.memberId, memberId)))
    .limit(1);
  return other ? null : last.userId;
}

/**
 * Link an account to a man on the roster, or unlink it (null). What he has
 * already done follows him to the new name, so a wrong link can be put right;
 * unless that name is already in use, when only what he does from his next
 * opening is under it (`now: false`).
 */
export async function linkAccount(actorId: string, memberId: string, personId: string | null): Promise<{ name: string; now: boolean }> {
  try {
    return await db.transaction(async (tx) => {
      const [m] = await tx.select().from(wbMember).where(eq(wbMember.id, memberId)).for("update");
      if (!m) throw new UserError("That Telegram account is no longer here.");
      if (personId) {
        const [p] = await tx.select().from(person).where(and(eq(person.id, personId), eq(person.active, true)));
        if (!p) throw new UserError("That person is no longer on the roster.");
        const [taken] = await tx.select().from(wbMember).where(and(eq(wbMember.personId, personId), ne(wbMember.id, memberId)));
        if (taken) throw new UserError(`${p.rank} ${p.name} is already linked to ${accountLabel(taken)}. Unlink that account first.`);
      }

      const name = await nameOf({ ...m, personId }, tx);
      if (m.personId === personId) return { name, now: true };
      await tx
        .update(wbMember)
        .set(personId ? { personId, source: "ROSTER" } : { personId: null })
        .where(eq(wbMember.id, memberId));
      const account = accountLabel(m);
      await writeAudit(tx, actorId, personId ? "link-telegram" : "unlink-telegram", "wb_member", memberId, { personId: m.personId, account }, { personId, account });

      const userId = await ownUser(tx, memberId);
      if (!userId) return { name, now: false };
      const [inUse] = await tx
        .select({ id: user.id })
        .from(user)
        .where(and(sql`lower(${user.name}) = lower(${name})`, ne(user.id, userId)));
      if (inUse) return { name, now: false };
      await tx.update(user).set({ name }).where(eq(user.id, userId));
      return { name, now: true };
    });
  } catch (e) {
    if (isUniqueViolation(e)) throw new UserError("Someone else just changed this. Try again.");
    throw e;
  }
}
