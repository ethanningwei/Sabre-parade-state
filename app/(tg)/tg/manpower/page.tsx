import { CalendarX } from "lucide-react";
import Link from "next/link";
import { CampCard } from "@/components/tg/day-camp-card";
import { DateStrip, type StripDay } from "@/components/tg/date-strip";
import { Grid, Legend } from "@/components/tg/forecast-grid";
import { Header } from "@/components/tg/form-bits";
import { EmptyState, Group, Segmented } from "@/components/tg/ui";
import { requireFeaturePage } from "@/lib/flags";
import { requireScreenPage, type GrantRow } from "@/lib/wb/auth";
import { manAccess, screens } from "@/lib/wb/domain/access";
import { nextDays } from "@/lib/wb/domain/forecast";
import { WEEKDAY_NAMES, weekdayOf } from "@/lib/wb/domain/shifts";
import { dayMonthYear, todaySgt } from "@/lib/wb/domain/timeline";
import { FORECAST_DAYS, forecastScope, forecastViews, type dayView, type grid } from "@/lib/wb/forecast-data";
import { place } from "@/lib/wb/format";
import { PAGE_READS, pageCamps, pagePhase } from "@/lib/wb/page-data";
import { paradeStatusesOf, type ParadeStatus } from "@/lib/wb/projection-status";

type Search = { date?: string | string[]; camp?: string | string[]; view?: string | string[] };
const one = (v: string | string[] | undefined) => (typeof v === "string" ? v : null);

// Manpower: one screen for "who's here on a day" and "the next 14 days against
// minimum manning" (it replaces Today and Forecast, 2026-10-16). The day view
// has a row of the next 14 days, dotted where a camp is short; ?view=grid is
// the camps × days grid. ?camp= narrows either to one camp. PC/PS see their
// platoon, OC/2IC/CSM everyone, a GC his own camp (without opening records).
// In ROT it's by section, with no grid and no minimums (sections have no
// shifts), and the Vigilance camps the switch hid are left out.
export default async function ManpowerPage({ searchParams }: { searchParams: Promise<Search> }) {
  await requireFeaturePage();
  const member = await requireScreenPage("manpower");
  const sp = await searchParams;
  const today = todaySgt();
  const raw = one(sp.date);
  const date = raw && /^\d{4}-\d{2}-\d{2}$/.test(raw) && !Number.isNaN(Date.parse(raw)) ? raw : today;
  const only = one(sp.camp);
  const phase = await pagePhase();
  const rot = phase.phase === "ROT";
  const gridView = one(sp.view) === "grid" && !rot;

  const scoped = forecastScope(member.grants, await pageCamps()).filter((c) => !phase.hidden.has(c.id) && (!only || c.id === only));
  const guardrooms = scoped.filter((c) => !c.isHq);
  // the 14-day grid (its dots head the Day view too) and the chosen day, from one read
  const { rows, days } = await forecastViews(
    { grid: !rot ? { campIds: guardrooms.map((c) => c.id) } : undefined, day: !gridView ? { campIds: scoped.map((c) => c.id), date } : undefined },
    new Date(),
    PAGE_READS,
  );
  // today, projection on: whether each standing record has reached the parade state
  const parade =
    !gridView && date === today
      ? await paradeStatusesOf(days.flatMap((d) => d.away.flatMap((a) => (a.recordId && !a.pending ? [a.recordId] : []))))
      : new Map<string, ParadeStatus>();

  const q = only ? `&camp=${only}` : "";
  const where = only && scoped[0] ? place(scoped[0].name, scoped[0].subunitName) : scoped.length === 1 ? place(scoped[0].name, scoped[0].subunitName) : rot ? "Your sections" : "Your camps";
  const empty = scoped.length === 0 && <EmptyState icon={<CalendarX />} title="No camps to show" />;
  const allCamps = only && (
    <Link href={gridView ? "/tg/manpower?view=grid" : `/tg/manpower?date=${date}`} replace className="-mt-2 px-1 text-sm text-primary">
      {rot ? "Show all your sections" : "Show all your camps"}
    </Link>
  );

  return (
    <div className="flex flex-col gap-5">
      <Header title="Manpower" hint={gridView ? `${where} · strength reads GC:ST CBT:ST SVC.` : where} />
      {!rot && (
        <Segmented
          label="View"
          items={[
            { href: `/tg/manpower?date=${date}${q}`, label: "Day", on: !gridView },
            { href: `/tg/manpower?view=grid${q}`, label: `${FORECAST_DAYS} days`, on: gridView },
          ]}
        />
      )}
      {allCamps}
      {empty}
      {gridView ? <GridView rows={rows} /> : scoped.length > 0 && <DayView rows={rows} days={days} date={date} today={today} q={q} parade={parade} grants={member.grants} rot={rot} />}
    </div>
  );
}

