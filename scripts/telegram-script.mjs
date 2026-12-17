// Keeps public/telegram-web-app.js, our own copy of Telegram's Mini App script.
// Nothing opens until it has run, and telegram.org takes about 0.75s to answer
// from Singapore; our own site takes about 0.05s. `npm run build` runs this, so
// every deploy takes Telegram's current one. If Telegram can't be reached, the
// committed copy is used.
//
// A static file on purpose: a cached route would be cleared by every save's
// revalidatePath("/", "layout"), and then wait for telegram.org again.

import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const SOURCE = "https://telegram.org/js/telegram-web-app.js";
const FILE = fileURLToPath(new URL("../public/telegram-web-app.js", import.meta.url));

/** Never throws, so it can't fail a deploy. */
export async function refreshTelegramScript(file = FILE) {
  try {
    const res = await fetch(SOURCE, { signal: AbortSignal.timeout(15_000) });
    const text = await res.text();
    // an error page must never replace the script
    if (!res.ok || !text.includes("window.Telegram.WebApp")) throw new Error(`HTTP ${res.status}, ${text.length} bytes`);
    if (text === readFileSync(file, "utf8")) return "unchanged";
    writeFileSync(file, text);
    return "updated";
  } catch (e) {
    console.warn(`telegram-web-app.js: kept the committed copy (${e instanceof Error ? e.message : e})`);
    return "kept";
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) console.log(`telegram-web-app.js: ${await refreshTelegramScript()}`);
