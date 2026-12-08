"use server";

import { z } from "zod";
import { requireFeature } from "@/lib/flags";
import { memberAction, unwrap } from "@/lib/wb/action";
import * as writes from "@/lib/wb/admin";
import { place } from "@/lib/wb/format";
import { setProjection, takeOffHandTyped } from "@/lib/wb/projection-admin";
import { WB_ROLES } from "@/lib/wb/db/schema";
import { rosterContaining } from "@/lib/wb/roster";

// Mini App admin (ADMIN grant only): members, grants, commanders' chats, the
// projection switch. The
// writes, and who may make them, are in lib/wb/admin.ts; this checks input.

const id = z.uuid();

// requireFeature() comes before memberAction, so a disabled feature is a real 404 rather than an error message.
// The writes check who may make them (lib/wb/admin.ts); `done` drops what they return.
const done = (res: Parameters<typeof unwrap>[0]) => {
  unwrap(res);
  return undefined;
};

// ---------------------------------------------------------------- members

/** Roster search for linking a member. */
export async function searchRoster(query: string) {
  requireFeature();
  return memberAction(async () => {
    const q = z.string().trim().min(2, "Type at least 2 letters.").max(100).parse(query);
    const rows = await rosterContaining(q);
    return rows.slice(0, 20).map((p) => ({
      personId: p.personId,
      label: `${p.rank} ${p.name}`,
      where: place(p.campName, p.subunitName),
      linked: p.linkedMemberId !== null,
    }));
  }, { screen: "admin" });
}

export async function linkMember(memberId: string, personId: string) {
  requireFeature();
  return memberAction(async ({ by }) => done(await writes.linkMember(by, id.parse(memberId), id.parse(personId))));
}

export async function unlinkMember(memberId: string) {
  requireFeature();
  return memberAction(async ({ by }) => done(await writes.unlinkMember(by, id.parse(memberId))));
}

export async function setMemberActive(memberId: string, active: boolean) {
  requireFeature();
  return memberAction(async ({ by }) => done(await writes.setMemberActive(by, id.parse(memberId), z.boolean().parse(active))));
}

// ---------------------------------------------------------------- grants

const grantInput = z.object({
  memberId: id,
  role: z.enum(WB_ROLES, "Pick a role."),
  /** "company", "subunit:<uuid>" or "camp:<uuid>" */
  scope: z.string().regex(/^(company|subunit:[0-9a-f-]{36}|camp:[0-9a-f-]{36})$/, "Pick a scope."),
});

export async function addGrant(raw: z.input<typeof grantInput>) {
  requireFeature();
  return memberAction(async ({ by }) => done(await writes.addGrant(by, grantInput.parse(raw))));
}

export async function removeGrant(grantId: string) {
  requireFeature();
  return memberAction(async ({ by }) => done(await writes.removeGrant(by, id.parse(grantId))));
}

// ---------------------------------------------------------------- commanders' chats

export async function removeCommanderChat(chatRowId: string) {
  requireFeature();
  return memberAction(async ({ by }) => done(await writes.removeCommanderChat(by, id.parse(chatRowId))));
}

// ---------------------------------------------------------------- projection

/** Admin › Projection's switch: on, Sabre owns the parade state and the web app can't edit it. */
export async function setProjectionOn(on: boolean) {
  requireFeature();
  return memberAction(async ({ by }) => done(await setProjection(by, z.boolean().parse(on))));
}

/** Take a hand-typed absence or Extra/RF/SOL off the parade state. */
export async function takeOff(kind: "ABSENCE" | "DUTY", entryId: string) {
  requireFeature();
  return memberAction(async ({ by }) => done(await takeOffHandTyped(by, z.enum(["ABSENCE", "DUTY"]).parse(kind), id.parse(entryId))));
}
