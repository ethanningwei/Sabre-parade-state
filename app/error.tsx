"use client";

import { ErrorScreen } from "@/components/error-screen";

// everything outside (app)'s pages: its layout, the Mini App, the login page
export default function RootError(props: { error: Error & { digest?: string }; retry: () => void }) {
  return (
    <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col justify-center px-4 py-8">
      <ErrorScreen {...props} />
    </main>
  );
}
