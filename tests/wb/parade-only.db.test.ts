// Parade-only mode (FEATURE_PARADE_ONLY, docs/parade-only.md): the rest of
// Sabre is off, people in the GC group get in, GCs edit and send but don't
// touch the roster. Uses sabre_test; skipped if unreachable.

import { and, eq, isNull, like } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { writeCoy } from "@/lib/data/write-coy";
import { db } from "@/lib/db";
import { absence, appSession, auditLog, camp, coy, paradeState, person, user } from "@/lib/db/schema";
import { sgtToInstant } from "@/lib/parade/time";
import { wbAudit, wbGrant, wbMember, wbSetting } from "@/lib/wb/db/schema";
import { exampleSnapshot } from "../fixtures/example-snapshot";
import { signInitData, TEST_BOT_TOKEN, tgUser } from "./helpers";

const jar = new Map<string, string>();
const attrs = new Map<string, Record<string, unknown>>();
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => (jar.has(name) ? { name, value: jar.get(name)! } : undefined),
    set: (name: string, value: string, opts: Record<string, unknown> = {}) => {
      attrs.set(name, opts);
      if (opts.maxAge === 0) jar.delete(name);
      else jar.set(name, value);
    },
    delete: (name: string) => void jar.delete(name),
  }),
  headers: async () => new Headers({ cookie: [...jar].map(([k, v]) => `${k}=${v}`).join("; ") }),
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
// one request per call: React's cache() must not carry a viewer over
vi.mock("react", async (orig) => ({ ...(await orig<typeof import("react")>()), cache: <T,>(f: T) => f }));

const { POST: open } = await import("@/app/api/parade/open/route");
const { POST: setup } = await import("@/app/api/wb/setup/route");
const { POST: webhook } = await import("@/app/api/wb/telegram/route");
const { POST: wbAuth } = await import("@/app/api/wb/auth/route");
const { isEnabled, paradeOnly } = await import("@/lib/flags");
const { getViewer, canSend } = await import("@/lib/authz");
const { endSession, startSession, sessionUser, SESSION_COOKIE } = await import("@/lib/session");
const { paradeOnlyFromTelegram, fromTelegram } = await import("@/lib/wb/from-telegram");
const { setStatus } = await import("@/lib/actions/attendance");
const { savePerson, removePerson, updateCoySettings } = await import("@/lib/actions/admin");
const { generateParadeState, sendParadeState } = await import("@/lib/actions/parade");
const { projectionLive } = await import("@/lib/wb/projection");
const { endStayouts, isStayout, stayoutEnds } = await import("@/lib/wb/parade-stayouts");
const { loadParade } = await import("@/lib/data/current");
const { getCoy } = await import("@/lib/data/snapshot");
const { linkTelegramAccount } = await import("@/lib/actions/accounts");
const { paradeAccounts } = await import("@/lib/wb/parade-accounts");
const { CHANGES_PER_PAGE, loadChanges } = await import("@/lib/data/changes");
const { createParadeOnlyBot } = await import("@/lib/wb/telegram/parade-only-bot");

const GROUP = -100777;
const ADMIN = 7001;
const GC = 7002;
const OUTSIDER = 7003;

/** Telegram, faked: who's in which group, and every call made. */
const members = new Map<string, Record<string, unknown> | { error: string; code?: number }>();
let calls: { token: string; method: string; body: Record<string, unknown> }[] = [];
const realFetch = globalThis.fetch;

/** grammY sends through node-fetch, v1's sender through fetch: both end in this. */
function telegram(token: string, method: string, body: Record<string, unknown>) {
  calls.push({ token, method, body });
  if (method === "getChatMember") {
    const m = members.get(`${body.chat_id}:${body.user_id}`) ?? { error: "Bad Request: PARTICIPANT_ID_INVALID" };
    return "error" in m ? { ok: false, error_code: m.code ?? 400, description: m.error } : { ok: true, result: m };
  }
  return { ok: true, result: { message_id: calls.length } };
}
vi.mock("grammy", async (orig) => {
  const g = await orig<typeof import("grammy")>();
  class Api extends g.Api {
    constructor(token: string) {
      super(token);
      this.config.use(async (_prev, method, payload) => telegram(token, method, payload as Record<string, unknown>) as never);
    }
  }
  return { ...g, Api };
});

