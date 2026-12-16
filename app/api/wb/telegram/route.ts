import { timingSafeEqual } from "node:crypto";
import { webhookCallback } from "grammy";
import { featureOff, paradeOnly } from "@/lib/flags";
import { getBot } from "@/lib/wb/telegram/bot";
import { getParadeOnlyBot } from "@/lib/wb/telegram/parade-only-bot";

// Telegram webhook for the whereabouts bot (WB_BOT_TOKEN). Telegram sends the
// secret set by `npm run wb:setup -- webhook` in X-Telegram-Bot-Api-Secret-Token.
// In parade-only mode the same address answers with the smaller bot.
export async function POST(request: Request): Promise<Response> {
  const off = paradeOnly() ? null : featureOff();
  if (off) return off;

  const secret = process.env.WB_WEBHOOK_SECRET;
  const got = request.headers.get("x-telegram-bot-api-secret-token") ?? "";
  if (!secret || got.length !== secret.length || !timingSafeEqual(Buffer.from(got), Buffer.from(secret))) {
    return new Response("Unauthorized", { status: 401 });
  }

  const handle = webhookCallback(await (paradeOnly() ? getParadeOnlyBot() : getBot()), "std/http");
  return handle(request);
}
