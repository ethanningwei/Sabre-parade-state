"use client";

import { usePathname } from "next/navigation";

/**
 * A soft change of screen: keyed by the path, so each navigation (a link,
 * Telegram's Back, router.back()) fades the new screen in (.page-in in
 * globals.css). Search-param changes (a tab, a day) keep the key and don't
 * animate.
 */
export function PageTransition({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  return (
    <div key={pathname} className="page-in">
      {children}
    </div>
  );
}
