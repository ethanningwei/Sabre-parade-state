import "server-only";
import { cache } from "react";
import { currentCoy, syncedSnapshot } from "@/lib/data/current";
import { campsInfo, DB_READS, loadMinimums, loadPatterns, type ForecastReads } from "@/lib/wb/forecast-data";
import { currentPhase } from "@/lib/wb/phase";

// Per-request memos for the Mini App's pages: the layout, the page and the
// helpers it calls (Home's tiles, Manpower's two views) each read these once
// per request. Pages only: a server action or a Write reads fresh (the raw
// functions, inside its transaction), so nothing it changed is read stale.

export const pagePhase = cache(() => currentPhase());
export const pageCamps = cache(() => campsInfo());
export const pagePatterns = cache(() => loadPatterns());
export const pageMinimums = cache(() => loadMinimums());

/** The forecast's reads through the memos; the snapshot is v1's, synced once per request (lib/data/current.ts). */
export const PAGE_READS: ForecastReads = {
  async snapshot(campIds) {
    const [camps, coy] = await Promise.all([pageCamps(), currentCoy()]);
    const owner = camps.find((c) => campIds.includes(c.id))?.coyId;
    // one coy in practice; another coy's camps read their own
    return owner === coy.id ? syncedSnapshot() : DB_READS.snapshot(campIds);
  },
  patterns: () => pagePatterns(),
  minimums: () => pageMinimums(),
  camps: () => pageCamps(),
};