const launch = (id: number, name: string, extra: Record<string, unknown> = {}, at = Math.floor(Date.now() / 1000)) =>
  signInitData({ auth_date: String(at), user: tgUser(id, name, extra) });
const post = (initData: unknown) => open(new Request("http://localhost/api/parade/open", { method: "POST", body: JSON.stringify({ initData }) }));
const openAs = async (id: number, name = `ZZPO ${id}`, extra: Record<string, unknown> = {}) => {
  jar.clear();
  return post(launch(id, name, extra));
};
const setMode = (on: boolean) => vi.stubEnv("FEATURE_PARADE_ONLY", on ? "1" : "");

let reachable = true;
let someone: typeof person.$inferSelect;
beforeAll(async () => {
  try {
    await db.execute("select 1");
  } catch {
    reachable = false;
    return;
  }
  // production's settings today, plus the new switch
  for (const f of ["WHEREABOUTS", "PROJECTION", "CLAIMS", "CONDUCTS"]) vi.stubEnv(`FEATURE_${f}`, "1");
  vi.stubEnv("AUTH_SECRET", "a-test-secret-of-enough-length");
  vi.stubEnv("WB_BOT_TOKEN", TEST_BOT_TOKEN);
  vi.stubEnv("TELEGRAM_BOT_TOKEN", "999:OLD-PARADE-BOT");
  vi.stubEnv("WB_WEBHOOK_SECRET", "s3cret");
  vi.stubEnv("WB_APP_URL", "https://example.test");
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    const m = /^https:\/\/api\.telegram\.org\/bot([^/]+)\/(\w+)$/.exec(String(url));
    if (!m) return realFetch(url, init);
    return Response.json(telegram(m[1], m[2], JSON.parse(String(init?.body ?? "{}"))));
  });
  await writeCoy(db, { ...exampleSnapshot(), telegram: { chatId: "-100555", threadId: "17" } });
  [{ p: someone }] = await db
    .select({ p: person })
    .from(person)
    .innerJoin(camp, eq(camp.id, person.campId))
    .where(and(eq(person.active, true), eq(camp.onShift, true)))
    .limit(1);
});
beforeEach(async () => {
  if (!reachable) return;
  setMode(true);
  vi.stubEnv("APP_PASSWORD", "");
  vi.stubEnv("WB_ADMIN_TELEGRAM_IDS", String(ADMIN));
  vi.stubEnv("PARADE_GROUP_IDS", String(GROUP));
  jar.clear();
  attrs.clear();
  calls = [];
  members.clear();
  members.set(`${GROUP}:${GC}`, { status: "member" });
  await db.delete(wbSetting);
  await db.delete(wbAudit);
  await db.delete(wbGrant);
  await db.delete(wbMember);
  await db.delete(appSession);
});
afterAll(async () => {
  if (reachable) {
    await db.delete(paradeState);
    await db.delete(appSession);
    await db.delete(wbMember);
    await db.delete(user).where(like(user.name, "ZZPO%"));
  }
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  await db.$client.end();
});

describe("the switch", () => {
  it("turns every other feature off, and only at exactly 1", () => {
    for (const f of ["WHEREABOUTS", "PROJECTION", "CLAIMS", "CONDUCTS"] as const) expect(isEnabled(f)).toBe(false);
    vi.stubEnv("FEATURE_PARADE_ONLY", "true");
    expect(paradeOnly()).toBe(false);
    for (const f of ["WHEREABOUTS", "PROJECTION", "CLAIMS", "CONDUCTS"] as const) expect(isEnabled(f)).toBe(true);
  });

  it("off: its own sign-in is a 404 and Telegram is never asked", async () => {
    setMode(false);
    expect((await openAs(GC)).status).toBe(404);
    expect(calls).toEqual([]);
    expect(await paradeOnlyFromTelegram()).toBe(false);
  });

  it("on: the full Mini App's sign-in is a 404", async () => {
    expect((await wbAuth(new Request("http://localhost/api/wb/auth", { method: "POST", body: "{}" }))).status).toBe(404);
  });
});

