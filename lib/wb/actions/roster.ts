"use server";

import { z } from "zod";
import { requireFeature } from "@/lib/flags";
import { memberAction, unwrap } from "@/lib/wb/action";
import { ddmmyy } from "@/lib/wb/domain/registration";
import { zId } from "@/lib/wb/input";
import { addPersonToRoster, addToRoster, editRosterPerson, linkToRoster, removeFromRoster } from "@/lib/wb/roster-flow";
import { setStayout } from "@/lib/wb/stayout";

// The Mini App's roster flow: Remove from roster (Person history); Add to
// roster / Link to existing for a waiting account, and + Add person and Edit
// (Roster). Rules and scope are in lib/wb/roster-flow.ts. Stay-out (Person
// history) is in lib/wb/stayout.ts.

export async function removeFromRosterAction(personId: string) {
  requireFeature();
  return memberAction(async ({ by, courier }) => unwrap(await removeFromRoster(await courier(), by, zId.parse(personId))));
}

const personInput = z.object({
  campId: z.uuid("Pick his camp."),
  rank: z.string().min(1, "Pick his rank."),
  name: z.string().trim().min(2, "Type his name as it should be on the parade state.").max(100),
  role: z.string().min(1, "Pick his role."),
});
const addInput = personInput.extend({ memberId: zId });
/** An edit may send back a role v1 has as blank: it's kept as it is. */
const editInput = personInput.extend({ role: z.string().max(100) });

export async function addToRosterAction(raw: z.input<typeof addInput>) {
  requireFeature();
  return memberAction(async ({ by, courier }) => unwrap(await addToRoster(await courier(), by, addInput.parse(raw))));
}

export async function linkToRosterAction(memberId: string, personId: string) {
  requireFeature();
  return memberAction(async ({ by, courier }) => unwrap(await linkToRoster(await courier(), by, zId.parse(memberId), zId.parse(personId))));
}

export async function addPersonAction(raw: z.input<typeof personInput>) {
  requireFeature();
  return memberAction(async ({ by }) => unwrap(await addPersonToRoster(by, personInput.parse(raw))));
}

export async function editPersonAction(personId: string, raw: z.input<typeof editInput>) {
  requireFeature();
  return memberAction(async ({ by }) => unwrap(await editRosterPerson(by, zId.parse(personId), editInput.parse(raw))));
}

const stayoutInput = z
  .object({ stayout: z.enum(["NONE", "PERM", "TEMP"]), until: z.string().optional().default("") })
  .transform((d, ctx) => {
    if (d.stayout !== "TEMP") return { stayout: d.stayout, until: null };
    const until = ddmmyy(d.until);
    if (!until) ctx.addIssue({ code: "custom", message: "Stay-out until: give the date as DDMMYY." });
    return { stayout: d.stayout, until };
  });

export async function setStayoutAction(personId: string, raw: z.input<typeof stayoutInput>) {
  requireFeature();
  return memberAction(async ({ by }) => unwrap(await setStayout(by, zId.parse(personId), stayoutInput.parse(raw))));
}
