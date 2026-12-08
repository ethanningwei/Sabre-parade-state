import "server-only";
import { run, UserError, type ActionResult } from "@/lib/actions/shared";
import { actionMember, requireScreen, type Member } from "@/lib/wb/auth";
import type { Screen } from "@/lib/wb/domain/access";
import { miniApp } from "@/lib/wb/input";
import { courier as liveCourier, type Courier } from "@/lib/wb/telegram/courier";
import type { Acting, Outcome } from "@/lib/wb/write";

// The one shape of a Mini App server action (lib/wb/actions/*): each starts
// with requireFeature() (outside run(), so a switched-off feature is a real
// 404; tests/wb/flags.test.ts holds every action to it), then
//
//   return memberAction(async ({ by, courier }) => unwrap(await someWrite(await courier(), by, input.parse(raw))));
//
// memberAction signs the member in (or refuses: "Please reopen Sabre from
// Telegram."), checks the screen if one is named, and hands over who is acting
// and the Courier, fetched only if asked for. A refusal, bad input or a
// ForbiddenError comes back as { ok: false, error } through run().

export interface MemberCall {
  /** the signed-in member, grants included */
  member: Member;
  /** the member acting through the Mini App, for a Write */
  by: Acting;
  /** the Courier, for a Write that tells; fetched once, on first use */
  courier(): Promise<Courier>;
}

export async function memberAction<T>(fn: (c: MemberCall) => Promise<T>, opts: { screen?: Screen } = {}): Promise<ActionResult<T>> {
  return run(async () => {
    const member = opts.screen ? await requireScreen(opts.screen) : await actionMember();
    let c: Promise<Courier> | undefined;
    return fn({ member, by: miniApp(member), courier: () => (c ??= liveCourier()) });
  });
}

/** A Write's Outcome as an action's value: a refusal is thrown, and run() shows its words. */
export function unwrap<T>(res: Outcome<T>): T {
  if (!res.ok) throw new UserError(res.error);
  return res.value;
}