describe("who gets in", () => {
  it.skipIf(!reachable)("someone in the group, with a one-day cookie that works inside Telegram Web", async () => {
    expect((await openAs(GC, "ZZPO Ah Boy", { username: "ahboy" })).status).toBe(200);
    expect(await getViewer()).toMatchObject({ name: "ZZPO AH BOY (@AHBOY)", role: "guardcomm" });
    expect(attrs.get(SESSION_COOKIE)).toMatchObject({ httpOnly: true, secure: true, sameSite: "none", partitioned: true });
    const hours = ((attrs.get(SESSION_COOKIE)!.expires as Date).getTime() - Date.now()) / 3_600_000;
    expect(hours).toBeGreaterThan(23);
    expect(hours).toBeLessThanOrEqual(24);
    expect(await paradeOnlyFromTelegram()).toBe(true);
    expect(await fromTelegram()).toBe(false); // no "Back to Sabre"
  });

  it.each([
    ["never in the group", { error: "Bad Request: user not found" }, 403],
    ["left", { status: "left" }, 403],
    ["kicked", { status: "kicked" }, 403],
    ["restricted and gone", { status: "restricted", is_member: false }, 403],
    ["restricted but still in", { status: "restricted", is_member: true }, 200],
    ["the group's owner", { status: "creator" }, 200],
    ["the bot isn't in the group", { error: "Forbidden: bot is not a member of the supergroup chat", code: 403 }, 503],
    ["the group id is wrong", { error: "Bad Request: chat not found" }, 503],
  ])("%s", async (_what, answer, status) => {
    if (!reachable) return;
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    members.set(`${GROUP}:${OUTSIDER}`, answer);
    expect((await openAs(OUTSIDER)).status).toBe(status);
    expect(!!(await sessionUser())).toBe(status === 200);
    quiet.mockRestore();
  });

  it("nobody but the ASAs while no group is set", async () => {
    vi.stubEnv("PARADE_GROUP_IDS", "");
    expect((await openAs(GC)).status).toBe(503);
    expect((await openAs(ADMIN)).status).toBe(200);
  });

  it("any one of several groups will do, even if another can't be asked", async () => {
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.stubEnv("PARADE_GROUP_IDS", `-100888, ${GROUP}`);
    members.set(`-100888:${GC}`, { error: "Bad Request: chat not found" });
    expect((await openAs(GC)).status).toBe(200);
    quiet.mockRestore();
  });

  it("not with launch data that's forged, old or missing", async () => {
    const forged = signInitData({ auth_date: String(Math.floor(Date.now() / 1000)), user: tgUser(ADMIN) }, "999:OLD-PARADE-BOT");
    const old = launch(ADMIN, "x", {}, Math.floor(Date.now() / 1000) - 25 * 3600);
    for (const bad of [forged, old, "", undefined, 5]) expect((await post(bad)).status).toBe(401);
    expect(await sessionUser()).toBeNull();
    expect(calls).toEqual([]);
  });

  it("under his roster name if his account was matched, whatever Telegram calls him", async () => {
    await db.insert(wbMember).values({ telegramUserId: GC, tgName: "x", personId: someone.id, registeredAt: new Date() });
    await openAs(GC, "ZZPO The OC");
    expect((await getViewer())!.name).toBe(`${someone.rank} ${someone.name}`.toUpperCase());
  });

  it("two people with the same Telegram name stay two people", async () => {
    members.set(`${GROUP}:${OUTSIDER}`, { status: "member" });
    await openAs(GC, "ZZPO Same");
    const a = await getViewer();
    await openAs(OUTSIDER, "ZZPO Same");
    expect((await getViewer())!.id).not.toBe(a!.id);
  });

  it("a very long name still fits, with the part that identifies him", async () => {
    await openAs(GC, "ZZPO ".repeat(20), { username: "a_username_thirty_two_chars_long" });
    const name = (await getViewer())!.name;
    expect(name.length).toBeLessThanOrEqual(60);
    expect(name).toMatch(/\(@A_USERNAME_THIRTY_TWO_CHARS_LONG\)$/);
  });
});

