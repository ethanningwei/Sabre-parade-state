import "server-only";
import { createHash } from "node:crypto";
import { and, eq, lt, sql } from "drizzle-orm";
import { Api, GrammyError } from "grammy";
import { cookies } from "next/headers";
import type { Tx } from "@/lib/core/audit";
import { db } from "@/lib/db";
import { appSession, person, user } from "@/lib/db/schema";
import { SESSION_COOKIE, startSession } from "@/lib/session";
import { bootstrapAdminIds } from "@/lib/wb/admin-ids";
import { wbAudit } from "@/lib/wb/audit";
import { tgDisplayName, type TgUser } from "@/lib/wb/auth";
import { wbMember, wbParadeSession } from "@/lib/wb/db/schema";
import { markFromTelegram } from "@/lib/wb/from-telegram";

// Parade-only mode's sign-in (docs/parade-only.md): the Mini App posts Telegram's
// signed initData, we ask Telegram whether he's in one of the GC groups, and he
// gets a v1 session. No registration, no grants, no password. What he may edit
// is lib/wb/parade-scope.ts's answer, per request.

/** Each opening of the Mini App asks Telegram again, so a session only has to outlast one sitting: a man who leaves the group is out within a day. */
const SESSION_SECONDS = 24 * 60 * 60;

/** PARADE_GROUP_IDS: comma-separated Telegram chat ids. Anyone in one of them may open the parade state. */
export function paradeGroupIds(): number[] {
  return (process.env.PARADE_GROUP_IDS ?? "")
    .split(",")
    .map((s) => Number(s.trim()))
    .filter((n) => Number.isSafeInteger(n) && n !== 0);
}

type Membership = "in" | "out" | "unknown";

/** Telegram's ways of saying "never seen him there", as opposed to "I can't look". */
const NOT_THERE = /user not found|member not found|PARTICIPANT_ID_INVALID|USER_NOT_PARTICIPANT/i;

async function membershipOf(api: Api, chatId: number, userId: number): Promise<Membership> {
  try {
    const m = await api.getChatMember(chatId, userId);
    if (m.status === "restricted") return m.is_member ? "in" : "out";
    return m.status === "left" || m.status === "kicked" ? "out" : "in";
  } catch (e) {
    if (e instanceof GrammyError && NOT_THERE.test(e.description)) return "out";
    // the bot isn't in that group, the id is wrong, or Telegram is down
    console.error(`parade-only: can't check group ${chatId}:`, e instanceof Error ? e.message : e);
    return "unknown";
  }
}

/** In any group: in. Otherwise "out" only if every group could be asked. */
export async function inParadeGroup(api: Api, userId: number): Promise<Membership> {
  const answers = await Promise.all(paradeGroupIds().map((id) => membershipOf(api, id, userId)));
  if (answers.includes("in")) return "in";
  return !answers.length || answers.includes("unknown") ? "unknown" : "out";
}

const NAME_MAX = 60;

/** A Telegram account in words: its name, and the @username (or id) that can't be borrowed. */
export const accountLabel = (m: Pick<typeof wbMember.$inferSelect, "tgName" | "tgUsername" | "telegramUserId">) =>
  `${m.tgName.trim()} ${m.tgUsername ? `(@${m.tgUsername})` : `(TG ${m.telegramUserId})`}`.trim();

/**
 * The name his changes are recorded under: RANK NAME if his Telegram account
 * was matched to the roster, else his Telegram name with his @username (or id),
 * which he can't borrow from someone else as he could a display name.
 */
export async function nameOf(m: typeof wbMember.$inferSelect, tx: Tx | typeof db = db): Promise<string> {
  const tidy = (s: string) => s.trim().replace(/\s+/g, " ").toUpperCase();
  if (m.personId) {
    const [p] = await tx.select({ rank: person.rank, name: person.name }).from(person).where(eq(person.id, m.personId));
    if (p) return tidy(`${p.rank} ${p.name}`).slice(0, NAME_MAX);
  }
  const tag = tidy(m.tgUsername ? `(@${m.tgUsername})` : `(TG ${m.telegramUserId})`);
  return `${tidy(m.tgName).slice(0, NAME_MAX - tag.length - 1)} ${tag}`.trim();
}

export type Opened = { ok: true } | { ok: false; status: 403 | 503; error: string };

export async function openParadeOnly(api: Api, u: TgUser): Promise<Opened> {
  if (!bootstrapAdminIds().includes(u.id)) {
    const is = await inParadeGroup(api, u.id);
    if (is === "unknown") return { ok: false, status: 503, error: "Couldn't check your Telegram group just now. Try again, or tell an ASA." };
    if (is === "out") return { ok: false, status: 403, error: "The parade state is only for people in the GC group. Ask an ASA to add you." };
  }

  const tg = { tgUsername: u.username ?? null, tgName: tgDisplayName(u) };
  const [member] = await db
    .insert(wbMember)
    .values({ telegramUserId: u.id, ...tg })
    .onConflictDoUpdate({ target: wbMember.telegramUserId, set: { ...tg, lastSeenAt: new Date() } })
    .returning();

  const name = await nameOf(member);
  const [existing] = await db.select({ active: user.active }).from(user).where(sql`lower(${user.name}) = lower(${name})`);
  if (existing && !existing.active) return { ok: false, status: 403, error: `${name} has been switched off in the parade state. Ask an ASA.` };

  await startSession(name, { embedded: true, seconds: SESSION_SECONDS });
  const tokenHash = createHash("sha256").update((await cookies()).get(SESSION_COOKIE)!.value).digest("hex");
  await db.insert(wbParadeSession).values({ tokenHash, memberId: member.id });
  await markFromTelegram();

  const [s] = await db.select({ userId: appSession.userId }).from(appSession).where(eq(appSession.tokenHash, tokenHash));
  // one row per opening: drop his finished ones, so they don't pile up
  await db.delete(appSession).where(and(eq(appSession.userId, s.userId), lt(appSession.expiresAt, new Date())));
  await wbAudit(db, { memberId: member.id, via: "MINIAPP", action: "open-parade-only", entity: "user", entityId: s.userId, after: { name } });
  return { ok: true };
}
