"use server";

import { z } from "zod";
import { actionAdmin } from "@/lib/authz";
import { paradeOnly } from "@/lib/flags";
import { linkAccount } from "@/lib/wb/parade-accounts";
import { run, UserError } from "./shared";

const input = z.object({ memberId: z.string().uuid(), personId: z.string().uuid().nullable() });

/** Parade-only mode: say which man on the roster a Telegram account is (null: nobody). ASAs only. */
export async function linkTelegramAccount(raw: z.input<typeof input>) {
  return run(async () => {
    const viewer = await actionAdmin();
    if (!paradeOnly()) throw new UserError("Accounts are linked in the Mini App.");
    const { memberId, personId } = input.parse(raw);
    return linkAccount(viewer.id, memberId, personId);
  });
}
