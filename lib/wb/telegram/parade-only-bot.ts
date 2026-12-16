import "server-only";
import { Bot, type Context, InlineKeyboard } from "grammy";
import type { UserFromGetMe } from "grammy/types";
import { appUrl, isGroup, topicOf, whoami } from "./bot";
import { miniAppLink, miniAppUrl } from "./links";

// The same bot in parade-only mode: it opens the parade state and nothing else.
// The group check happens when the Mini App opens, not here.

export const PARADE_ONLY_COMMANDS = [
  { command: "parade", description: "Open the parade state" },
  { command: "whoami", description: "This chat's id, and yours" },
];

const LABEL = "Open parade state";

async function open(ctx: Context) {
  // groups can't show web_app buttons; the direct link opens the Mini App too
  const button = isGroup(ctx)
    ? new InlineKeyboard().url(LABEL, miniAppLink(ctx.me.username))
    : new InlineKeyboard().webApp(LABEL, miniAppUrl(appUrl()));
  await ctx.reply("Update attendance, then generate and send the parade state.", {
    reply_markup: button,
    message_thread_id: topicOf(ctx) ?? undefined,
  });
}

export function createParadeOnlyBot(token: string, botInfo?: UserFromGetMe): Bot {
  const bot = new Bot(token, { botInfo });
  // A failing handler is logged, not rethrown: a 500 makes Telegram resend the update.
  const safe = bot.errorBoundary((err) => console.error("parade-only bot:", err.error));
  safe.command(["start", "parade"], open);
  safe.command("whoami", whoami);
  // the full app's commands stay in Telegram's menus for a while, and its cards in the chats
  safe.chatType("private").on("message:text", open);
  safe.on("callback_query:data", (ctx) => ctx.answerCallbackQuery({ text: "This is switched off. Sabre only does the parade state now.", show_alert: true }));
  return bot;
}

let cached: Bot | undefined;
export async function getParadeOnlyBot(): Promise<Bot> {
  const token = process.env.WB_BOT_TOKEN;
  if (!token) throw new Error("WB_BOT_TOKEN is not set");
  if (!cached || cached.token !== token) cached = createParadeOnlyBot(token);
  if (!cached.isInited()) await cached.init();
  return cached;
}
