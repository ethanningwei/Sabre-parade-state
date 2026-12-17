import { Search } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { NavPending } from "@/components/nav-pending";
import { AdminHeader } from "@/components/admin-header";
import { Input } from "@/components/ui/input";
import { requireAdminPage } from "@/lib/authz";
import { loadChanges, type Change } from "@/lib/data/changes";
import { paradeOnlyPage } from "@/lib/flags";
import { ddmmyy, toSgt } from "@/lib/parade/time";

// Parade-only mode's "who changed what" (the user, 2026-12-17), for the ASAs.
// The full app keeps its own log of its own changes.
export default async function ChangesPage({ searchParams }: PageProps<"/admin/changes">) {
  if (!(await paradeOnlyPage())) notFound();
  const [, params] = await Promise.all([requireAdminPage(), searchParams]);
  const q = typeof params.q === "string" ? params.q.trim().slice(0, 100) : "";
  const page = Math.min(Math.max(Math.trunc(Number(params.page)) || 1, 1), 1000);
  const { changes, more } = await loadChanges({ q, page });

  const byDay = new Map<string, Change[]>();
  for (const c of changes) {
    const { date } = toSgt(c.at);
    byDay.set(date, [...(byDay.get(date) ?? []), c]);
  }
  const href = (n: number) => `/admin/changes?${new URLSearchParams({ ...(q && { q }), ...(n > 1 && { page: String(n) }) })}`;
  const pageLink = "inline-flex min-h-11 items-center px-3 text-sm font-medium text-primary active:opacity-70";

  return (
    <div className="flex flex-col gap-5">
      <AdminHeader title="Recent changes" description="Who changed what. Generated parade states are in History." />
      <form action="/admin/changes" className="relative">
        <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input key={q} name="q" defaultValue={q} placeholder="Search a name or camp" aria-label="Search a name or camp" inputMode="search" enterKeyHint="search" className="h-11 bg-card pl-9 dark:bg-card" />
      </form>
      {changes.length === 0 && (
        <div className="rounded-2xl bg-card p-8 text-center text-sm text-muted-foreground">{q ? `Nothing for "${q}".` : "Nothing changed yet."}</div>
      )}
      {[...byDay].map(([day, list]) => (
        <section key={day} className="flex flex-col gap-2">
          <h2 className="section-label px-1">{ddmmyy(day)}</h2>
          <ul className="flex flex-col divide-y overflow-hidden rounded-2xl bg-card">
            {list.map((c) => (
              <li key={c.id} className="flex flex-col gap-0.5 px-4 py-3">
                <p className="text-[15px] font-medium">{c.subject}</p>
                <p className="text-sm break-words">{c.what}</p>
                <p className="text-xs text-muted-foreground">
                  <span className="tabular-nums">{toSgt(c.at).time}H</span> by {c.by}
                </p>
              </li>
            ))}
          </ul>
        </section>
      ))}
      {(page > 1 || more) && (
        <nav className="flex justify-between" aria-label="Pages">
          {page > 1 ? <Link href={href(page - 1)} className={pageLink}>Newer<NavPending /></Link> : <span />}
          {more && <Link href={href(page + 1)} className={pageLink}>Older<NavPending /></Link>}
        </nav>
      )}
    </div>
  );
}
