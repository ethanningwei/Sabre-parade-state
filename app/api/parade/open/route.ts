import { Api } from "grammy";
import { paradeOnly } from "@/lib/flags";
import { verifyInitData } from "@/lib/wb/auth";
import { openParadeOnly } from "@/lib/wb/parade-only";

// Parade-only mode (FEATURE_PARADE_ONLY): the Mini App posts Telegram's signed
// initData; someone in a GC group gets a v1 session. Body: { initData: string }.
export async function POST(request: Request): Promise<Response> {
  if (!paradeOnly()) return new Response("Not found", { status: 404 });

  const token = process.env.WB_BOT_TOKEN;
  if (!token) return Response.json({ error: "WB_BOT_TOKEN is not set" }, { status: 500 });

  const body = (await request.json().catch(() => null)) as { initData?: unknown } | null;
  const verified = typeof body?.initData === "string" ? verifyInitData(body.initData, token) : null;
  if (!verified) return Response.json({ error: "Close this and open it again from Telegram." }, { status: 401 });

  const opened = await openParadeOnly(new Api(token), verified.user);
  return opened.ok ? Response.json({ ok: true }) : Response.json({ error: opened.error }, { status: opened.status });
}
