import { describe, expect, it } from "vitest";
import { changeBy, changeText, type ChangeNames } from "@/lib/change-text";

const names: ChangeNames = {
  person: (id) => ({ p1: { label: "PTE TAN", camp: "SLR" }, p2: { label: "3SG LIM", camp: null } })[id],
  camp: (id) => ({ c1: "SLR", c2: "BDK" })[id],
  subunit: (id) => ({ s1: "PLATOON 6", s2: "PLATOON 7" })[id],
};
const say = (action: string, entityId: string | null, before: unknown, after: unknown) => {
  const t = changeText({ action, entityId, before, after }, names);
  return `${t.subject}: ${t.what}`;
};
const mc = { personId: "p1", type: "MC", otherReason: "", startDate: "2026-12-15", startTime: null, endDate: "2026-12-16", endTime: null, maTiming: "", maLocation: "" };
const out = { ...mc, type: "OTHERS", otherReason: "STAYOUT", startDate: null, endDate: null };
const rf = { type: "RF", rank: "LCP", name: "GOH", campId: "c1", startDate: "2026-12-17", startTime: "0800", endDate: "2026-12-17", endTime: "1800" };

describe("a change in words", () => {
  it("attendance: from what, to what", () => {
    expect(say("set-absence", "a", null, mc)).toBe("PTE TAN · SLR: Present → MC · 151226 – 161226");
    expect(say("set-absence", "a", out, mc)).toBe("PTE TAN · SLR: STAYOUT → MC · 151226 – 161226");
    expect(say("update-absence", "a", mc, { ...mc, endDate: "2026-12-18" })).toBe("PTE TAN · SLR: MC · 151226 – 161226 → MC · 151226 – 181226");
    expect(say("update-absence", "a", mc, mc)).toBe("PTE TAN · SLR: MC · 151226 – 161226 (saved, no change)");
    expect(say("mark-present", "a", mc, null)).toBe("PTE TAN · SLR: MC · 151226 – 161226 → Present");
    expect(say("stayout-over", "a", out, null)).toBe("PTE TAN · SLR: STAYOUT → Present, night over");
  });

  it("Extra/RF/SOL, shifts and the parade state", () => {
    expect(say("create-duty", "d", null, rf)).toBe("LCP GOH: Added RF @ SLR · 171226 0800 – 171226 1800");
    expect(say("update-duty", "d", rf, { ...rf, campId: "c2" })).toBe("LCP GOH: RF @ SLR · 171226 0800 – 171226 1800 → RF @ BDK · 171226 0800 – 171226 1800");
    expect(say("end-duty", "d", rf, null)).toBe("LCP GOH: Removed RF @ SLR · 171226 0800 – 171226 1800");
    expect(say("shift-off", "c1", { onShift: true }, { onShift: false })).toBe("SLR: Put off shift");
    expect(say("send-parade-state", "x", null, { messageIds: [1] })).toBe("Parade state: Sent to Telegram");
  });

  it("the roster, camps and settings: only what changed", () => {
    expect(say("update-person", "p1", { rank: "PTE", name: "TAN", role: "", campId: "c2" }, { rank: "LCP", name: "TAN", role: "", campId: "c1" })).toBe("PTE TAN · SLR: rank PTE → LCP, camp BDK → SLR");
    expect(say("update-person", "p1", { rank: "PTE" }, { rank: "PTE" })).toBe("PTE TAN · SLR: Saved, no change");
    expect(say("update-camp", "c1", { name: "SLR", post: null, subunitId: "s1" }, { name: "SLR", post: "", subunitId: "s2" })).toBe("SLR: subunit PLATOON 6 → PLATOON 7");
    expect(say("update-coy", "k", { displayName: "Sabre", telegramChatId: "-1", telegramThreadId: "17" }, { displayName: "Sabre", telegramChatId: "-2", telegramThreadId: null })).toBe(
      "Coy settings: chat ID -1 → -2, thread ID 17 → none",
    );
  });

  it("accounts", () => {
    expect(say("link-telegram", "m", { personId: null, account: "John (@john)" }, { personId: "p2", account: "John (@john)" })).toBe("John (@john): Linked to 3SG LIM");
    expect(say("unlink-telegram", "m", { personId: "p2", account: "John (@john)" }, { personId: null, account: "John (@john)" })).toBe("John (@john): Unlinked from 3SG LIM");
  });

  it("what's been deleted, or isn't known, still shows", () => {
    expect(say("mark-present", "a", { ...mc, personId: "gone" }, null)).toContain("Someone no longer in the app");
    expect(say("delete-camp", "gone", null, null)).toBe("A deleted camp: Camp deleted");
    expect(say("something-new", null, null, null)).toBe("Other: something-new");
    expect(changeBy("stayout-over", null)).toBe("the app");
    expect(changeBy("set-absence", null)).toBe("an unknown user");
    expect(changeBy("set-absence", "3SG LIM")).toBe("3SG LIM");
  });
});
