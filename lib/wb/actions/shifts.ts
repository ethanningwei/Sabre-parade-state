"use server";

import { z } from "zod";
import { requireFeature } from "@/lib/flags";
import { sgtToInstant } from "@/lib/parade/time";
import { memberAction, unwrap } from "@/lib/wb/action";
import { WB_SHIFT_KINDS } from "@/lib/wb/domain/shifts";
import { zDate, zTime } from "@/lib/wb/input";
import { clearShiftOverride, keepShift, logHoto, saveShift } from "@/lib/wb/shifts";

// The Mini App's shift actions: a camp's pattern and minimum manning, and the
// HOTO. Rules and permissions are in lib/wb/shifts.ts and lib/wb/domain.

const shiftInput = z.object({
  campIds: z.array(z.string().uuid()).min(1).max(4),
  kind: z.enum(WB_SHIFT_KINDS),
  onDays: z.number().int().min(1, "At least one day on.").max(31),
  offDays: z.number().int().min(0).max(31),
  anchorCampId: z.string().uuid().nullable(),
  anchorDate: zDate.nullable(),
  hotoTime: zTime,
  weekdayMask: z.number().int().min(0).max(127),
  holidaysOff: z.boolean(),
  bothOnAllowed: z.boolean(),
  minimums: z.record(z.string(), z.string().max(20)),
});

/** Save one physical camp's pattern (both teams of a pair) and each team's minimum. */
export async function saveShiftPattern(input: z.input<typeof shiftInput>) {
  requireFeature();
  return memberAction(async ({ by }) => unwrap(await saveShift(by, shiftInput.parse(input))));
}

const hotoInput = z.object({
  campId: z.string().uuid(),
  on: z.boolean(),
  date: zDate,
  time: zTime,
});

/** "SFT A took over at 2100": confirms the cycle or moves it. */
export async function recordHoto(input: z.input<typeof hotoInput>) {
  requireFeature();
  return memberAction(async ({ by, courier }) => {
    const a = hotoInput.parse(input);
    const res = unwrap(await logHoto(await courier(), by, { campId: a.campId, on: a.on, at: sgtToInstant({ date: a.date, time: a.time }) }));
    return { matched: res.matched, alerted: !!res.alert };
  });
}

const keepInput = z.object({ campId: z.string().uuid(), on: z.boolean() });

/** Admin › Projection: keep a weekday camp on or off against its pattern. */
export async function keepCampShift(input: z.input<typeof keepInput>) {
  requireFeature();
  return memberAction(async ({ by }) => {
    const a = keepInput.parse(input);
    unwrap(await keepShift(by, a.campId, a.on));
    return undefined;
  });
}

/** Back to the pattern. */
export async function clearCampShift(overrideId: string) {
  requireFeature();
  return memberAction(async ({ by }) => {
    unwrap(await clearShiftOverride(by, z.string().uuid().parse(overrideId)));
    return undefined;
  });
}
