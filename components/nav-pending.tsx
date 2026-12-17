"use client";

import { useLinkStatus } from "next/link";
import { createPortal } from "react-dom";

/**
 * Goes inside a <Link>: while its page loads, a thin line runs under the header,
 * but only once that takes long enough to notice (.nav-line in globals.css).
 * These screens have no loading.tsx on purpose: once React has shown a skeleton
 * it holds the page back for 300ms, and the pages are ready in about 50.
 * The bottom nav also styles itself on [data-pending].
 */
export function NavPending() {
  const { pending } = useLinkStatus();
  if (!pending) return null;
  return (
    <>
      <span hidden data-pending />
      {createPortal(<div role="progressbar" aria-label="Loading" className="nav-line" />, document.body)}
    </>
  );
}
