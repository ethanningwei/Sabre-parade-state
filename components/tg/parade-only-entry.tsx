"use client";

import { Loader2 } from "lucide-react";
import Script from "next/script";
import { useCallback, useState } from "react";
import { Logo } from "@/components/logo";
import { Button } from "@/components/ui/button";
import { useTelegramTheme } from "./use-telegram-theme";
import { TELEGRAM_SCRIPT, webApp } from "./webapp";

/** Parade-only mode's /tg: signs in with Telegram's launch data, then loads the parade state in its place. */
export function ParadeOnlyEntry() {
  const [inTelegram, setInTelegram] = useState(false);
  const [error, setError] = useState<{ text: string; retry: boolean } | null>(null);
  useTelegramTheme(inTelegram);

  const open = useCallback(async () => {
    setError(null);
    const initData = webApp()?.initData;
    if (!initData) return setError({ text: "Open the parade state from the bot in Telegram.", retry: false });
    setInTelegram(true);
    webApp()?.expand();
    try {
      const res = await fetch("/api/parade/open", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ initData }),
      });
      if (res.ok) return window.location.replace("/");
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      // 401: the launch data is too old, and only reopening gets new ones
      setError({ text: body.error ?? "Couldn't open the parade state.", retry: res.status !== 401 });
    } catch {
      setError({ text: "No connection. Check your signal and try again.", retry: true });
    }
  }, []);

  return (
    <main className="flex min-h-dvh flex-1 flex-col items-center justify-center gap-4 px-6 text-center">
      <Script
        src={TELEGRAM_SCRIPT}
        strategy="afterInteractive"
        onReady={() => void open()}
        onError={() => setError({ text: "Couldn't load. Check your signal, then close this and open it again.", retry: false })}
      />
      <Logo className="size-14 rounded-2xl" />
      {error ? (
        <>
          <p role="alert" className="max-w-xs text-sm text-muted-foreground">
            {error.text}
          </p>
          {error.retry && (
            <Button size="lg" variant="secondary" onClick={() => void open()}>
              Try again
            </Button>
          )}
        </>
      ) : (
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="size-4 animate-spin" aria-hidden /> Opening the parade state…
        </p>
      )}
    </main>
  );
}
