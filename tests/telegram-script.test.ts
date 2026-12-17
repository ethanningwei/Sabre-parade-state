import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { refreshTelegramScript } from "../scripts/telegram-script.mjs";

const OLD = "/* old */ window.Telegram.WebApp = {};";
const NEW = "/* new */ window.Telegram.WebApp = {};";
let dir: string;
let file: string;
const answer = (body: string, status = 200) => vi.stubGlobal("fetch", vi.fn(async () => new Response(body, { status })));

describe("our copy of telegram-web-app.js", () => {
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "tg-script-"));
    file = join(dir, "telegram-web-app.js");
    writeFileSync(file, OLD);
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });
  afterEach(() => {
    rmSync(dir, { recursive: true });
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("takes Telegram's current one", async () => {
    answer(NEW);
    expect(await refreshTelegramScript(file)).toBe("updated");
    expect(readFileSync(file, "utf8")).toBe(NEW);
    expect(await refreshTelegramScript(file)).toBe("unchanged");
  });

  it("keeps the copy we have when Telegram is down or sends something else", async () => {
    answer("Bad gateway", 502);
    expect(await refreshTelegramScript(file)).toBe("kept");
    answer("<html>Down for maintenance</html>");
    expect(await refreshTelegramScript(file)).toBe("kept");
    vi.stubGlobal("fetch", vi.fn(async () => Promise.reject(new TypeError("fetch failed"))));
    expect(await refreshTelegramScript(file)).toBe("kept");
    expect(readFileSync(file, "utf8")).toBe(OLD);
  });

  it("the committed copy is Telegram's script", () => {
    expect(readFileSync("public/telegram-web-app.js", "utf8")).toContain("window.Telegram.WebApp");
  });
});