describe("what he can do", () => {
  it("a GC edits any platoon, but not the roster or the settings", async () => {
    await openAs(GC);
    const camps = await db.select({ id: camp.id, subunitId: camp.subunitId }).from(camp);
    const { canEditCamp } = await import("@/lib/authz");
    const viewer = (await getViewer())!;
    expect(new Set(camps.map((c) => c.subunitId)).size).toBeGreaterThan(1);
    for (const c of camps) expect(canEditCamp(viewer, { subunitId: c.subunitId, campId: c.id })).toBe(true);

    const refused = { ok: false, error: "Only admins can do that." };
    expect(await savePerson({ campId: camps[0].id, rank: "PTE", name: "ZZPO NEW", role: "" })).toEqual(refused);
    expect(await removePerson(someone.id)).toEqual(refused);
    expect(await updateCoySettings({ displayName: "X", telegramChatId: "", telegramThreadId: "" })).toEqual(refused);
  });

  it("an ASA is v1's admin", async () => {
    await openAs(ADMIN);
    expect(await getViewer()).toMatchObject({ role: "admin" });
    expect(calls).toEqual([]); // never asked whether he's in the group
  });

  it("taken off the ASA list, he's a GC at his next tap", async () => {
    await openAs(ADMIN);
    vi.stubEnv("WB_ADMIN_TELEGRAM_IDS", "");
    expect((await getViewer())!.role).toBe("guardcomm");
  });

  it("the timeline doesn't lock v1's attendance", async () => {
    expect(await projectionLive()).toBe(false);
    await openAs(GC);
    const res = await setStatus({ personIds: [someone.id], status: "MC", startDate: "2026-12-16", endDate: "2026-12-18" });
    expect(res).toEqual({ ok: true, data: undefined });
    const open = await db.select().from(absence).where(and(eq(absence.personId, someone.id), isNull(absence.closedAt)));
    expect(open).toMatchObject([{ type: "MC", startDate: "2026-12-16", endDate: "2026-12-18", createdBy: (await getViewer())!.id }]);
  });

  it("a GC generates and sends, through the Mini App's bot", async () => {
    await openAs(GC);
    const [c] = await db.select().from(coy);
    const viewer = (await getViewer())!;
    expect(canSend(viewer)).toBe(true);
    const [ps] = await db.insert(paradeState).values({ coyId: c.id, caaDate: "2026-12-16", caaTime: "0800", text: "Test", generatedBy: viewer.id }).returning();
    calls = [];
    expect(await sendParadeState(ps.id)).toMatchObject({ ok: true });
    expect(calls).toEqual([{ token: TEST_BOT_TOKEN, method: "sendMessage", body: { chat_id: "-100555", text: "Test", message_thread_id: 17 } }]);
    expect((await generateParadeState({ date: "2026-12-16", time: "0800" })).ok).toBe(true);
  });

  it("outside the mode v1's own rules stand: GCs don't send, and the old bot does the sending", async () => {
    setMode(false);
    vi.stubEnv("FEATURE_WHEREABOUTS", "");
    expect(canSend({ id: "x", name: "X", role: "guardcomm", subunitId: null, active: true, scope: { subunitIds: ["s"], campIds: [] } })).toBe(false);
    const { sendingBotVar } = await import("@/lib/telegram");
    expect(sendingBotVar()).toBe("TELEGRAM_BOT_TOKEN");
    vi.stubEnv("FEATURE_WHEREABOUTS", "1");
  });
});

