import { notFound } from "next/navigation";
import { connection } from "next/server";

// Kill switches for everything built on top of the v1 parade-state app.
// All default to off: with no FEATURE_* set, the app is exactly v1.0.
//   WHEREABOUTS  the bot webhook, the Mini App (/tg/*), /api/wb/*, crons
//   PROJECTION   whether the timeline writes into v1 absence/duty (Phase 6)
//   CLAIMS       transport claims (Phase 7)
//   CONDUCTS     conducts: set up, strengths into Commanders of N23 (docs/conducts-plan.md)
// And one that isn't a feature but a mode, over all of them:
//   PARADE_ONLY  the Mini App is v1's parade state and nothing else: every
//                feature above reads as off (docs/parade-only.md)
// Next-only (notFound, connection): pages, actions and route handlers use it.

export type Feature = "WHEREABOUTS" | "PROJECTION" | "CLAIMS" | "CONDUCTS";

/** Parade-state-only mode (the user, 2026-12-16): Telegram opens v1 directly, the rest of Sabre is off. */
export function paradeOnly(): boolean {
  return process.env.FEATURE_PARADE_ONLY === "1";
}

export function isEnabled(feature: Feature): boolean {
  if (paradeOnly()) return false;
  return process.env[`FEATURE_${feature}`] === "1";
}

/** For server actions: a 404 unless the feature is on. */
export function requireFeature(feature: Feature = "WHEREABOUTS"): void {
  if (!isEnabled(feature)) notFound();
}

/**
 * For layouts and pages. Waits for the request first, so the check happens at
 * request time: otherwise a build with the flag off prerenders a static 404.
 */
export async function requireFeaturePage(feature: Feature = "WHEREABOUTS"): Promise<void> {
  await connection();
  requireFeature(feature);
}

/** For the few pages that differ in parade-only mode: which mode, read at request time (as requireFeaturePage). */
export async function paradeOnlyPage(): Promise<boolean> {
  await connection();
  return paradeOnly();
}

/**
 * For route handlers: a plain 404 Response when the feature is off, else null.
 * Returned rather than thrown, so a handler called directly (tests, crons)
 * gives the same answer as one called over HTTP.
 */
export function featureOff(feature: Feature = "WHEREABOUTS"): Response | null {
  return isEnabled(feature) ? null : new Response("Not found", { status: 404 });
}
