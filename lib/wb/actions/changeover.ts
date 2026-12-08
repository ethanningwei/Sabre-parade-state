"use server";

import { z } from "zod";
import { ForbiddenError } from "@/lib/authz";
import { requireFeature } from "@/lib/flags";
import { memberAction, unwrap } from "@/lib/wb/action";
import { addPlatoon, addSection, assignPasted, placeCamp, placeMen, removePlatoon, removeSection, setCommander, unplaceMen } from "@/lib/wb/changeover";
import { checkPaste, loadDraft, runsChangeover } from "@/lib/wb/changeover-data";
import { zId } from "@/lib/wb/input";
import { switchBack, switchToRot } from "@/lib/wb/switch";

// The changeover's draft in the Mini App (/tg/changeover). The rules are in
// lib/wb/changeover.ts; each write checks COY HQ or admin and the phase again.

const ids = z.array(zId).max(400);
const name = z.string().max(60);

export async function addPlatoonAction(raw: string) {
  requireFeature();
  return memberAction(async ({ by }) => unwrap(await addPlatoon(by, name.parse(raw))));
}

export async function removePlatoonAction(platoonId: string) {
  requireFeature();
  return memberAction(async ({ by }) => unwrap(await removePlatoon(by, zId.parse(platoonId))));
}

export async function addSectionAction(platoonId: string) {
  requireFeature();
  return memberAction(async ({ by }) => unwrap(await addSection(by, zId.parse(platoonId))));
}

export async function removeSectionAction(sectionId: string) {
  requireFeature();
  return memberAction(async ({ by }) => unwrap(await removeSection(by, zId.parse(sectionId))));
}

const commanderInput = z.object({ role: z.enum(["SC", "PC", "PS"]), scopeId: zId, personId: zId.nullable(), remove: z.boolean().optional() });

export async function setCommanderAction(raw: z.input<typeof commanderInput>) {
  requireFeature();
  return memberAction(async ({ by }) => unwrap(await setCommander(by, commanderInput.parse(raw))));
}

export async function placeMenAction(personIds: string[], sectionId: string) {
  requireFeature();
  return memberAction(async ({ by }) => unwrap(await placeMen(by, ids.parse(personIds), zId.parse(sectionId))));
}

export async function placeCampAction(campId: string, sectionId: string) {
  requireFeature();
  return memberAction(async ({ by }) => unwrap(await placeCamp(by, zId.parse(campId), zId.parse(sectionId))));
}

export async function unplaceMenAction(personIds: string[]) {
  requireFeature();
  return memberAction(async ({ by }) => unwrap(await unplaceMen(by, ids.parse(personIds))));
}

/** Read a pasted list. Saves nothing. */
export async function checkPasteAction(text: string) {
  requireFeature();
  return memberAction(async ({ member: m }) => {
    if (!(await runsChangeover(m))) throw new ForbiddenError("Only COY HQ and admins can work on the changeover.");
    return checkPaste(await loadDraft(), z.string().max(30000, "That's too long for one paste. Paste it in parts.").parse(text));
  });
}

const pastedInput = z.array(z.object({ personId: zId, platoon: name, section: name, sc: z.boolean() })).max(400);

export async function assignPastedAction(rows: z.input<typeof pastedInput>) {
  requireFeature();
  return memberAction(async ({ by }) => unwrap(await assignPasted(by, pastedInput.parse(rows))));
}

/** Switch to ROT (mockup 7): one confirmation. */
export async function switchToRotAction() {
  requireFeature();
  return memberAction(async ({ by, courier }) => unwrap(await switchToRot(await courier(), by)));
}

/** Switch back to Vigilance, from the switch's log. */
export async function switchBackAction() {
  requireFeature();
  return memberAction(async ({ by, courier }) => unwrap(await switchBack(await courier(), by)));
}