function GridView({ rows }: { rows: Awaited<ReturnType<typeof grid>> }) {
  if (!rows.length) return <EmptyState icon={<CalendarX />} title="No guardrooms to forecast" />;
  const platoons = [...new Map(rows.map((r) => [r.subunitId, r.subunitName]))];
  return (
    <>
      <Legend />
      {platoons.map(([subunitId, name]) => (
        <Group key={subunitId} title={name} className="tg-enter">
          <Grid rows={rows.filter((r) => r.subunitId === subunitId)} />
        </Group>
      ))}
    </>
  );
}

function DayView({
  rows,
  days,
  date,
  today,
  q,
  parade,
  grants,
  rot,
}: {
  rot: boolean;
  rows: Awaited<ReturnType<typeof grid>>;
  days: Awaited<ReturnType<typeof dayView>>;
  date: string;
  today: string;
  q: string;
  parade: ReadonlyMap<string, ParadeStatus>;
  grants: readonly GrantRow[];
}) {
  const strip: StripDay[] = nextDays(today, FORECAST_DAYS).map((d) => {
    const cells = rows.flatMap((r) => r.cells.filter((c) => c.date === d));
    return {
      date: d,
      label: d === today ? "Today" : WEEKDAY_NAMES[weekdayOf(d)],
      day: String(Number(d.slice(8, 10))),
      tone: cells.some((c) => c.on && c.short) ? "short" : cells.some((c) => c.on && c.pendingShort) ? "pending" : null,
      href: `/tg/manpower?date=${d}${q}`,
    };
  });
  const onShift = days.filter((d) => d.manning.on && !d.info.isHq);
  const sections = days.filter((d) => !d.info.isHq).length;
  const short = onShift.filter((d) => d.short).length;
  const platoons = [...new Map(days.map((d) => [d.info.subunitId, d.info.subunitName]))];
  // the parade state is today's: each camp links to its v1 screen
  const paradeToday = date === today && screens({ grants }).parade;

  return (
    <>
      <DateStrip days={strip} selected={date} />
      <p className="-mt-1 px-1 text-sm text-muted-foreground">
        <span className="font-medium text-foreground">
          {WEEKDAY_NAMES[weekdayOf(date)]} {dayMonthYear(date)}
          {date === today ? " · Today" : ""}
        </span>
        {rot ? ` · ${sections} ${sections === 1 ? "section" : "sections"}` : ` · ${onShift.length} on shift`}
        {short > 0 && <span className="font-medium text-destructive">{` · ${short} below minimum`}</span>}
      </p>
      {platoons.map(([subunitId, name]) => (
        <Group key={subunitId} title={name}>
          {days
            .filter((d) => d.info.subunitId === subunitId)
            .map((d, i) => (
              <CampCard
                key={d.info.id}
                d={d}
                i={i}
                parade={parade}
                canOpen={manAccess({ grants }, { subunitId: d.info.subunitId, campId: d.info.id }).commands}
                onParadeState={paradeToday}
                strengthHref={date === today && !rot && !d.info.isHq ? `/tg/manpower/strength?camp=${d.info.id}` : undefined}
                rot={rot}
              />
            ))}
        </Group>
      ))}
    </>
  );
}
