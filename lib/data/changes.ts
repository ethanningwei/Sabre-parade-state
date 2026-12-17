import "server-only";
import { desc, eq, ilike, inArray, or, sql, type SQL } from "drizzle-orm";
import { changeBy, changeText, type ChangeText } from "@/lib/change-text";
import { db } from "@/lib/db";
import { auditLog, camp, person, subunit, user } from "@/lib/db/schema";

export const CHANGES_PER_PAGE = 50;

export interface Change extends ChangeText {
  id: string;
  at: Date;
  by: string;
}

/** What to look for in a jsonb column that may hold anything. */
const field = (col: typeof auditLog.before | typeof auditLog.after, key: string) => sql<string>`${col}->>${sql.raw(`'${key}'`)}`;

/**
 * The search box: whoever made the change, the man it was about (or anyone now
 * in a camp of that name), or the camp.
 */
async function matching(q: string): Promise<SQL | undefined> {
  const like = `%${q.replace(/[\\%_]/g, "\\$&")}%`;
  const [users, camps, people] = await Promise.all([
    db.select({ id: user.id }).from(user).where(ilike(user.name, like)),
    db.select({ id: camp.id }).from(camp).where(ilike(camp.name, like)),
    db
      .select({ id: person.id })
      .from(person)
      .innerJoin(camp, eq(camp.id, person.campId))
      .where(or(ilike(sql`${person.rank} || ' ' || ${person.name}`, like), ilike(camp.name, like))),
  ]);
  const ids = [...people, ...camps].map((r) => r.id);
  return or(
    users.length ? inArray(auditLog.userId, users.map((u) => u.id)) : undefined,
    ...(ids.length
      ? [
          inArray(auditLog.entityId, ids),
          ...(["personId", "campId"] as const).flatMap((k) => [inArray(field(auditLog.before, k), ids), inArray(field(auditLog.after, k), ids)]),
        ]
      : []),
    // an Extra/RF from another coy, a Telegram account, a name since changed
    ...(["name", "account"] as const).flatMap((k) => [ilike(field(auditLog.before, k), like), ilike(field(auditLog.after, k), like)]),
  );
}

/** audit_log, newest first, in words. `page` counts from 1. */
export async function loadChanges({ q = "", page = 1 }: { q?: string; page?: number }): Promise<{ changes: Change[]; more: boolean }> {
  const query = q.trim();
  const rows = await db
    .select({ row: auditLog, by: user.name })
    .from(auditLog)
    .leftJoin(user, eq(user.id, auditLog.userId))
    .where(query ? await matching(query) : undefined)
    // rows written together share a time: the id keeps pages from overlapping
    .orderBy(desc(auditLog.at), desc(auditLog.id))
    .limit(CHANGES_PER_PAGE + 1)
    .offset((page - 1) * CHANGES_PER_PAGE);

  const [people, camps, subunits] = await Promise.all([
    // removed men too: their changes are still here
    db.select({ id: person.id, rank: person.rank, name: person.name, camp: camp.name }).from(person).innerJoin(camp, eq(camp.id, person.campId)),
    db.select({ id: camp.id, name: camp.name }).from(camp),
    db.select({ id: subunit.id, name: subunit.name }).from(subunit),
  ]);
  const personById = new Map(people.map((p) => [p.id, { label: `${p.rank} ${p.name}`.trim(), camp: p.camp }]));
  const campById = new Map(camps.map((c) => [c.id, c.name]));
  const subunitById = new Map(subunits.map((s) => [s.id, s.name]));
  const names = { person: (id: string) => personById.get(id), camp: (id: string) => campById.get(id), subunit: (id: string) => subunitById.get(id) };

  return {
    changes: rows.slice(0, CHANGES_PER_PAGE).map(({ row, by }) => ({ id: row.id, at: row.at, by: changeBy(row.action, by), ...changeText(row, names) })),
    more: rows.length > CHANGES_PER_PAGE,
  };
}
