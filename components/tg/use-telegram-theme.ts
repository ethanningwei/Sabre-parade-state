"use client";

import { useEffect } from "react";
import { webApp } from "./webapp";

/** v1's screens in Telegram's colours, while `on` (the theme CSS is scoped to :root.tg-themed, which only this adds). */
export function useTelegramTheme(on: boolean) {
  useEffect(() => {
    const app = webApp();
    if (!on || !app) return;
    app.ready();
    const root = document.documentElement;
    const apply = () => {
      root.classList.add("tg-themed");
      root.classList.toggle("dark", app.colorScheme === "dark");
      // Telegram's header and overscroll match v1's page, the Mini App's (--page)
      if (app.isVersionAtLeast?.("6.1")) {
        app.setHeaderColor?.("secondary_bg_color");
        app.setBackgroundColor?.("secondary_bg_color");
      }
    };
    apply();
    app.onEvent("themeChanged", apply);
    return () => {
      app.offEvent("themeChanged", apply);
      root.classList.remove("tg-themed");
    };
  }, [on]);
}