describe("sessions", () => {
  it("switching the mode either way signs everyone out", async () => {
    await openAs(ADMIN);
    expect(await sessionUser()).not.toBeNull();
    setMode(false);
    expect(await sessionUser()).toBeNull();
    await startSession("ZZPO FULL APP");
    expect(await sessionUser()).not.toBeNull();
    setMode(true);
    expect(await sessionUser()).toBeNull();
  });

  it("a session that didn't come from Telegram can do nothing, unless there's a shared password", async () => {
    await startSession("ZZPO STRAY");
    const stray = (await getViewer())!;
    expect(stray).toMatchObject({ role: "guardcomm", scope: { subunitIds: [], campIds: [] } });
    expect(canSend(stray)).toBe(false);
    vi.stubEnv("APP_PASSWORD", "local-test-only");
    jar.clear();
    await startSession("ZZPO STRAY");
    expect((await getViewer())!.role).toBe("admin");
  });

  it("signing out clears the Telegram cookies too", async () => {
    await openAs(GC);
    await endSession();
    expect(await sessionUser()).toBeNull();
    expect(await paradeOnlyFromTelegram()).toBe(false);
    expect(attrs.get(SESSION_COOKIE)).toMatchObject({ maxAge: 0, partitioned: true });
  });

  it("opening it again drops his expired sessions, and nobody else's", async () => {
    await openAs(ADMIN);
    await openAs(GC);
    await db.update(appSession).set({ expiresAt: new Date(Date.now() - 1000) });
    await openAs(GC);
    expect(await db.select().from(appSession)).toHaveLength(2); // the ASA's old one, his new one
  });
});

describe("the bot", () => {
  const BOT_INFO = {
    id: 42, is_bot: true, first_name: "Sabre", username: "sabretestbot", can_join_groups: true, can_read_all_group_messages: false,
    supports_inline_queries: false, can_connect_to_business: false, has_main_web_app: false,
  } as never;
  const bot = createParadeOnlyBot(TEST_BOT_TOKEN, BOT_INFO);
  const sent: { method: string; payload: Record<string, unknown> }[] = [];
  bot.api.config.use(async (_prev, method, payload) => {
    sent.push({ method, payload: payload as Record<string, unknown> });
    return { ok: true, result: { message_id: 1 } } as never;
  });
  let n = 0;
  const say = async (text: string, chat: Record<string, unknown>) => {
    sent.length = 0;
    const cmd = text.startsWith("/") ? [{ type: "bot_command", offset: 0, length: text.split(" ")[0].length }] : undefined;
    await bot.handleUpdate({ update_id: ++n, message: { message_id: n, date: 0, text, entities: cmd, chat, from: { id: GC, is_bot: false, first_name: "A" } } } as never);
    return sent;
  };

  it.each(["/start", "/parade", "/sick", "hello"])("%s in private offers the Mini App", async (text) => {
    const [m, ...rest] = await say(text, { id: GC, type: "private", first_name: "A" });
    expect(rest).toEqual([]);
    expect(JSON.stringify(m.payload.reply_markup)).toContain('"web_app":{"url":"https://example.test/tg"}');
  });

  it("/parade in a group gives the direct link; chatter there gets no answer", async () => {
    const chat = { id: GROUP, type: "supergroup", title: "GCs" };
    const [m] = await say("/parade", chat);
    expect(JSON.stringify(m.payload.reply_markup)).toContain('"url":"https://t.me/sabretestbot/app"');
    expect(await say("hello", chat)).toEqual([]);
    expect(await say("/here PLATOON 6", chat)).toEqual([]);
  });

  it("an old card's button says it's off", async () => {
    sent.length = 0;
    await bot.handleUpdate({ update_id: ++n, callback_query: { id: "1", from: { id: GC, is_bot: false, first_name: "A" }, chat_instance: "1", data: "ap:x" } } as never);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ method: "answerCallbackQuery", payload: { show_alert: true } });
  });

  it("the webhook still wants its secret", async () => {
    expect((await webhook(new Request("http://localhost/api/wb/telegram", { method: "POST" }))).status).toBe(401);
  });
});

