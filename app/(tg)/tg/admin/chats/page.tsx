import { ChatsEditor } from "@/components/tg/admin/chats-editor";
import { requireFeaturePage } from "@/lib/flags";
import { listCommanderChats } from "@/lib/wb/admin-data";
import { requireScreenPage } from "@/lib/wb/auth";

export default async function ChatsPage() {
  await requireFeaturePage();
  await requireScreenPage("admin");
  const chats = await listCommanderChats();
  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-title font-semibold tracking-tight">Commanders&apos; chats</h1>
      <p className="text-sm text-muted-foreground">
        Add the bot to a platoon&apos;s commanders chat (or open the platoon&apos;s topic) and send{" "}
        <code className="font-mono">/here PLATOON 6</code>. It needs PC or PS of that platoon, or an admin.
      </p>
      <p className="text-sm text-muted-foreground">
        For conduct strengths, add the bot to Commanders of N23 and send <code className="font-mono">/here COMMANDERS</code>. It needs an ASA, the OC, 2IC or CSM,
        or an admin.
      </p>
      <ChatsEditor chats={chats.map((c) => ({ ...c, linkedAt: c.linkedAt.toISOString() }))} />
    </div>
  );
}
