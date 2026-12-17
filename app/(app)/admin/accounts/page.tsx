import { notFound } from "next/navigation";
import { AccountLinker } from "@/components/admin/account-linker";
import { AdminHeader } from "@/components/admin-header";
import { requireAdminPage } from "@/lib/authz";
import { currentSnapshot } from "@/lib/data/current";
import { paradeOnlyPage } from "@/lib/flags";
import { formatSgt } from "@/lib/format";
import { paradeAccounts } from "@/lib/wb/parade-accounts";

// Parade-only mode's Telegram accounts (the user, 2026-12-17). The full app
// links them when a man registers, and in its own Admin.
export default async function AccountsPage() {
  if (!(await paradeOnlyPage())) notFound();
  await requireAdminPage();
  const [accounts, snapshot] = await Promise.all([paradeAccounts(), currentSnapshot()]);
  const linked = new Set(accounts.flatMap((a) => (a.person ? [a.person.id] : [])));
  // one account per man, so those already linked aren't offered
  const people = snapshot.subunits.flatMap((s) =>
    s.camps.flatMap((c) => c.people.filter((p) => !linked.has(p.id)).map((p) => ({ id: p.id, label: `${p.rank} ${p.name}`.trim(), camp: c.name }))),
  );
  const unlinked = accounts.filter((a) => !a.person).length;
  return (
    <div className="flex flex-col gap-5">
      <AdminHeader title="Telegram accounts" description={unlinked ? `${unlinked} not linked yet` : undefined} />
      <p className="px-1 text-sm text-muted-foreground">
        A linked account&apos;s changes are recorded under that person&apos;s rank and name. Someone appears here once they&apos;ve opened the app.
      </p>
      <AccountLinker accounts={accounts.map(({ lastOpened, ...a }) => ({ ...a, lastOpened: formatSgt(lastOpened) }))} people={people} />
    </div>
  );
}
