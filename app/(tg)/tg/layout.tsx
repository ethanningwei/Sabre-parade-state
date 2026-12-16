import type { Metadata } from "next";
import { ParadeOnlyEntry } from "@/components/tg/parade-only-entry";
import { TgShell } from "@/components/tg/tg-shell";
import { paradeOnlyPage, requireFeaturePage } from "@/lib/flags";
import { getMember } from "@/lib/wb/auth";
import "./telegram-theme.css";
import "./miniapp.css";

export const metadata: Metadata = { title: "Sabre", robots: { index: false } };

// The Telegram Mini App. Its own sign-in (Telegram initData), never the v1
// password session. A 404 unless FEATURE_WHEREABOUTS=1. In parade-only mode every
// /tg address (old links too) is only the way in to the parade state.
export default async function TgLayout({ children }: { children: React.ReactNode }) {
  if (await paradeOnlyPage()) return <ParadeOnlyEntry />;
  await requireFeaturePage();
  const member = await getMember();
  return <TgShell signedIn={!!member}>{children}</TgShell>;
}
