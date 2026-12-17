"use client";

import { RefreshCw } from "lucide-react";
import { useEffect, useTransition } from "react";
import { Button } from "@/components/ui/button";

/** What error.tsx shows when a page can't load, in place of Next's own crash page. */
export function ErrorScreen({ error, retry }: { error: Error & { digest?: string }; retry: () => void }) {
  const [pending, startTransition] = useTransition();
  useEffect(() => {
    console.error(error);
  }, [error]);
  return (
    <div role="alert" className="flex flex-col items-center gap-4 rounded-2xl bg-card px-6 py-10 text-center">
      <div className="flex flex-col gap-1">
        <h1 className="text-lg font-semibold tracking-tight">This page didn&apos;t load</h1>
        <p className="text-sm text-muted-foreground">Check your signal and try again.</p>
      </div>
      <Button size="lg" disabled={pending} onClick={() => startTransition(() => retry())}>
        <RefreshCw className={pending ? "animate-spin" : undefined} />
        Try again
      </Button>
    </div>
  );
}
