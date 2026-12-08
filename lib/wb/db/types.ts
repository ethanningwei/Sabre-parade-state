import type { Tx } from "@/lib/core/audit";
import type { db } from "@/lib/db";

// The two ways whereabouts reaches the database: inside a transaction (a
// Write's `tx`, always a Tx) or either (reads that also run inside one).

export type { Tx };
/** The pool or a transaction: a read that works both inside a write and outside. */
export type Db = typeof db | Tx;
