import type { ActionResult } from "@/lib/actions/shared";

export const NO_SIGNAL = "Couldn't reach Sabre. Check your signal and try again.";
// the connection can drop after the server has done the work, so an action that
// would happen twice says to check first
export const MAYBE_ADDED = "Lost signal. It may have saved, so check the list before adding again.";
export const MAYBE_SENT = "Lost signal. It may have sent, so check the Telegram chat before sending again.";

/**
 * A server action call from the browser. A dropped connection rejects instead of
 * returning a result, and inside a transition that replaces the whole app with
 * the error page; this makes it an ordinary failed result.
 */
export async function reach<T>(call: Promise<ActionResult<T>>, lost: string = NO_SIGNAL): Promise<ActionResult<T>> {
  try {
    return await call;
  } catch (e) {
    console.error(e);
    return { ok: false, error: lost };
  }
}
