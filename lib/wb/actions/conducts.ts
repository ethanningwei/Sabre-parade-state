"use server";

import { z } from "zod";
import { requireFeature } from "@/lib/flags";
import { memberAction, unwrap } from "@/lib/wb/action";
import * as conducts from "@/lib/wb/conducts";
import { conductInput } from "@/lib/wb/domain/conducts";
import { todaySgt } from "@/lib/wb/domain/timeline";
import { zId } from "@/lib/wb/input";

// The Mini App's conducts (slices 2 and 3 of docs/conducts-plan.md, FEATURE_CONDUCTS).
// Rules are in lib/wb/conducts.ts and lib/wb/domain/conducts.ts; this checks input.

const zTap = z.union([z.object({ going: z.literal(true) }), z.object({ going: z.literal(false), reason: z.string().trim().min(1, "Say why").max(60) })]);
const reportInput = z.object({ conductCampId: zId, taps: z.record(z.uuid(), zTap) });
const namesInput = z.object({ conductCampId: zId, personIds: z.array(z.uuid()).max(200) });

export async function setUpConduct(input: z.input<ReturnType<typeof conductInput>>) {
  requireFeature();
  requireFeature("CONDUCTS");
  return memberAction(async ({ by, courier }) => unwrap(await conducts.setUpConduct(await courier(), by, conductInput(todaySgt()).parse(input))));
}

export async function sendStrength(input: z.input<typeof reportInput>) {
  requireFeature();
  requireFeature("CONDUCTS");
  return memberAction(async ({ by, courier }) => {
    const res = unwrap(await conducts.reportConductStrength(await courier(), by, reportInput.parse(input)));
    return { delivery: res.delivery, text: res.text, again: res.again };
  });
}

export async function sendNames(input: z.input<typeof namesInput>) {
  requireFeature();
  requireFeature("CONDUCTS");
  return memberAction(async ({ by, courier }) => {
    const res = unwrap(await conducts.reportNames(await courier(), by, namesInput.parse(input)));
    return { delivery: res.delivery, text: res.text, again: res.again };
  });
}

export async function nudgeCamp(conductCampId: string) {
  requireFeature();
  requireFeature("CONDUCTS");
  return memberAction(async ({ by, courier }) => unwrap(await conducts.nudgeConductCamp(await courier(), by, zId.parse(conductCampId))));
}

export async function cancelConduct(conductId: string) {
  requireFeature();
  requireFeature("CONDUCTS");
  return memberAction(async ({ by, courier }) => unwrap(await conducts.cancelConduct(await courier(), by, zId.parse(conductId))));
}
