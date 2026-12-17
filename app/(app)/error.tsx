"use client";

import { ErrorScreen } from "@/components/error-screen";

// inside the app's layout, so the header and the tabs stay
export default function AppError(props: { error: Error & { digest?: string }; retry: () => void }) {
  return <ErrorScreen {...props} />;
}
