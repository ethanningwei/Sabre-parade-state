// One audit_log row in words, for Admin › Recent changes. Pure: the names are
// looked up by the caller (lib/data/changes.ts). An action this doesn't know is
// shown as it is, never hidden.

import { ddmmyy } from "@/lib/parade/time";
import type { SnapshotAbsence } from "@/lib/parade/types";
import { absenceSummary } from "@/lib/status";

export interface ChangeRow {
  action: string;
  entityId: string | null;
  before: unknown;
  after: unknown;
}

export interface ChangeNames {
  person: (id: string) => { label: string; camp: string | null } | undefined;
  camp: (id: string) => string | undefined;
  subunit: (id: string) => string | undefined;
}

export interface ChangeText {
  /** who or what was changed */
  subject: string;
  what: string;
}

type Json = Record<string, unknown>;
const obj = (v: unknown): Json | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Json) : null);
const str = (v: unknown) => (typeof v === "string" ? v : "");

const status = (a: Json | null) => (a ? absenceSummary(a as unknown as SnapshotAbsence) : "Present");
const arrow = (from: string, to: string) => (from === to ? `${to} (saved, no change)` : `${from} → ${to}`);

function dates(d: Json): string {
  const one = (day: unknown, time: unknown) => (str(day) ? `${ddmmyy(str(day))}${str(time) ? ` ${str(time)}` : ""}` : "?");
  return `${one(d.startDate, d.startTime)} – ${one(d.endDate, d.endTime)}`;
}

/** "rank PTE → LCP, camp SLR → BDK"; only the fields that changed. */
function fieldsChanged(before: Json, after: Json, fields: readonly (readonly [key: string, label: string, show?: (v: unknown) => string])[]): string {
  const shown = fields.flatMap(([key, label, show = str]) => {
    const [a, b] = [show(before[key]), show(after[key])];
    return a === b ? [] : [`${label} ${a || "none"} → ${b || "none"}`];
  });
  return shown.join(", ") || "Saved, no change";
}

export function changeText(row: ChangeRow, names: ChangeNames): ChangeText {
  const before = obj(row.before);
  const after = obj(row.after);
  const either = after ?? before ?? {};
  const id = row.entityId ?? "";

  const man = (personId: unknown) => {
    const p = names.person(str(personId));
    return p ? (p.camp ? `${p.label} · ${p.camp}` : p.label) : "Someone no longer in the app";
  };
  const campName = (v: unknown) => names.camp(str(v)) ?? "a deleted camp";
  const subunitName = (v: unknown) => names.subunit(str(v)) ?? "a deleted subunit";
  const camp = () => names.camp(id) ?? (str(either.name) || "A deleted camp");
  const subunit = () => names.subunit(id) ?? (str(either.name) || "A deleted subunit");
  const duty = (d: Json) => `${str(d.type)} @ ${campName(d.campId)} · ${dates(d)}`;
  const server = () => `${str(either.rank)} ${str(either.name)}`.trim();

  switch (row.action) {
    case "set-absence":
      return { subject: man(after?.personId), what: arrow(status(before), status(after)) };
    case "update-absence":
      return { subject: man(either.personId), what: arrow(status(before), status(after)) };
    case "mark-present":
      return { subject: man(before?.personId), what: arrow(status(before), "Present") };
    case "stayout-over":
      return { subject: man(before?.personId), what: `${status(before)} → Present, night over` };

    case "create-duty":
      return { subject: server(), what: `Added ${duty(either)}` };
    case "update-duty": {
      const [a, b] = [duty(before ?? {}), duty(after ?? {})];
      return { subject: server(), what: arrow(a, b) };
    }
    case "end-duty":
      return { subject: server(), what: `Removed ${duty(either)}` };

    case "shift-on":
      return { subject: camp(), what: "Put on shift" };
    case "shift-off":
      return { subject: camp(), what: "Put off shift" };

    case "create-person":
      return { subject: man(id), what: "Added to the roster" };
    case "update-person":
      return {
        subject: man(id),
        what: fieldsChanged(before ?? {}, after ?? {}, [["rank", "rank"], ["name", "name"], ["role", "role"], ["campId", "camp", campName]]),
      };
    case "remove-person":
      return { subject: man(id), what: "Removed from the roster" };

    case "create-camp":
      return { subject: camp(), what: "Camp added" };
    case "update-camp":
      return { subject: camp(), what: fieldsChanged(before ?? {}, after ?? {}, [["name", "name"], ["post", "shared camp"], ["subunitId", "subunit", subunitName]]) };
    case "move-camp":
      return { subject: camp(), what: "Order changed" };
    case "delete-camp":
      return { subject: camp(), what: "Camp deleted" };
    case "create-subunit":
      return { subject: subunit(), what: "Subunit added" };
    case "rename-subunit":
      return { subject: subunit(), what: `Renamed to ${str(after?.name)}` };
    case "move-subunit":
      return { subject: subunit(), what: "Order changed" };
    case "delete-subunit":
      return { subject: subunit(), what: "Subunit deleted" };

    case "update-coy":
      return {
        subject: "Coy settings",
        what: fieldsChanged(before ?? {}, after ?? {}, [["displayName", "display name"], ["telegramChatId", "chat ID"], ["telegramThreadId", "thread ID"]]),
      };
    case "send-parade-state":
      return { subject: "Parade state", what: "Sent to Telegram" };

    case "link-telegram":
      return { subject: str(after?.account) || "Telegram account", what: `Linked to ${names.person(str(after?.personId))?.label ?? "someone no longer in the app"}` };
    case "unlink-telegram":
      return { subject: str(before?.account) || "Telegram account", what: `Unlinked from ${names.person(str(before?.personId))?.label ?? "someone no longer in the app"}` };

    default:
      return { subject: server() || "Other", what: row.action };
  }
}

/** Whose change it was. No user: the app's own, or someone whose account was deleted. */
export function changeBy(action: string, userName: string | null): string {
  if (userName) return userName;
  return action === "stayout-over" ? "the app" : "an unknown user";
}
