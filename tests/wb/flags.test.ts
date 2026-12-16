// With FEATURE_* off the app must be exactly v1: every whereabouts entry point
// is a 404. Route handlers are called directly, as Next would call them.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { POST as auth } from "@/app/api/wb/auth/route";
import { GET as evening } from "@/app/api/wb/cron/evening/route";
import { GET as file } from "@/app/api/wb/file/[recordId]/route";
import { POST as photo } from "@/app/api/wb/photo/route";
import { POST as setup } from "@/app/api/wb/setup/route";
import { POST as telegram } from "@/app/api/wb/telegram/route";
import { featureOff, isEnabled, requireFeature } from "@/lib/flags";

afterEach(() => vi.unstubAllEnvs());

const post = (path: string, headers: Record<string, string> = {}) =>
  new Request(`http://localhost${path}`, { method: "POST", headers, body: "{}" });

describe("feature flags", () => {
  it("are off unless set to exactly 1", () => {
    vi.stubEnv("FEATURE_WHEREABOUTS", "");
    expect(isEnabled("WHEREABOUTS")).toBe(false);
    vi.stubEnv("FEATURE_WHEREABOUTS", "true");
    expect(isEnabled("WHEREABOUTS")).toBe(false);
    vi.stubEnv("FEATURE_WHEREABOUTS", "1");
    expect(isEnabled("WHEREABOUTS")).toBe(true);
    expect(isEnabled("PROJECTION")).toBe(false);
    expect(isEnabled("CLAIMS")).toBe(false);
  });

  it("requireFeature 404s pages and server actions when off", () => {
    vi.stubEnv("FEATURE_WHEREABOUTS", "0");
    expect(() => requireFeature()).toThrow(expect.objectContaining({ digest: "NEXT_HTTP_ERROR_FALLBACK;404" }));
    vi.stubEnv("FEATURE_WHEREABOUTS", "1");
    expect(() => requireFeature()).not.toThrow();
    expect(featureOff()).toBeNull();
  });

  it("every /api/wb route handler is a 404 when off, even with valid-looking secrets", async () => {
    vi.stubEnv("FEATURE_WHEREABOUTS", "");
    vi.stubEnv("WB_WEBHOOK_SECRET", "s3cret");
    vi.stubEnv("WB_BOT_TOKEN", "123:abc");
    vi.stubEnv("CRON_SECRET", "s3cret");
    for (const res of [
      await auth(post("/api/wb/auth")),
      await telegram(post("/api/wb/telegram", { "x-telegram-bot-api-secret-token": "s3cret" })),
      await setup(post("/api/wb/setup?action=status", { authorization: "Bearer s3cret" })),
      await photo(post("/api/wb/photo")),
      await file(new Request("http://localhost/api/wb/file/x"), { params: Promise.resolve({ recordId: "x" }) }),
      await evening(new Request("http://localhost/api/wb/cron/evening", { headers: { authorization: "Bearer s3cret" } })),
    ]) {
      expect(res.status).toBe(404);
    }
  });

  it("when on, the webhook and setup refuse a wrong secret", async () => {
    vi.stubEnv("FEATURE_WHEREABOUTS", "1");
    vi.stubEnv("WB_WEBHOOK_SECRET", "s3cret");
    expect((await telegram(post("/api/wb/telegram", { "x-telegram-bot-api-secret-token": "nope" }))).status).toBe(401);
    expect((await telegram(post("/api/wb/telegram"))).status).toBe(401);
    expect((await setup(post("/api/wb/setup", { authorization: "Bearer nope" }))).status).toBe(403);
    vi.stubEnv("WB_WEBHOOK_SECRET", "");
    expect((await telegram(post("/api/wb/telegram", { "x-telegram-bot-api-secret-token": "" }))).status).toBe(401);
  });

  it("when on, the evening round refuses a missing or wrong CRON_SECRET", async () => {
    vi.stubEnv("FEATURE_WHEREABOUTS", "1");
    const get = (h: Record<string, string>) => evening(new Request("http://localhost/api/wb/cron/evening", { headers: h }));
    vi.stubEnv("CRON_SECRET", "");
    expect((await get({ authorization: "Bearer " })).status).toBe(401);
    vi.stubEnv("CRON_SECRET", "s3cret");
    expect((await get({ authorization: "Bearer nope!" })).status).toBe(401);
    expect((await get({})).status).toBe(401);
  });

  it("when on, auth refuses initData that isn't Telegram's", async () => {
    vi.stubEnv("FEATURE_WHEREABOUTS", "1");
    vi.stubEnv("WB_BOT_TOKEN", "123:abc");
    const res = await auth(new Request("http://localhost/api/wb/auth", { method: "POST", body: JSON.stringify({ initData: "user=x&hash=00" }) }));
    expect(res.status).toBe(401);
  });
});

