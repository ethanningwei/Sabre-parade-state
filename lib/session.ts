import "server-only";
import { createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { and, count, eq, gt, inArray, lt, sql } from "drizzle-orm";
import { cookies, headers } from "next/headers";
import { db } from "@/lib/db";
import { appSession, loginFailure, user } from "@/lib/db/schema";
import { paradeOnly } from "@/lib/flags";
import { forgetFromTelegram } from "@/lib/wb/from-telegram";

export const SESSION_COOKIE = "sabre_session";
const SESSION_DAYS = 30;
const MAX_FAILURES = 10;
const FAILURE_WINDOW_MS = 15 * 60 * 1000;

function secret(): string {
  const s = process.env.AUTH_SECRET;
  if (!s || s.length < 16) throw new Error("AUTH_SECRET is not set (use: openssl rand -base64 32)");
  return s;
}

const sha256 = (v: string) => createHash("sha256").update(v).digest("hex");

/**
 * Changes whenever APP_PASSWORD changes, so old sessions stop working. Parade-only
 * mode has its own tag: switching it on or off signs everyone out, so a session
 * the full Mini App opened never counts as one whose group was checked.
 */
function passwordTag(): string {
  const hmac = createHmac("sha256", secret()).update(process.env.APP_PASSWORD ?? "");
  if (paradeOnly()) hmac.update("\0parade-only");
  return hmac.digest("hex");
}

/** With APP_PASSWORD unset, the shared-password sign-in is off: Telegram is the only way in. */
export function passwordSignInEnabled(): boolean {
  return Boolean(process.env.APP_PASSWORD);
}

/** The bot whose Mini App signs people in when the password sign-in is off. */
export function signInBot(): string {
  return (process.env.WB_BOT_USERNAME || "sabreopsbot").replace(/^@/, "");
}

export function passwordMatches(attempt: string): boolean {
  const expected = process.env.APP_PASSWORD;
  if (!expected) throw new Error("APP_PASSWORD is not set");
  // compare fixed-length digests so timing reveals nothing about length/content
  const a = createHash("sha256").update(attempt).digest();
  const b = createHash("sha256").update(expected).digest();
  return timingSafeEqual(a, b);
}

export async function tooManyFailures(ip: string): Promise<boolean> {
  const since = new Date(Date.now() - FAILURE_WINDOW_MS);
  const [{ n }] = await db
    .select({ n: count() })
    .from(loginFailure)
    .where(and(eq(loginFailure.ip, ip), gt(loginFailure.at, since)));
  return n >= MAX_FAILURES;
}

export async function recordFailure(ip: string) {
  await db.insert(loginFailure).values({ ip });
  // keep the table small
  await db.delete(loginFailure).where(lt(loginFailure.at, new Date(Date.now() - 24 * 60 * 60 * 1000)));
}

/**
 * Find (case-insensitively) or create the user for a typed name, then start a session.
 * `embedded`: the cookie also works inside another site's frame (the Mini App on
 * Telegram Web). Only the Mini App's "Parade state" asks for it (FEATURE_WHEREABOUTS);
 * the password sign-in never does. `seconds`: how long it lasts, if not SESSION_DAYS.
 */
export async function startSession(name: string, { embedded = false, seconds = SESSION_DAYS * 24 * 60 * 60 } = {}) {
  const [existing] = await db.select().from(user).where(sql`lower(${user.name}) = lower(${name})`);
  const userId = existing?.id ?? randomUUID();
  if (existing) {
    // shared password = full access; lifts any leftover "pending" state
    const role = existing.role === "pending" ? "admin" : existing.role;
    await db.update(user).set({ lastSeenAt: new Date(), role }).where(eq(user.id, userId));
  } else {
    await db.insert(user).values({ id: userId, name, role: "admin" });
  }

  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + seconds * 1000);
  await db.insert(appSession).values({ tokenHash: sha256(token), userId, passwordTag: passwordTag(), expiresAt });

  (await cookies()).set(SESSION_COOKIE, token, {
    httpOnly: true,
    ...(embedded ? { secure: true, sameSite: "none" as const, partitioned: true } : { secure: process.env.NODE_ENV === "production", sameSite: "lax" as const }),
    path: "/",
    expires: expiresAt,
  });
}

/**
 * Every session token the browser sent. There can be two: a password sign-in's
 * (SameSite=Lax) and the Mini App's partitioned one sit side by side under the
 * same name, and cookies().get returns only one of them.
 */
export async function sentSessionTokens(): Promise<string[]> {
  const sent = ((await headers()).get("cookie") ?? "")
    .split(";")
    .map((c) => c.trim().split("="))
    .filter(([k, v]) => k === SESSION_COOKIE && !!v)
    .map(([, v]) => decodeURIComponent(v));
  // one set earlier in this request is in the jar, not yet in the Cookie header
  const set = (await cookies()).get(SESSION_COOKIE)?.value;
  return [...new Set(set ? [set, ...sent] : sent)];
}

/**
 * The signed-in user, or null — one query (session joined to user).
 * Sessions die on expiry or when the password changes; a dead one sent beside a
 * live one is ignored.
 */
export async function sessionUser(): Promise<typeof user.$inferSelect | null> {
  const tokens = await sentSessionTokens();
  if (!tokens.length) return null;
  const rows = await db
    .select({ s: appSession, u: user })
    .from(appSession)
    .innerJoin(user, eq(user.id, appSession.userId))
    .where(inArray(appSession.tokenHash, tokens.map(sha256)));
  const now = new Date();
  const tag = passwordTag();
  return rows.find(({ s }) => s.expiresAt >= now && s.passwordTag === tag)?.u ?? null;
}

export async function endSession() {
  const jar = await cookies();
  const token = jar.get(SESSION_COOKIE)?.value;
  if (token) await db.delete(appSession).where(eq(appSession.tokenHash, sha256(token)));
  jar.delete(SESSION_COOKIE);
  await forgetFromTelegram(); // the Mini App's marker and embedded cookies; nothing when no Mini App is on
}
