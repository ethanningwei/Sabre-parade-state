import { Building2, ChevronRight, History, Link2, MessageSquare, Users } from "lucide-react";
import Link from "next/link";
import { requireAdminPage } from "@/lib/authz";
import { paradeOnlyPage } from "@/lib/flags";
import { NavPending } from "@/components/nav-pending";

export default async function AdminPage() {
  await requireAdminPage();

  const items: { href: string; icon: typeof Users; title: string; desc: string; badge?: number }[] = [
    { href: "/admin/people", icon: Users, title: "People", desc: "Add, edit, move or remove people on the roster" },
    { href: "/admin/structure", icon: Building2, title: "Structure", desc: "Subunits and camps, their names and order" },
    { href: "/admin/settings", icon: MessageSquare, title: "Coy settings", desc: "Display name and the Telegram chat" },
    // the full app has its own accounts and log, in the Mini App
    ...((await paradeOnlyPage())
      ? [
          { href: "/admin/accounts", icon: Link2, title: "Telegram accounts", desc: "Link each account to a name on the roster" },
          { href: "/admin/changes", icon: History, title: "Recent changes", desc: "Who changed what, and when" },
        ]
      : []),
  ];

  return (
    <div className="flex flex-col gap-5">
      <div className="px-1">
        <h1 className="text-title font-semibold tracking-tight">Admin</h1>
      </div>
      <ul className="flex flex-col divide-y overflow-hidden rounded-2xl bg-card">
        {items.map(({ href, icon: Icon, title, desc, badge }) => (
          <li key={href}>
            <Link href={href} className="press-row flex min-h-14 items-center gap-3 px-4 py-4 hover:bg-muted/50">
              <div className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-primary/12 text-primary [&_svg]:size-[18px]">
                <Icon />
              </div>
              <div className="flex-1">
                <p className="font-medium">{title}</p>
                <p className="text-sm text-muted-foreground">{desc}</p>
              </div>
              {badge ? (
                <span className="rounded-full bg-issue px-2 py-0.5 text-xs font-semibold text-white">{badge}</span>
              ) : null}
              <ChevronRight className="size-4 text-muted-foreground" />
              <NavPending />
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