describe("setup", () => {
  const run = (action: string, secret = "s3cret") =>
    setup(new Request(`http://localhost/api/wb/setup?action=${action}`, { method: "POST", headers: { authorization: `Bearer ${secret}` } }));

  it("wants the secret, and won't run the full app's jobs", async () => {
    expect((await run("status", "nope!!")).status).toBe(403);
    for (const a of ["evening", "diff", "claims"]) expect((await run(a)).status).toBe(400);
    expect(calls).toEqual([]);
    setMode(false);
    expect((await run("group")).status).toBe(400);
  });

  it("commands: only /parade and /whoami", async () => {
    await run("commands");
    const lists = calls.filter((c) => c.method === "setMyCommands").map((c) => (c.body.commands as { command: string }[]).map((x) => x.command));
    expect(lists).toEqual([["parade", "whoami"], ["parade", "whoami"]]);
  });
});

describe("stay-outs end by themselves", () => {
  const at = (date: string, time: string) => sgtToInstant({ date, time });
  const none = { startDate: null, startTime: null, endDate: null, endTime: null };
  const row = (id: string) => db.select().from(absence).where(eq(absence.id, id)).then((r) => r[0]);
  /** his only open absence, saved at `saved` */
  const put = async (otherReason: string, saved: Date, more: Partial<typeof absence.$inferInsert> = {}) => {
    await db.delete(absence).where(eq(absence.personId, someone.id));
    const [a] = await db.insert(absence).values({ personId: someone.id, type: "OTHERS", otherReason, createdAt: saved, ...more }).returning();
    return a;
  };

  it("knows a stay-out however it's typed, and nothing else", () => {
    for (const r of ["STAYOUT", "STAY OUT", "Stay out", " stay-out ", "STAYOUT."]) expect(isStayout({ type: "OTHERS", otherReason: r }), r).toBe(true);
    for (const r of ["", "STAY IN", "STAYOUT TILL 201226", "RF SLR", "COMPASSIONATE LEAVE"]) expect(isStayout({ type: "OTHERS", otherReason: r }), r).toBe(false);
    expect(isStayout({ type: "OFF", otherReason: "STAYOUT" })).toBe(false);
  });

  it("is over at 0600 the morning after it was saved", () => {
    expect(stayoutEnds(none, at("2026-12-16", "2130"))).toEqual(at("2026-12-17", "0600"));
    expect(stayoutEnds(none, at("2026-12-16", "0700"))).toEqual(at("2026-12-17", "0600")); // put in early
    expect(stayoutEnds(none, at("2026-12-17", "0130"))).toEqual(at("2026-12-17", "0600")); // put in late
    expect(stayoutEnds(none, at("2026-12-17", "0600"))).toEqual(at("2026-12-18", "0600"));
    expect(stayoutEnds(none, at("2026-12-31", "2200"))).toEqual(at("2027-01-01", "0600"));
  });

  it("goes by the dates when they're typed", () => {
    const saved = at("2026-12-16", "2000");
    expect(stayoutEnds({ ...none, startDate: "2026-12-18" }, saved)).toEqual(at("2026-12-19", "0600"));
    expect(stayoutEnds({ ...none, startDate: "2026-12-10" }, saved)).toEqual(at("2026-12-17", "0600"));
    expect(stayoutEnds({ ...none, startDate: "2026-12-16", endDate: "2026-12-20" }, saved)).toEqual(at("2026-12-21", "0000"));
    expect(stayoutEnds({ ...none, startDate: "2026-12-16", endDate: "2026-12-20", endTime: "0600" }, saved)).toEqual(at("2026-12-20", "0600"));
  });

  it("marks him present once, keeps the history, and leaves other reasons", async () => {
    const a = await put("STAY OUT", at("2026-12-16", "2130"));
    expect(await endStayouts(at("2026-12-17", "0559"))).toBe(0);
    expect((await row(a.id)).closedAt).toBeNull();
    // two people open it at the same moment
    const both = await Promise.all([endStayouts(at("2026-12-17", "0600")), endStayouts(at("2026-12-17", "0600"))]);
    expect(both[0] + both[1]).toBe(1);
    expect(await row(a.id)).toMatchObject({ closedAt: at("2026-12-17", "0600"), closedBy: null, otherReason: "STAY OUT" });
    expect(await db.select().from(auditLog).where(eq(auditLog.entityId, a.id))).toMatchObject([{ action: "stayout-over", userId: null }]);

    const rf = await put("RF SLR", at("2026-12-01", "2130"));
    expect(await endStayouts(at("2026-12-17", "0600"))).toBe(0);
    expect((await row(rf.id)).closedAt).toBeNull();
  });

  it("an old absence changed to STAYOUT tonight lasts tonight", async () => {
    const a = await put("STAYOUT", at("2026-12-01", "0900"));
    await db.insert(auditLog).values({ action: "update-absence", entity: "absence", entityId: a.id, at: at("2026-12-16", "2130") });
    expect(await endStayouts(at("2026-12-16", "2200"))).toBe(0);
    expect(await endStayouts(at("2026-12-17", "0600"))).toBe(1);
  });

  it("happens when the parade state is read, in this mode only", async () => {
    await openAs(GC);
    const a = await put("STAYOUT", at("2026-12-01", "2130"));
    setMode(false);
    vi.stubEnv("FEATURE_PROJECTION", "");
    await loadParade(await getCoy());
    expect((await row(a.id)).closedAt).toBeNull();
    vi.stubEnv("FEATURE_PROJECTION", "1");
    setMode(true);
    const { snapshot } = await loadParade(await getCoy());
    expect((await row(a.id)).closedAt).not.toBeNull();
    expect(snapshot.subunits.flatMap((s) => s.camps.flatMap((c) => c.people)).find((p) => p.id === someone.id)!.absence).toBeNull();
  });
});

