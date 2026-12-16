import "server-only";
import { cache } from "react";
import { endStayoutsQuietly } from "@/lib/wb/parade-stayouts";
import { projectionLive, syncQuietly } from "@/lib/wb/projection";
import { paradeView, type ParadeView } from "@/lib/wb/rot-parade";
import { getCoy, loadSnapshot, type CoyRow } from "./snapshot";

// The parade state as a request reads it. With FEATURE_PROJECTION on, the
// whereabouts timeline is synced into the absences and duties first (a no-op
// when it's off: no queries at all). In ROT (FEATURE_WHEREABOUTS), the view
// is ROT's: platoons and sections, the Vigilance camps left out
// (lib/wb/rot-parade.ts; v1 exactly when off). In parade-only mode, stay-outs
// whose night has passed are marked present first instead.

const bringUpToDate = () => Promise.all([syncQuietly(), endStayoutsQuietly()]);

/** Fresh, for a server action: synced, then the coy's snapshot in its phase's view. */
export async function loadParade(coyRow: CoyRow): Promise<ParadeView> {
  await bringUpToDate();
  return paradeView(coyRow.id, await loadSnapshot(coyRow));
}

// Per-request memos, for pages only (a server action reads fresh: loadParade):
// the layout and the page render in parallel and both need these, so each is
// read from the database once per request.
export const currentCoy = cache(getCoy);
/** v1's snapshot as stored (every camp, Vigilance's shape), synced once per request: the parade state and the Mini App's forecast share it. */
export const syncedSnapshot = cache(async () => {
  await bringUpToDate();
  return loadSnapshot(await currentCoy());
});
export const currentParade = cache(async () => paradeView((await currentCoy()).id, await syncedSnapshot()));
export const currentSnapshot = cache(async () => (await currentParade()).snapshot);
// Projection on: Sabre owns the parade state, so the web app shows it read-only
// (statuses, shifts, Extra/RF/SOL; the actions refuse too).
export const currentLocked = cache(() => projectionLive());