// A new page or route that forgets the guard would be reachable with the flags off.
describe("every whereabouts entry point is guarded", () => {
  const files = (dir: string): string[] =>
    readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(dir, e.name)) : [join(dir, e.name)]));
  const root = join(__dirname, "../..");

  it.each(files(join(root, "app/(tg)")).filter((f) => /\/(page|layout)\.tsx$/.test(f)))("%s awaits requireFeaturePage()", (f) => {
    expect(readFileSync(f, "utf8")).toMatch(/await requireFeaturePage\(/);
  });

  // loading.tsx renders before the page's own guard and data, so it must be static
  // (no data, no server code, only the skeleton pieces) and render nothing with
  // the flag off, so a 404's payload carries no trace of the Mini App.
  it.each(files(join(root, "app/(tg)")).filter((f) => /\/loading\.tsx$/.test(f)))("%s is a static skeleton, off with the flag", (f) => {
    const src = readFileSync(f, "utf8");
    const imports = [...src.matchAll(/from "([^"]+)"/g)].map((m) => m[1]);
    expect(imports.every((i) => i === "@/components/tg/ui" || i === "@/lib/flags")).toBe(true);
    expect(src).toMatch(/if \(!isEnabled\("WHEREABOUTS"\)\) return null;/);
    expect(src).not.toMatch(/\basync\b|await|fetch\(/);
  });

  it.each(files(join(root, "app/api/wb")).filter((f) => f.endsWith("route.ts")))("%s checks featureOff()", (f) => {
    expect(readFileSync(f, "utf8")).toMatch(/featureOff\(/);
  });

  // "Parade state" from the Mini App: v1's layout and sign-out reach it only
  // through lib/wb/from-telegram.ts, whose every export checks the flag first.
  it("v1's way back to Sabre exists only with the flag on", () => {
    const layout = readFileSync(join(root, "app/(app)/layout.tsx"), "utf8");
    expect(layout).toMatch(/\bfromTelegram\(\)/);
    expect(layout.match(/<BackToSabre\b[^>]*\/>/g)).toEqual(["<BackToSabre />"]);
    expect(layout).toMatch(/\{fromTg && <BackToSabre \/>\}/);
    expect(readFileSync(join(root, "lib/session.ts"), "utf8")).toMatch(/await forgetFromTelegram\(\);/);

    const helpers = readFileSync(join(root, "lib/wb/from-telegram.ts"), "utf8");
    const readers = helpers.match(/^export async function (fromTelegram|forgetFromTelegram)\(\)[^{]*\{\n\s+if \(!isEnabled\("WHEREABOUTS"\)(?: && !paradeOnly\(\))?\) return/gm) ?? [];
    expect(readers).toHaveLength(2);
    // the only setter is called from the guarded action's path
    expect(readFileSync(join(root, "lib/wb/actions/parade.ts"), "utf8")).toMatch(/requireFeature\(\);\n\s+return memberAction\(/);
  });

  // The links from v1's camp screen into the Mini App (2026-10-17): v1 reaches
  // them only through lib/wb/v1-links.ts, which asks fromTelegram() first.
  it("v1's links into the Mini App exist only with the flag on", () => {
    const page = readFileSync(join(root, "app/(app)/c/[campId]/page.tsx"), "utf8");
    expect(page.match(/@\/lib\/wb\/[\w-]+/g)).toEqual(["@/lib/wb/v1-links"]);
    const links = readFileSync(join(root, "lib/wb/v1-links.ts"), "utf8");
    const fns = links.match(/^export async function \w+\([^)]*\)[^{]*\{\n\s+if \(!\(await fromTelegram\(\)\)\) return null;/gm) ?? [];
    expect(fns).toHaveLength((links.match(/^export async function/gm) ?? []).length);
    expect(fns.length).toBeGreaterThan(0);
  });

  // A waiting account (registered, not on the roster, no grant) is sent to
  // /tg/waiting by requireRegistered; the way out must not use it.
  it("the waiting screen and registration don't use requireRegistered", () => {
    for (const page of ["app/(tg)/tg/waiting/page.tsx", "app/(tg)/tg/register/page.tsx"]) {
      const src = readFileSync(join(root, page), "utf8");
      expect(src).toMatch(/requireMember\(\)/);
      expect(src).not.toMatch(/requireRegistered\(|requireGrantPage\(/);
    }
    expect(readFileSync(join(root, "lib/wb/auth.ts"), "utf8")).toMatch(/if \(isWaiting\(m\)\) redirect\("\/tg\/waiting"\);/);
  });

  // The approved v1 edit: Admin › People › Remove reaches whereabouts through one flag-guarded, lazily imported call.
  it("v1's Remove touches whereabouts only with the flag on", () => {
    const src = readFileSync(join(root, "lib/actions/admin.ts"), "utf8");
    expect(src).not.toMatch(/^import .*@\/lib\/wb\//m);
    expect(src).toMatch(/if \(!isEnabled\("WHEREABOUTS"\)\) return null;\n\s+const \{ removeFromWhereabouts \} = await import\("@\/lib\/wb\/roster-flow"\);/);
  });

  // Transport claims sit behind FEATURE_CLAIMS as well (Phase 7)
  it.each(files(join(root, "app/(tg)")).filter((f) => /\/(apply\/claim|claims)\/page\.tsx$/.test(f)))("%s awaits requireFeaturePage(\"CLAIMS\")", (f) => {
    expect(readFileSync(f, "utf8")).toMatch(/await requireFeaturePage\(\);\n\s+await requireFeaturePage\("CLAIMS"\);/);
  });

  it("every claims action also calls requireFeature(\"CLAIMS\"), and Apply/Home link to claims only with the flag", () => {
    const src = readFileSync(join(root, "lib/wb/actions/claims.ts"), "utf8");
    const actions = src.match(/^export async function \w+/gm) ?? [];
    const guarded = src.match(/^export async function \w+\([^)]*\)[^{]*\{\n\s+requireFeature\(\);\n\s+requireFeature\("CLAIMS"\);/gm) ?? [];
    expect(actions.length).toBeGreaterThan(0);
    expect(guarded.length).toBe(actions.length);
    for (const page of ["app/(tg)/tg/apply/page.tsx", "app/(tg)/tg/page.tsx"]) {
      const src = readFileSync(join(root, page), "utf8");
      const at = [...src.matchAll(/\/tg\/(apply\/claim|claims)"/g)].map((m) => m.index);
      expect(at.length).toBeGreaterThan(0);
      // each link sits inside an isEnabled("CLAIMS") && (…) a line or two above it
      for (const i of at) expect(src.slice(Math.max(0, i - 200), i)).toMatch(/isEnabled\("CLAIMS"\) &&/);
    }
  });

  it.each(files(join(root, "lib/wb/actions")))("every action in %s calls requireFeature()", (f) => {
    const src = readFileSync(f, "utf8");
    const actions = src.match(/^export async function \w+/gm) ?? [];
    const guarded = src.match(/^export async function \w+\([^)]*\)[^{]*\{\n\s+requireFeature\(\);/gm) ?? [];
    expect(actions.length).toBeGreaterThan(0);
    expect(guarded.length).toBe(actions.length);
  });

  // ...and then goes through memberAction (lib/wb/action.ts): signed in (or the
  // screen checked) before anything else, a refusal shown as words
  it.each(files(join(root, "lib/wb/actions")))("every action in %s returns memberAction(…)", (f) => {
    const src = readFileSync(f, "utf8");
    const actions = src.match(/^export async function \w+/gm) ?? [];
    const gated = src.match(/^export async function \w+\([^)]*\)[^{]*\{\n\s+requireFeature\(\);\n(\s+requireFeature\("\w+"\);\n)?\s+return memberAction\(/gm) ?? [];
    expect(gated.length).toBe(actions.length);
    expect(src).not.toMatch(/\brun\(/);
  });
});