describe("Telegram accounts and Recent changes", () => {
  const memberOf = (tg: number) => db.select().from(wbMember).where(eq(wbMember.telegramUserId, tg)).then((r) => r[0]);
  const roster = () => `${someone.rank} ${someone.name}`.toUpperCase();
  const me = async () => (await getViewer())!.name;
  beforeEach(async () => {
    if (!reachable) return;
    await db.delete(auditLog);
    await db.delete(absence).where(eq(absence.personId, someone.id));
    await db.delete(user).where(like(user.name, "ZZPO%"));
    await db.delete(user).where(eq(user.name, roster()));
  });

  it("an ASA links a GC: his name changes now, for what he did before too", async () => {
    await openAs(GC, "ZZPO Gc", { username: "zzgc" });
    expect(await me()).toBe("ZZPO GC (@ZZGC)");
    await setStatus({ personIds: [someone.id], status: "MC", startDate: "2026-12-16", endDate: "2026-12-18" });
    const gc = new Map(jar);
    const { id } = await memberOf(GC);

    await openAs(ADMIN);
    expect((await paradeAccounts()).find((a) => a.memberId === id)).toMatchObject({ telegram: "ZZPO Gc (@zzgc)", person: null, isAsa: false });
    expect(await linkTelegramAccount({ memberId: id, personId: someone.id })).toEqual({ ok: true, data: { name: roster(), now: true } });

    const { changes } = await loadChanges({});
    expect(changes.map((c) => [c.by, c.what])).toEqual([
      ["ZZPO 7001 (TG 7001)", `Linked to ${someone.rank} ${someone.name}`],
      [roster(), "Present → MC · 161226 – 181226"],
    ]);
    // the session he already has
    jar.clear();
    for (const [k, v] of gc) jar.set(k, v);
    expect(await me()).toBe(roster());
    // and the next
    await openAs(GC, "ZZPO Gc", { username: "zzgc" });
    expect(await me()).toBe(roster());
    expect((await getViewer())!.role).toBe("guardcomm"); // a name, not a right
  });

  it("a wrong link can be put right, and unlinking gives him his Telegram name back", async () => {
    await openAs(GC, "ZZPO Gc", { username: "zzgc" });
    const { id } = await memberOf(GC);
    await openAs(ADMIN);
    await linkTelegramAccount({ memberId: id, personId: someone.id });
    expect(await linkTelegramAccount({ memberId: id, personId: null })).toMatchObject({ data: { name: "ZZPO GC (@ZZGC)", now: true } });
    expect(await db.select().from(user).where(eq(user.name, roster()))).toEqual([]);
    expect((await memberOf(GC)).personId).toBeNull();
  });

  it("one account per man", async () => {
    await openAs(GC, "ZZPO Gc");
    await openAs(ADMIN);
    const [gc, asa] = [await memberOf(GC), await memberOf(ADMIN)];
    await linkTelegramAccount({ memberId: gc.id, personId: someone.id });
    expect(await linkTelegramAccount({ memberId: asa.id, personId: someone.id })).toMatchObject({ ok: false, error: expect.stringContaining("already linked to ZZPO Gc (TG 7002)") });
    expect((await memberOf(ADMIN)).personId).toBeNull();
  });

  it("a name already in use isn't taken over: his from the next opening", async () => {
    await db.insert(user).values({ id: "zzpo-old", name: roster() });
    await openAs(GC, "ZZPO Gc");
    const { id } = await memberOf(GC);
    await openAs(ADMIN);
    expect(await linkTelegramAccount({ memberId: id, personId: someone.id })).toMatchObject({ data: { now: false } });
    expect(await db.select().from(user).where(like(user.name, "ZZPO GC%"))).toHaveLength(1);
    await openAs(GC, "ZZPO Gc");
    expect((await getViewer())!.id).toBe("zzpo-old");
    // unlinked again, the history under that name stays with that name
    await openAs(ADMIN);
    expect(await linkTelegramAccount({ memberId: id, personId: null })).toMatchObject({ data: { now: false } });
    expect(await db.select({ name: user.name }).from(user).where(eq(user.id, "zzpo-old"))).toEqual([{ name: roster() }]);
  });

  it("only ASAs, and only to someone on the roster", async () => {
    await openAs(GC);
    const { id } = await memberOf(GC);
    expect((await linkTelegramAccount({ memberId: id, personId: someone.id })).ok).toBe(false);
    expect((await memberOf(GC)).personId).toBeNull();
    await openAs(ADMIN);
    expect((await linkTelegramAccount({ memberId: id, personId: crypto.randomUUID() })).ok).toBe(false);
  });

  it("searches by who, whom and camp, taking % and _ as typed", async () => {
    await openAs(GC, "ZZPO Gc");
    await setStatus({ personIds: [someone.id], status: "MC", startDate: "2026-12-16", endDate: "2026-12-18" });
    const [c] = await db.select().from(camp).where(eq(camp.id, someone.campId));
    const n = async (q: string) => (await loadChanges({ q })).changes.length;
    expect(await n("zzpo gc")).toBe(1);
    expect(await n(`${someone.rank} ${someone.name}`.toLowerCase())).toBe(1);
    expect(await n(c.name)).toBe(1);
    expect(await n("%")).toBe(0);
    expect(await n("_")).toBe(0);
    expect(await n("nobody at all")).toBe(0);
  });

  it("pages don't repeat or skip rows written at the same moment", async () => {
    const at = new Date("2026-12-17T01:00:00Z");
    await db.insert(auditLog).values(Array.from({ length: CHANGES_PER_PAGE + 5 }, () => ({ action: "shift-on", entity: "camp", entityId: someone.campId, at })));
    const [one, two] = [await loadChanges({}), await loadChanges({ page: 2 })];
    expect([one.changes.length, one.more, two.changes.length, two.more]).toEqual([CHANGES_PER_PAGE, true, 5, false]);
    expect(new Set([...one.changes, ...two.changes].map((c) => c.id)).size).toBe(CHANGES_PER_PAGE + 5);
  });
});
