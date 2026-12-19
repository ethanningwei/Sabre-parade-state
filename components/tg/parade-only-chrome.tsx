"use client";

import "@/app/(tg)/tg/telegram-theme.css";
import Script from "next/script";
import { usePathname, useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { v1BackLeaves } from "@/lib/wb/domain/parade-links";
import { useTapHaptics } from "./use-tap-haptics";
import { useTelegramTheme } from "./use-telegram-theme";
import { webApp } from "./webapp";

// Telegram's chrome on v1 in parade-only mode, where v1 is the whole Mini App.
// As BackToSabre, but with nowhere to leave to: the bottom-nav screens have no
// Back button (Telegram shows its own Close), and deeper ones go back a screen.
export function ParadeOnlyChrome() {
  const [inTelegram, setInTelegram] = useState(false);
  const onReady = useCallback(() => setInTelegram(!!webApp()?.initData), []);
  const pathname = usePathname();
  const router = useRouter();
  useTapHaptics(inTelegram);
  useTelegramTheme(inTelegram);

  useEffect(() => {
    const app = webApp();
    // a platoon is a tab in the full app's nav; here everyone reaches it from the Overview
    const isTab = v1BackLeaves(pathname) && !pathname.startsWith("/s/");
    if (!inTelegram || !app || isTab) return;
    const back = () => (window.history.length > 1 ? router.back() : router.replace("/"));
    app.BackButton.onClick(back);
    app.BackButton.show();
    return () => {
      app.BackButton.offClick(back);
      app.BackButton.hide();
    };
  }, [inTelegram, pathname, router]);

  return <Script src="https://telegram.org/js/telegram-web-app.js" strategy="afterInteractive" onReady={onReady} />;
}
